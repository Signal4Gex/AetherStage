/** MP3 encoding with LAME (via @breezystack/lamejs), shared by the export worker and the tests. */
import { Mp3Encoder } from '@breezystack/lamejs'
import { normalizedSample } from './dsp'

/** One MPEG-1 Layer III frame is 1152 samples; encoding in multiples keeps LAME's internal buffering minimal. */
const CHUNK = 1152 * 16

/** Converts clamped float samples to 16-bit PCM with triangular dither so quiet fades don't band. */
export function toInt16(input: Float32Array, start: number, end: number, out: Int16Array, random = Math.random) {
  for (let i = start; i < end; i++) {
    const dither = (random() - random()) / 32768
    const value = Math.round(normalizedSample(normalizedSample(input[i]) + dither) * 32767)
    out[i - start] = value
  }
}

/** Encodes a stereo mix to a constant-bitrate MP3 and reports progress from 0 to 1. */
export function encodeMp3(left: Float32Array, right: Float32Array, rate: number, kbps = 320, progress?: (fraction: number) => void) {
  if (left.length !== right.length) throw new RangeError('Stereo MP3 channels need the same frame count.')
  const encoder = new Mp3Encoder(2, rate, kbps)
  const l = new Int16Array(CHUNK)
  const r = new Int16Array(CHUNK)
  const parts: Uint8Array[] = []
  for (let start = 0; start < left.length; start += CHUNK) {
    const end = Math.min(left.length, start + CHUNK)
    toInt16(left, start, end, l)
    toInt16(right, start, end, r)
    const frames = end - start
    const chunk = encoder.encodeBuffer(l.subarray(0, frames), r.subarray(0, frames))
    if (chunk.length) parts.push(chunk.slice())
    if (progress && (start / CHUNK) % 32 === 0) progress(end / left.length)
  }
  const tail = encoder.flush()
  if (tail.length) parts.push(tail.slice())
  progress?.(1)
  return parts
}
