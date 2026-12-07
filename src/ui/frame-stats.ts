/**
 * Rolling frame-pacing statistics for the on-screen performance readout.
 *
 * Records the interval between animation frames and the main-thread time spent
 * drawing each frame, in preallocated ring buffers so recording never allocates.
 * `fps` comes from the mean interval, `p95` is the 95th-percentile interval
 * (stutter shows up here first) and `work` is the mean draw time, which is the
 * figure the AGENTS.md "< 12 ms frame time" budget refers to. GPU time that the
 * browser finishes asynchronously is not included in `work`.
 */
export class FrameStats {
  private readonly intervals: Float64Array
  private readonly work: Float64Array
  private readonly sorted: Float64Array
  private index = 0
  private count = 0

  constructor(private readonly capacity = 120) {
    this.intervals = new Float64Array(capacity)
    this.work = new Float64Array(capacity)
    this.sorted = new Float64Array(capacity)
  }

  /** Record one frame: `interval` since the previous frame and `work` spent drawing it, both in ms. */
  record(interval: number, work: number) {
    if (!Number.isFinite(interval) || interval <= 0 || !Number.isFinite(work) || work < 0) return
    this.intervals[this.index] = interval
    this.work[this.index] = work
    this.index = (this.index + 1) % this.capacity
    this.count = Math.min(this.capacity, this.count + 1)
  }

  /** Forget history, for example after the tab was hidden and frames stopped. */
  reset() {
    this.index = 0
    this.count = 0
  }

  /** Summary of the recorded window, or undefined before any frame was recorded. */
  summary() {
    const n = this.count
    if (!n) return undefined
    let intervalSum = 0
    let workSum = 0
    for (let i = 0; i < n; i++) {
      intervalSum += this.intervals[i]
      workSum += this.work[i]
      this.sorted[i] = this.intervals[i]
    }
    const window = this.sorted.subarray(0, n).sort()
    return {
      fps: 1000 / (intervalSum / n),
      p95: window[Math.min(n - 1, Math.ceil(n * 0.95) - 1)],
      work: workSum / n,
    }
  }
}

/** Short text for the readout, for example "60 fps · 4.2 ms". */
export function frameLabel(stats: ReturnType<FrameStats['summary']>) {
  return stats ? `${Math.round(stats.fps)} fps · ${stats.work.toFixed(1)} ms` : '—'
}
