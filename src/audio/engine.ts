import { clamp, type Vec3 } from '../acoustics/raytracer'
import { MAX_EMITTERS, type Emitter, type Project, type Stem } from '../studio/project'
import { CONTROL_SIZE, CONVOLUTION_INPUT, packScene, REPORT_ENDED, REPORT_SIZE, REPORT_TRUE_PEAK_L, REPORT_TRUE_PEAK_R } from './parameters'
import { LiveConvolution } from './convolution'
import type { Clip } from './spatial-mixer'
import type { MipReply, MipRequest } from './mipmap.worker'
import { FloatRing } from './transport'
import { createProcessor, loadProcessor, type FromProcessor, type ToProcessor } from './wiring'

const emptyVelocity = { x: 0, y: 0, z: 0 }

function waveform(audio: AudioBuffer) {
  const samples = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i))
  let level = new Float32Array(Math.ceil(audio.length / 128))
  for (let i = 0; i < audio.length; i++) {
    let peak = 0
    for (const channel of samples) peak = Math.max(peak, Math.abs(channel[i]))
    const bucket = Math.floor(i / 128)
    level[bucket] = Math.max(level[bucket], peak)
  }
  const levels = [level]
  while (level.length > 1) {
    const next = new Float32Array(Math.ceil(level.length / 2))
    for (let i = 0; i < next.length; i++) next[i] = Math.max(level[i * 2], level[i * 2 + 1] ?? 0)
    levels.push(next)
    level = next
  }
  return levels
}

/** Splits a song into mid (placed in the room) and, for stereo files, side (kept as width). */
export function midSide(audio: AudioBuffer): { pcm: Float32Array; side?: Float32Array } {
  const clean = (x: number) => Number.isFinite(x) ? x : 0
  const pcm = new Float32Array(audio.length)
  if (audio.numberOfChannels === 2) {
    const left = audio.getChannelData(0)
    const right = audio.getChannelData(1)
    const side = new Float32Array(audio.length)
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = 0.5 * (clean(left[i]) + clean(right[i]))
      side[i] = 0.5 * (clean(left[i]) - clean(right[i]))
    }
    return { pcm, side }
  }
  const weight = 1 / audio.numberOfChannels
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const samples = audio.getChannelData(channel)
    for (let i = 0; i < pcm.length; i++) pcm[i] += weight * clean(samples[i])
  }
  return { pcm }
}

/** Builds a fresh clip (its buffers get transferred to the audio thread, so the stem's own copies are cloned). */
export function toClip(slot: number, stem: Stem): Clip {
  const { pcm, side } = midSide(stem.audio)
  const copy = (levels?: Float32Array[]) => levels?.map(level => level.slice())
  return { slot, pcm, side, sampleRate: stem.audio.sampleRate, bpm: stem.bpm, mips: copy(stem.mips?.mid), sideMips: copy(stem.mips?.side) }
}

/** Builds a song's varispeed mipmaps in a worker (about a second of filtering per stereo 5-minute song). */
function buildMips(audio: AudioBuffer): Promise<Stem['mips']> {
  return new Promise(resolve => {
    let worker: Worker
    try {
      worker = new Worker(new URL('./mipmap.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      resolve(undefined)
      return
    }
    const done = (mips: Stem['mips']) => { worker.terminate(); resolve(mips) }
    worker.onmessage = ({ data }: MessageEvent<MipReply>) => done(data)
    // Without mipmaps the song still plays; it only loses aliasing protection above 1.3x speed.
    worker.onerror = () => done(undefined)
    const { pcm, side } = midSide(audio)
    const request: MipRequest = { mid: pcm, side }
    worker.postMessage(request, side ? [pcm.buffer, side.buffer] : [pcm.buffer])
  })
}

/** Every buffer a clip owns, for zero-copy transfer to the audio thread. */
export function clipBuffers(clip: Clip): Transferable[] {
  return [clip.pcm, clip.side, ...clip.mips ?? [], ...clip.sideMips ?? []].flatMap(x => x ? [x.buffer as ArrayBuffer] : [])
}

/** Extensions offered for upload; decodeAudioData decides (builds without AAC reject M4A/AAC with a toast). */
export const AUDIO_FILE = /\.(wav|wave|mp3|m4a|aac|mp4|ogg|oga|opus|webm|flac)$/i
export const AUDIO_ACCEPT = '.wav,.wave,.mp3,.m4a,.aac,.mp4,.ogg,.oga,.opus,.webm,.flac'

export class AudioEngine {
  private context?: AudioContext
  private processor?: AudioWorkletNode
  private convolution?: LiveConvolution
  private readonly sceneOptions = { masking: false, convolution: false }
  private initializing?: Promise<void>
  private controlRing?: FloatRing
  private reportRing?: FloatRing
  private controlBuffers: Float32Array<ArrayBuffer>[] = []
  private readonly clips = new Map<number, Stem>()
  private readonly mics = new Map<number, MediaStreamAudioSourceNode>()
  private readonly control = new Float32Array(CONTROL_SIZE)
  private readonly reports = new Float32Array(REPORT_SIZE)
  private previousPosition?: Vec3
  private previousTime = 0
  private velocity: Vec3 = { ...emptyVelocity }
  private estimate?: Float32Array
  private benchmark?: Worker
  private lastSent = -Infinity
  private decodeContext?: OfflineAudioContext
  private disposed = false
  left?: AnalyserNode
  right?: AnalyserNode

  constructor(private readonly onError: (error: string) => void = () => {}) {
    this.reports[2] = this.reports[3] = -120
    this.reports[4] = this.reports[5] = -1
  }

  get sampleRate() { return this.context?.sampleRate ?? 48_000 }
  get ready() { return this.processor !== undefined }
  get transportMode() { return this.controlRing ? 'Shared memory' : 'Message port' }
  get masking() { return this.sceneOptions.masking }
  set masking(enabled: boolean) { this.sceneOptions.masking = enabled }

  async unlock(project: Project) {
    if (this.disposed) throw new Error('This audio engine is closed.')
    if (!this.context || this.context.state === 'closed') {
      this.context = new AudioContext({ latencyHint: 'interactive', sampleRate: 48_000 })
    }
    const context = this.context
    const resume = context.state === 'running' ? Promise.resolve() : context.resume()
    if (!this.processor && !this.initializing) {
      this.initializing = this.initialize(context, project).finally(() => { this.initializing = undefined })
    }
    await Promise.all([resume, this.initializing])
  }

  private async initialize(context: AudioContext, project: Project) {
    await loadProcessor(context)
    if (this.disposed) return
    if (globalThis.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined') {
      this.controlRing = new FloatRing(CONTROL_SIZE)
      this.reportRing = new FloatRing(REPORT_SIZE)
    } else {
      this.controlBuffers = Array.from({ length: 3 }, () => new Float32Array(CONTROL_SIZE))
    }
    this.sceneOptions.convolution = false
    const processor = createProcessor(context, {
      initial: packScene(this.control, project, project.startBeat, undefined, this.sceneOptions),
      controls: this.controlRing?.buffer,
      reports: this.reportRing?.buffer,
    })
    this.processor = processor
    this.convolution = new LiveConvolution(context, processor, CONVOLUTION_INPUT, this.onError)
    processor.port.onmessage = ({ data }: MessageEvent<FromProcessor>) => {
      if (data.type === 'control-buffer') this.controlBuffers.push(data.data)
      else {
        this.reports.set(data.data)
        this.post({ type: 'report-buffer', data: data.data }, [data.data.buffer])
      }
    }
    processor.onprocessorerror = () => {
      this.onError('The audio worklet stopped unexpectedly. Press Play to restart the engine.')
      this.convolution?.dispose()
      this.convolution = undefined
      this.processor?.disconnect()
      this.processor?.port.close()
      this.processor = undefined
      this.reports[5] = -1
      for (const mic of this.mics.values()) mic.disconnect()
      project.playing = false
      project.epoch++
    }
    for (const [slot, stem] of this.clips) this.sendClip(slot, stem)
    for (const [slot, mic] of this.mics) mic.connect(processor, 0, slot)
    const splitter = context.createChannelSplitter(2)
    this.left = context.createAnalyser()
    this.right = context.createAnalyser()
    this.left.fftSize = this.right.fftSize = 2048
    processor.connect(splitter)
    splitter.connect(this.left, 0)
    splitter.connect(this.right, 1)
    processor.connect(context.destination)

    if (!this.estimate && !this.benchmark) {
      try {
        const worker = new Worker(new URL('./load.worker.ts', import.meta.url), { type: 'module' })
        this.benchmark = worker
        const close = () => { worker.terminate(); this.benchmark = undefined }
        worker.onmessage = ({ data }: MessageEvent<Float32Array>) => { this.estimate = data; close() }
        worker.onerror = close
        worker.postMessage(context.sampleRate)
      } catch {
        // A browser with no Worker support can still run and meter the audio graph.
      }
    }
  }

  private post(data: ToProcessor, transfer: Transferable[] = []) {
    this.processor?.port.postMessage(data, transfer)
  }

  private sendClip(slot: number, stem: Stem) {
    if (!this.processor) return
    const clip = toClip(slot, stem)
    this.post({ type: 'clip', clip }, clipBuffers(clip))
  }

  /** Decodes a song; the caller stamps the project tempo onto it as the song's own BPM. */
  async decode(file: File): Promise<Omit<Stem, 'bpm'>> {
    if (!AUDIO_FILE.test(file.name)) throw new Error('Choose a WAV, MP3, M4A, AAC, OGG, OPUS, WEBM or FLAC file.')
    // Decode at the studio rate (2 channels so stereo files keep both sides) so playback never resamples on the fly.
    this.decodeContext ??= new OfflineAudioContext(2, 1, 48_000)
    let audio: AudioBuffer
    try {
      audio = await this.decodeContext.decodeAudioData(await file.arrayBuffer())
    } catch {
      throw new Error(`This browser could not decode “${file.name}”.`)
    }
    return { audio, peaks: waveform(audio), mips: await buildMips(audio) }
  }

  installStem(slot: number, stem: Stem) {
    this.clips.set(slot, stem)
    this.sendClip(slot, stem)
  }

  async attachMicrophone(emitter: Emitter, project: Project) {
    const { slot } = emitter
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access requires localhost or HTTPS.')
    await this.unlock(project)
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1 },
    })
    const context = this.context
    if (this.disposed || !context || !this.processor || !project.emitters.includes(emitter)) {
      for (const track of stream.getTracks()) track.stop()
      throw new Error('The microphone track is no longer available.')
    }
    try {
      const source = context.createMediaStreamSource(stream)
      source.connect(this.processor, 0, slot)
      this.mics.set(slot, source)
      for (const track of stream.getAudioTracks()) {
        track.onended = () => {
          if (!project.emitters.includes(emitter)) return
          emitter.mute = true
          this.onError('The microphone disconnected and its emitter was muted.')
        }
      }
    } catch (error) {
      for (const track of stream.getTracks()) track.stop()
      throw error
    }
  }

  remove(slot: number) {
    const mic = this.mics.get(slot)
    if (mic) {
      mic.disconnect()
      for (const track of mic.mediaStream.getTracks()) track.stop()
      this.mics.delete(slot)
    }
    this.clips.delete(slot)
    this.post({ type: 'clear', slot })
  }

  read(project: Project) {
    this.reportRing?.latest(this.reports)
    const synced = this.reports[5] === project.epoch
    const beat = synced ? this.reports[0] : project.startBeat
    const ended = synced && this.reports[REPORT_ENDED] === 1
    const predicted = project.playing && synced && !ended
      ? beat + clamp((this.context?.currentTime ?? 0) - this.reports[1], 0, 0.065) * project.bpm / 60 : beat
    const solo = project.emitters.some(emitter => emitter.solo)
    const voices = project.emitters.filter(emitter => !emitter.mute && (!solo || emitter.solo)).length
    const measured = Number.isFinite(this.reports[4]) && this.reports[4] >= 0 && synced
    const benchmark = this.estimate?.[voices + (this.masking ? MAX_EMITTERS + 1 : 0)] ?? NaN
    const estimate = Number.isFinite(benchmark) ? benchmark : 1 + 1.7 * voices
    const load = project.playing ? clamp(measured ? this.reports[4] : estimate, 0, 100) : 0
    return {
      beat: predicted,
      ended,
      momentary: project.playing ? this.reports[2] : -120,
      shortTerm: project.playing ? this.reports[3] : -120,
      load,
      truePeakL: synced && project.playing ? this.reports[REPORT_TRUE_PEAK_L] : 0,
      truePeakR: synced && project.playing ? this.reports[REPORT_TRUE_PEAK_R] : 0,
      estimated: !measured,
      levels: this.reports,
    }
  }

  update(project: Project, beat: number, now: number, force = false) {
    if (!this.processor || (!force && now - this.lastSent < 1000 / 45)) return
    const point = project.listener
    if (this.previousPosition && now > this.previousTime) {
      const dt = (now - this.previousTime) / 1000
      const s = 1 - Math.exp(-dt / 0.05)
      this.velocity.x += s * (clamp((point.x - this.previousPosition.x) / dt, -100, 100) - this.velocity.x)
      this.velocity.y += s * (clamp((point.y - this.previousPosition.y) / dt, -100, 100) - this.velocity.y)
      this.velocity.z += s * (clamp((point.z - this.previousPosition.z) / dt, -100, 100) - this.velocity.z)
    }
    this.previousPosition = { ...point }
    this.previousTime = now
    this.lastSent = now
    this.sceneOptions.convolution = this.convolution?.update(project) ?? false
    packScene(this.control, project, beat, this.velocity, this.sceneOptions)
    if (this.controlRing) this.controlRing.push(this.control)
    else {
      const packet = this.controlBuffers.pop()
      if (packet) {
        packet.set(this.control)
        this.post({ type: 'control', data: packet }, [packet.buffer])
      }
    }
  }

  async dispose() {
    this.disposed = true
    for (const slot of this.mics.keys()) this.remove(slot)
    this.clips.clear()
    this.benchmark?.terminate()
    this.convolution?.dispose()
    this.convolution = undefined
    this.processor?.port.close()
    this.processor?.disconnect()
    if (this.context && this.context.state !== 'closed') await this.context.close()
  }
}

export { MAX_EMITTERS }
