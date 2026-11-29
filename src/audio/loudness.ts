import { Biquad } from './dsp'

/** BS.1770 K weighting and the two ungated EBU Mode sliding windows. */
export class Loudness {
  private readonly preL = new Biquad()
  private readonly preR = new Biquad()
  private readonly rlbL = new Biquad()
  private readonly rlbR = new Biquad()
  private readonly energy: Float64Array
  private readonly momentSamples: number
  private index = 0
  private count = 0
  private momentSum = 0
  private shortSum = 0

  constructor(rate: number) {
    this.energy = new Float64Array(Math.round(3 * rate))
    this.momentSamples = Math.round(0.4 * rate)
    const shelfK = Math.tan(Math.PI * 1681.974450955533 / rate)
    const shelfQ = 0.7071752369554196
    const high = 10 ** (3.999843853973347 / 20)
    const band = high ** 0.4996667741545416
    const shelfD = 1 + shelfK / shelfQ + shelfK ** 2
    const b0 = (high + band * shelfK / shelfQ + shelfK ** 2) / shelfD
    const b1 = 2 * (shelfK ** 2 - high) / shelfD
    const b2 = (high - band * shelfK / shelfQ + shelfK ** 2) / shelfD
    const a1 = 2 * (shelfK ** 2 - 1) / shelfD
    const a2 = (1 - shelfK / shelfQ + shelfK ** 2) / shelfD
    this.preL.set(b0, b1, b2, a1, a2)
    this.preR.set(b0, b1, b2, a1, a2)
    const k = Math.tan(Math.PI * 38.13547087602444 / rate)
    const q = 0.5003270373238773
    const d = 1 + k / q + k * k
    this.rlbL.set(1, -2, 1, 2 * (k * k - 1) / d, (1 - k / q + k * k) / d)
    this.rlbR.set(1, -2, 1, 2 * (k * k - 1) / d, (1 - k / q + k * k) / d)
  }

  tick(left: number, right: number) {
    const l = this.rlbL.tick(this.preL.tick(left))
    const r = this.rlbR.tick(this.preR.tick(right))
    const energy = l * l + r * r
    let momentIndex = this.index - this.momentSamples
    if (momentIndex < 0) momentIndex += this.energy.length
    this.momentSum += energy - (this.count >= this.momentSamples ? this.energy[momentIndex] : 0)
    this.shortSum += energy - (this.count >= this.energy.length ? this.energy[this.index] : 0)
    this.energy[this.index] = energy
    if (++this.index === this.energy.length) this.index = 0
    if (this.count < this.energy.length) this.count++
  }

  get momentary() { return -0.691 + 10 * Math.log10(Math.max(1e-12, this.momentSum / this.momentSamples)) }
  get shortTerm() { return -0.691 + 10 * Math.log10(Math.max(1e-12, this.shortSum / this.energy.length)) }

  reset() {
    this.preL.reset()
    this.preR.reset()
    this.rlbL.reset()
    this.rlbR.reset()
    this.index = this.count = this.momentSum = this.shortSum = 0
  }
}
