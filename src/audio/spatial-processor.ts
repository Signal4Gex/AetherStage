import { CONTROL_SIZE, CONVOLUTION_INPUT, REPORT_SIZE } from './parameters'
import { SpatialMixer } from './spatial-mixer'
import { FloatRing } from './transport'
import type { FromProcessor, OfflineAutomation, ProcessorOptions, ToProcessor } from './wiring'

declare const sampleRate: number
declare const currentTime: number
declare const currentFrame: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
  constructor()
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void

class SpatialProcessor extends AudioWorkletProcessor {
  private readonly mixer: SpatialMixer
  private readonly control: Float32Array
  private readonly inputRing?: FloatRing
  private readonly reportRing?: FloatRing
  private readonly automation?: OfflineAutomation
  private readonly report = new Float32Array(REPORT_SIZE)
  private readonly readClock = typeof globalThis.performance?.now === 'function'
  private readonly reportPacket: Extract<FromProcessor, { type: 'report' }> = { type: 'report', data: this.report }
  private readonly transfer: ArrayBuffer[] = [this.report.buffer]
  private canTransfer = true
  private reportFrames = 0
  private load = -1

  constructor(options?: { processorOptions: ProcessorOptions }) {
    super()
    const config = options!.processorOptions
    this.automation = config.automation
    this.mixer = new SpatialMixer(sampleRate, !this.automation, this.automation !== undefined && config.ambisonic === true)
    this.control = config.initial
    if (config.controls) this.inputRing = new FloatRing(CONTROL_SIZE, config.controls)
    if (config.reports) this.reportRing = new FloatRing(REPORT_SIZE, config.reports)
    for (const clip of config.clips ?? []) this.mixer.install(clip)

    this.port.onmessage = ({ data }: MessageEvent<ToProcessor>) => {
      if (data.type === 'control') {
        this.control.set(data.data)
        this.port.postMessage({ type: 'control-buffer', data: data.data }, [data.data.buffer])
      } else if (data.type === 'clip') {
        this.mixer.install(data.clip)
      } else if (data.type === 'clear') {
        this.mixer.clear(data.slot)
      } else {
        this.reportPacket.data = data.data
        this.transfer[0] = data.data.buffer
        this.canTransfer = true
      }
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    const channels = outputs[0]
    const left = channels[0]
    const right = channels[1]
    const frames = left.length
    if (this.automation) {
      const timeline = this.automation
      const offset = Math.min(timeline.data.length / CONTROL_SIZE - 1, Math.floor(currentFrame / timeline.step)) * CONTROL_SIZE
      this.mixer.configure(timeline.data, offset, frames)
      this.mixer.render(inputs, left, right, Math.max(0, timeline.contentFrames - currentFrame), true, outputs[1], inputs[0], channels)
    } else {
      const start = this.readClock ? performance.now() : 0
      this.inputRing?.latest(this.control)
      this.mixer.configure(this.control, 0, frames)
      this.mixer.render(inputs, left, right, frames, false, outputs[1], inputs[CONVOLUTION_INPUT])
      if (this.readClock) {
        const percent = (performance.now() - start) * sampleRate / (10 * frames)
        if (Number.isFinite(percent)) {
          const instant = Math.min(100, Math.max(0, percent))
          this.load = this.load < 0 ? instant : this.load + 0.025 * (instant - this.load)
        }
      }
      this.reportFrames += frames
      if (this.reportFrames >= sampleRate / 60) {
        this.reportFrames -= sampleRate / 60
        if (this.reportRing) {
          this.mixer.report(this.report, currentTime + frames / sampleRate, this.load)
          this.reportRing.push(this.report)
        } else if (this.canTransfer) {
          this.mixer.report(this.reportPacket.data, currentTime + frames / sampleRate, this.load)
          this.port.postMessage(this.reportPacket, this.transfer)
          this.canTransfer = false
        }
      }
    }
    return true
  }
}

registerProcessor('aetherstage-spatial', SpatialProcessor)
