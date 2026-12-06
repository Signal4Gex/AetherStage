import { clamp } from '../acoustics/raytracer'
import { VOICE_METER_OFFSET } from '../audio/parameters'
import { MAX_BARS, type Emitter, type Project } from '../studio/project'
import { NumericPill } from './controls/NumericPill'
import { canvasFont, fontPixels } from './typography'

const previewBeats = 16
const historyBins = 2048

export class Timeline {
  private readonly viewport: HTMLElement
  private readonly labels: HTMLElement
  private readonly track: HTMLElement
  private readonly canvas: HTMLCanvasElement
  private readonly paint: CanvasRenderingContext2D | null
  private readonly playhead: HTMLElement
  private readonly observer: ResizeObserver
  private readonly worker: Worker
  private readonly cache = new Map<string, Float32Array[]>()
  private readonly lastPreview = new Map<string, Float32Array[]>()
  private readonly pending = new Set<string>()
  private readonly live = new Map<Emitter, Float32Array>()
  private readonly length: NumericPill
  private frame = 0
  private rowHeight = 29
  private currentBeat = 0
  private selected = 0
  private lastLivePaint = 0
  /** Canvas text metrics, derived from the type tokens on resize and font load (never per frame). */
  private font = ''
  private ruler = 31
  private minRow = 36
  private maxRow = 54

  constructor(private readonly host: HTMLElement, private readonly project: Project, private readonly seek: (beat: number) => void,
    private readonly select: (slot: number) => void, changeLength: (bars: number) => void) {
    host.innerHTML = `
      <div class="panel-heading timeline-heading">
        <h2><span class="timeline-symbol" aria-hidden="true">≋</span> ARRANGEMENT</h2>
        <div class="timeline-config"><span>LOOP LENGTH</span><div data-length></div><span>BARS</span></div>
        <div class="timeline-legend"><i></i> TRAJECTORY CYCLE</div>
      </div>
      <div class="arrangement-scroll">
        <div class="arrangement-inner">
          <div class="lane-console"><div class="lane-ruler">CHANNEL</div><div class="lane-labels"></div></div>
          <div class="wave-track" tabindex="0" role="slider" aria-label="Playhead position" aria-valuemin="0">
            <canvas aria-hidden="true"></canvas><div class="playhead" aria-hidden="true"></div>
          </div>
        </div>
      </div>`
    this.viewport = host.querySelector('.arrangement-scroll')!
    this.labels = host.querySelector('.lane-labels')!
    this.track = host.querySelector('.wave-track')!
    this.canvas = this.track.querySelector('canvas')!
    this.paint = this.canvas.getContext('2d')
    this.playhead = this.track.querySelector('.playhead')!
    this.length = new NumericPill(host.querySelector('[data-length]')!, 'Loop length in bars', value => changeLength(clamp(Math.round(value), 8, MAX_BARS)), 0)
    this.worker = new Worker(new URL('./waveforms.worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = ({ data }: MessageEvent<{ key: string; levels: Float32Array[] }>) => {
      this.pending.delete(data.key)
      if (this.cache.size >= 24) this.cache.delete(this.cache.keys().next().value!)
      this.cache.set(data.key, data.levels)
      this.lastPreview.set(data.key.split('/')[0], data.levels)
      this.invalidate()
    }
    const scrub = (event: PointerEvent) => {
      const rect = this.track.getBoundingClientRect()
      const max = this.project.bars * 4
      this.seek(clamp((event.clientX - rect.left) / rect.width * max, 0, max - 0.01))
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
      const step = event.shiftKey ? 4 : 0.25
      const beat = event.key === 'ArrowRight' ? this.currentBeat + step : event.key === 'ArrowLeft' ? this.currentBeat - step
        : event.key === 'Home' ? 0 : event.key === 'End' ? this.project.bars * 4 - 0.01 : undefined
      if (beat === undefined) return
      event.preventDefault()
      this.seek(clamp(beat, 0, this.project.bars * 4 - 0.01))
    })
    this.observer = new ResizeObserver(() => this.measureText())
    this.observer.observe(this.viewport)
    void document.fonts.ready.then(() => this.measureText())
    this.refresh()
  }

  refresh() {
    this.length.set(this.project.bars)
    this.track.setAttribute('aria-valuemax', String(this.project.bars * 4))
    const solo = this.project.emitters.some(emitter => emitter.solo)
    for (const emitter of this.live.keys()) if (!this.project.emitters.includes(emitter)) this.live.delete(emitter)
    this.labels.replaceChildren(...this.project.emitters.map((emitter, index) => {
      const label = document.createElement('button')
      label.type = 'button'
      label.title = emitter.name
      label.className = 'wave-label'
      label.dataset.slot = String(emitter.slot)
      label.style.setProperty('--source-color', emitter.color)
      label.classList.toggle('quiet', emitter.mute || (solo && !emitter.solo))
      label.setAttribute('aria-pressed', String(this.selected === emitter.slot))
      const indexLabel = document.createElement('i')
      indexLabel.textContent = String(index + 1).padStart(2, '0')
      const name = document.createElement('span')
      name.textContent = emitter.name
      label.append(indexLabel, name)
      label.addEventListener('click', () => this.select(emitter.slot))
      return label
    }))
    this.invalidate()
  }

  setSelected(slot: number) {
    if (this.selected === slot) return
    this.selected = slot
    for (const label of this.labels.children) label.setAttribute('aria-pressed', String(Number((label as HTMLElement).dataset.slot) === slot))
    this.invalidate()
  }

  private measureText() {
    if (!this.paint) return
    this.font = canvasFont(this.paint)
    const text = fontPixels(this.font)
    this.ruler = Math.round(text * 2.1)
    this.minRow = Math.round(text * 2.4)
    this.maxRow = Math.round(text * 3.6)
    this.host.style.setProperty('--ruler-height', `${this.ruler}px`)
    this.invalidate()
  }

  private invalidate() {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.draw()
    })
  }

  private levels(emitter: Emitter, beats: number) {
    if (emitter.source.kind === 'stem') {
      const duration = emitter.source.stem.audio.duration * emitter.source.stem.bpm / 60
      return { levels: emitter.source.stem.peaks, duration, repeat: false, boost: 1.4 }
    }
    if (emitter.source.kind === 'mic') {
      const history = this.live.get(emitter)
      return history && { levels: [history], duration: beats, repeat: false, boost: 3 }
    }
    const instrument = emitter.source.instrument
    const key = `${instrument}/${this.project.bpm}`
    const cached = this.cache.get(key)
    if (!cached && this.pending.size < 4 && !this.pending.has(key)) {
      this.pending.add(key)
      this.worker.postMessage({ key, instrument, bpm: this.project.bpm })
    }
    const levels = cached ?? this.lastPreview.get(instrument)
    return levels && { levels, duration: previewBeats, repeat: true, boost: instrument === 'air' ? 8.0 : instrument === 'pluck' ? 3.2 : 2.0 }
  }

  private draw() {
    const ctx = this.paint
    if (!ctx) return
    const { emitters, bars } = this.project
    if (!this.font) this.measureText()
    const { ruler } = this
    const width = Math.max(1, this.track.clientWidth)
    this.rowHeight = clamp(Math.floor((this.viewport.clientHeight - ruler) / Math.max(1, emitters.length)), this.minRow, this.maxRow)
    this.labels.style.setProperty('--lane-height', `${this.rowHeight}px`)
    const height = Math.max(this.viewport.clientHeight, ruler + emitters.length * this.rowHeight)
    this.track.style.height = `${height}px`
    const dpr = Math.min(devicePixelRatio || 1, 1.5)
    this.canvas.width = Math.round(width * dpr)
    this.canvas.height = Math.round(height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const beats = bars * 4
    const pixelsPerBeat = width / beats
    const solo = emitters.some(emitter => emitter.solo)
    ctx.fillStyle = '#111a17'
    ctx.fillRect(0, 0, width, height)
    ctx.font = this.font
    ctx.textBaseline = 'middle'
    for (let i = 0; i < emitters.length; i++) {
      const y = ruler + this.rowHeight * i
      ctx.fillStyle = emitters[i].slot === this.selected ? '#1a2c25' : i % 2 ? '#19221e' : '#151f1c'
      ctx.fillRect(0, y, width, this.rowHeight - 1)
    }
    ctx.fillStyle = '#25302b'
    ctx.fillRect(0, 0, width, ruler)
    // Label every bar that leaves room for the widest number, so labels never overlap at any zoom.
    const labelEvery = Math.max(1, Math.ceil((ctx.measureText(String(bars).padStart(2, '0')).width + 14) / (4 * pixelsPerBeat)))
    for (let beat = 0; beat < beats; beat++) {
      const barLine = beat % 4 === 0
      if (!barLine && pixelsPerBeat < 7) continue
      const x = Math.round(beat * pixelsPerBeat)
      ctx.fillStyle = barLine ? '#47584d' : '#2b3c33'
      ctx.fillRect(x, barLine ? 0 : Math.round(ruler * 0.7), 1, height)
      if (barLine && (beat / 4) % labelEvery === 0) {
        ctx.fillStyle = '#bfc2c2'
        ctx.fillText(String(beat / 4 + 1).padStart(2, '0'), x + 6, ruler / 2)
      }
    }

    for (let index = 0; index < emitters.length; index++) {
      const emitter = emitters[index]
      const y = ruler + this.rowHeight * index
      const weak = emitter.mute || (solo && !emitter.solo)
      const data = this.levels(emitter, beats)
      if (data) {
        const span = data.repeat ? width : Math.min(width, data.duration * pixelsPerBeat)
        const target = data.duration * pixelsPerBeat
        const level = data.levels.find(level => level.length <= Math.max(1, target) * 1.8) ?? data.levels.at(-1)!
        const middle = y + this.rowHeight / 2
        const gradient = ctx.createLinearGradient(0, y, 0, y + this.rowHeight)
        gradient.addColorStop(0, emitter.color + 'e0')
        gradient.addColorStop(0.5, emitter.color + '5c')
        gradient.addColorStop(1, emitter.color + 'e0')
        ctx.globalAlpha = weak ? 0.26 : 1
        ctx.fillStyle = emitter.color + '0b'
        ctx.fillRect(0, y + 2, span, this.rowHeight - 4)
        ctx.fillStyle = emitter.color + '5a'
        ctx.fillRect(0, Math.floor(middle), span, 1)
        ctx.fillStyle = gradient
        ctx.beginPath()
        for (let side = 1; side >= -1; side -= 2) {
          for (let i = 0; i <= Math.ceil(span); i++) {
            const x = side > 0 ? i : span - i
            const time = Math.max(0, x) / target
            const fraction = data.repeat ? time % 1 : time
            const value = level[Math.min(level.length - 1, Math.floor(fraction * level.length))] ?? 0
            const peak = clamp(value * data.boost, 0, 1) * (this.rowHeight / 2 - 2)
            ctx.lineTo(Math.max(0, x), middle - peak * side)
          }
        }
        ctx.closePath()
        ctx.fill()
      }
      if (emitter.path !== 'static') {
        const period = 8 / emitter.speed
        ctx.globalAlpha = weak ? 0.3 : 0.72
        ctx.fillStyle = '#ffca81'
        for (let next = period; next < beats + 0.001; next += period) {
          const x = Math.min(width - 1, Math.round(next * pixelsPerBeat))
          ctx.fillRect(x, y + 2, 1, this.rowHeight - 5)
          ctx.fillRect(x - 2, y + 2, 5, 2)
        }
      }
      ctx.globalAlpha = 1
    }
  }

  update(beat: number, data?: Float32Array) {
    const duration = this.project.bars * 4
    const next = clamp(beat % duration, 0, duration - 0.01)
    this.playhead.style.left = `${next / duration * 100}%`
    if (Math.floor(next * 4) !== Math.floor(this.currentBeat * 4) || !this.track.hasAttribute('aria-valuenow')) {
      this.track.setAttribute('aria-valuenow', next.toFixed(2))
      this.track.setAttribute('aria-valuetext', `Bar ${Math.floor(next / 4) + 1}, beat ${1 + Math.floor(next % 4)}`)
    }
    this.currentBeat = next
    if (!data || !this.project.playing) return
    for (const emitter of this.project.emitters) {
      if (emitter.source.kind !== 'mic') continue
      let history = this.live.get(emitter)
      if (!history) {
        history = new Float32Array(historyBins)
        this.live.set(emitter, history)
      }
      history[Math.floor(next / duration * historyBins)] = data[VOICE_METER_OFFSET + emitter.slot] || 0
      if (performance.now() - this.lastLivePaint > 120) {
        this.lastLivePaint = performance.now()
        this.invalidate()
      }
    }
  }

  dispose() {
    cancelAnimationFrame(this.frame)
    this.observer.disconnect()
    this.worker.terminate()
  }
}
