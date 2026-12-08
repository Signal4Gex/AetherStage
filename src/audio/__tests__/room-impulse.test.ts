import { describe, expect, it } from 'vitest'
import { materials, type MaterialId } from '../../acoustics/materials'
import { binaural, headRelative, traceReflections } from '../../acoustics/raytracer'
import { createDemo } from '../../studio/project'
import { fillDecayBand, generateRoomImpulse, roomImpulseRequest, CONVOLUTION_DELAY_FRAMES } from '../room-impulse'
import { emptyControl, LIMIT_CEILING, SpatialMixer } from '../spatial-mixer'
import { Master, packScene } from '../parameters'

const rate = 48_000

describe('generated convolution response', () => {
  it('places the first higher-order reflection at the image-source distance and ear delays', () => {
    const project = createDemo()
    project.listener.x = 6
    project.listener.y = 2
    const { room, listener, material } = project
    const all = traceReflections({ x: 0, y: room.height / 2, z: 0 }, listener, room, materials[material], 3)
    // Emitters render their own first-order taps, so the shared response must not repeat them.
    const paths = all.filter(path => path.walls.length >= 2)
    expect(paths.length).toBeLessThan(all.length)
    const first = paths.reduce((found, path) => path.distance < found.distance ? path : found)
    const direction = headRelative(first.hits[first.hits.length - 1], listener)
    const { itd } = binaural(direction.azimuth, direction.elevation)
    const { left, right } = generateRoomImpulse(roomImpulseRequest(project, rate))
    const firstL = left.findIndex(value => value !== 0)
    const firstR = right.findIndex(value => value !== 0)
    expect(firstL).toBe(Math.floor((first.delay + Math.max(0, itd)) * rate))
    expect(firstR).toBe(Math.floor((first.delay + Math.max(0, -itd)) * rate))
    expect(firstL).not.toBe(firstR)
    expect(Math.min(firstL, firstR)).toBeGreaterThan(CONVOLUTION_DELAY_FRAMES)
  })

  it('follows each measured RT60 to within 2 dB over equal noise windows', () => {
    const request = roomImpulseRequest(createDemo(), rate)
    for (const [band, rt60] of request.decay.entries()) {
      const window = Math.round(rate * 0.14)
      const shift = Math.round(rate * rt60)
      const samples = new Float32Array(shift + window)
      fillDecayBand(samples, rate, rt60, band, 0x12345678)
      let first = 0
      let last = 0
      for (let i = 0; i < window; i++) {
        first += samples[i] ** 2
        last += samples[i + shift] ** 2
      }
      expect(Math.abs(10 * Math.log10(last / first) + 60)).toBeLessThan(2)
    }
  })

  it.each(Object.keys(materials) as MaterialId[])('keeps the %s response finite with a bounded tail', material => {
    const project = createDemo()
    project.material = material
    const request = roomImpulseRequest(project, rate)
    const { left, right } = generateRoomImpulse(request)
    const expected = Math.ceil(rate * Math.min(1.2 * Math.max(...request.decay), 6))
    for (const channel of [left, right]) {
      expect(channel.length).toBe(expected)
      expect(channel[channel.length - 1]).toBeCloseTo(0)
      let energy = 0
      for (const sample of channel) energy += sample * sample
      expect(energy).toBeGreaterThan(0)
      expect(energy).toBeLessThan(1)
    }
  })

  it('mixes a stereo return through the master limiter and suppresses the FDN wet signal', () => {
    const project = createDemo()
    project.reverb = 'conv'
    project.playing = true
    project.emitters = []
    const mixer = new SpatialMixer(rate, false)
    const control = packScene(emptyControl(), project, 0)
    expect(control[Master.Convolution]).toBe(1)
    const left = new Float32Array(128)
    const right = new Float32Array(128)
    const send = [new Float32Array(128), new Float32Array(128)]
    const wet = [new Float32Array(128).fill(40), new Float32Array(128).fill(-20)]
    for (let block = 0; block < 60; block++) {
      mixer.configure(control, 0, 128)
      mixer.render([], left, right, 128, false, send, wet)
    }
    expect(left[127]).toBeCloseTo(LIMIT_CEILING, 4)
    expect(right[127]).toBeCloseTo(-LIMIT_CEILING / 2, 4)
    expect(send[0][127]).toBe(0)
    for (let block = 0; block < 3; block++) mixer.render([], left, right, 128, false, send)
    expect(left[127]).toBe(0)
    expect(right[127]).toBe(0)
  })
})
