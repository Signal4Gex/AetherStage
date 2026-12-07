import { describe, expect, it } from 'vitest'
import { MASK_BANDS } from '../../audio/masking'
import { REPORT_SIZE, VOICE_MASK_OFFSET } from '../../audio/parameters'
import { bandBins, bandIsMasked, bandPeak, logPosition, spectrumBallistics, spectrumFallDbPerSecond, spectrumFloorDb } from '../spectrum'
import { ballistics, dbfsToVu, vuAngle, vuAngles, vuIntegrationSeconds, vuMarks, vuPosition, vuReferenceDb } from '../vu'

describe('VU meter', () => {
  it('puts 0 VU exactly on the printed 0 mark', () => {
    expect(vuAngle(0)).toBe(vuAngles[vuMarks.indexOf(0)])
  })

  it('interpolates between printed marks and clamps at the scale ends', () => {
    expect(vuAngle(-20)).toBe(vuAngles[0])
    expect(vuAngle(-60)).toBe(vuAngles[0])
    expect(vuAngle(3)).toBe(vuAngles.at(-1))
    expect(vuAngle(12)).toBe(vuAngles.at(-1))
    const halfway = vuAngle(-15)
    expect(halfway).toBeCloseTo((vuAngles[0] + vuAngles[1]) / 2, 10)
  })

  it('is monotonic across the scale', () => {
    let previous = -Infinity
    for (let vu = -25; vu <= 5; vu += 0.25) {
      const angle = vuAngle(vu)
      expect(angle).toBeGreaterThanOrEqual(previous)
      previous = angle
    }
  })

  it('aligns 0 VU with -18 dBFS RMS', () => {
    expect(vuReferenceDb).toBe(-18)
    expect(dbfsToVu(-18)).toBe(0)
    const atReference = vuPosition(10 ** (-18 / 20))
    const atZeroMark = vuPosition(10 ** ((vuReferenceDb + 0) / 20))
    expect(atReference).toBeCloseTo(atZeroMark, 10)
    expect(vuPosition(0)).toBe(0)
    expect(vuPosition(1)).toBe(1)
  })

  it('reaches 99% of a step in the integration time, independent of frame rate', () => {
    expect(ballistics(0, 1, vuIntegrationSeconds)).toBeCloseTo(0.99, 6)
    let stepped = 0
    for (let i = 0; i < 18; i++) stepped = ballistics(stepped, 1, vuIntegrationSeconds / 18)
    expect(stepped).toBeCloseTo(0.99, 6)
    expect(ballistics(0.4, 1, 0)).toBe(0.4)
    expect(ballistics(1, 0, 10)).toBeLessThan(1e-6)
  })
})

describe('spectrum analyser', () => {
  it('flags comparable audible tracks even when a louder track shares the band', () => {
    const levels = new Float32Array(REPORT_SIZE)
    const tracks = [{ slot: 0 }, { slot: 4 }, { slot: 7 }]
    const set = (slot: number, db: number) => { levels[VOICE_MASK_OFFSET + slot * MASK_BANDS + 5] = 10 ** (db / 10) }
    set(0, -10)
    set(4, -34)
    set(7, -39)
    expect(bandIsMasked(levels, 5, tracks)).toBe(true)
    expect(bandIsMasked(levels, 4, tracks)).toBe(false)
    set(7, -41)
    expect(bandIsMasked(levels, 5, tracks)).toBe(false)
    set(4, -30)
    set(7, -37)
    expect(bandIsMasked(levels, 5, tracks)).toBe(false)
  })
  const sampleRate = 48_000
  const fftSize = 2048

  it('maps every band to a non-empty, ordered bin range inside the FFT', () => {
    for (const bands of [1, 24, 160]) {
      const bins = bandBins(bands, sampleRate, fftSize)
      expect(bins.length).toBe(bands * 2)
      for (let i = 0; i < bands; i++) {
        const lo = bins[i * 2]
        const hi = bins[i * 2 + 1]
        expect(lo).toBeGreaterThanOrEqual(1)
        expect(hi).toBeGreaterThan(lo)
        expect(hi).toBeLessThanOrEqual(fftSize / 2)
        if (i) expect(lo).toBeGreaterThanOrEqual(bins[i * 2 - 2])
      }
    }
  })

  it('puts 1 kHz in the band whose bins contain it', () => {
    const bands = 120
    const bins = bandBins(bands, sampleRate, fftSize)
    const band = Math.floor(logPosition(1000) * bands)
    const bin = 1000 * fftSize / sampleRate
    expect(bins[band * 2]).toBeLessThanOrEqual(Math.floor(bin))
    expect(bins[band * 2 + 1]).toBeGreaterThan(Math.floor(bin))
  })

  it('reads the loudest bin in a band', () => {
    const spectrum = new Float32Array([-100, -80, -40, -60, -20])
    expect(bandPeak(spectrum, 1, 4)).toBe(-40)
    expect(bandPeak(spectrum, 4, 5)).toBe(-20)
  })

  it('rises instantly, falls at a fixed rate and rests at the floor', () => {
    expect(spectrumBallistics(-80, -20, 1 / 60)).toBe(-20)
    expect(spectrumBallistics(-20, -Infinity, 0.5)).toBeCloseTo(-20 - spectrumFallDbPerSecond * 0.5, 6)
    expect(spectrumBallistics(-85, -Infinity, 10)).toBe(spectrumFloorDb)
  })
})
