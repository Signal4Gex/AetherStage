import { createDemo, createEmitter, MAX_EMITTERS } from '../studio/project'
import { instrumentIds } from './synthesizers'
import { packScene } from './parameters'
import { emptyControl, SpatialMixer } from './spatial-mixer'

self.onmessage = ({ data: rate }: MessageEvent<number>) => {
  const scene = createDemo()
  scene.emitters = []
  scene.playing = true
  for (let i = 0; i < MAX_EMITTERS; i++) {
    const emitter = createEmitter(scene, '', { kind: 'synth', instrument: instrumentIds[i % instrumentIds.length] })
    emitter.center.x = (i % 5) * 0.9 - 2
    scene.emitters.push(emitter)
  }
  const estimates = new Float32Array(2 * (MAX_EMITTERS + 1))
  const control = emptyControl()
  const mixer = new SpatialMixer(rate, true)
  const left = new Float32Array(128)
  const right = new Float32Array(128)
  const inputs: Float32Array[][] = []
  const options = { masking: false }
  function run(blocks: number) {
    const start = performance.now()
    for (let i = 0; i < blocks; i++) {
      mixer.configure(control, 0, 128)
      mixer.render(inputs, left, right)
    }
    return (performance.now() - start) * rate / (10 * 128 * blocks)
  }
  run(500)
  for (let count = MAX_EMITTERS; count >= 0; count--) {
    for (let mode = 0; mode < 2; mode++) {
      options.masking = mode === 1
      packScene(control, scene, 3, undefined, options)
      run(120)
      estimates[count + mode * (MAX_EMITTERS + 1)] = Math.min(run(140), run(140), run(140))
    }
    scene.emitters.pop()
  }
  self.postMessage(estimates)
}
