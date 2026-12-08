import { materials, type MaterialId } from '../acoustics/materials'
import { binaural, clamp, headRelative, traceReflections, type Listener, type Room } from '../acoustics/raytracer'
import { bandDecay, type Project } from '../studio/project'
import { Biquad, smoothing } from './dsp'

export const CONVOLUTION_DELAY_FRAMES = 128

export interface RoomImpulseRequest {
  rate: number
  room: Room
  material: MaterialId
  listener: Listener
  decay: number[]
}

export interface RoomImpulse {
  left: Float32Array<ArrayBuffer>
  right: Float32Array<ArrayBuffer>
}

export function roomImpulseRequest(project: Project, rate: number): RoomImpulseRequest {
  return { rate, room: { ...project.room }, material: project.material, listener: { ...project.listener }, decay: bandDecay(project) }
}

const lateMix = (seconds: number) => clamp((seconds - 0.06) / 0.04, 0, 1)

/** Deterministic band-limited noise whose RMS envelope drops 60 dB over one RT60. */
export function fillDecayBand(samples: Float32Array, rate: number, rt60: number, band: number, seed: number) {
  const filters: Biquad[] = []
  const addCrossover = (kind: 'lowpass' | 'highpass', hz: number) => {
    for (let i = 0; i < 2; i++) {
      const filter = new Biquad()
      filter.tune(kind, rate, hz, Math.SQRT1_2)
      filters.push(filter)
    }
  }
  if (band > 0) addCrossover('highpass', band === 1 ? 250 : 4000)
  if (band < 2) addCrossover('lowpass', band === 0 ? 250 : 4000)
  const step = 10 ** (-3 / (rt60 * rate))
  let envelope = 1
  let energy = 0
  for (let i = -512; i < samples.length; i++) {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    let value = (seed >>> 0) / 0x80000000 - 1
    for (const filter of filters) value = filter.tick(value)
    if (i < 0) continue
    const sample = value * envelope
    samples[i] = sample
    energy += sample * sample
    envelope *= step
  }
  return energy
}

function addFractional(channel: Float32Array, position: number, sample: number) {
  const frame = Math.floor(position)
  if (frame >= channel.length) return
  const fraction = position - frame
  channel[frame] += (1 - fraction) * sample
  if (frame + 1 < channel.length) channel[frame + 1] += fraction * sample
}

export function generateRoomImpulse({ room, listener, material, decay, rate }: RoomImpulseRequest): RoomImpulse {
  const frames = Math.ceil(rate * Math.min(1.2 * Math.max(...decay), 6))
  const left = new Float32Array(frames)
  const right = new Float32Array(frames)
  const surface = materials[material]
  // One room response serves the whole wet bus. Each emitter already renders its own first-order
  // reflections from its true position, so the shared response starts at second order to avoid
  // doubling them from the wrong direction.
  const reference = { x: 0, y: room.height / 2, z: 0 }
  const paths = traceReflections(reference, listener, room, surface, 3).filter(path => path.walls.length >= 2)
  const air = new Biquad()
  const lowStep = smoothing(1 / (2 * Math.PI * 250), rate)
  const highStep = smoothing(1 / (2 * Math.PI * 4_000), rate)
  for (const path of paths) {
    const { azimuth, elevation } = headRelative(path.hits[path.hits.length - 1], listener)
    const { itd, leftShelfDb, rightShelfDb } = binaural(azimuth, elevation)
    const leftFrame = (path.delay + Math.max(0, itd)) * rate
    const rightFrame = (path.delay + Math.max(0, -itd)) * rate
    const lHigh = 10 ** (leftShelfDb / 20)
    const rHigh = 10 ** (rightShelfDb / 20)
    const lMid = Math.sqrt(lHigh)
    const rMid = Math.sqrt(rHigh)
    const [lowGain, midGain, highGain] = path.bandGains
    air.reset()
    air.tune('lowpass', rate, path.cutoff, Math.SQRT1_2)
    let low = 0
    let midBase = 0
    for (let i = 0; i < Math.round(rate * 0.008); i++) {
      const value = air.tick(Number(i === 0))
      low += lowStep * (value - low)
      midBase += highStep * (value - midBase)
      const bass = lowGain * low
      const mid = midGain * (midBase - low)
      const treble = highGain * (value - midBase)
      // Leave a small specular component when a large room's reflections arrive during the diffuse tail.
      const blend = 0.55 * Math.sqrt(1 - 0.96 * lateMix(path.delay + i / rate))
      addFractional(left, leftFrame + i, blend * (bass + lMid * mid + lHigh * treble))
      addFractional(right, rightFrame + i, blend * (bass + rMid * mid + rHigh * treble))
    }
  }
  const samples = new Float32Array(frames)
  const weights = [0.27, 0.50, 0.23]
  for (let ear = 0; ear < 2; ear++) {
    const channel = ear === 0 ? left : right
    for (let band = 0; band < weights.length; band++) {
      const energy = fillDecayBand(samples, rate, decay[band], band, 0x4838d92c ^ ((ear * 3 + band + 1) * 0x325ad))
      const gain = 0.44 * Math.sqrt(weights[band] * (1 - surface.absorption[band]) / energy)
      for (let frame = Math.floor(0.06 * rate); frame < frames; frame++) {
        channel[frame] += gain * Math.sqrt(lateMix(frame / rate)) * samples[frame]
      }
    }
    // Very long RT60s reach the six-second cap before silence; fade the last 40 ms to avoid chopping the tail.
    const fade = Math.min(frames, Math.round(0.04 * rate))
    for (let i = 0; i < fade; i++) channel[frames - fade + i] *= (fade - 1 - i) / fade
  }
  return { left, right }
}
