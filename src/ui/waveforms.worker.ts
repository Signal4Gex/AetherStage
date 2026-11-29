import { instrumentIds, Synthesizer, type Instrument } from '../audio/synthesizers'

const previewBeats = 16

self.onmessage = ({ data }: MessageEvent<{ instrument: Instrument; bpm: number; key: string }>) => {
  const rate = 12_000
  const beatStep = data.bpm / (60 * rate)
  const length = Math.ceil(previewBeats / beatStep)
  const instrument = instrumentIds.indexOf(data.instrument)
  const synth = new Synthesizer(rate, 0x315fba71)
  let peaks = new Float32Array(2048)
  for (let i = 0; i < length; i++) {
    const sample = synth.tick(instrument, i * beatStep)
    const bin = Math.floor(i / length * peaks.length)
    peaks[bin] = Math.max(peaks[bin], Math.abs(sample) + Math.abs(synth.spread))
  }
  const levels = [peaks]
  while (peaks.length > 1) {
    const next = new Float32Array(peaks.length / 2)
    for (let i = 0; i < next.length; i++) next[i] = Math.max(peaks[2 * i], peaks[2 * i + 1])
    levels.push(next)
    peaks = next
  }
  self.postMessage({ key: data.key, levels })
}
