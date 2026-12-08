import { materials } from '../acoustics/materials'
import { airCutoff, binaural, clamp, distanceGain, dopplerRatio, headRelative, SPEED_OF_SOUND, traceReflections, type Vec3 } from '../acoustics/raytracer'
import { decayProfile, emitterMotion, MAX_EMITTERS, type Project } from '../studio/project'
import { instrumentIds } from './synthesizers'
import { MASK_BANDS } from './masking'

export enum Master { Playing, Epoch, Bpm, Beats, Scale, Low, High, Wet, StartBeat, Loop, ToneLevel, ToneLeft, ToneRight, Output, Bass, Treble, Masking, Convolution, Size }
export enum Voice { Kind, Gain, Ratio, Delay, Air, Itd, ShelfL, ShelfR, Notch, NotchDb, Peak, Doppler, Azimuth, Elevation, Size }
export enum Tap { Delay, GainL, GainR, Air, Low, High, Azimuth, Elevation, Size }
export const TAP_COUNT = 6
export const VOICE_STRIDE = Voice.Size + TAP_COUNT * Tap.Size
export const CONTROL_SIZE = Master.Size + MAX_EMITTERS * VOICE_STRIDE
export const VOICE_METER_OFFSET = 6
export const VOICE_PEAK_OFFSET = VOICE_METER_OFFSET + MAX_EMITTERS
export const REPORT_ENDED = VOICE_PEAK_OFFSET + MAX_EMITTERS
export const REPORT_TRUE_PEAK_L = REPORT_ENDED + 1
export const REPORT_TRUE_PEAK_R = REPORT_TRUE_PEAK_L + 1
export const VOICE_MASK_OFFSET = REPORT_TRUE_PEAK_R + 1
export const REPORT_SIZE = VOICE_MASK_OFFSET + MAX_EMITTERS * MASK_BANDS
export const STEM = 4
export const MIC = 5
export const INACTIVE = -1
export const CONVOLUTION_INPUT = MAX_EMITTERS
export const CONVOLUTION_MODE_FADE = 0.08
const stationary = { x: 0, y: 0, z: 0 }

interface SceneOptions { offline?: boolean; masking?: boolean; convolution?: boolean }

export function packScene(
  target: Float32Array, project: Project, motionBeat: number, listenerVelocity: Vec3 = stationary, options?: SceneOptions,
) {
  const profile = decayProfile(project)
  target[Master.Playing] = Number(project.playing)
  target[Master.Epoch] = project.epoch
  target[Master.Bpm] = project.bpm
  const tone = project.tone
  const difference = tone?.difference ?? 0
  const left = Math.min(tone?.carrier ?? 200, 20000 - difference)
  target[Master.ToneLeft] = left
  target[Master.ToneRight] = left + difference
  target[Master.ToneLevel] = tone?.enabled ? tone.level : 0
  const master = project.master
  target[Master.Output] = master?.output ?? 0
  target[Master.Bass] = master?.bass ?? 0
  target[Master.Treble] = master?.treble ?? 0
  target[Master.Beats] = project.bars * 4
  target[Master.Scale] = profile.scale
  target[Master.Low] = profile.low
  target[Master.High] = profile.high
  target[Master.Wet] = profile.wet
  target[Master.StartBeat] = project.startBeat
  const offline = options?.offline === true
  target[Master.Loop] = Number(offline || project.loop)
  target[Master.Masking] = Number(options?.masking === true)
  target[Master.Convolution] = Number(options?.convolution ?? project.reverb === 'conv')

  for (let slot = 0; slot < MAX_EMITTERS; slot++) target[Master.Size + slot * VOICE_STRIDE + Voice.Kind] = INACTIVE
  const material = materials[project.material]
  const solo = project.emitters.some(emitter => emitter.solo && !(offline && emitter.source.kind === 'mic'))
  for (const emitter of project.emitters) {
    if (offline && emitter.source.kind === 'mic') continue
    const offset = Master.Size + emitter.slot * VOICE_STRIDE
    const motion = emitterMotion(emitter, project, motionBeat)
    const { azimuth, elevation, distance } = headRelative(motion.position, project.listener)
    const cues = binaural(azimuth, elevation)
    target[offset + Voice.Kind] = emitter.source.kind === 'synth' ? instrumentIds.indexOf(emitter.source.instrument)
      : emitter.source.kind === 'stem' ? STEM : MIC
    target[offset + Voice.Gain] = (emitter.mute || (solo && !emitter.solo) ? 0 : emitter.gain)
    const intensity = emitter.doppler ?? 1
    const ratio = project.playing ? dopplerRatio(motion.position, project.listener, motion.velocity, listenerVelocity) : 1
    target[offset + Voice.Ratio] = clamp(1 + intensity * (ratio - 1), 0.5, 2)
    target[offset + Voice.Doppler] = intensity
    target[offset + Voice.Delay] = distance / SPEED_OF_SOUND
    target[offset + Voice.Air] = airCutoff(distance)
    target[offset + Voice.Itd] = cues.itd
    target[offset + Voice.ShelfL] = cues.leftShelfDb
    target[offset + Voice.ShelfR] = cues.rightShelfDb
    target[offset + Voice.Notch] = cues.notchHz
    target[offset + Voice.NotchDb] = cues.notchDb
    target[offset + Voice.Peak] = cues.peakHz
    // Head-relative direction (right-positive azimuth) for the AmbiX render, which skips the binaural cues.
    target[offset + Voice.Azimuth] = azimuth
    target[offset + Voice.Elevation] = elevation
    const send = Math.sqrt(emitter.reflect ?? 1)
    const paths = traceReflections(motion.position, project.listener, project.room, material)
    for (let tap = 0; tap < TAP_COUNT; tap++) {
      const index = offset + Voice.Size + tap * Tap.Size
      const reflection = paths[tap]
      target.fill(0, index, index + Tap.Size)
      if (!reflection) continue
      const arrival = headRelative(reflection.hits[0], project.listener)
      const lateral = Math.sin(arrival.azimuth) * Math.cos(arrival.elevation)
      const band = reflection.bandGains
      target[index + Tap.Delay] = reflection.delay
      // Keep reflection pressure in the same reference as direct sound, then distribute to the ears.
      target[index + Tap.GainL] = 0.39 * reflection.gain * send * Math.sqrt(1 - 0.62 * lateral)
      target[index + Tap.GainR] = 0.39 * reflection.gain * send * Math.sqrt(1 + 0.62 * lateral)
      target[index + Tap.Air] = reflection.cutoff
      target[index + Tap.Low] = band[0] / Math.max(1e-6, reflection.gain) - 1
      target[index + Tap.High] = band[2] / Math.max(1e-6, reflection.gain) - 1
      target[index + Tap.Azimuth] = arrival.azimuth
      target[index + Tap.Elevation] = arrival.elevation
    }
    target[offset + Voice.Gain] *= 0.72
  }
  return target
}

export { distanceGain }
