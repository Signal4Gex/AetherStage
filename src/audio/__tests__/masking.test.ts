import { describe, expect, it } from 'vitest'
import { MASK_BANDS, maskBandEdge, OctaveMeter } from '../masking'
import { packScene, REPORT_SIZE, VOICE_MASK_OFFSET } from '../parameters'
import { emptyControl, SpatialMixer } from '../spatial-mixer'
import { createDemo, createEmitter } from '../../studio/project'

const rate = 48_000

describe('octave masking meter', () => {
  it('puts an antiphase stereo tone in its own octave at all ten band centers', () => {
    const meter = new OctaveMeter(rate)
    for (let band = 0; band < MASK_BANDS; band++) {
      meter.reset()
      const hz = Math.sqrt(maskBandEdge(band, rate) * maskBandEdge(band + 1, rate))
      for (let i = 0; i < rate; i++) {
        const sample = 0.1 * Math.sin(2 * Math.PI * hz * i / rate)
        meter.tick(sample, -sample)
      }
      expect(meter.power[band]).toBe(Math.max(...meter.power))
      expect(meter.power[band]).toBeGreaterThan(0.002)
      expect(meter.power[band]).toBeLessThan(0.006)
    }
  })

  it('routes masking to the voice slot and clears muted and disabled levels', () => {
    const project = createDemo()
    project.emitters = []
    project.playing = true
    const emitter = createEmitter(project, 'Mic', { kind: 'mic' })
    emitter.slot = 5
    project.emitters.push(emitter)
    const control = emptyControl()
    const mixer = new SpatialMixer(rate, true)
    const mic = new Float32Array(128)
    const inputs = Array.from({ length: 6 }, (_, slot) => slot === 5 ? [mic] : [])
    const left = new Float32Array(128)
    const right = new Float32Array(128)
    const report = new Float32Array(REPORT_SIZE)
    const bandPower = (slot: number) => report[VOICE_MASK_OFFSET + slot * MASK_BANDS + 5]
    const render = (masking: boolean, blocks: number) => {
      packScene(control, project, 0, undefined, false, masking)
      for (let block = 0; block < blocks; block++) {
        for (let i = 0; i < mic.length; i++) mic[i] = Math.sin(2 * Math.PI * 1050 * (block * mic.length + i) / rate)
        mixer.configure(control, 0, mic.length)
        mixer.render(inputs, left, right)
      }
      mixer.report(report, 0, 0)
    }
    render(false, 180)
    expect(bandPower(5)).toBe(0)
    render(true, 180)
    expect(bandPower(5)).toBeGreaterThan(0.001)
    expect(bandPower(4)).toBe(0)
    emitter.mute = true
    render(true, 1)
    expect(bandPower(5)).toBe(0)
    emitter.mute = false
    render(true, 180)
    expect(bandPower(5)).toBeGreaterThan(0.001)
    render(false, 1)
    expect(bandPower(5)).toBe(0)
  })
})
