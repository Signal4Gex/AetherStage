import { smoothing } from './dsp'

export const MASK_BANDS = 10
export const maskBandEdge = (edge: number, rate: number) => rate / 2 ** (MASK_BANDS + 1 - edge)

// Four-tap Daubechies analysis filters, scaled to unity gain in the passbands. Each stage
// measures its high octave and hands its low output to the next stage at half the rate.
const a = (1 + Math.sqrt(3)) / 8
const b = (3 + Math.sqrt(3)) / 8
const c = (3 - Math.sqrt(3)) / 8
const d = (1 - Math.sqrt(3)) / 8

export class OctaveMeter {
  readonly power = new Float64Array(MASK_BANDS)
  private readonly history = new Float64Array(MASK_BANDS * 6)
  private readonly smoothing: Float64Array
  private phase = 0

  constructor(rate: number) {
    this.smoothing = Float64Array.from({ length: MASK_BANDS }, (_, stage) => smoothing(0.12, rate / 2 ** (stage + 1)))
  }

  tick(left: number, right: number) {
    const phase = ++this.phase
    const history = this.history
    for (let stage = 0, i = 0; stage < MASK_BANDS; stage++, i += 6) {
      if ((phase & (1 << stage)) !== 0) {
        history[i] = left
        history[i + 1] = right
        return
      }
      const evenL = history[i]
      const evenR = history[i + 1]
      const oddL = history[i + 2]
      const oddR = history[i + 3]
      const prevL = history[i + 4]
      const prevR = history[i + 5]
      const highL = d * left - c * evenL + b * oddL - a * prevL
      const highR = d * right - c * evenR + b * oddR - a * prevR
      const band = MASK_BANDS - 1 - stage
      this.power[band] += this.smoothing[stage] * (0.5 * (highL * highL + highR * highR) - this.power[band])
      history[i + 2] = left
      history[i + 3] = right
      history[i + 4] = evenL
      history[i + 5] = evenR
      left = a * left + b * evenL + c * oddL + d * prevL
      right = a * right + b * evenR + c * oddR + d * prevR
    }
  }

  reset() {
    this.phase = 0
    this.history.fill(0)
    this.power.fill(0)
  }
}
