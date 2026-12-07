import { clamp } from '../acoustics/raytracer'
import { NumericPill } from '../ui/controls/NumericPill'
import type { Emitter, Project } from '../studio/project'
import { canvasFont } from './type'

const previewBeats = 16
const ruler = 31
const minimumLane = 36
const minimumBar = 34

export class KitArrangement {
  private readonly scroll: HTMLElement
  private readonly inner: HTMLElement
  private readonly labels: HTMLElement
  private readonly track: HTMLElement
  private readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  private readonly playhead: HTMLElement
  private readonly length: NumericPill
  private readonly worker = new Worker(new URL('../ui/waveforms.worker.ts', import.meta.url), { type: 'module' })
  private readonly cache = new Map<string, Float32Array[]>()
  private readonly queued = new Set<string>()
  private readonly resize: ResizeObserver
  private beat = 9
  private reported = -1
  private selected = 0
  private width = 1
  private height = 1
  private row = minimumLane
  private zoom = 1
  private font = ''

  constructor(private readonly host: HTMLElement, private readonly project: Project,
    private readonly seek: (beat: number) => void, private readonly select: (slot: number) => void) {
    host.innerHTML = `
      <div class="panel-heading timeline-heading">
        <h2>ARRANGEMENT</h2>
        <div class="timeline-legend"><i aria-hidden="true"></i> TRAJECTORY CYCLE</div>
        <div class="timeline-config"><span>LOOP LENGTH</span><div data-length></div><span>BARS</span></div>
      </div>
      <div class="arrangement-scroll">
        <div class="arrangement-inner">
          <div class="lane-console"><div class="lane-ruler">CHANNEL</div><div class="lane-labels"></div></div>
          <div class="wave-track" role="slider" tabindex="0" aria-label="Playhead position" aria-valuemin="0">
            <canvas aria-hidden="true"></canvas><div class="playhead" aria-hidden="true"></div>
          </div>
        </div>
      </div>`
    this.scroll = host.querySelector('.arrangement-scroll')!
    this.inner = host.querySelector('.arrangement-inner')!
    this.labels = host.querySelector('.lane-labels')!
    this.track = host.querySelector('.wave-track')!
    this.canvas = this.track.querySelector('canvas')!
    this.ctx = this.canvas.getContext('2d')!
    this.playhead = this.track.querySelector('.playhead')!
    this.length = new NumericPill(host.querySelector('[data-length]')!, 'Loop length in bars', value => {
      project.bars = clamp(Math.round(value), 1, 64)
      this.refresh()
      this.seek(Math.min(this.beat, project.bars * 4 - .01))
    }, 0)
    this.worker.onmessage = ({ data }: MessageEvent<{ key: string; levels: Float32Array[] }>) => {
      this.queued.delete(data.key)
      if (this.cache.size >= 24) this.cache.delete(this.cache.keys().next().value!)
      this.cache.set(data.key, data.levels)
      this.draw()
    }
    const scrub = (event: PointerEvent) => {
      const rect = this.track.getBoundingClientRect()
      this.seek(clamp((event.clientX - rect.left) / rect.width * project.bars * 4, 0, project.bars * 4 - .01))
    }
    this.track.addEventListener('pointerdown', event => {
      if (event.button !== 0) return
      this.track.setPointerCapture(event.pointerId)
      this.track.focus({ preventScroll: true })
      scrub(event)
    })
    this.track.addEventListener('pointermove', event => {
      if (this.track.hasPointerCapture(event.pointerId)) scrub(event)
    })
    this.track.addEventListener('keydown', event => {
      const step = event.shiftKey ? 4 : .25
      if (event.key === '+' || event.key === '=' || event.key === '-') {
        event.preventDefault()
        this.zoom = clamp(this.zoom * (event.key === '-' ? .8 : 1.25), 1, 8)
        this.measure()
        return
      }
      const beat = event.key === 'ArrowRight' ? this.beat + step : event.key === 'ArrowLeft' ? this.beat - step
        : event.key === 'Home' ? 0 : event.key === 'End' ? project.bars * 4 - .01 : undefined
      if (beat === undefined) return
      event.preventDefault()
      this.seek(clamp(beat, 0, project.bars * 4 - .01))
    })
    this.resize = new ResizeObserver(this.measure)
    this.resize.observe(this.scroll)
    this.refresh()
    void document.fonts.ready.then(this.measure)
  }

  refresh() {
    this.length.set(this.project.bars)
    this.track.setAttribute('aria-valuemax', String(this.project.bars * 4))
    const solo = this.project.emitters.some(emitter => emitter.solo)
    this.labels.replaceChildren(...this.project.emitters.map((emitter, index) => {
      const label = document.createElement('button')
      label.type = 'button'
      label.className = 'wave-label'
      label.dataset.slot = String(emitter.slot)
      label.style.setProperty('--source-color', emitter.color)
      label.classList.toggle('quiet', emitter.mute || (solo && !emitter.solo))
      label.setAttribute('aria-pressed', String(this.selected === emitter.slot))
      const number = document.createElement('i')
      number.textContent = String(index + 1).padStart(2, '0')
      const name = document.createElement('span')
      name.textContent = emitter.name
      label.append(number, name)
      label.addEventListener('click', () => this.select(emitter.slot))
      return label
    }))
    this.measure()
  }

  setSelected(slot: number) {
    this.selected = slot
    for (const button of this.labels.children) button.setAttribute('aria-pressed', String(Number((button as HTMLElement).dataset.slot) === slot))
    this.draw()
  }

  private measure = () => {
    this.host.style.setProperty('--ruler-height', `${ruler}px`)
    this.row = Math.max(minimumLane, Math.floor((this.scroll.clientHeight - ruler) / Math.max(this.project.emitters.length, 4)))
    this.host.style.setProperty('--lane-height', `${this.row}px`)
    const left = this.inner.firstElementChild?.getBoundingClientRect().width ?? 170
    const content = Math.max(1, this.scroll.clientWidth - left)
    const extent = Math.max(content, this.project.bars * minimumBar) * this.zoom
    this.inner.style.minWidth = `${extent + left}px`
    this.width = Math.max(1, this.track.clientWidth)
    this.height = Math.max(this.scroll.clientHeight, ruler + this.project.emitters.length * this.row)
    this.track.style.height = `${this.height}px`
    const dpr = Math.min(window.devicePixelRatio, 1.5)
    this.canvas.width = Math.round(this.width * dpr)
    this.canvas.height = Math.round(this.height * dpr)
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    this.font = canvasFont(this.ctx)
    this.draw()
    this.update(this.beat)
  }

  private waveform(emitter: Emitter) {
    if (emitter.source.kind !== 'synth') return
    const { instrument } = emitter.source
    const bpm = this.project.bpm
    const key = `${instrument}/${bpm}`
    const cached = this.cache.get(key)
    if (!cached && !this.queued.has(key)) {
      this.queued.add(key)
      this.worker.postMessage({ key, instrument, bpm })
    }
    return cached
  }

  private draw() {
    const { ctx, width, height, row } = this
    const { emitters, bars } = this.project
    const beats = 4 * bars
    const beatWidth = width / beats
    const solo = emitters.some(emitter => emitter.solo)
    ctx.fillStyle = '#111a17'
    ctx.fillRect(0, 0, width, height)
    for (let i = 0; i < emitters.length; i++) {
      const emitter = emitters[i]
      ctx.fillStyle = emitter.slot === this.selected ? '#1a2c25' : i % 2 ? '#19221e' : '#151f1c'
      ctx.fillRect(0, ruler + row * i, width, row - 1)
    }
    ctx.fillStyle = '#25302b'
    ctx.fillRect(0, 0, width, ruler)
    ctx.font = this.font
    ctx.textBaseline = 'middle'
    for (let beat = 0; beat < beats; beat++) {
      const bar = beat / 4
      const major = Number.isInteger(bar)
      const x = Math.round(beat * beatWidth)
      ctx.fillStyle = major ? '#47584d' : '#2b3c33'
      ctx.fillRect(x, major ? 0 : ruler - 6, 1, height)
      if (major) {
        ctx.fillStyle = '#bfc2c2'
        ctx.fillText(String(bar + 1).padStart(2, '0'), x + 7, ruler / 2)
      }
    }
    for (let i = 0; i < emitters.length; i++) {
      const emitter = emitters[i]
      const top = ruler + i * row
      const center = top + row / 2
      const quiet = emitter.mute || (solo && !emitter.solo)
      const levels = this.waveform(emitter)
      ctx.globalAlpha = quiet ? .29 : .65
      ctx.fillStyle = emitter.color
      if (levels) {
        const previewWidth = previewBeats * beatWidth
        const peaks = levels.find(level => level.length <= previewWidth * 1.8) ?? levels[levels.length - 1]
        const boost = emitter.source.kind === 'synth' && emitter.source.instrument === 'air' ? 8 : 2.6
        for (let x = 0; x < width; x++) {
          const peak = peaks[Math.floor(x / previewWidth % 1 * peaks.length)]
          const range = Math.max(1, Math.min(1, peak * boost) * (row / 2 - 5))
          ctx.fillRect(x, center - range, 1, 2 * range)
        }
      } else {
        ctx.fillRect(0, center, width, 1)
      }
      ctx.globalAlpha = quiet ? .3 : .81
      ctx.fillStyle = '#ffca81'
      if (emitter.path !== 'static') {
        const period = 8 / emitter.speed
        for (let beat = period; beat < beats; beat += period) {
          const x = Math.round(beat * beatWidth)
          ctx.fillRect(x, top + 3, 1, row - 6)
          ctx.fillRect(x - 3, top + 3, 7, 2)
        }
      }
      ctx.globalAlpha = 1
    }
  }

  update(beat: number) {
    const duration = this.project.bars * 4
    this.beat = clamp(beat, 0, duration - .01)
    this.playhead.style.left = `${this.beat / duration * 100}%`
    const tick = Math.floor(this.beat * 4)
    if (this.reported === tick) return
    this.reported = tick
    this.track.setAttribute('aria-valuenow', this.beat.toFixed(2))
    this.track.setAttribute('aria-valuetext', `Bar ${Math.floor(this.beat / 4) + 1}, beat ${1 + Math.floor(this.beat % 4)}`)
  }
}
