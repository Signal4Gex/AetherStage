import { describe, expect, it } from 'vitest'
import { materials } from '../materials'
import { airCutoff, binaural, distanceBetween, dopplerRatio, headRelative, traceReflections } from '../raytracer'
import { trajectories, trajectory, type TrajectoryId } from '../trajectories'

const room = { width: 10, height: 4, depth: 8 }
const source = { x: -1, y: 1, z: 0 }
const head = { x: 1, y: 1, z: 0, yaw: 0, pitch: 0 }
const zero = { x: 0, y: 0, z: 0 }

describe('image sources', () => {
  it('finds the exact specular point on each of the six planes', () => {
    const paths = traceReflections(source, head, room, materials.wood)
    expect(paths.map(path => path.hits[0])).toEqual([
      { x: -5, y: 1, z: 0 }, { x: 5, y: 1, z: 0 },
      { x: 0, y: 0, z: 0 }, { x: 0, y: 4, z: 0 },
      { x: 0, y: 1, z: -4 }, { x: 0, y: 1, z: 4 },
    ])
    const distances = [10, 10, Math.sqrt(8), Math.sqrt(40), Math.sqrt(68), Math.sqrt(68)]
    paths.forEach((path, i) => {
      expect(path.distance).toBeCloseTo(distances[i], 12)
      expect(path.delay).toBeCloseTo(distances[i] / 343, 12)
      expect(path.cutoff).toBeCloseTo(airCutoff(distances[i]), 12)
      expect(path.gain).toBeGreaterThan(0)
      expect(path.gain).toBeLessThan(1 / path.distance)
    })
  })

  it('unfolds a second-order path and rejects zero-length corner bounces', () => {
    const paths = traceReflections(source, head, room, materials.wood, 2)
    const path = paths.find(reflection => reflection.walls.join() === 'Left,Right')!
    expect(path.hits).toEqual([{ x: -5, y: 1, z: 0 }, { x: 5, y: 1, z: 0 }])
    expect(path.distance).toBeCloseTo(18, 12)
    for (const reflection of paths.filter(path => path.hits.length === 2)) {
      const [first, second] = reflection.hits
      expect(distanceBetween(first, second)).toBeGreaterThan(0)
      expect(distanceBetween(source, first) + distanceBetween(first, second) + distanceBetween(second, head))
        .toBeCloseTo(reflection.distance, 10)
    }
  })

  it('absorbs more high-band energy with foam than with glass', () => {
    expect(traceReflections(source, head, room, materials.foam)[0].bandGains[2])
      .toBeLessThan(traceReflections(source, head, room, materials.glass)[0].bandGains[2])
  })

  it('unfolds three specular wall hits and applies absorption at each hit', () => {
    const paths = traceReflections(source, head, room, materials.wood, 3)
    const path = paths.find(path => path.walls.join() === 'Left,Right,Left')!
    expect(path.hits.map(hit => hit.x)).toEqual([-5, 5, -5])
    expect(path.distance).toBeCloseTo(30, 12)
    expect(path.delay).toBeCloseTo(30 / 343, 12)
    expect(path.bandGains[1]).toBeCloseTo(((1 - materials.wood.absorption[1]) * (1 - materials.wood.scattering)) ** 1.5 / 30, 12)
  })
})

describe('binaural and Doppler cues', () => {
  it('centers forward cues and mirrors hard-left/right ITD and ILD', () => {
    const front = headRelative({ x: 1, y: 1, z: -3 }, head)
    const left = headRelative(source, head)
    const right = headRelative({ x: 3, y: 1, z: 0 }, head)
    expect(front).toEqual({ azimuth: 0, elevation: 0, distance: 3 })
    expect(left.azimuth).toBeCloseTo(-Math.PI / 2, 12)
    expect(right.azimuth).toBeCloseTo(Math.PI / 2, 12)
    const centered = binaural(front.azimuth, front.elevation)
    const l = binaural(left.azimuth, left.elevation)
    const r = binaural(right.azimuth, right.elevation)
    expect(centered.itd).toBe(0)
    expect(centered.leftShelfDb).toBe(centered.rightShelfDb)
    expect(l.itd).toBeCloseTo(-r.itd, 12)
    expect(r.itd).toBeCloseTo(0.0875 / 343 * (Math.PI / 2 + 1), 12)
    expect(l.leftShelfDb).toBe(r.rightShelfDb)
    expect(l.rightShelfDb).toBe(r.leftShelfDb)
    expect(r.leftShelfDb).toBeLessThan(r.rightShelfDb)
  })

  it('handles yaw, pitch and roll using the same ear axis', () => {
    expect(headRelative({ x: 3, y: 1, z: 0 }, { ...head, yaw: Math.PI / 2 }).azimuth).toBeCloseTo(0, 12)
    expect(headRelative({ x: 1, y: 3, z: -2 }, { ...head, pitch: Math.PI / 4 }).elevation).toBeCloseTo(0, 12)
    expect(headRelative({ x: 1, y: 3, z: 0 }, { ...head, roll: Math.PI / 2 }).azimuth).toBeCloseTo(Math.PI / 2, 12)
    expect(binaural(0, Math.PI / 3).notchHz).toBeGreaterThan(binaural(0, -Math.PI / 3).notchHz)
  })

  it('raises pitch when approaching, lowers it when receding and clamps extremes', () => {
    expect(dopplerRatio(source, head, { ...zero, x: 30 }, zero)).toBeCloseTo(343 / 313)
    expect(dopplerRatio(source, head, { ...zero, x: -30 }, zero)).toBeLessThan(1)
    expect(dopplerRatio(source, head, zero, { ...zero, x: -30 })).toBeGreaterThan(1)
    expect(dopplerRatio(source, head, { ...zero, x: 1000 }, zero)).toBe(2)
    expect(dopplerRatio(source, head, { ...zero, x: -1000 }, { ...zero, x: 1000 })).toBe(0.5)
    expect(dopplerRatio(source, source, zero, zero)).toBe(1)
  })
})

describe('tempo-synced paths', () => {
  it.each(Object.keys(trajectories) as TrajectoryId[])('%s is periodic with finite analytical velocity', kind => {
    const dt = 1e-5
    for (let t = 0; t <= 4; t += 0.13) {
      const current = trajectory(kind, source, t, 120, 1, 2)
      const a = trajectory(kind, source, t - dt, 120, 1, 2).position
      const b = trajectory(kind, source, t + dt, 120, 1, 2).position
      const cycle = trajectory(kind, source, t + 4, 120, 1, 2)
      expect(distanceBetween(current.position, cycle.position)).toBeLessThan(1e-12)
      for (const axis of ['x', 'y', 'z'] as const) {
        expect(current.velocity[axis]).toBeCloseTo((b[axis] - a[axis]) / (2 * dt), 7)
        expect(Math.abs(current.velocity[axis])).toBeLessThan(7)
      }
    }
  })
})
