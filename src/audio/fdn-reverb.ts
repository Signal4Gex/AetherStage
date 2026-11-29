import { DelayLine, smoothing } from './dsp'

const normalization = Math.SQRT1_2 / 2
const baseSeconds = [0.0297, 0.0371, 0.0411, 0.0437, 0.0533, 0.0593, 0.0677, 0.0719]
const minimumScale = 0.55
const maximumScale = 2.8

export function hadamard8(values: Float64Array) {
  for (let stride = 1; stride < 8; stride <<= 1) {
    for (let i = 0; i < 8; i += stride * 2) {
      for (let j = i; j < i + stride; j++) {
        const a = values[j]
        const b = values[j + stride]
        values[j] = a + b
        values[j + stride] = a - b
      }
    }
  }
  for (let i = 0; i < 8; i++) values[i] *= normalization
}

class Tank {
  private readonly lines: DelayLine[]
  private readonly lengths = new Int32Array(8)
  private readonly values = new Float64Array(8)
  private readonly lowpass = new Float64Array(8)
  private readonly lowGain = new Float64Array(8)
  private readonly highGain = new Float64Array(8)
  private readonly damping: number
  scale = 1
  low = 0
  high = 0
  left = 0
  right = 0

  constructor(private readonly rate: number) {
    this.lines = baseSeconds.map(seconds => new DelayLine(Math.ceil(seconds * rate * maximumScale)))
    this.damping = smoothing(1 / (2 * Math.PI * 2_200), rate)
    this.reset(1, 1, 0.65)
  }

  reset(scale: number, low: number, high: number) {
    this.scale = scale
    this.low = low
    this.high = high
    for (let i = 0; i < 8; i++) {
      this.lines[i].reset()
      this.lengths[i] = Math.max(2, Math.round(baseSeconds[i] * scale * this.rate))
      this.lowpass[i] = 0
    }
    this.left = this.right = 0
    this.decay()
  }

  private decay() {
    for (let i = 0; i < 8; i++) {
      const seconds = this.lengths[i] / this.rate
      this.lowGain[i] = Math.min(0.979, 10 ** (-3 * seconds / this.low))
      this.highGain[i] = Math.min(0.979, 10 ** (-3 * seconds / this.high))
    }
  }

  tick(input: number) {
    let left = 0
    let right = 0
    for (let i = 0; i < 8; i++) {
      const sample = this.lines[i].read(this.lengths[i] - 1)
      const low = this.lowpass[i] + this.damping * (sample - this.lowpass[i])
      this.lowpass[i] = low
      this.values[i] = sample * this.highGain[i] + low * (this.lowGain[i] - this.highGain[i])
      left += (i & 2) === 0 ? sample : -sample
      right += (i & 4) === 0 ? sample : -sample
    }
    hadamard8(this.values)
    for (let i = 0; i < 8; i++) this.lines[i].write(this.values[i] + ((i & 1) === 0 ? input : -input) * normalization)
    this.left = left * normalization
    this.right = right * normalization
  }
}

/** Resize by crossfading independent fixed-delay tanks outside their feedback loops. */
export class FdnReverb {
  private active: Tank
  private spare: Tank
  private crossfade = 0
  private readonly fadeStep: number
  private configured = false
  left = 0
  right = 0

  constructor(rate: number) {
    this.active = new Tank(rate)
    this.spare = new Tank(rate)
    this.fadeStep = 1 / Math.round(rate * 0.15)
  }

  configure(scale: number, low: number, high: number) {
    const size = Math.min(maximumScale, Math.max(minimumScale, scale))
    const lowDecay = Math.max(0.08, low)
    const highDecay = Math.max(0.08, high)
    if (!this.configured) {
      this.active.reset(size, lowDecay, highDecay)
      this.configured = true
      return
    }
    if (this.crossfade > 0) return
    if (Math.abs(size - this.active.scale) > 0.015 ||
        Math.abs(lowDecay - this.active.low) > 0.025 || Math.abs(highDecay - this.active.high) > 0.025) {
      this.spare.reset(size, lowDecay, highDecay)
      this.crossfade = this.fadeStep
    }
  }

  tick(input: number) {
    this.active.tick(input)
    this.left = this.active.left
    this.right = this.active.right
    if (this.crossfade === 0) return
    this.spare.tick(input)
    this.left += this.crossfade * (this.spare.left - this.left)
    this.right += this.crossfade * (this.spare.right - this.right)
    this.crossfade += this.fadeStep
    if (this.crossfade >= 1) {
      const previous = this.active
      this.active = this.spare
      this.spare = previous
      this.crossfade = 0
    }
  }

  reset() {
    this.configured = false
    this.crossfade = this.left = this.right = 0
  }
}
