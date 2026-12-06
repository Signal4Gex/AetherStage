import { expect, it } from 'vitest'
import { encodeMp3, toInt16 } from '../mp3'

function frameHeaders(bytes: Uint8Array) {
  let frames = 0
  for (let i = 0; i + 1 < bytes.length; i++) if (bytes[i] === 0xff && (bytes[i + 1] & 0xe0) === 0xe0) frames++
  return frames
}

it('encodes a stereo mix to MPEG audio frames near the requested bitrate', () => {
  const rate = 48_000
  const seconds = 2
  const left = new Float32Array(rate * seconds)
  const right = new Float32Array(rate * seconds)
  for (let i = 0; i < left.length; i++) {
    left[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / rate)
    right[i] = 0.5 * Math.sin(2 * Math.PI * 660 * i / rate)
  }
  const fractions: number[] = []
  const parts = encodeMp3(left, right, rate, 320, fraction => fractions.push(fraction))
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) { bytes.set(part, offset); offset += part.length }
  expect(bytes[0]).toBe(0xff)
  expect(bytes[1] & 0xe0).toBe(0xe0)
  expect(frameHeaders(bytes)).toBeGreaterThan(80)
  expect(bytes.length).toBeGreaterThan(320_000 / 8 * seconds * 0.9)
  expect(bytes.length).toBeLessThan(320_000 / 8 * seconds * 1.2)
  expect(fractions.at(-1)).toBe(1)
})

it('clamps, cleans and dithers float samples into 16-bit PCM', () => {
  const out = new Int16Array(4)
  toInt16(Float32Array.of(2, -2, NaN, 0.5), 0, 4, out, () => 0.5)
  expect(Array.from(out)).toEqual([32767, -32767, 0, 16384])
  expect(() => encodeMp3(new Float32Array(2), new Float32Array(1), 48_000)).toThrow(RangeError)
})
