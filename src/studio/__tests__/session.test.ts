import { expect, it } from 'vitest'
import { createDemo, createEmitter, type Stem } from '../project'
import { restoreSession, serializeSession } from '../session'

function withSong() {
  const project = createDemo()
  project.bpm = 128
  project.material = 'stone'
  project.reverb = 'conv'
  project.tone = { enabled: true, carrier: 220, difference: 6, level: 0.02 }
  const stem: Stem = { audio: { duration: 200 } as AudioBuffer, peaks: [], bpm: 120 }
  const song = createEmitter(project, 'My Song', { kind: 'stem', stem })
  song.center = { x: 2, y: 1, z: -3 }
  song.gain = 1
  project.emitters.push(song)
  project.emitters.push(createEmitter(project, 'Live Mic', { kind: 'mic' }))
  return { project, stem }
}

it('round-trips the arrangement, keeping songs as file references and dropping live mics', () => {
  const { project, stem } = withSong()
  project.playing = true
  const json = JSON.stringify(serializeSession(project, 24, s => s === stem ? 'file-1' : undefined))
  const restored = restoreSession(json)!
  expect(restored.userBars).toBe(24)
  expect(restored.project.playing).toBe(false)
  expect(restored.project.bpm).toBe(128)
  expect(restored.project.material).toBe('stone')
  expect(restored.project.reverb).toBe('conv')
  expect(restored.project.tone).toEqual(project.tone)
  expect(restored.project.emitters.map(e => e.name)).toEqual(['Sub-Bass Anchor', 'Harmonic Pad', 'Euclidean Pluck', 'Granular Air'])
  expect(restored.stems).toHaveLength(1)
  expect(restored.stems[0]).toMatchObject({ file: 'file-1', bpm: 120, emitter: { name: 'My Song', center: { x: 2, y: 1, z: -3 }, gain: 1 } })
  expect(json).not.toContain('Live Mic')
})

it('uses FDN for sessions saved before reverb mode was added', () => {
  const { project } = withSong()
  const saved = serializeSession(project, 8, () => undefined)
  delete saved.project.reverb
  expect(restoreSession(JSON.stringify(saved))?.project.reverb).toBe('fdn')
})

it('omits songs whose file was never stored', () => {
  const { project } = withSong()
  expect(restoreSession(JSON.stringify(serializeSession(project, 8, () => undefined)))!.stems).toHaveLength(0)
})

it('rejects corrupt, foreign or out-of-range saves instead of loading them', () => {
  const { project, stem } = withSong()
  const good = serializeSession(project, 8, s => s === stem ? 'f' : undefined)
  const variants: unknown[] = [
    'not json', '{}', { ...good, version: 99 },
    { ...good, project: { ...good.project, material: 'lava' } },
    { ...good, project: { ...good.project, bpm: 'fast' } },
    { ...good, project: { ...good.project, emitters: [{ ...good.project.emitters[0], color: 'red;background:url(x)' }] } },
    { ...good, project: { ...good.project, emitters: [good.project.emitters[0], good.project.emitters[0]] } },
  ]
  for (const variant of variants) expect(restoreSession(typeof variant === 'string' ? variant : JSON.stringify(variant))).toBeUndefined()
})

it('clamps out-of-range numbers and wraps a long-spun listener instead of discarding the project', () => {
  const { project, stem } = withSong()
  project.listener.yaw = 4000 * Math.PI + 0.5
  const saved = serializeSession(project, 8, s => s === stem ? 'f' : undefined)
  const restored = restoreSession(JSON.stringify({ ...saved, project: { ...saved.project, bpm: 9999 } }))!
  expect(restored.project.bpm).toBe(180)
  expect(restored.project.listener.yaw).toBeCloseTo(0.5, 6)
})

it('remembers the saved track order, songs included', () => {
  const { project, stem } = withSong()
  const song = project.emitters.splice(4, 1)[0]
  project.emitters.unshift(song)
  const restored = restoreSession(JSON.stringify(serializeSession(project, 8, s => s === stem ? 'f' : undefined)))!
  expect(restored.order.map(e => e.name)).toEqual(['My Song', 'Sub-Bass Anchor', 'Harmonic Pad', 'Euclidean Pluck', 'Granular Air'])
  expect(restored.order[0]).toBe(restored.stems[0].emitter)
})
