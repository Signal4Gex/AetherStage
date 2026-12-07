import { clamp } from '../acoustics/raytracer'
import type { AudioEngine } from '../audio/engine'
import { scaleColor, surface } from './canvas-surface'

/** Lowest and highest frequencies on the analyser's log axis. */
export const spectrumMinHz = 24
export const spectrumMaxHz = 20_000
/** Displayed dB range: bars are empty at the floor and full at the ceiling. */
export const spectrumFloorDb = -90
export const spectrumCeilingDb = -10
/** Bars rise instantly and fall at this rate, in dB per second. */
export const spectrumFallDbPerSecond = 30

const labels = [[30, '30'], [60, '60'], [125, '125'], [250, '250'], [500, '500'], [1000, '1k'], [2000, '2k'], [4000, '4k'], [8000, '8k'], [16000, '16k']] as const

/** Fraction 0–1 along the log frequency axis. */
export const logPosition = (hz: number) => Math.log(hz / spectrumMinHz) / Math.log(spectrumMaxHz / spectrumMinHz)

/**
 * FFT bin range for each of `bands` log-spaced bands: `[lo0, hi0, lo1, hi1, ...]`, half-open.
 * Every band holds at least one bin. At low frequencies, where one bin is wider than a band,
 * neighbouring bands share a bin instead of shifting upward.
 */
export function bandBins(bands: number, sampleRate: number, fftSize: number, out = new Uint16Array(bands * 2)) {
  const binCount = fftSize / 2
  const hzPerBin = sampleRate / fftSize
  const ratio = spectrumMaxHz / spectrumMinHz
  for (let i = 0; i < bands; i++) {
    const low = spectrumMinHz * ratio ** (i / bands)
    const high = spectrumMinHz * ratio ** ((i + 1) / bands)
    const lo = clamp(Math.floor(low / hzPerBin), 1, binCount - 1)
    out[i * 2] = lo
    out[i * 2 + 1] = clamp(Math.max(lo + 1, Math.ceil(high / hzPerBin)), lo + 1, binCount)
  }
  return out
}

/** Loudest bin in `[lo, hi)` of a dB spectrum. */
export function bandPeak(spectrum: Float32Array, lo: number, hi: number) {
  let peak = -Infinity
  for (let bin = lo; bin < hi; bin++) if (spectrum[bin] > peak) peak = spectrum[bin]
  return peak
}

/** Next displayed level in dB: jump up to a louder reading, otherwise fall at the fixed rate. */
export const spectrumBallistics = (shown: number, reading: number, dt: number) =>
  Math.max(spectrumFloorDb, reading, shown - spectrumFallDbPerSecond * dt)

/** Spectrum analyser drawn across the bottom of the 3D window from the engine's two `AnalyserNode`s. */
export class SpectrumAnalyser {
  private readonly left = new Float32Array(1024)
  private readonly right = new Float32Array(1024)
  private bins = new Uint16Array(0)
  private shown = new Float32Array(0)
  private start = 0
  private end = 1
  private base = 1
  private sampleRate = 0
  private resting = false
  private readonly plate

  constructor(canvas: HTMLCanvasElement) {
    this.plate = surface(canvas, (ctx, w, h, font) => {
      ctx.fillStyle = '#0b171f'
      ctx.fillRect(0, 0, w, h)
      ctx.font = font
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'left'
      ctx.fillStyle = scaleColor
      ctx.fillText('SPECTRUM', 15, 16)
      ctx.fillText('Hz', 15, h - 11)
      this.start = Math.ceil(30 + ctx.measureText('SPECTRUM').width)
      this.end = w - 26
      this.base = h - 23
      ctx.textAlign = 'center'
      for (const [hz, label] of labels) {
        const x = Math.round(this.x(hz))
        ctx.fillStyle = '#264049'
        ctx.fillRect(x, 1, 1, this.base)
        ctx.fillStyle = scaleColor
        ctx.fillText(label, x, h - 11)
      }
      ctx.fillStyle = '#31464b'
      ctx.fillRect(this.start - 5, this.base, this.end - this.start + 10, 1)
      this.sampleRate = 0
      this.resting = false
    })
  }

  private x(hz: number) { return this.start + (this.end - this.start) * logPosition(hz) }

  /** `dt` in seconds. Reads the analysers only while playing; otherwise the bars fall to rest. */
  draw(engine: AudioEngine, playing: boolean, dt: number) {
    const live = playing && engine.left && engine.right
    if (!live && this.resting) return
    const bands = Math.max(1, Math.floor((this.end - this.start) / 7))
    if (live && (this.shown.length !== bands || this.sampleRate !== engine.sampleRate)) {
      this.sampleRate = engine.sampleRate
      this.bins = bandBins(bands, engine.sampleRate, engine.left!.fftSize, this.bins.length === bands * 2 ? this.bins : undefined)
    }
    if (this.shown.length !== bands) this.shown = new Float32Array(bands).fill(spectrumFloorDb)
    if (live) {
      engine.left!.getFloatFrequencyData(this.left)
      engine.right!.getFloatFrequencyData(this.right)
    }
    const ctx = this.plate.reset()
    const stride = (this.end - this.start) / bands
    let quiet = true
    for (let i = 0; i < bands; i++) {
      const reading = live ? Math.max(bandPeak(this.left, this.bins[i * 2], this.bins[i * 2 + 1]), bandPeak(this.right, this.bins[i * 2], this.bins[i * 2 + 1])) : -Infinity
      const level = this.shown[i] = spectrumBallistics(this.shown[i], reading, dt)
      if (level > spectrumFloorDb) quiet = false
      const reach = (this.base - 2) * clamp((level - spectrumFloorDb) / (spectrumCeilingDb - spectrumFloorDb), 0, 1)
      if (reach < 1) continue
      const fraction = i / bands
      ctx.fillStyle = fraction < .32 ? '#56cbb8' : fraction < .62 ? '#6ab8c5' : '#8d9bd6'
      ctx.fillRect(this.start + i * stride, this.base - reach, stride - 2, reach)
      if (reach > 4) {
        ctx.fillStyle = '#bedfd6'
        ctx.fillRect(this.start + i * stride, this.base - reach - 1, stride - 2, 1)
      }
    }
    this.resting = !live && quiet
  }
}
