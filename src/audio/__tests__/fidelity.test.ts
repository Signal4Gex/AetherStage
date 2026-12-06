import { expect, it } from 'vitest'
import { createDemo, createEmitter, type Project } from '../../studio/project'
import { packScene } from '../parameters'
import { emptyControl, LIMIT_CEILING, SpatialMixer } from '../spatial-mixer'

const RATE = 48_000
const BLOCK = 128

function stemProject(material: Project['material'] = 'foam') {
  const project = createDemo()
  project.emitters = []
  project.material = material
  project.playing = true
  project.bars = 64
  const emitter = createEmitter(project, 'Song', { kind: 'stem', stem: { audio: { duration: 60 } as AudioBuffer, peaks: [], bpm: project.bpm } })
  emitter.center = { x: 0, y: 1.65, z: 1.1 - 1.5 }
  emitter.gain = 1
  project.emitters.push(emitter)
  return { project, emitter }
}

/** Renders `seconds` of a mono clip through the full mixer and returns the left and right outputs. */
function render(project: Project, pcm: Float32Array, seconds: number, side?: Float32Array) {
  const mixer = new SpatialMixer(RATE, false)
  mixer.install({ slot: project.emitters[0].slot, pcm, side, sampleRate: RATE, bpm: project.bpm })
  const data = emptyControl()
  const frames = Math.floor(seconds * RATE / BLOCK) * BLOCK
  const left = new Float32Array(frames)
  const right = new Float32Array(frames)
  for (let at = 0; at < frames; at += BLOCK) {
    mixer.configure(packScene(data, project, mixer.beat), 0, BLOCK)
    mixer.render([], left.subarray(at, at + BLOCK), right.subarray(at, at + BLOCK))
  }
  return { left, right }
}

function rms(x: Float32Array, from: number) {
  let sum = 0
  for (let i = from; i < x.length; i++) sum += x[i] * x[i]
  return Math.sqrt(sum / (x.length - from))
}

const db = (x: number) => 20 * Math.log10(x)

function tone(f: number, amplitude: number, seconds: number) {
  const pcm = new Float32Array(RATE * seconds)
  for (let i = 0; i < pcm.length; i++) pcm[i] = amplitude * Math.sin(2 * Math.PI * f * i / RATE)
  return pcm
}

/** Level of each frequency relative to 1 kHz, averaged over both ears after the first `skip` seconds. */
function response(project: Project, frequencies: number[], seconds: number, skip: number) {
  const level = (f: number) => {
    const { left, right } = render(project, tone(f, 0.25, seconds + 0.5), seconds)
    return db((rms(left, skip * RATE) + rms(right, skip * RATE)) / 2)
  }
  const reference = level(1000)
  return frequencies.map(f => level(f) - reference)
}

/** THD+N of a 1 kHz tone: residual after removing the best-fit fundamental. */
function distortion(x: Float32Array, from: number) {
  let s = 0
  let c = 0
  for (let i = from; i < x.length; i++) {
    s += x[i] * Math.sin(2 * Math.PI * 1000 * i / RATE)
    c += x[i] * Math.cos(2 * Math.PI * 1000 * i / RATE)
  }
  const n = x.length - from
  s *= 2 / n
  c *= 2 / n
  let residual = 0
  for (let i = from; i < x.length; i++) {
    residual += (x[i] - s * Math.sin(2 * Math.PI * 1000 * i / RATE) - c * Math.cos(2 * Math.PI * 1000 * i / RATE)) ** 2
  }
  return Math.sqrt(residual / n) / (Math.hypot(s, c) / Math.SQRT2)
}

it('keeps a still source flat to 18 kHz', () => {
  const { project } = stemProject()
  for (const level of response(project, [100, 5000, 10000, 15000, 18000], 1.5, 0.5)) expect(Math.abs(level)).toBeLessThan(1.5)
})

it('keeps the treble of a moving source within 4 dB at 15 kHz', () => {
  const { project, emitter } = stemProject('wood')
  emitter.path = 'orbit'
  emitter.radius = 2
  const [ten, fifteen] = response(project, [10000, 15000], 3.5, 1)
  expect(ten).toBeGreaterThan(-3.5)
  expect(fifteen).toBeGreaterThan(-4)
})

it('keeps a stereo upload wide: a hard-left part stays in the left ear', () => {
  const { project } = stemProject()
  const left = tone(1000, 0.25, 2)
  const mid = left.map(x => x / 2)
  const side = left.map(x => x / 2)
  const out = render(project, mid, 1.5, side)
  expect(db(rms(out.left, RATE / 2) / rms(out.right, RATE / 2))).toBeGreaterThan(12)
  const mono = render(project, mid, 1.5)
  expect(Math.abs(db(rms(mono.left, RATE / 2) / rms(mono.right, RATE / 2)))).toBeLessThan(1)
})

it('limits an overdriven source cleanly below -1 dBFS', () => {
  const { project, emitter } = stemProject()
  emitter.gain = 4
  emitter.center = { x: 0, y: 1.65, z: 1.1 - 0.6 }
  const { left, right } = render(project, tone(1000, 0.95, 2), 1.5)
  let peak = 0
  for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]))
  expect(peak).toBeLessThanOrEqual(LIMIT_CEILING + 1e-6)
  expect(peak).toBeGreaterThan(LIMIT_CEILING * 0.9)
  expect(distortion(left, RATE / 2)).toBeLessThan(0.01)
})

it('applies master output and bass/treble shelves', () => {
  const level = (f: number, master?: Project['master']) => {
    const { project } = stemProject()
    project.master = master
    const { left, right } = render(project, tone(f, 0.1, 2), 1.5)
    return db((rms(left, RATE / 2) + rms(right, RATE / 2)) / 2)
  }
  expect(level(1000, { output: 6, bass: 0, treble: 0 }) - level(1000)).toBeCloseTo(6, 1)
  expect(level(50, { output: 0, bass: 6, treble: 0 }) - level(50)).toBeGreaterThan(5)
  expect(Math.abs(level(1000, { output: 0, bass: 6, treble: 0 }) - level(1000))).toBeLessThan(0.6)
  expect(level(14000, { output: 0, bass: 0, treble: 6 }) - level(14000)).toBeGreaterThan(5)
})

it('limits loud bass without audible distortion', () => {
  const { project } = stemProject()
  project.master = { output: 12, bass: 3, treble: 0 }
  const f = 55
  const pcm = new Float32Array(RATE * 4)
  for (let i = 0; i < pcm.length; i++) pcm[i] = 0.95 * Math.sin(2 * Math.PI * f * i / RATE)
  const { left } = render(project, pcm, 3)
  let s = 0
  let c = 0
  const from = RATE
  for (let i = from; i < left.length; i++) {
    s += left[i] * Math.sin(2 * Math.PI * f * i / RATE)
    c += left[i] * Math.cos(2 * Math.PI * f * i / RATE)
  }
  const n = left.length - from
  s *= 2 / n
  c *= 2 / n
  let residual = 0
  let peak = 0
  for (let i = from; i < left.length; i++) {
    residual += (left[i] - s * Math.sin(2 * Math.PI * f * i / RATE) - c * Math.cos(2 * Math.PI * f * i / RATE)) ** 2
    peak = Math.max(peak, Math.abs(left[i]))
  }
  expect(peak).toBeLessThanOrEqual(LIMIT_CEILING + 1e-6)
  expect(Math.sqrt(residual / n) / (Math.hypot(s, c) / Math.SQRT2)).toBeLessThan(0.003)
})
