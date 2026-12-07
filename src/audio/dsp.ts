export class DelayLine {
  private readonly buffer: Float32Array
  private readonly mask: number
  private index = 0
  private valid = 0

  constructor(maxDelay: number) {
    const size = 2 ** Math.ceil(Math.log2(maxDelay + 2))
    this.buffer = new Float32Array(size)
    this.mask = size - 1
  }

  write(value: number) {
    this.buffer[this.index] = value
    this.index = (this.index + 1) & this.mask
    if (this.valid < this.buffer.length) this.valid++
  }

  /** A delay of zero reads the most recent write. */
  read(delay: number) {
    const whole = Math.floor(delay)
    if (whole >= this.valid) return 0
    const index = (this.index - 1 - whole) & this.mask
    const a = this.buffer[index]
    const b = whole + 1 < this.valid ? this.buffer[(index - 1) & this.mask] : 0
    return a + (delay - whole) * (b - a)
  }

  /**
   * Four-point Catmull-Rom read for the direct path: much flatter treble than linear interpolation when the delay
   * is fractional (moving sources, ITD). Falls back to linear where the newer neighbour does not exist yet.
   */
  readCubic(delay: number) {
    const whole = Math.floor(delay)
    if (whole < 1 || whole + 2 >= this.valid) return this.read(delay)
    const i = (this.index - 1 - whole) & this.mask
    const newer = this.buffer[(i + 1) & this.mask]
    const x0 = this.buffer[i]
    const x1 = this.buffer[(i - 1) & this.mask]
    const x2 = this.buffer[(i - 2) & this.mask]
    return cubic(newer, x0, x1, x2, delay - whole)
  }

  reset() { this.valid = 0 }
}

/** Catmull-Rom interpolation between x0 and x1 at fraction t, using the outer neighbours. */
export function cubic(before: number, x0: number, x1: number, after: number, t: number) {
  const c1 = 0.5 * (x1 - before)
  const c2 = before - 2.5 * x0 + 2 * x1 - 0.5 * after
  const c3 = 0.5 * (after - before) + 1.5 * (x0 - x1)
  return ((c3 * t + c2) * t + c1) * t + x0
}

/** 95-tap Blackman-windowed sinc at 0.21875·fs (10.5 kHz at 48 kHz): stopband starts before the half-rate Nyquist. */
const HALF_TAPS = (() => {
  const n = 95
  const cutoff = 0.21875
  const taps = new Float64Array(n)
  let sum = 0
  for (let i = 0; i < n; i++) {
    const m = i - (n - 1) / 2
    const sinc = m === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * m) / (Math.PI * m)
    const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)) + 0.08 * Math.cos(4 * Math.PI * i / (n - 1))
    sum += taps[i] = sinc * w
  }
  for (let i = 0; i < n; i++) taps[i] /= sum
  return taps
})()

/**
 * Lowpasses and decimates by two. The filter is centred (zero phase), so output n lines up with input 2n and a
 * reader can crossfade between rates without comb filtering. Used to build varispeed mipmaps: reading a pre-filtered
 * half-rate copy when a song plays fast keeps treble above Nyquist from folding back as audible aliasing.
 */
export function halfRate(x: Float32Array) {
  const out = new Float32Array(Math.ceil(x.length / 2))
  const half = (HALF_TAPS.length - 1) / 2
  for (let n = 0; n < out.length; n++) {
    const centre = 2 * n
    let acc = HALF_TAPS[half] * x[centre]
    for (let k = 1; k <= half; k++) {
      const a = centre - k >= 0 ? x[centre - k] : 0
      const b = centre + k < x.length ? x[centre + k] : 0
      acc += HALF_TAPS[half + k] * (a + b)
    }
    out[n] = acc
  }
  return out
}

/** Half- and quarter-rate anti-aliased copies of a song, read when it varispeeds fast (see SpatialVoice.readClip). */
export function mipmaps(pcm: Float32Array) {
  const half = halfRate(pcm)
  return [half, halfRate(half)]
}

type Filter = 'lowpass' | 'highpass' | 'bandpass' | 'lowshelf' | 'highshelf' | 'peak'

/** Transposed direct form II. Coefficients follow the Audio EQ Cookbook. */
export class Biquad {
  private b0 = 1
  private b1 = 0
  private b2 = 0
  private a1 = 0
  private a2 = 0
  private z1 = 0
  private z2 = 0

  set(b0: number, b1: number, b2: number, a1: number, a2: number) {
    this.b0 = b0
    this.b1 = b1
    this.b2 = b2
    this.a1 = a1
    this.a2 = a2
  }

  tune(kind: Filter, sampleRate: number, hz: number, q: number, db = 0) {
    const w = 2 * Math.PI * Math.min(hz, 0.46 * sampleRate) / sampleRate
    const c = Math.cos(w)
    const s = Math.sin(w)
    const alpha = s / (2 * q)
    const a = kind === 'highshelf' || kind === 'lowshelf' || kind === 'peak' ? 10 ** (db / 40) : 1
    if (kind === 'lowshelf') {
      const p = a + 1
      const m = a - 1
      const beta = Math.sqrt(2 * a) * s
      const d = p + m * c + beta
      this.set(a * (p - m * c + beta) / d, 2 * a * (m - p * c) / d,
        a * (p - m * c - beta) / d, -2 * (m + p * c) / d, (p + m * c - beta) / d)
    } else if (kind === 'highshelf') {
      const p = a + 1
      const m = a - 1
      const beta = Math.sqrt(2 * a) * s
      const d = p - m * c + beta
      this.set(a * (p + m * c + beta) / d, -2 * a * (m + p * c) / d,
        a * (p + m * c - beta) / d, 2 * (m - p * c) / d, (p - m * c - beta) / d)
    } else if (kind === 'peak') {
      const d = 1 + alpha / a
      this.set((1 + alpha * a) / d, -2 * c / d, (1 - alpha * a) / d, -2 * c / d, (1 - alpha / a) / d)
    } else if (kind === 'bandpass') {
      const d = 1 + alpha
      this.set(alpha / d, 0, -alpha / d, -2 * c / d, (1 - alpha) / d)
    } else {
      const base = kind === 'lowpass' ? (1 - c) / 2 : (1 + c) / 2
      const d = 1 + alpha
      this.set(base / d, (kind === 'lowpass' ? 2 : -2) * base / d, base / d, -2 * c / d, (1 - alpha) / d)
    }
  }

  tick(input: number) {
    const out = this.b0 * input + this.z1
    this.z1 = this.b1 * input - this.a1 * out + this.z2
    this.z2 = this.b2 * input - this.a2 * out
    return out
  }

  reset() { this.z1 = this.z2 = 0 }
}

export function smoothing(seconds: number, sampleRate: number) {
  return -Math.expm1(-1 / (seconds * sampleRate))
}

export function normalizedSample(x: number) {
  return Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0
}
