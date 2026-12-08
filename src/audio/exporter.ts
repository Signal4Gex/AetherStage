import { normalizedSample } from './dsp'
import { encodeWav24Multi } from './ambisonics'
import { ConvolutionReturn, requestRoomImpulse } from './convolution'
import { toClip } from './engine'
import { CONTROL_SIZE, packScene } from './parameters'
import type { Mp3Reply, Mp3Request } from './mp3.worker'
import { roomImpulseRequest } from './room-impulse'
import { LIMIT_CEILING } from './spatial-mixer'
import { createProcessor, loadProcessor } from './wiring'
import { decayProfile, type Project } from '../studio/project'

export const EXPORT_RATE = 48_000

export function encodeWav24(left: Float32Array, right: Float32Array, rate = EXPORT_RATE) {
  if (left.length !== right.length) throw new RangeError('Stereo WAV channels need the same frame count.')
  const size = left.length * 6
  if (size > 0xffffffff - 36) throw new RangeError('The mix is too large for standard RIFF WAV.')
  const bytes = new Uint8Array(44 + size)
  const view = new DataView(bytes.buffer)
  function fourCc(offset: number, value: string) {
    for (let i = 0; i < 4; i++) bytes[offset + i] = value.charCodeAt(i)
  }
  fourCc(0, 'RIFF')
  view.setUint32(4, 36 + size, true)
  fourCc(8, 'WAVE')
  fourCc(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 2, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 6, true)
  view.setUint16(32, 6, true)
  view.setUint16(34, 24, true)
  fourCc(36, 'data')
  view.setUint32(40, size, true)

  function sample(offset: number, input: number) {
    const value = normalizedSample(input)
    const pcm = Math.round(value * (value < 0 ? 0x800000 : 0x7fffff))
    bytes[offset] = pcm & 255
    bytes[offset + 1] = (pcm >> 8) & 255
    bytes[offset + 2] = (pcm >> 16) & 255
  }
  for (let i = 0; i < left.length; i++) {
    sample(44 + i * 6, left[i])
    sample(47 + i * 6, right[i])
  }
  return bytes
}

export type ExportFormat = 'wav' | 'mp3' | 'ambix'

/** Renders the arrangement and its reverb tail offline; progress runs from 0 to 1 over the render. */
async function renderMix(project: Project, progress: (fraction: number) => void, ambisonic = false) {
  const snapshot: Project = {
    ...project, playing: true, startBeat: 0, listener: { ...project.listener }, room: { ...project.room },
    emitters: project.emitters.map(emitter => ({ ...emitter, center: { ...emitter.center }, source: { ...emitter.source } })),
  }
  progress(0)
  const seconds = snapshot.bars * 4 * 60 / snapshot.bpm
  const contentFrames = Math.round(seconds * EXPORT_RATE)
  const decay = decayProfile(snapshot)
  const impulse = snapshot.reverb === 'conv' ? await requestRoomImpulse(roomImpulseRequest(snapshot, EXPORT_RATE)) : undefined
  const tailFrames = impulse
    ? impulse.left.length + Math.round(0.002 * EXPORT_RATE)
    : Math.round(EXPORT_RATE * Math.min(5, Math.max(0.7, decay.low, decay.high)))
  const total = contentFrames + tailFrames
  const context = new OfflineAudioContext(ambisonic ? 4 : 2, total, EXPORT_RATE)
  // AmbiX channels are components, not speakers: pass them straight through.
  context.destination.channelInterpretation = 'discrete'
  const step = 128 * 12
  const blocks = Math.ceil(contentFrames / step)
  const data = new Float32Array(blocks * CONTROL_SIZE)
  const options = { offline: true }
  await loadProcessor(context)
  // Yield during long choreography compilation so the transport and progress stay interactive.
  for (let i = 0; i < blocks; i++) {
    const seconds = i * step / EXPORT_RATE
    packScene(data.subarray(i * CONTROL_SIZE, (i + 1) * CONTROL_SIZE), snapshot, seconds * snapshot.bpm / 60, undefined, options)
    if ((i + 1) % 160 === 0) {
      progress(0.13 * (i + 1) / blocks)
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    }
  }
  progress(0.14)
  const clips = snapshot.emitters.flatMap(emitter => emitter.source.kind === 'stem' ? [toClip(emitter.slot, emitter.source.stem)] : [])
  const node = createProcessor(context, { initial: data.slice(0, CONTROL_SIZE), automation: { data, step, contentFrames }, clips, ambisonic })
  let convolution: ConvolutionReturn | undefined
  try {
    if (impulse) {
      convolution = new ConvolutionReturn(context, node, 0)
      convolution.install(impulse)
    }
    node.connect(context.destination)
    let renderError: ((reason: unknown) => void) | undefined
    const failed = new Promise<never>((_, reject) => { renderError = reject })
    node.onprocessorerror = () => renderError?.(new Error('The spatial processor could not complete the offline bounce.'))
    for (let i = 1; i < 10; i++) {
      const time = Math.floor(total * i / (10 * 128)) * 128 / EXPORT_RATE
      void context.suspend(time).then(() => {
        progress(0.14 + i * 0.086)
        return context.resume()
      }).catch(error => renderError?.(error))
    }
    const buffer = await Promise.race([context.startRendering(), failed])
    progress(1)
    return buffer
  } finally {
    convolution?.dispose()
    node.port.close()
  }
}

/** Bounces the mix to 24-bit / 48 kHz WAV. */
export async function bounceWav(project: Project, progress: (fraction: number) => void) {
  const buffer = await renderMix(project, fraction => progress(fraction * 0.94))
  await new Promise<void>(resolve => setTimeout(resolve, 0))
  const bytes = encodeWav24(buffer.getChannelData(0), buffer.getChannelData(1))
  progress(1)
  return new Blob([bytes], { type: 'audio/wav' })
}

/**
 * Scales all channels by one gain so the loudest sample sits at the ceiling (never boosts), keeping AmbiX
 * component ratios, and so the spatial image, intact. Returns the gain applied.
 */
export function limitLinked(channels: readonly Float32Array[], ceiling: number) {
  let peak = 0
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) peak = Math.max(peak, Math.abs(channel[i]))
  }
  const gain = peak > ceiling ? ceiling / peak : 1
  if (gain < 1) for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] *= gain
  return gain
}

/**
 * Bounces first-order AmbiX (ACN W, Y, Z, X; SN3D) as 4-channel 24-bit / 48 kHz WAV for 360° video and
 * head-tracked players. Directions are relative to the listener's head, as in the binaural mix.
 */
export async function bounceAmbix(project: Project, progress: (fraction: number) => void) {
  const buffer = await renderMix(project, fraction => progress(fraction * 0.94), true)
  await new Promise<void>(resolve => setTimeout(resolve, 0))
  const channels = [0, 1, 2, 3].map(channel => buffer.getChannelData(channel))
  limitLinked(channels, LIMIT_CEILING)
  const bytes = encodeWav24Multi(channels, EXPORT_RATE)
  progress(1)
  return new Blob([bytes as BlobPart], { type: 'audio/wav' })
}

/** Bounces the mix to a 320 kbps stereo MP3, encoding in a worker. */
export async function bounceMp3(project: Project, progress: (fraction: number) => void) {
  const buffer = await renderMix(project, fraction => progress(fraction * 0.7))
  const worker = new Worker(new URL('./mp3.worker.ts', import.meta.url), { type: 'module' })
  try {
    const left = buffer.getChannelData(0).slice()
    const right = buffer.getChannelData(1).slice()
    const parts = await new Promise<Uint8Array[]>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<Mp3Reply>) => {
        if (data.type === 'progress') progress(0.7 + 0.3 * data.fraction)
        else if (data.type === 'done') resolve(data.parts)
        else reject(new Error(data.message))
      }
      worker.onerror = () => reject(new Error('The MP3 encoder could not start.'))
      const request: Mp3Request = { left, right, rate: EXPORT_RATE, kbps: 320 }
      worker.postMessage(request, [left.buffer, right.buffer])
    })
    return new Blob(parts as BlobPart[], { type: 'audio/mpeg' })
  } finally {
    worker.terminate()
  }
}
