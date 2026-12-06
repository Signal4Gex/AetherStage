import { expect, it } from 'vitest'
import { arrangementBars, barsForStems, createDemo, createEmitter, MAX_BARS, type Project } from '../../studio/project'
import { packScene } from '../parameters'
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

it('keeps the stem read head continuous when the tempo changes during playback', () => {
  const project = createDemo()
  project.playing = true
  const mixer = new SpatialMixer(RATE, false)
  run(mixer, project, 3000)
  const before = mixer.transportSeconds
  expect(before).toBeCloseTo(3000 * BLOCK / RATE, 6)
  project.bpm = 138
  run(mixer, project, 1)
  expect(mixer.transportSeconds - before).toBeCloseTo(BLOCK / RATE, 9)
})

it('restarts the stem at the loop point and at a seek', () => {
  const project = createDemo()
  project.playing = true
  project.bars = 8
  const mixer = new SpatialMixer(RATE, false)
  const loopSeconds = 32 * 60 / project.bpm
  run(mixer, project, Math.ceil(loopSeconds * RATE / BLOCK) + 10)
  expect(mixer.transportSeconds).toBeLessThan(11 * BLOCK / RATE)
  project.epoch++
  project.startBeat = 16
  const data = emptyControl()
  mixer.configure(packScene(data, project, 16), 0, BLOCK)
  expect(mixer.transportSeconds).toBeCloseTo(16 * 60 / project.bpm, 9)
})

it('fits the arrangement to the longest stem at the current tempo', () => {
  const project = createDemo()
  project.emitters = []
  expect(barsForStems(project)).toBe(8)
  const song = { audio: { duration: 240 } as AudioBuffer, peaks: [] }
  project.emitters.push(createEmitter(project, 'Song', { kind: 'stem', stem: song }))
  project.bpm = 120
  expect(barsForStems(project)).toBe(120)
  project.bpm = 121
  expect(barsForStems(project)).toBe(121)
  song.audio = { duration: 4 * 3600 } as AudioBuffer
  expect(barsForStems(project)).toBe(MAX_BARS)
})

it('returns to the chosen length after a tempo round trip and when the song is removed', () => {
  const project = createDemo()
  const song = createEmitter(project, 'Song', { kind: 'stem', stem: { audio: { duration: 200 } as AudioBuffer, peaks: [] } })
  project.emitters.push(song)
  project.bpm = 110
  const at110 = arrangementBars(project, 8)
  expect(at110).toBe(92)
  project.bpm = 180
  expect(arrangementBars(project, 8)).toBe(150)
  project.bpm = 110
  expect(arrangementBars(project, 8)).toBe(at110)
  project.emitters = project.emitters.filter(emitter => emitter !== song)
  expect(arrangementBars(project, 8)).toBe(8)
  expect(arrangementBars(project, 24)).toBe(24)
})
