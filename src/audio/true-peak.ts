// BS.1770-5 Annex 2, four FIR phases. The latter two reverse these two kernels.
const phase0 = new Float64Array([0.001708984375, 0.010986328125, -0.0196533203125, 0.033203125, -0.0594482421875,
  0.1373291015625, 0.97216796875, -0.102294921875, 0.047607421875, -0.026611328125, 0.014892578125, -0.00830078125])
const phase1 = new Float64Array([-0.0291748046875, 0.029296875, -0.0517578125, 0.089111328125, -0.16650390625,
  0.465087890625, 0.77978515625, -0.2003173828125, 0.1015625, -0.0582275390625, 0.0330810546875, -0.0189208984375])

class ChannelPeak {
  private readonly history = new Float64Array(32)
  private cursor = 0
  peak = 0

  tick(sample: number) {
    const end = this.cursor + 16
    const history = this.history
    history[this.cursor] = history[end] = sample
    this.cursor = (this.cursor + 1) & 15
    let p0 = 0
    let p1 = 0
    let p2 = 0
    let p3 = 0
    for (let i = 0; i < 12; i++) {
      const value = history[end - i]
      p0 += value * phase0[i]
      p1 += value * phase1[i]
      p2 += value * phase1[11 - i]
      p3 += value * phase0[11 - i]
    }
    this.peak = Math.max(this.peak, Math.abs(sample), Math.abs(p0), Math.abs(p1), Math.abs(p2), Math.abs(p3))
  }

  reset() {
    this.history.fill(0)
    this.cursor = this.peak = 0
  }
}

export class StereoTruePeak {
  readonly left = new ChannelPeak()
  readonly right = new ChannelPeak()

  tick(left: number, right: number) {
    this.left.tick(left)
    this.right.tick(right)
  }

  reset() {
    this.left.reset()
    this.right.reset()
  }
}
