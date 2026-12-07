import type { Project } from '../studio/project'
import { CONVOLUTION_DELAY_FRAMES, roomImpulseRequest, type RoomImpulse, type RoomImpulseRequest } from './room-impulse'
import { CONVOLUTION_MODE_FADE } from './parameters'

const irCrossfadeSeconds = 0.08
const irDebounceMs = 300

export function requestRoomImpulse(request: RoomImpulseRequest, signal?: AbortSignal) {
  return new Promise<RoomImpulse>((resolve, reject) => {
    const worker = new Worker(new URL('./room-impulse.worker.ts', import.meta.url), { type: 'module' })
    const close = () => {
      worker.terminate()
      signal?.removeEventListener('abort', abort)
    }
    const abort = () => { close(); reject(signal?.reason) }
    if (signal?.aborted) {
      abort()
      return
    }
    signal?.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }: MessageEvent<RoomImpulse>) => { close(); resolve(data) }
    worker.onerror = worker.onmessageerror = () => {
      close()
      reject(new Error('The room impulse response could not be generated.'))
    }
    worker.postMessage(request)
  })
}

interface Branch {
  convolver: ConvolverNode
  gain: GainNode
  buffer: AudioBuffer
}

/** Shared wet graph for the live studio and offline render. The worklet still owns the master output. */
export class ConvolutionReturn {
  private delay: DelayNode
  private current?: Branch
  private retiring?: Branch
  private pending?: AudioBuffer
  private crossfadeEnds = 0

  constructor(private readonly context: BaseAudioContext, private readonly processor: AudioWorkletNode, private readonly input: number) {
    this.delay = this.connectDelay()
  }

  install(impulse: RoomImpulse) {
    const frames = impulse.left.length - CONVOLUTION_DELAY_FRAMES
    const buffer = this.context.createBuffer(2, frames, this.context.sampleRate)
    buffer.copyToChannel(impulse.left.subarray(CONVOLUTION_DELAY_FRAMES), 0)
    buffer.copyToChannel(impulse.right.subarray(CONVOLUTION_DELAY_FRAMES), 1)
    this.pending = buffer
    this.advance()
  }

  advance() {
    if (this.retiring) {
      if (this.context.currentTime < this.crossfadeEnds) return
      this.remove(this.retiring)
      this.retiring = undefined
    }
    const buffer = this.pending
    if (!buffer) return
    this.pending = undefined
    const old = this.current
    this.current = this.add(buffer, old ? 0 : 1)
    if (old) {
      const time = this.context.currentTime
      this.crossfadeEnds = time + irCrossfadeSeconds
      old.gain.gain.setValueAtTime(1, time)
      old.gain.gain.linearRampToValueAtTime(0, this.crossfadeEnds)
      this.current.gain.gain.setValueAtTime(0, time)
      this.current.gain.gain.linearRampToValueAtTime(1, this.crossfadeEnds)
      this.retiring = old
    }
  }

  reset() {
    const buffer = this.pending ?? this.current?.buffer
    this.dispose()
    this.delay = this.connectDelay()
    if (buffer) this.current = this.add(buffer, 1)
  }

  dispose() {
    if (this.retiring) this.remove(this.retiring)
    if (this.current) this.remove(this.current)
    this.processor.disconnect(this.delay, 1)
    this.current = this.retiring = this.pending = undefined
  }

  private connectDelay() {
    // Web Audio clamps a DelayNode in a cycle to at least one render quantum. Leave delayTime
    // at its default so Chromium does not add an explicit delay on top of the cycle's quantum.
    const delay = this.context.createDelay(2 * CONVOLUTION_DELAY_FRAMES / this.context.sampleRate)
    this.processor.connect(delay, 1)
    return delay
  }

  private add(buffer: AudioBuffer, level: number): Branch {
    const convolver = this.context.createConvolver()
    convolver.normalize = false
    convolver.buffer = buffer
    const gain = this.context.createGain()
    gain.gain.value = level
    this.delay.connect(convolver)
    convolver.connect(gain)
    gain.connect(this.processor, 0, this.input)
    return { convolver, gain, buffer }
  }

  private remove({ convolver, gain }: Branch) {
    this.delay.disconnect(convolver)
    convolver.disconnect()
    gain.disconnect()
  }
}

export class LiveConvolution {
  private graph?: ConvolutionReturn
  private key?: string
  private timer?: ReturnType<typeof setTimeout>
  private request?: AbortController
  private epoch?: number
  private disconnectAt = 0

  constructor(
    private readonly context: AudioContext, private readonly processor: AudioWorkletNode,
    private readonly input: number, private readonly onError: (message: string) => void,
  ) {}

  update(project: Project) {
    this.graph?.advance()
    if (project.reverb !== 'conv') {
      if (this.key !== undefined) {
        this.key = undefined
        this.cancelRequest()
        this.disconnectAt = this.context.currentTime + CONVOLUTION_MODE_FADE + 0.06
      }
      if (this.graph && this.context.currentTime >= this.disconnectAt) {
        this.graph.dispose()
        this.graph = undefined
      }
      return false
    }

    if (this.epoch !== project.epoch) {
      this.graph?.reset()
      this.epoch = project.epoch
    }
    const { room, material, listener } = project
    const key = `${room.width}:${room.height}:${room.depth}:${material}:${listener.x}:${listener.y}:${listener.z}:${listener.yaw}:${listener.pitch}:${listener.roll ?? 0}`
    if (key !== this.key) {
      this.cancelRequest()
      this.key = key
      const snapshot = roomImpulseRequest(project, this.context.sampleRate)
      const request = this.request = new AbortController()
      this.timer = setTimeout(async () => {
        this.timer = undefined
        try {
          const impulse = await requestRoomImpulse(snapshot, request.signal)
          if (request.signal.aborted) return
          const graph = this.graph ?? new ConvolutionReturn(this.context, this.processor, this.input)
          try {
            graph.install(impulse)
          } catch (error) {
            if (!this.graph) graph.dispose()
            throw error
          }
          this.graph = graph
        } catch {
          if (!request.signal.aborted) this.onError(this.graph
            ? 'The convolution response could not be updated. The previous room response is still active.'
            : 'The convolution response could not be generated. The FDN is still active.')
        } finally {
          if (this.request === request) this.request = undefined
        }
      }, irDebounceMs)
    }
    return this.graph !== undefined
  }

  dispose() {
    this.cancelRequest()
    this.graph?.dispose()
    this.graph = undefined
  }

  private cancelRequest() {
    clearTimeout(this.timer)
    this.timer = undefined
    this.request?.abort()
    this.request = undefined
  }
}
