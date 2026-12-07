import { StereoTruePeak } from '../true-peak'
import { describe, expect, it } from 'vitest'
import { createDemo } from '../../studio/project'
import { DelayLine } from '../dsp'
import { encodeWav24 } from '../exporter'
import { FdnReverb, hadamard8 } from '../fdn-reverb'
import { Loudness } from '../loudness'
import { Master, packScene, Tap, Voice } from '../parameters'
import { emptyControl, SpatialMixer } from '../spatial-mixer'
import { FloatRing } from '../transport'

describe('RIFF PCM 24-bit stereo', () => {
  it('writes canonical sizes, channel format and little-endian interleaved samples', () => {
    const wav = encodeWav24(Float32Array.of(-2, 0.5, NaN), Float32Array.of(2, -0.5, 0))
    const view = new DataView(wav.buffer)
    const fourCc = (offset: number) => String.fromCharCode(...wav.slice(offset, offset + 4))
    expect(wav.length).toBe(62)
    expect(fourCc(0)).toBe('RIFF')
    expect(fourCc(8)).toBe('WAVE')
    expect(fourCc(12)).toBe('fmt ')
    expect(fourCc(36)).toBe('data')
    expect(view.getUint32(4, true)).toBe(54)
    expect(view.getUint32(16, true)).toBe(16)
    expect(view.getUint16(20, true)).toBe(1)
    expect(view.getUint16(22, true)).toBe(2)
    expect(view.getUint32(24, true)).toBe(48_000)
    expect(view.getUint32(28, true)).toBe(288_000)
    expect(view.getUint16(32, true)).toBe(6)
    expect(view.getUint16(34, true)).toBe(24)
    expect(view.getUint32(40, true)).toBe(18)
    expect(Array.from(wav.slice(44))).toEqual([
      0, 0, 128, 255, 255, 127,
      0, 0, 64, 0, 0, 192,
      0, 0, 0, 0, 0, 0,
    ])
    expect(() => encodeWav24(new Float32Array(1), new Float32Array(0))).toThrow(RangeError)
  })
})

describe('feedback and interpolation', () => {
  it('has eight orthonormal Hadamard columns', () => {
    const columns = Array.from({ length: 8 }, (_, i) => {
      const column = new Float64Array(8)
      column[i] = 1
      hadamard8(column)
      return column
    })
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) {
        const dot = columns[i].reduce((sum, sample, k) => sum + sample * columns[j][k], 0)
        expect(dot).toBeCloseTo(Number(i === j), 14)
      }
    }
  })

  it('decays after an impulse even while switching between room volumes', () => {
    const rate = 48_000
    const tank = new FdnReverb(rate)
    const energy = new Float64Array(6)
    let peak = 0
    for (let frame = 0; frame < 6 * rate; frame++) {
      if (frame % 128 === 0) tank.configure(frame < rate / 2 ? 2.6 : 0.65, 1.3, 0.6)
      tank.tick(frame === 0 ? 1 : 0)
      peak = Math.max(peak, Math.abs(tank.left), Math.abs(tank.right))
      energy[Math.floor(frame / rate)] += tank.left ** 2 + tank.right ** 2
    }
    expect(Number.isFinite(peak)).toBe(true)
    expect(peak).toBeGreaterThan(0.05)
    expect(peak).toBeLessThanOrEqual(1)
    expect(energy[0]).toBeGreaterThan(energy[1])
    expect(energy[5]).toBeLessThan(1e-9)
  })

  it('interpolates exactly across the ring cursor and clears history without reallocating', () => {
    const line = new DelayLine(5)
    expect(line.read(0)).toBe(0)
    for (let i = 1; i <= 20; i++) line.write(i * 2)
    expect(line.read(0)).toBe(40)
    expect(line.read(1.25)).toBe(37.5)
    expect(line.read(4.5)).toBe(31)
    line.reset()
    expect(line.read(0)).toBe(0)
    line.write(2)
    expect(line.read(0.25)).toBe(1.5)
  })
})

it('measures standard windows against a steady stereo reference tone', () => {
  const meter = new Loudness(48_000)
  for (let i = 0; i < 144_000; i++) {
    const mono = 0.1 * Math.sin(2 * Math.PI * i / 48)
    meter.tick(mono, mono)
  }
  expect(meter.momentary).toBeCloseTo(-20, 1)
  expect(meter.shortTerm).toBeCloseTo(-20, 1)
  for (let i = 0; i < 24_000; i++) meter.tick(0, 0)
  expect(meter.momentary).toBeLessThan(-70)
  expect(meter.shortTerm).toBeGreaterThan(-22)
})

it('shares complete snapshots and retries after ring backpressure', () => {
  const writer = new FloatRing(2)
  const reader = new FloatRing(2, writer.buffer)
  const value = new Float32Array(2)
  for (let i = 0; i < 7; i++) expect(writer.push(Float32Array.of(i, -i))).toBe(true)
  expect(writer.push(Float32Array.of(7, -7))).toBe(false)
  expect(reader.latest(value)).toBe(true)
  expect(Array.from(value)).toEqual([6, -6])
  expect(reader.latest(value)).toBe(false)
  expect(writer.push(Float32Array.of(7, -7))).toBe(true)
  expect(reader.latest(value)).toBe(true)
  expect(Array.from(value)).toEqual([7, -7])
})

it('renders audible stereo choreography, pauses the beat and resets the DSP state on seek', () => {
  const project = createDemo()
  project.playing = true
  const mixer = new SpatialMixer(48_000, true)
  const left = new Float32Array(128)
  const right = new Float32Array(128)
  const data = emptyControl()
  let energy = 0
  let difference = 0
  for (let block = 0; block < 100; block++) {
    mixer.configure(packScene(data, project, mixer.beat), 0, left.length)
    mixer.render([], left, right)
    for (let i = 0; i < left.length; i++) {
      energy += left[i] ** 2 + right[i] ** 2
      difference += (left[i] - right[i]) ** 2
    }
  }
  expect(mixer.beat).toBeCloseTo(12_800 * 110 / (48_000 * 60), 10)
  expect(energy).toBeGreaterThan(1)
  expect(difference).toBeGreaterThan(0.05)
  project.playing = false
  project.epoch++
  project.startBeat = 12
  mixer.configure(packScene(data, project, 12), 0, left.length)
  mixer.render([], left, right)
  expect(mixer.beat).toBe(12)
  expect(left.every(sample => sample === 0)).toBe(true)
})

it('captures an intersample true peak and maintains independent stereo reports', () => {
  const peak = new StereoTruePeak()
  for (let i = 0; i < 256; i++) peak.tick(Math.sin(i * Math.PI / 2 + Math.PI / 4), 0)
  expect(peak.left.peak).toBeGreaterThan(0.97)
  expect(peak.left.peak).toBeLessThan(1.08)
  expect(peak.right.peak).toBe(0)
  peak.reset()
  expect(peak.left.peak).toBe(0)
})

it('stops at the end of a one-shot without wrapping while offline automation keeps its own boundary', () => {
  const project = createDemo()
  project.loop = false
  project.playing = true
  project.startBeat = 31.999
  const mixer = new SpatialMixer(48_000, false)
  const data = emptyControl()
  const left = new Float32Array(128)
  const right = new Float32Array(128)
  mixer.configure(packScene(data, project, project.startBeat), 0, left.length)
  mixer.render([], left, right)
  expect(mixer.beat).toBe(32)
  mixer.configure(data, 0, left.length)
  mixer.render([], left, right)
  expect(mixer.beat).toBe(32)
  project.epoch++
  mixer.configure(packScene(data, project, project.startBeat, undefined, { offline: true }), 0, left.length)
  mixer.render([], left, right)
  expect(mixer.beat).toBeGreaterThan(32)
})

it('scales the early reflection send without changing direct gain or late decay', () => {
  const project = createDemo()
  project.playing = true
  const emitter = project.emitters[0]
  const data = emptyControl()
  const velocity = { x: 0, y: 0, z: -50 }
  packScene(data, project, 0, velocity)
  const direct = data[Master.Size + Voice.Gain]
  const late = data[Master.Wet]
  const firstTap = Master.Size + Voice.Size + Tap.GainL
  const naturalReflection = data[firstTap]
  expect(naturalReflection).toBeGreaterThan(0)
  expect(data[Master.Size + Voice.Ratio]).not.toBe(1)
  emitter.doppler = 0
  emitter.reflect = 0.25
  packScene(data, project, 0, velocity)
  expect(data[Master.Size + Voice.Ratio]).toBe(1)
  expect(data[firstTap]).toBeCloseTo(naturalReflection * 0.5, 7)
  expect(data[Master.Size + Voice.Gain]).toBe(direct)
  expect(data[Master.Wet]).toBe(late)
})

it.each([0, 2, 6, 10, 18, 40])('renders a %i Hz interaural difference', difference => {
  const project = createDemo()
  project.emitters = []
  project.playing = true
  project.tone = { enabled: true, carrier: 200, difference, level: 0.05 }
  const mixer = new SpatialMixer(48000, false)
  const left = new Float32Array(48000), right = new Float32Array(48000)
  mixer.configure(packScene(emptyControl(), project, 0), 0, 128)
  mixer.render([], left, right)
  function cycles(samples: Float32Array) {
    let count = 0
    for (let i = 1; i < samples.length; i++) if (samples[i - 1] <= 0 && samples[i] > 0) count++
    return count
  }
  expect(cycles(left)).toBe(200)
  expect(cycles(right)).toBe(200 + difference)
})
