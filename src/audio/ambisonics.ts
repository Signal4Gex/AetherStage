import { normalizedSample, smoothing } from './dsp'

type GainBuffer = Float32Array | Float64Array | number[]

/** Returns SN3D gains in ACN order [W, Y, Z, X] for angles in radians, reusing `out` when supplied. */
export function foaGains(azimuthRight: number, elevation: number, out?: undefined): Float32Array
/** Writes SN3D gains in ACN order [W, Y, Z, X] into `out` and returns it. */
export function foaGains<T extends GainBuffer>(azimuthRight: number, elevation: number, out: T): T
export function foaGains(azimuthRight: number, elevation: number, out: GainBuffer = new Float32Array(4)): GainBuffer {
  // headRelative() in raytracer.ts is right-positive. AmbiX azimuth is left-positive.
  const ambixAz = 0 - azimuthRight
  const cosElevation = Math.cos(elevation)
  out[0] = 1
  out[1] = Math.sin(ambixAz) * cosElevation
  out[2] = Math.sin(elevation)
  out[3] = Math.cos(ambixAz) * cosElevation
  return out
}

/** Encodes a mono source into four AmbiX channels with sample-by-sample gain smoothing. */
export class FoaEncoder {
  private readonly coefficient: number
  private readonly target = foaGains(0, 0, new Float64Array(4))
  private gainY = 0
  private gainZ = 0
  private gainX = 1

  /** Starts facing forward. A smoothing time of zero applies direction changes immediately. */
  constructor(sampleRate: number, smoothingSeconds = 0.015) {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
      throw new RangeError('Encoder sample rate must be positive and finite.')
    }
    if (!Number.isFinite(smoothingSeconds) || smoothingSeconds < 0) {
      throw new RangeError('Encoder smoothing time must be nonnegative and finite.')
    }
    this.coefficient = smoothingSeconds === 0 ? 1 : smoothing(smoothingSeconds, sampleRate)
  }

  /** Sets the target for a right-positive azimuth and up-positive elevation, in radians. */
  setDirection(azimuthRight: number, elevation: number): void {
    foaGains(azimuthRight, elevation, this.target)
  }

  /** Adds `frames` of mono input to the first `frames` of the four ACN outputs without allocating. */
  process(
    input: Float32Array,
    outW: Float32Array,
    outY: Float32Array,
    outZ: Float32Array,
    outX: Float32Array,
    frames: number,
  ): void {
    const coefficient = this.coefficient
    const targetY = this.target[1]
    const targetZ = this.target[2]
    const targetX = this.target[3]
    let gainY = this.gainY
    let gainZ = this.gainZ
    let gainX = this.gainX

    for (let frame = 0; frame < frames; frame++) {
      gainY += coefficient * (targetY - gainY)
      gainZ += coefficient * (targetZ - gainZ)
      gainX += coefficient * (targetX - gainX)
      const sample = input[frame]
      outW[frame] += sample
      outY[frame] += sample * gainY
      outZ[frame] += sample * gainZ
      outX[frame] += sample * gainX
    }

    this.gainY = gainY
    this.gainZ = gainZ
    this.gainX = gainX
  }

  /** Clears the smoothing history by snapping the gains to the current target direction. */
  reset(): void {
    this.gainY = this.target[1]
    this.gainZ = this.target[2]
    this.gainX = this.target[3]
  }
}

const PCM_SUBFORMAT_GUID = [
  0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00,
  0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71,
]

/** Writes equally long channels as interleaved 24-bit extensible PCM, in the supplied order ([W, Y, Z, X] for AmbiX). */
export function encodeWav24Multi(channels: readonly ArrayLike<number>[], sampleRate: number): Uint8Array {
  const channelCount = channels.length
  const blockAlign = channelCount * 3
  if (channelCount === 0 || blockAlign > 0xffff) {
    throw new RangeError('Invalid channel count for 24-bit PCM WAV.')
  }
  const frames = channels[0].length
  for (const channel of channels) {
    if (channel.length !== frames) throw new RangeError('WAV channels must all have the same length.')
  }
  const byteRate = sampleRate * blockAlign
  if (!Number.isInteger(sampleRate) || sampleRate <= 0 || byteRate > 0xffffffff) {
    throw new RangeError('Invalid sample rate for 24-bit PCM WAV.')
  }

  const headerSize = 68
  const dataSize = frames * blockAlign
  const padding = dataSize % 2
  const riffSize = headerSize - 8 + dataSize + padding
  if (riffSize > 0xffffffff) throw new RangeError('The mix is too large for standard RIFF WAV.')

  const bytes = new Uint8Array(riffSize + 8)
  const view = new DataView(bytes.buffer)
  function fourCc(offset: number, value: string) {
    for (let i = 0; i < 4; i++) bytes[offset + i] = value.charCodeAt(i)
  }

  fourCc(0, 'RIFF')
  view.setUint32(4, riffSize, true)
  fourCc(8, 'WAVE')
  fourCc(12, 'fmt ')
  view.setUint32(16, 40, true)
  view.setUint16(20, 0xfffe, true) // WAVE_FORMAT_EXTENSIBLE
  view.setUint16(22, channelCount, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, 24, true)
  view.setUint16(36, 22, true) // cbSize
  view.setUint16(38, 24, true) // Valid bits per sample
  view.setUint32(40, 0, true) // No speaker positions are assigned.
  bytes.set(PCM_SUBFORMAT_GUID, 44)
  fourCc(60, 'data')
  view.setUint32(64, dataSize, true)

  let offset = headerSize
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      const pcm = Math.round(normalizedSample(channels[channel][frame]) * 0x7fffff)
      bytes[offset++] = pcm & 0xff
      bytes[offset++] = (pcm >> 8) & 0xff
      bytes[offset++] = (pcm >> 16) & 0xff
    }
  }
  return bytes
}
