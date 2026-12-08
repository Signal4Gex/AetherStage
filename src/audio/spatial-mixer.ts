import { Biquad, cubic, DelayLine, smoothing } from './dsp'
import { FdnReverb } from './fdn-reverb'
import { StereoTruePeak } from './true-peak'
import { Loudness } from './loudness'
import { MASK_BANDS, OctaveMeter } from './masking'
import { foaGains } from './ambisonics'
import { CONTROL_SIZE, CONVOLUTION_MODE_FADE, INACTIVE, Master, MIC, REPORT_ENDED, REPORT_TRUE_PEAK_L, REPORT_TRUE_PEAK_R, STEM, TAP_COUNT, Tap, Voice, VOICE_MASK_OFFSET, VOICE_METER_OFFSET, VOICE_PEAK_OFFSET, VOICE_STRIDE, distanceGain } from './parameters'
import { Synthesizer } from './synthesizers'
import { MAX_EMITTERS } from '../studio/project'

/** Master limiter ceiling: -1 dBFS leaves headroom for MP3 encoding and intersample peaks. */
export const LIMIT_CEILING = 10 ** (-1 / 20)

export interface Clip {
  slot: number
  /** Mono sum (mid) of the song; this is what is placed in the room. */
  pcm: Float32Array
  /** Stereo difference (side) of a stereo song, kept so uploads stay wide; absent for mono files. */
  side?: Float32Array
  sampleRate: number
  /** Tempo the song plays at its own speed; at other tempos it varispeeds (pitch follows, like a turntable). */
  bpm: number
  /** Anti-aliased half- and quarter-rate copies of pcm / side (dsp.halfRate), read when the song plays fast. */
  mips?: Float32Array[]
  sideMips?: Float32Array[]
}

/**
 * Diffuse reverb in the AmbiX render. The two decorrelated ear signals of the FDN / convolution return become W
 * (equal power) and Y, scaled by 1/sqrt(3) so Y holds the SN3D diffuse-field share of one axis. X and Z get no
 * reverb: the stereo return has no front/back or up/down information to give them.
 */
const DIFFUSE_W = Math.SQRT1_2
const DIFFUSE_Y = Math.SQRT1_2 / Math.sqrt(3)

/** Varispeed ratios where reading crossfades to the next coarser mipmap (over MIP_FADE) to stop treble aliasing. */
const MIP_START = [1.3, 2.1]
const MIP_FADE = 0.2

function readAt(samples: Float32Array, frame: number) {
  const index = Math.floor(frame)
  return cubic(samples[index - 1] ?? 0, samples[index] ?? 0, samples[index + 1] ?? 0, samples[index + 2] ?? 0, frame - index)
}

/** Reads a clip channel at a full-rate frame and playback speed, blending mipmap levels as speed rises. */
function readMip(samples: Float32Array, mips: Float32Array[] | undefined, frame: number, speed: number) {
  let level = 0
  let blend = 0
  for (let i = 0; i < MIP_START.length && mips && i < mips.length; i++) {
    if (speed <= MIP_START[i]) break
    level = i
    blend = Math.min(1, (speed - MIP_START[i]) / MIP_FADE)
    if (blend === 1) { level = i + 1; blend = 0 }
  }
  const fine = level === 0 ? readAt(samples, frame) : readAt(mips![level - 1], frame / 2 ** level)
  if (blend === 0) return fine
  return fine + blend * (readAt(mips![level], frame / 2 ** (level + 1)) - fine)
}

type Inputs = readonly (readonly Float32Array[])[]

class SpatialVoice {
  private readonly source: DelayLine
  private readonly ear: DelayLine
  private readonly synth: Synthesizer
  private readonly air = new Biquad()
  // The side channel follows the mid through its own delay and air filter so the two stay aligned under Doppler.
  private readonly sideLine: DelayLine
  private readonly sideAir = new Biquad()
  private sideSample = 0
  private readonly shelfL = new Biquad()
  private readonly shelfR = new Biquad()
  private readonly pinna = new Biquad()
  private readonly presence = new Biquad()
  private readonly tapStates = new Float64Array(TAP_COUNT * 9)
  // AmbiX render only: target and smoothed [W, Y, Z, X] gains of the direct path, per-tap encoded gains, and scratch.
  private readonly direction = new Float64Array(4)
  private readonly steer = new Float64Array(4)
  private readonly tapAmbi = new Float64Array(TAP_COUNT * 4)
  private readonly scratch = new Float64Array(4)
  private readonly smooth: number
  private readonly filterSmooth: number
  private readonly lowBand: number
  private readonly highBand: number
  private delay = 0
  private targetDelay = 0
  private delayReference = 0
  private ratio = 1
  private targetRatio = 1
  private itd = 0
  private gain = 0
  private targetGain = 0
  readonly octaveMeter?: OctaveMeter
  private directGain = 0
  private targetItd = 0
  private cutoff = 18_000
  private shelfLDb = 0
  private shelfRDb = 0
  private notch = 7_200
  private notchDb = -7
  private peak = 3_100
  kind = INACTIVE
  clip: Clip | undefined
  left = 0
  right = 0
  wet = 0
  /** AmbiX outputs (ACN W, Y, Z, X; SN3D), written instead of left/right when the voice is ambisonic. */
  w = 0
  y = 0
  z = 0
  x = 0
  power = 0
  peakLevel = 0

  constructor(
    private readonly rate: number, slot: number, private readonly meters: boolean, private readonly ambisonic = false,
  ) {
    this.source = new DelayLine(rate * 0.5)
    this.ear = new DelayLine(rate * 0.001)
    this.sideLine = new DelayLine(rate * 0.5)
    this.synth = new Synthesizer(rate, 0x315fba71 ^ ((slot + 1) * 82597))
    this.smooth = smoothing(0.015, rate)
    this.filterSmooth = smoothing(0.035, rate)
    this.lowBand = smoothing(1 / (2 * Math.PI * 250), rate)
    this.highBand = smoothing(1 / (2 * Math.PI * 4_000), rate)
    this.octaveMeter = meters ? new OctaveMeter(rate) : undefined
  }

  get audible() { return this.kind !== INACTIVE && this.targetGain > 0 }

  configure(data: Float32Array, offset: number, frames: number) {
    const kind = data[offset + Voice.Kind]
    const fresh = kind !== this.kind
    if (fresh) this.reset()
    this.kind = kind
    if (kind === INACTIVE) return
    if (this.targetGain > 0 && data[offset + Voice.Gain] === 0) this.octaveMeter?.reset()
    this.targetGain = data[offset + Voice.Gain]
    this.targetRatio = data[offset + Voice.Ratio]
    const distanceDelay = data[offset + Voice.Delay] * this.rate
    if (fresh) this.delayReference = distanceDelay
    const intensity = data[offset + Voice.Doppler]
    const scaledDelay = intensity === 1 ? distanceDelay : this.delayReference + intensity * (distanceDelay - this.delayReference)
    this.targetDelay = Math.max(0, Math.min(this.rate * 0.49, scaledDelay))
    this.targetItd = data[offset + Voice.Itd] * this.rate
    const targetGain = distanceGain(data[offset + Voice.Delay] * 343)
    const slew = fresh ? 1 : 1 - (1 - this.filterSmooth) ** frames
    this.directGain += slew * (targetGain - this.directGain)
    this.cutoff += slew * (data[offset + Voice.Air] - this.cutoff)
    this.shelfLDb += slew * (data[offset + Voice.ShelfL] - this.shelfLDb)
    this.shelfRDb += slew * (data[offset + Voice.ShelfR] - this.shelfRDb)
    this.notch += slew * (data[offset + Voice.Notch] - this.notch)
    this.notchDb += slew * (data[offset + Voice.NotchDb] - this.notchDb)
    this.peak += slew * (data[offset + Voice.Peak] - this.peak)
    this.air.tune('lowpass', this.rate, this.cutoff, Math.SQRT1_2)
    this.sideAir.tune('lowpass', this.rate, this.cutoff, Math.SQRT1_2)
    this.shelfL.tune('highshelf', this.rate, 1500, Math.SQRT1_2, this.shelfLDb)
    this.shelfR.tune('highshelf', this.rate, 1500, Math.SQRT1_2, this.shelfRDb)
    this.pinna.tune('peak', this.rate, this.notch, 3.5, this.notchDb)
    this.presence.tune('peak', this.rate, this.peak, 1.1, 2.5)
    if (fresh) this.delay = this.targetDelay
    if (this.ambisonic) {
      foaGains(data[offset + Voice.Azimuth], data[offset + Voice.Elevation], this.direction)
      if (fresh) this.steer.set(this.direction)
    }

    for (let j = 0; j < TAP_COUNT; j++) {
      const k = offset + Voice.Size + Tap.Size * j
      const i = j * 9
      const taps = this.tapStates
      const delay = Math.min(this.rate * 0.49, data[k + Tap.Delay] * this.rate)
      const air = smoothing(1 / (2 * Math.PI * Math.max(100, Math.min(this.rate * 0.44, data[k + Tap.Air]))), this.rate)
      taps[i] += slew * (delay - taps[i])
      taps[i + 1] += slew * (data[k + Tap.GainL] - taps[i + 1])
      taps[i + 2] += slew * (data[k + Tap.GainR] - taps[i + 2])
      taps[i + 3] += slew * (air - taps[i + 3])
      taps[i + 4] += slew * (data[k + Tap.Low] - taps[i + 4])
      taps[i + 5] += slew * (data[k + Tap.High] - taps[i + 5])
      if (this.ambisonic) {
        // The ear gains split one reflection's pressure between the ears; their RMS is the mono pressure.
        const gainL = data[k + Tap.GainL]
        const gainR = data[k + Tap.GainR]
        const mono = Math.sqrt(0.5 * (gainL * gainL + gainR * gainR))
        const gains = foaGains(data[k + Tap.Azimuth], data[k + Tap.Elevation], this.scratch)
        const a = this.tapAmbi
        for (let c = 0; c < 4; c++) a[j * 4 + c] += slew * (mono * gains[c] - a[j * 4 + c])
      }
    }
  }

  /** Reads mid (returned) and side (into sideSample) at the transport position with cubic interpolation. */
  private readClip(loopBeat: number, loopBeats: number, bpm: number) {
    this.sideSample = 0
    const clip = this.clip
    if (!clip) return 0
    // Position comes from the beat, so the song can never drift from the grid or the playhead.
    const seconds = loopBeat * 60 / clip.bpm
    const loopSeconds = loopBeats * 60 / clip.bpm
    const frame = seconds * clip.sampleRate
    const samples = clip.pcm
    if (frame >= samples.length) return 0
    const fadeFrames = clip.sampleRate * 0.008
    const fade = Math.max(0, Math.min(1, frame / fadeFrames, (Math.min(samples.length, loopSeconds * clip.sampleRate) - frame) / fadeFrames))
    const speed = bpm / clip.bpm
    if (clip.side) this.sideSample = fade * readMip(clip.side, clip.sideMips, frame, speed)
    return fade * readMip(samples, clip.mips, frame, speed)
  }

  /** Advances reflection tap `i` (an index into tapStates) one sample and returns its filtered echo. */
  private echo(i: number) {
    const taps = this.tapStates
    const echo = this.source.read(taps[i])
    const low = taps[i + 6] + this.lowBand * (echo - taps[i + 6])
    const highBase = taps[i + 7] + this.highBand * (echo - taps[i + 7])
    const shaped = echo + taps[i + 4] * low + taps[i + 5] * (echo - highBase)
    const air = taps[i + 8] + taps[i + 3] * (shaped - taps[i + 8])
    taps[i + 6] = low
    taps[i + 7] = highBase
    taps[i + 8] = air
    return air
  }

  /** AmbiX path: the air-filtered direct sound and each tap are encoded by direction; no binaural cues. */
  private tickAmbisonic(direct: number, spread: number) {
    const mono = this.air.tick(direct)
    const steer = this.steer
    const target = this.direction
    for (let c = 1; c < 4; c++) steer[c] += this.smooth * (target[c] - steer[c])
    let w = mono
    let y = mono * steer[1]
    let z = mono * steer[2]
    let x = mono * steer[3]
    // A stereo song's side signal and a synth's width are left-minus-right differences, which is what Y carries.
    if (this.kind === STEM) y += this.sideAir.tick(this.sideLine.readCubic(this.delay) * this.directGain)
    y += spread * this.gain * this.directGain * 0.075
    const gains = this.tapAmbi
    for (let j = 0; j < TAP_COUNT; j++) {
      const air = this.echo(j * 9)
      w += air * gains[j * 4]
      y += air * gains[j * 4 + 1]
      z += air * gains[j * 4 + 2]
      x += air * gains[j * 4 + 3]
    }
    this.w = w
    this.y = y
    this.z = z
    this.x = x
  }

  tick(playing: boolean, beat: number, loopBeats: number, mic: number, bpm: number) {
    this.left = this.right = this.wet = 0
    this.w = this.y = this.z = this.x = 0
    if (this.kind === INACTIVE) return
    let sample = 0
    let spread = 0
    if (playing) {
      if (this.kind === STEM) sample = this.readClip(beat, loopBeats, bpm)
      else if (this.kind === MIC) sample = Number.isFinite(mic) ? mic : 0
      else {
        sample = this.synth.tick(this.kind, beat)
        spread = this.synth.spread
      }
    }
    this.gain += this.smooth * (this.targetGain - this.gain)
    if (this.gain < 1e-6 && this.targetGain === 0) {
      this.source.reset()
      this.ear.reset()
      this.power *= 0.999
      return
    }
    this.source.write(sample * this.gain)
    this.sideLine.write(this.sideSample * this.gain)
    this.ratio += this.smooth * (this.targetRatio - this.ratio)
    // Moving the read head by 1-ratio changes pitch. A slow bounded servo follows geometric path length.
    const correction = 0.0012 * (this.targetDelay - this.delay)
    const velocity = Math.max(-1, Math.min(0.5, 1 - this.ratio + correction))
    this.delay = Math.max(0, Math.min(this.rate * 0.49, this.delay + velocity))
    const direct = this.source.readCubic(this.delay) * this.directGain
    this.wet = sample * this.gain * (0.25 + 0.2 * this.directGain)
    if (this.ambisonic) {
      this.tickAmbisonic(direct, spread)
      return
    }
    this.ear.write(this.presence.tick(this.pinna.tick(this.air.tick(direct))))
    this.itd += this.smooth * (this.targetItd - this.itd)
    let left = this.shelfL.tick(this.ear.readCubic(Math.max(0, this.itd)))
    let right = this.shelfR.tick(this.ear.readCubic(Math.max(0, -this.itd)))
    if (this.kind === STEM) {
      const side = this.sideAir.tick(this.sideLine.readCubic(this.delay) * this.directGain)
      left += side
      right -= side
    }
    const width = spread * this.gain * this.directGain * 0.075
    left += width
    right -= width

    const taps = this.tapStates
    for (let i = 0; i < taps.length; i += 9) {
      const air = this.echo(i)
      left += air * taps[i + 1]
      right += air * taps[i + 2]
    }
    this.left = left
    this.right = right
    if (this.meters) {
      this.power += 0.001 * (0.5 * (left * left + right * right) - this.power)
      this.peakLevel = Math.max(this.peakLevel, Math.abs(left), Math.abs(right))
    }
  }

  reset() {
    this.source.reset()
    this.ear.reset()
    this.sideLine.reset()
    this.sideAir.reset()
    this.sideSample = 0
    this.synth.reset()
    this.air.reset()
    this.pinna.reset()
    this.presence.reset()
    this.shelfL.reset()
    this.shelfR.reset()
    this.tapStates.fill(0)
    this.tapAmbi.fill(0)
    this.steer.set(this.direction)
    this.octaveMeter?.reset()
    this.left = this.right = this.wet = this.power = this.peakLevel = this.gain = this.itd = 0
    this.w = this.y = this.z = this.x = 0
    this.ratio = 1
  }
}

export class SpatialMixer {
  private readonly voices: SpatialVoice[]
  private readonly active: SpatialVoice[] = []
  private readonly slots = new Int32Array(MAX_EMITTERS)
  private readonly reverb: FdnReverb
  private readonly loudness: Loudness | undefined
  private readonly truePeak: StereoTruePeak | undefined
  private readonly fadeCoefficient: number
  // Linked stereo lookahead limiter, -1 dBFS ceiling. The signal is delayed 2 ms so gain can fall smoothly before
  // a peak arrives, and the detected peak is held for 25 ms (longer than a bass cycle) so gain never ripples
  // within a waveform, which is what makes plain fast limiters distort bass.
  private limit = 1
  private readonly lookL: Float32Array
  private readonly lookR: Float32Array
  private lookIndex = 0
  private held = 0
  private holdLeft = 0
  private readonly holdFrames: number
  private readonly attack: number
  private readonly bassL = new Biquad()
  private readonly bassR = new Biquad()
  private readonly trebleL = new Biquad()
  private readonly trebleR = new Biquad()
  /** Tone shelves for the four AmbiX channels; empty unless the mixer renders AmbiX. */
  private readonly ambiBass: Biquad[]
  private readonly ambiTreble: Biquad[]
  private bassDb = NaN
  private trebleDb = NaN
  private outputGain = 1
  private outputTarget = 1
  private readonly release: number
  private toneGain = 0
  private toneTarget = 0
  private phaseL = 0
  private phaseR = 0
  private stepL = 0
  private stepR = 0
  private bpmStep = 0
  private bpm = 110
  private loopBeats = 32
  private loop = true
  private finishBeat = Infinity
  private playing = false
  private masking = false
  private epoch = -1
  // Tempo glides over ~30 ms so dragging the BPM knob bends pitch smoothly instead of in block-sized steps.
  private bpmTarget = 0
  private readonly tempoSlew: number
  private masterGain = 0
  private wet = 0
  private targetWet = 0
  private convolutionMix = 0
  private convolutionTarget = 0
  private readonly convolutionStep: number
  private count = 0
  beat = 0

  /**
   * With `ambisonic`, render() writes first-order AmbiX (ACN W, Y, Z, X; SN3D) into its `ambi` channels instead of
   * the binaural pair. That path has no binaural cues, no binaural-beat tone and no limiter: the exporter scales the
   * finished file once so all four channels keep their ratios.
   */
  constructor(private readonly rate: number, meters: boolean, private readonly ambisonic = false) {
    this.voices = Array.from({ length: MAX_EMITTERS }, (_, i) => new SpatialVoice(rate, i, meters, ambisonic))
    this.ambiBass = ambisonic ? Array.from({ length: 4 }, () => new Biquad()) : []
    this.ambiTreble = ambisonic ? Array.from({ length: 4 }, () => new Biquad()) : []
    this.active = this.voices.slice()
    this.reverb = new FdnReverb(rate)
    this.loudness = meters ? new Loudness(rate) : undefined
    this.truePeak = meters ? new StereoTruePeak() : undefined
    this.fadeCoefficient = smoothing(0.012, rate)
    this.convolutionStep = 1 / Math.round(CONVOLUTION_MODE_FADE * rate)
    this.release = smoothing(0.25, rate)
    this.tempoSlew = smoothing(0.03, rate)
    this.attack = smoothing(0.0004, rate)
    this.holdFrames = Math.round(0.025 * rate)
    const look = Math.round(0.002 * rate)
    this.lookL = new Float32Array(look)
    this.lookR = new Float32Array(look)
  }

  install(clip: Clip) { this.voices[clip.slot].clip = clip }
  clear(slot: number) {
    const voice = this.voices[slot]
    voice.clip = undefined
    voice.kind = INACTIVE
    voice.reset()
  }

  configure(data: Float32Array, offset: number, frames: number) {
    const reset = data[offset + Master.Epoch] !== this.epoch
    if (reset) {
      this.epoch = data[offset + Master.Epoch]
      this.beat = data[offset + Master.StartBeat]
      this.masterGain = 0
      this.reverb.reset()
      this.loudness?.reset()
      this.truePeak?.reset()
      this.lookL.fill(0)
      this.lookR.fill(0)
      this.held = this.holdLeft = 0
      this.limit = 1
      for (let i = 0; i < this.voices.length; i++) {
        this.voices[i].reset()
        this.voices[i].kind = INACTIVE
      }
    }
    this.toneTarget = data[offset + Master.ToneLevel]
    this.outputTarget = 10 ** (data[offset + Master.Output] / 20)
    if (reset) this.outputGain = this.outputTarget
    const bass = data[offset + Master.Bass]
    const treble = data[offset + Master.Treble]
    if (bass !== this.bassDb) {
      this.bassDb = bass
      this.bassL.tune('lowshelf', this.rate, 105, Math.SQRT1_2, bass)
      this.bassR.tune('lowshelf', this.rate, 105, Math.SQRT1_2, bass)
      for (const shelf of this.ambiBass) shelf.tune('lowshelf', this.rate, 105, Math.SQRT1_2, bass)
    }
    if (treble !== this.trebleDb) {
      this.trebleDb = treble
      this.trebleL.tune('highshelf', this.rate, 7_500, Math.SQRT1_2, treble)
      this.trebleR.tune('highshelf', this.rate, 7_500, Math.SQRT1_2, treble)
      for (const shelf of this.ambiTreble) shelf.tune('highshelf', this.rate, 7_500, Math.SQRT1_2, treble)
    }
    this.stepL = Math.min(0.495, data[offset + Master.ToneLeft] / this.rate)
    this.stepR = Math.min(0.495, data[offset + Master.ToneRight] / this.rate)
    if (reset) {
      this.phaseL = this.phaseR = this.toneGain = 0
    }
    this.playing = data[offset + Master.Playing] === 1
    const masking = this.playing && data[offset + Master.Masking] === 1
    if (this.masking && !masking) {
      for (let i = 0; i < this.voices.length; i++) this.voices[i].octaveMeter?.reset()
    }
    this.masking = masking
    this.bpm = data[offset + Master.Bpm]
    this.bpmTarget = this.bpm / (60 * this.rate)
    if (reset || this.bpmStep === 0) this.bpmStep = this.bpmTarget
    const length = data[offset + Master.Beats]
    const loop = data[offset + Master.Loop] === 1
    if (reset || loop !== this.loop || length !== this.loopBeats) {
      this.finishBeat = loop ? Infinity : (Math.floor(this.beat / length) + 1) * length
    }
    this.loop = loop
    this.loopBeats = length
    this.targetWet = data[offset + Master.Wet]
    const convolution = data[offset + Master.Convolution]
    if (this.convolutionMix === 1 && this.convolutionTarget === 1 && convolution === 0) this.reverb.reset()
    if (reset) this.convolutionMix = convolution
    this.convolutionTarget = convolution
    if (convolution === 0 || this.convolutionMix < 1) {
      this.reverb.configure(data[offset + Master.Scale], data[offset + Master.Low], data[offset + Master.High])
    }
    this.count = 0
    for (let i = 0; i < this.voices.length; i++) {
      const voice = this.voices[i]
      voice.configure(data, offset + Master.Size + i * VOICE_STRIDE, frames)
      if (voice.kind !== INACTIVE) {
        this.slots[this.count] = i
        this.active[this.count++] = voice
      }
    }
  }

  render(
    inputs: Inputs, left: Float32Array, right: Float32Array, contentFrames = left.length, includeTail = false,
    send?: readonly Float32Array[], wetReturn?: readonly Float32Array[], ambi?: readonly Float32Array[],
  ) {
    const encode = this.ambisonic && ambi !== undefined && ambi.length >= 4
    const sendL = send?.[0]
    const sendR = send?.[1]
    const returnL = wetReturn?.[0]
    const returnR = wetReturn?.[1] ?? returnL
    for (let frame = 0; frame < left.length; frame++) {
      if (this.convolutionMix !== this.convolutionTarget) {
        this.convolutionMix = this.convolutionTarget === 1
          ? Math.min(1, this.convolutionMix + this.convolutionStep)
          : Math.max(0, this.convolutionMix - this.convolutionStep)
      }
      const playing = this.playing && this.beat < this.finishBeat && frame < contentFrames
      if (this.masterGain < 1e-6 && !playing && !includeTail) {
        left[frame] = right[frame] = 0
        if (encode) ambi[0][frame] = ambi[1][frame] = ambi[2][frame] = ambi[3][frame] = 0
        if (sendL && sendR) sendL[frame] = sendR[frame] = 0
        this.lookL[this.lookIndex] = this.lookR[this.lookIndex] = 0
        this.lookIndex = (this.lookIndex + 1) % this.lookL.length
        continue
      }
      let l = 0
      let r = 0
      this.toneGain += this.fadeCoefficient * ((playing ? this.toneTarget : 0) - this.toneGain)
      if (this.toneGain > 1e-7) {
        if (this.stepL > 0) l = this.toneGain * Math.sin(2 * Math.PI * this.phaseL)
        if (this.stepR > 0) r = this.toneGain * Math.sin(2 * Math.PI * this.phaseR)
        this.phaseL = (this.phaseL + this.stepL) % 1
        this.phaseR = (this.phaseR + this.stepR) % 1
      }
      let wet = 0
      let aw = 0
      let ay = 0
      let az = 0
      let ax = 0
      const loopBeat = this.beat % this.loopBeats
      const bpm = this.bpmStep * 60 * this.rate
      for (let i = 0; i < this.count; i++) {
        const voice = this.active[i]
        let mic = 0
        if (voice.kind === MIC) {
          const channels = inputs[this.slots[i]]
          mic = channels?.[0]?.[frame] ?? 0
          if (channels?.[1]) mic = 0.5 * (mic + channels[1][frame])
        }
        voice.tick(playing, loopBeat, this.loopBeats, mic, bpm)
        if (this.masking && playing && voice.audible) voice.octaveMeter?.tick(voice.left, voice.right)
        l += voice.left
        r += voice.right
        aw += voice.w
        ay += voice.y
        az += voice.z
        ax += voice.x
        wet += voice.wet
      }
      if (playing) {
        this.bpmStep += this.tempoSlew * (this.bpmTarget - this.bpmStep)
        this.beat = Math.min(this.finishBeat, this.beat + this.bpmStep)
      }
      if (sendL && sendR) sendL[frame] = sendR[frame] = this.convolutionMix > 0 ? wet : 0
      const fdn = 1 - this.convolutionMix
      if (fdn > 0) this.reverb.tick(wet)
      const wetL = fdn * this.reverb.left + this.convolutionMix * (returnL?.[frame] ?? 0)
      const wetR = fdn * this.reverb.right + this.convolutionMix * (returnR?.[frame] ?? 0)
      this.wet += this.fadeCoefficient * (this.targetWet - this.wet)
      this.masterGain += this.fadeCoefficient * (Number(playing || includeTail) - this.masterGain)
      l = (l + this.wet * wetL) * this.masterGain
      r = (r + this.wet * wetR) * this.masterGain
      this.outputGain += this.fadeCoefficient * (this.outputTarget - this.outputGain)
      if (encode) {
        const gain = this.masterGain * this.outputGain
        const diffuse = gain * this.wet
        const w = gain * aw + diffuse * DIFFUSE_W * (wetL + wetR)
        const y = gain * ay + diffuse * DIFFUSE_Y * (wetL - wetR)
        ambi[0][frame] = this.ambiTreble[0].tick(this.ambiBass[0].tick(w))
        ambi[1][frame] = this.ambiTreble[1].tick(this.ambiBass[1].tick(y))
        ambi[2][frame] = this.ambiTreble[2].tick(this.ambiBass[2].tick(gain * az))
        ambi[3][frame] = this.ambiTreble[3].tick(this.ambiBass[3].tick(gain * ax))
        continue
      }
      l = this.trebleL.tick(this.bassL.tick(l)) * this.outputGain
      r = this.trebleR.tick(this.bassR.tick(r)) * this.outputGain
      const peak = Math.max(Math.abs(l), Math.abs(r))
      if (peak >= this.held) {
        this.held = peak
        this.holdLeft = this.holdFrames
      } else if (--this.holdLeft <= 0) this.held = peak
      const needed = this.held > LIMIT_CEILING ? LIMIT_CEILING / this.held : 1
      this.limit += (needed < this.limit ? this.attack : this.release) * (needed - this.limit)
      const delayedL = this.lookL[this.lookIndex]
      const delayedR = this.lookR[this.lookIndex]
      this.lookL[this.lookIndex] = l
      this.lookR[this.lookIndex] = r
      this.lookIndex = (this.lookIndex + 1) % this.lookL.length
      // The smoothed gain lands within the lookahead; the clamp only catches the rare residue.
      l = Math.max(-LIMIT_CEILING, Math.min(LIMIT_CEILING, delayedL * this.limit))
      r = Math.max(-LIMIT_CEILING, Math.min(LIMIT_CEILING, delayedR * this.limit))
      left[frame] = l
      right[frame] = r
      this.loudness?.tick(l, r)
      this.truePeak?.tick(l, r)
    }
  }

  report(data: Float32Array, time: number, load: number) {
    data[0] = this.beat
    data[1] = time
    data[2] = this.loudness?.momentary ?? -120
    data[3] = this.loudness?.shortTerm ?? -120
    data[4] = load
    data[5] = this.epoch
    data[REPORT_ENDED] = Number(this.beat >= this.finishBeat)
    if (this.truePeak) {
      data[REPORT_TRUE_PEAK_L] = this.truePeak.left.peak
      data[REPORT_TRUE_PEAK_R] = this.truePeak.right.peak
      this.truePeak.left.peak = this.truePeak.right.peak = 0
    }
    data.fill(0, VOICE_MASK_OFFSET)
    for (let i = 0; i < this.voices.length; i++) {
      const voice = this.voices[i]
      data[VOICE_METER_OFFSET + i] = Math.sqrt(voice.power)
      data[VOICE_PEAK_OFFSET + i] = voice.peakLevel
      voice.peakLevel = 0
      if (this.masking && voice.audible && voice.octaveMeter) data.set(voice.octaveMeter.power, VOICE_MASK_OFFSET + i * MASK_BANDS)
    }
  }
}

export function emptyControl() {
  const data = new Float32Array(CONTROL_SIZE)
  data[Master.Bpm] = 110
  data[Master.Beats] = 32
  data[Master.Loop] = 1
  data[Master.Scale] = 1
  data[Master.Low] = 1
  data[Master.High] = 0.65
  for (let i = 0; i < MAX_EMITTERS; i++) data[Master.Size + i * VOICE_STRIDE + Voice.Kind] = INACTIVE
  return data
}
