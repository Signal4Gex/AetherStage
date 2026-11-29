import workletUrl from './spatial-processor.ts?worker&url'
import type { Clip } from './spatial-mixer'
import { MAX_EMITTERS } from '../studio/project'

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
  return new AudioWorkletNode(context, 'aetherstage-spatial', {
    numberOfInputs: processorOptions.automation ? 0 : MAX_EMITTERS,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 1,
    channelCountMode: 'explicit',
    channelInterpretation: 'speakers',
    processorOptions,
  })
}
