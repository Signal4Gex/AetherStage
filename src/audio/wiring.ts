import workletUrl from './spatial-processor.ts?worker&url'
import type { Clip } from './spatial-mixer'
import { CONVOLUTION_INPUT, Master } from './parameters'

export interface OfflineAutomation {
  data: Float32Array
  step: number
  contentFrames: number
}

export interface ProcessorOptions {
  initial: Float32Array
  controls?: SharedArrayBuffer
  reports?: SharedArrayBuffer
  automation?: OfflineAutomation
  clips?: Clip[]
}

export type ToProcessor =
  | { type: 'control'; data: Float32Array }
  | { type: 'clip'; clip: Clip }
  | { type: 'clear'; slot: number }
  | { type: 'report-buffer'; data: Float32Array<ArrayBuffer> }

export type FromProcessor =
  | { type: 'control-buffer'; data: Float32Array<ArrayBuffer> }
  | { type: 'report'; data: Float32Array<ArrayBuffer> }

export async function loadProcessor(context: BaseAudioContext) {
  if (!context.audioWorklet) throw new Error('AudioWorklet needs a secure origin. Open AetherStage on localhost.')
  await context.audioWorklet.addModule(workletUrl)
}

export function createProcessor(context: BaseAudioContext, processorOptions: ProcessorOptions) {
  const offline = processorOptions.automation !== undefined
  const wet = !offline || processorOptions.initial[Master.Convolution] === 1
  return new AudioWorkletNode(context, 'aetherstage-spatial', {
    numberOfInputs: offline ? Number(wet) : CONVOLUTION_INPUT + 1,
    numberOfOutputs: wet ? 2 : 1,
    outputChannelCount: wet ? [2, 2] : [2],
    channelCount: 2,
    channelCountMode: 'clamped-max',
    channelInterpretation: 'speakers',
    processorOptions,
  })
}
