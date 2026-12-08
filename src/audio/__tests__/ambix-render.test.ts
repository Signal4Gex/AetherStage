import { describe, expect, it } from 'vitest'
import { createDemo, type Project } from '../../studio/project'
import type { Vec3 } from '../../acoustics/raytracer'
import { limitLinked } from '../exporter'
import { Master, packScene } from '../parameters'
import { emptyControl, SpatialMixer } from '../spatial-mixer'

const RATE = 48_000
const BLOCK = 128

/** One static synth at `offset` from the listener's head, no reflections or reverb, so only the direct path is heard. */
function scene(offset: Vec3): Project {
  const project = createDemo()
  const synth = project.emitters.find(emitter => emitter.source.kind === 'synth')!
  const { x, y, z } = project.listener
  project.emitters = [{
    ...synth, slot: 0, path: 'static', reflect: 0, mute: false, solo: false,
    center: { x: x + offset.x, y: y + offset.y, z: z + offset.z },
  }]
  project.playing = true
  return project
}

/** Renders AmbiX and returns per-channel energy and the W·component cross-products for the last half. */
function render(project: Project, blocks = 400) {
  const mixer = new SpatialMixer(RATE, false, true)
  const data = emptyControl()
  const channels = Array.from({ length: 4 }, () => new Float32Array(BLOCK))
  const energy = [0, 0, 0, 0]
  const cross = [0, 0, 0, 0]
  for (let block = 0; block < blocks; block++) {
    packScene(data, project, mixer.beat, undefined, { offline: true })
    data[Master.Wet] = 0
    mixer.configure(data, 0, BLOCK)
    mixer.render([], channels[0], channels[1], BLOCK, false, undefined, undefined, channels)
    if (block < blocks / 2) continue
    for (let i = 0; i < BLOCK; i++) {
      for (let c = 0; c < 4; c++) {
        energy[c] += channels[c][i] ** 2
        cross[c] += channels[0][i] * channels[c][i]
      }
    }
  }
  return { energy, cross }
}

describe('AmbiX render', () => {
  it.each([
    ['left', { x: -3, y: 0, z: 0 }, 1, 1],
    ['right', { x: 3, y: 0, z: 0 }, 1, -1],
    ['front', { x: 0, y: 0, z: -3 }, 3, 1],
    ['up', { x: 0, y: 3, z: 0 }, 2, 1],
  ] as const)('encodes a source on the %s into the matching ACN component', (_, offset, channel, sign) => {
    const { energy, cross } = render(scene(offset))
    expect(energy[0]).toBeGreaterThan(1e-3)
    // SN3D: a source on an axis carries the same level as W on that component, and nothing on the others.
    expect(energy[channel] / energy[0]).toBeGreaterThan(0.95)
    expect(Math.sign(cross[channel])).toBe(sign)
    for (let other = 1; other < 4; other++) {
      if (other !== channel) expect(energy[other] / energy[0]).toBeLessThan(0.01)
    }
  })

  it('keeps the binaural channels silent and the stereo render unchanged when AmbiX is not requested', () => {
    const project = scene({ x: -3, y: 0, z: 0 })
    const ambisonic = new SpatialMixer(RATE, false, true)
    const binaural = new SpatialMixer(RATE, false)
    const data = emptyControl()
    const left = new Float32Array(BLOCK)
    const right = new Float32Array(BLOCK)
    let level = 0
    for (let block = 0; block < 100; block++) {
      packScene(data, project, binaural.beat, undefined, { offline: true })
      binaural.configure(data, 0, BLOCK)
      binaural.render([], left, right)
      for (let i = 0; i < BLOCK; i++) level += left[i] ** 2
    }
    expect(level).toBeGreaterThan(1e-3)
    // Without AmbiX channels, an ambisonic mixer has nothing to write directionally, so its binaural pair is silent.
    for (let block = 0; block < 100; block++) {
      packScene(data, project, ambisonic.beat, undefined, { offline: true })
      ambisonic.configure(data, 0, BLOCK)
      ambisonic.render([], left, right)
    }
    expect(Math.max(...left.map(Math.abs), ...right.map(Math.abs))).toBeLessThan(0.05)
  })
})

describe('linked limiter', () => {
  it('scales every channel by the same gain only when the loudest sample is over the ceiling', () => {
    const channels = [Float32Array.of(0.5, -2), Float32Array.of(1, 0.25)]
    expect(limitLinked(channels, 0.9)).toBeCloseTo(0.45, 6)
    expect(Array.from(channels[0])).toEqual([0.5 * 0.45, -0.9].map(Math.fround))
    expect(channels[1][0]).toBeCloseTo(0.45, 6)
    const quiet = [Float32Array.of(0.1, -0.2)]
    expect(limitLinked(quiet, 0.9)).toBe(1)
    expect(Array.from(quiet[0])).toEqual([0.1, -0.2].map(Math.fround))
  })
})
