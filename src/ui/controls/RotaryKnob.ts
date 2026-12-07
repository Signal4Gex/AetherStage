import { clamp } from '../../acoustics/raytracer'

export interface KnobOptions {
  label: string
  min: number
  max: number
  step: number
  initial: number
  color?: string
  compact?: boolean
  display?: (number: number) => string
  onChange: (number: number) => void
}

const position = (value: number, radius: number) => {
  const angle = (135 + 270 * value) * Math.PI / 180
  return [24 + radius * Math.cos(angle), 24 + radius * Math.sin(angle)]
}
const point = (value: number, radius: number) => position(value, radius).join(' ')
const ticks = Array.from({ length: 13 }, (_, i) => `<path d="M ${point(i / 12, 21)} L ${point(i / 12, i % 3 ? 19.5 : 18)}"/>`).join('')
const svg = `<svg viewBox="0 0 48 48" aria-hidden="true">
  <path class="dial-track" d="M ${point(0, 16)} A 16 16 0 1 1 ${point(1, 16)}"/>
  <g class="dial-ticks">${ticks}</g><path class="dial-arc"/>
  <circle class="dial-face" cx="24" cy="24" r="11.5"/><path class="dial-needle"/>
</svg>`

export class RotaryKnob {
  private readonly dial: HTMLButtonElement
  private readonly valueButton: HTMLButtonElement
  private readonly input: HTMLInputElement
  private readonly arc: SVGPathElement
  private readonly needle: SVGPathElement
  private value: number
  private defaultValue: number
  private editing = false

  constructor(readonly host: HTMLElement, private readonly options: KnobOptions) {
    this.value = this.defaultValue = options.initial
    host.classList.add('knob')
    if (options.compact) host.classList.add('knob-compact')
    host.style.setProperty('--knob-color', options.color ?? 'var(--accent)')
    host.innerHTML = '<button type="button" class="dial"></button><span class="knob-label"></span><button type="button" class="knob-value"></button><input type="text" inputmode="decimal" class="knob-entry" hidden>'
    this.dial = host.querySelector('.dial')!
    this.dial.innerHTML = svg
    this.dial.setAttribute('role', 'slider')
    this.dial.setAttribute('aria-label', options.label)
    this.dial.setAttribute('aria-valuemin', String(options.min))
    this.dial.setAttribute('aria-valuemax', String(options.max))
    this.dial.title = `${options.label} · Drag / Shift fine · Wheel · Double-click reset`
    host.querySelector('.knob-label')!.textContent = options.label
    this.valueButton = host.querySelector('.knob-value')!
    this.valueButton.title = `Enter ${options.label} numerically`
    this.input = host.querySelector('input')!
    this.input.setAttribute('aria-label', `Enter ${options.label}`)
    this.arc = host.querySelector('.dial-arc')!
    this.needle = host.querySelector('.dial-needle')!
    this.set(options.initial)
    this.dial.addEventListener('pointerdown', event => {
      if (event.button !== 0) return
      const id = event.pointerId
      let lastY = event.clientY
      let next = this.value
      this.dial.setPointerCapture(id)
      const move = (e: PointerEvent) => {
        if (e.pointerId !== id) return
        const sensitivity = e.shiftKey ? 0.1 : 1
        next = clamp(next + (lastY - e.clientY) * (options.max - options.min) / 160 * sensitivity, options.min, options.max)
        lastY = e.clientY
        this.apply(next)
      }
      this.dial.addEventListener('pointermove', move)
      this.dial.addEventListener('lostpointercapture', () => this.dial.removeEventListener('pointermove', move), { once: true })
    })
    this.dial.addEventListener('wheel', event => {
      event.preventDefault()
      this.apply(this.value - Math.sign(event.deltaY) * options.step * (event.shiftKey ? 1 : 3))
    }, { passive: false })
    this.dial.addEventListener('dblclick', () => this.apply(this.defaultValue))
    this.dial.addEventListener('keydown', event => {
      const direction = event.key === 'ArrowUp' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowDown' || event.key === 'ArrowLeft' ? -1 : 0
      if (direction) {
        event.preventDefault()
        this.apply(this.value + direction * options.step * (event.shiftKey ? 1 : 3))
      } else if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault()
        this.apply(event.key === 'Home' ? options.min : options.max)
      } else if (event.key === 'Enter') {
        event.preventDefault()
        this.edit()
      }
    })
    this.valueButton.addEventListener('click', () => this.edit())
    this.input.addEventListener('blur', () => this.finish(true))
    this.input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return
      event.preventDefault()
      this.finish(event.key === 'Enter')
      this.valueButton.focus()
    })
  }

  set(value: number) {
    this.value = value
    const { min, max, display } = this.options
    const norm = clamp((value - min) / (max - min), 0, 1)
    const label = display?.(value) ?? String(value)
    this.dial.setAttribute('aria-valuenow', String(value))
    this.dial.setAttribute('aria-valuetext', label)
    this.valueButton.textContent = label
    this.valueButton.setAttribute('aria-label', `${this.options.label} ${label}. Enter value`)
    this.arc.setAttribute('d', norm === 0 ? '' : `M ${point(0, 16)} A 16 16 0 ${norm > 2 / 3 ? 1 : 0} 1 ${point(norm, 16)}`)
    this.needle.setAttribute('d', `M ${point(norm, 5)} L ${point(norm, 9)}`)
  }

  get range(): Readonly<Pick<KnobOptions, 'min' | 'max' | 'step'>> { return this.options }

  setAndNotify(value: number) { this.apply(value) }

  resetTo(value: number) { this.defaultValue = value }

  private edit() {
    if (this.editing) return
    this.editing = true
    this.input.value = String(Number(this.value.toFixed(4)))
    this.valueButton.hidden = true
    this.input.hidden = false
    this.input.focus()
    this.input.select()
  }

  private finish(confirm: boolean) {
    if (!this.editing) return
    this.editing = false
    const text = this.input.value.trim().replace(',', '.')
    const number = Number(text)
    if (confirm && text && Number.isFinite(number)) this.apply(number)
    this.input.hidden = true
    this.valueButton.hidden = false
  }

  private apply(value: number) {
    const { min, max, step } = this.options
    const next = clamp(Number((Math.round(value / step) * step).toFixed(8)), min, max)
    if (this.value === next) return
    this.set(next)
    this.options.onChange(next)
  }
}
