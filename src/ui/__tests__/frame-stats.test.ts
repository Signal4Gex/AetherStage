import { describe, expect, it } from 'vitest'
import { FrameStats, frameLabel } from '../frame-stats'

describe('FrameStats', () => {
  it('is empty before any frame is recorded', () => {
    const stats = new FrameStats(8)
    expect(stats.summary()).toBeUndefined()
    expect(frameLabel(stats.summary())).toBe('—')
  })

  it('reports fps, work and the 95th-percentile interval', () => {
    const stats = new FrameStats(20)
    for (let i = 0; i < 19; i++) stats.record(1000 / 60, 4)
    stats.record(50, 10)
    const summary = stats.summary()!
    expect(summary.p95).toBeCloseTo(1000 / 60, 5)
    expect(summary.work).toBeCloseTo((19 * 4 + 10) / 20, 5)
    expect(summary.fps).toBeCloseTo(1000 / ((19 * 1000 / 60 + 50) / 20), 5)
    stats.record(50, 10)
    expect(stats.summary()!.p95).toBe(50)
  })

  it('keeps only the most recent window', () => {
    const stats = new FrameStats(4)
    for (let i = 0; i < 4; i++) stats.record(100, 9)
    for (let i = 0; i < 4; i++) stats.record(10, 1)
    expect(stats.summary()).toEqual({ fps: 100, p95: 10, work: 1 })
  })

  it('ignores invalid samples and can be reset', () => {
    const stats = new FrameStats(4)
    stats.record(0, 1)
    stats.record(Number.NaN, 1)
    stats.record(16, -1)
    expect(stats.summary()).toBeUndefined()
    stats.record(16, 2)
    expect(frameLabel(stats.summary())).toBe('63 fps · 2.0 ms')
    stats.reset()
    expect(stats.summary()).toBeUndefined()
  })
})
