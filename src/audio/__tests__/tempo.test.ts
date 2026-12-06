import { expect, it } from 'vitest'
import { arrangementBars, barsForStems, createDemo, createEmitter, MAX_BARS, type Project } from '../../studio/project'
import { packScene } from '../parameters'
import { mipmaps } from '../dsp'
import { emptyControl, SpatialMixer } from '../spatial-mixer'

const RATE = 48_000
const BLOCK = 128

function run(mixer: SpatialMixer, project: Project, blocks: number) {
  const data = emptyControl()
  const left = new Float32Array(BLOCK)
  const right = new Float32Array(BLOCK)
  for (let i = 0; i < blocks; i++) {
    mixer.configure(packScene(data, project, mixer.beat), 0, BLOCK)
    mixer.render([], left, right)
  }
}

const song = (duration: number, bpm: number) => ({ audio: { duration } as AudioBuffer, peaks: [], bpm })

it('glides to a new tempo without jumping the beat', () => {
  const project = createDemo()
  project.playing = true
  const mixer = new SpatialMixer(RATE, false)
  run(mixer, project, 1000)
  const before = mixer.beat
  expect(before).toBeCloseTo(1000 * BLOCK * 110 / (60 * RATE), 6)
  project.bpm = 165
  run(mixer, project, 1)
  // One block later the beat has advanced by at most the new tempo's step: no jump.
  const step = mixer.beat - before
  expect(step).toBeGreaterThan(BLOCK * 110 / (60 * RATE) * 0.99)
  expect(step).toBeLessThan(BLOCK * 165 / (60 * RATE))
  run(mixer, project, 200)
  const settled = mixer.beat
  run(mixer, project, 10)
  expect(mixer.beat - settled).toBeCloseTo(10 * BLOCK * 165 / (60 * RATE), 6)
})

it('sizes the arrangement from each song at its own tempo, independent of the current BPM', () => {
  const project = createDemo()
  project.emitters = []
  expect(barsForStems(project)).toBe(8)
  const stem = song(240, 120)
  project.emitters.push(createEmitter(project, 'Song', { kind: 'stem', stem }))
  expect(barsForStems(project)).toBe(120)
  project.bpm = 90
  expect(barsForStems(project)).toBe(120)
  stem.audio = { duration: 4 * 3600 } as AudioBuffer
  expect(barsForStems(project)).toBe(MAX_BARS)
})

it('keeps the chosen length through a tempo round trip and when the song is removed', () => {
  const project = createDemo()
  const added = createEmitter(project, 'Song', { kind: 'stem', stem: song(200, 110) })
  project.emitters.push(added)
  expect(arrangementBars(project, 8)).toBe(92)
  project.bpm = 180
  expect(arrangementBars(project, 8)).toBe(92)
  project.bpm = 110
  expect(arrangementBars(project, 8)).toBe(92)
  project.emitters = project.emitters.filter(emitter => emitter !== added)
  expect(arrangementBars(project, 8)).toBe(8)
  expect(arrangementBars(project, 24)).toBe(24)
})

function tone(hz: number) {
  const pcm = new Float32Array(RATE * 8)
  for (let i = 0; i < pcm.length; i++) pcm[i] = 0.25 * Math.sin(2 * Math.PI * hz * i / RATE)
  return pcm
}

/** Amplitude of one frequency in x (single-bin DFT). */
function level(x: Float32Array, hz: number) {
  let s = 0
  let c = 0
  for (let i = 0; i < x.length; i++) {
    s += x[i] * Math.sin(2 * Math.PI * hz * i / RATE)
    c += x[i] * Math.cos(2 * Math.PI * hz * i / RATE)
  }
  return Math.hypot(s, c) * 2 / x.length
}

/** Plays a tone recorded at `native` BPM with the project at `bpm`; returns ~1 s of the left channel. */
function varispeed(hz: number, native: number, bpm: number, mipmapped = true) {
  const project = createDemo()
  project.emitters = []
  project.playing = true
  project.material = 'foam'
  project.bpm = bpm
  project.bars = 64
  const emitter = createEmitter(project, 'Song', { kind: 'stem', stem: song(60, native) })
  emitter.gain = 1
  project.emitters.push(emitter)
  const pcm = tone(hz)
  const mixer = new SpatialMixer(RATE, false)
  mixer.install({ slot: emitter.slot, pcm, sampleRate: RATE, bpm: native, mips: mipmapped ? mipmaps(pcm) : undefined })
  run(mixer, project, 400)
  const data = emptyControl()
  const left = new Float32Array(BLOCK)
  const right = new Float32Array(BLOCK)
  const out = new Float32Array(BLOCK * 375)
  for (let k = 0; k < 375; k++) {
    mixer.configure(packScene(data, project, mixer.beat), 0, BLOCK)
    mixer.render([], left, right)
    out.set(left, k * BLOCK)
  }
  return out
}

it('varispeeds a song to the tempo: pitch follows the BPM ratio', () => {
  const out = varispeed(1000, 110, 165)
  expect(level(out, 1500)).toBeGreaterThan(0.03)
  expect(level(out, 1000)).toBeLessThan(1e-4)
})

it('keeps treble from aliasing back into the audible band when a song plays fast', () => {
  const reference = level(varispeed(1000, 110, 110), 1000)
  // 18 kHz at 180/110 lands at 29.5 kHz, which would fold to 18.5 kHz; 12 kHz at 3x would fold onto 12 kHz.
  for (const [hz, native, bpm, alias] of [[18_000, 110, 180, 18_545], [12_000, 60, 180, 12_000]]) {
    const db = 20 * Math.log10(level(varispeed(hz, native, bpm), alias) / reference)
    expect(db, `${hz} Hz at ${bpm}/${native}`).toBeLessThan(-40)
  }
  // Without mipmaps the 18 kHz case aliases loudly, which is what the test guards against.
  expect(20 * Math.log10(level(varispeed(18_000, 110, 180, false), 18_545) / reference)).toBeGreaterThan(-20)
})
