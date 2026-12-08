import { describe, expect, it } from 'vitest'
import { encodeWav24Multi, FoaEncoder, foaGains } from '../ambisonics'

const sampleRate = 48_000

function outputBuffers(frames: number, fill = 0) {
  return [
    new Float32Array(frames).fill(fill),
    new Float32Array(frames).fill(fill),
    new Float32Array(frames).fill(fill),
    new Float32Array(frames).fill(fill),
  ] as const
}

describe('AmbiX gains', () => {
  it('uses ACN order and SN3D gains for front, left, right, and up', () => {
    expect(Array.from(foaGains(0, 0))).toEqual([1, 0, 0, 1])
    const directions = [
      { azimuth: -Math.PI / 2, elevation: 0, expected: [1, 1, 0, 0] },
      { azimuth: Math.PI / 2, elevation: 0, expected: [1, -1, 0, 0] },
      { azimuth: 0, elevation: Math.PI / 2, expected: [1, 0, 1, 0] },
    ]
    for (const { azimuth, elevation, expected } of directions) {
      foaGains(azimuth, elevation).forEach((gain, channel) => {
        expect(gain).toBeCloseTo(expected[channel], 7)
      })
    }
  })

  it('writes into the supplied gain buffer and preserves unit directional power', () => {
    const gains = new Float64Array(5).fill(42)
    for (let azimuthStep = -16; azimuthStep <= 16; azimuthStep++) {
      for (let elevationStep = -8; elevationStep <= 8; elevationStep++) {
        const azimuth = azimuthStep * Math.PI / 16
        const elevation = elevationStep * Math.PI / 16
        expect(foaGains(azimuth, elevation, gains)).toBe(gains)
        const [w, y, z, x] = gains
        expect(w).toBe(1)
        expect(y * y + z * z + x * x).toBeCloseTo(1, 14)
      }
    }
    expect(gains[4]).toBe(42)
  })
})

describe('FoaEncoder', () => {
  it('adds into all four channels and converges after five time constants', () => {
    const smoothingSeconds = 0.01
    const frames = Math.round(5 * smoothingSeconds * sampleRate)
    const input = new Float32Array(frames).fill(0.5)
    const initialOutput = 0.25
    const outputs = outputBuffers(frames + 1, initialOutput)
    const encoder = new FoaEncoder(sampleRate, smoothingSeconds)
    const azimuth = -Math.PI / 3
    const elevation = Math.PI / 6
    encoder.setDirection(azimuth, elevation)
    encoder.process(input, ...outputs, frames)

    const front = foaGains(0, 0)
    const target = foaGains(azimuth, elevation)
    outputs.forEach((output, channel) => {
      const expectedGain = target[channel] + (front[channel] - target[channel]) * Math.exp(-5)
      const actualGain = (output[frames - 1] - initialOutput) / 0.5
      expect(actualGain).toBeCloseTo(expectedGain, 6)
      expect(Math.abs(actualGain - target[channel])).toBeLessThan(0.01)
      expect(output[frames]).toBe(initialOutput)
    })
  })

  it('slews a front-to-back jump without a discontinuity across process calls', () => {
    const encoder = new FoaEncoder(sampleRate)
    const blockSize = 128
    const input = new Float32Array(blockSize).fill(1)
    const outputs = outputBuffers(blockSize)
    encoder.process(input, ...outputs, blockSize)
    let previousX = outputs[3][blockSize - 1]
    expect(previousX).toBe(1)

    encoder.setDirection(Math.PI, 0)
    let maxStep = 0
    for (let block = 0; block < 29; block++) {
      outputs.forEach(output => output.fill(0))
      encoder.process(input, ...outputs, blockSize)
      expect(outputs[0][0]).toBe(1)
      for (const x of outputs[3]) {
        maxStep = Math.max(maxStep, Math.abs(x - previousX))
        previousX = x
      }
    }
    const firstStep = 2 * -Math.expm1(-1 / (0.015 * sampleRate))
    expect(maxStep).toBeCloseTo(firstStep, 7)
    expect(maxStep).toBeLessThan(0.003)
    expect(previousX).toBeCloseTo(-1 + 2 * Math.exp(-29 * blockSize / (0.015 * sampleRate)), 6)
  })

  it('resets the gain history to the current target direction', () => {
    const encoder = new FoaEncoder(sampleRate)
    encoder.setDirection(-Math.PI / 2, 0)
    encoder.process(Float32Array.of(1), ...outputBuffers(1), 1)
    encoder.reset()

    const outputs = outputBuffers(1)
    encoder.process(Float32Array.of(1), ...outputs, 1)
    expect(outputs[0][0]).toBe(1)
    expect(outputs[1][0]).toBe(1)
    expect(outputs[2][0]).toBe(0)
    expect(outputs[3][0]).toBeCloseTo(0, 7)
  })
})

describe('encodeWav24Multi', () => {
  it('writes a four-channel extensible PCM header and interleaves [W, Y, Z, X]', () => {
    const channels = [
      Float32Array.of(0.25, 2, NaN),
      Float32Array.of(-0.5, -2, Infinity),
      Float32Array.of(0.75, 0, -Infinity),
      Float32Array.of(-1, 1, 0.5),
    ]
    const wav = encodeWav24Multi(channels, sampleRate)
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
    const fourCc = (offset: number) => String.fromCharCode(...wav.subarray(offset, offset + 4))
    expect(wav.length).toBe(104)
    expect(fourCc(0)).toBe('RIFF')
    expect(view.getUint32(4, true)).toBe(wav.length - 8)
    expect(fourCc(8)).toBe('WAVE')
    expect(fourCc(12)).toBe('fmt ')
    expect(view.getUint32(16, true)).toBe(40)
    expect(view.getUint16(20, true)).toBe(0xfffe)
    expect(view.getUint16(22, true)).toBe(4)
    expect(view.getUint32(24, true)).toBe(48_000)
    expect(view.getUint32(28, true)).toBe(576_000)
    expect(view.getUint16(32, true)).toBe(12)
    expect(view.getUint16(34, true)).toBe(24)
    expect(view.getUint16(36, true)).toBe(22)
    expect(view.getUint16(38, true)).toBe(24)
    expect(view.getUint32(40, true)).toBe(0)
    expect(Array.from(wav.subarray(44, 60))).toEqual([
      0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00,
      0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71,
    ])
    expect(fourCc(60)).toBe('data')
    expect(view.getUint32(64, true)).toBe(36)

    const expectedFrames = [
      [0.25, -0.5, 0.75, -1],
      [1, -1, 0, 1],
      [0, 0, 0, 0.5],
    ]
    const fullScale = 8_388_607
    expectedFrames.forEach((frame, frameIndex) => {
      frame.forEach((sample, channel) => {
        const offset = 68 + (frameIndex * 4 + channel) * 3
        const pcm = view.getUint16(offset, true) + view.getInt8(offset + 2) * 65_536
        expect(pcm).toBe(Math.round(sample * fullScale))
        expect(Math.abs(pcm / fullScale - sample)).toBeLessThanOrEqual(1 / fullScale)
      })
    })
  })

  it('pads an odd-sized data chunk without counting the pad byte in the data size', () => {
    const wav = encodeWav24Multi([Float32Array.of(0.5)], sampleRate)
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
    expect(wav.length).toBe(72)
    expect(view.getUint32(4, true)).toBe(64)
    expect(view.getUint32(64, true)).toBe(3)
    expect(Array.from(wav.subarray(68))).toEqual([0, 0, 64, 0])
  })

  it('rejects channels of different lengths', () => {
    const channels = [new Float32Array(2), new Float32Array(2), new Float32Array(1), new Float32Array(2)]
    expect(() => encodeWav24Multi(channels, sampleRate)).toThrow('WAV channels must all have the same length.')
  })
})
