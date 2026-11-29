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

  reset() { this.valid = 0 }
}

type Filter = 'lowpass' | 'highpass' | 'bandpass' | 'highshelf' | 'peak'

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
    const a = kind === 'highshelf' || kind === 'peak' ? 10 ** (db / 40) : 1
    if (kind === 'highshelf') {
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
