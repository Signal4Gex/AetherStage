import { clamp } from '../acoustics/raytracer'
import { PeakBar } from '../ui/meters'
import { canvasFont } from './type'

const tau = Math.PI * 2
const scaleColor = '#bfc2c2'

export function meterSignal(slot: number, beat: number) {
  const swell = .5 + .5 * Math.sin(tau * (beat * .64 + slot * .37) - Math.PI / 2)
  const flutter = .5 + .5 * Math.sin(beat * (2.9 + slot * .9) + slot)
  return clamp(.40 + .33 * swell + .11 * flutter - (slot % 4) * .045, 0, 1)
}

function surface(canvas: HTMLCanvasElement, face: (ctx: CanvasRenderingContext2D, width: number, height: number, font: string) => void) {
  const base = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const background = base.getContext('2d')!
  let width = 1
  let height = 1
  let ratio = 1
  const measure = () => {
    width = Math.max(1, canvas.clientWidth)
    height = Math.max(1, canvas.clientHeight)
    ratio = Math.min(window.devicePixelRatio, 1.5)
    canvas.width = base.width = Math.round(width * ratio)
    canvas.height = base.height = Math.round(height * ratio)
    background.setTransform(ratio, 0, 0, ratio, 0, 0)
    face(background, width, height, canvasFont(ctx))
    reset()
  }
  const reset = () => {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(base, 0, 0)
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    return ctx
  }
  const observer = new ResizeObserver(measure)
  observer.observe(canvas)
  measure()
  void document.fonts.ready.then(measure)
  return { reset, get width() { return width }, get height() { return height } }
}

const marks = [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3]
const meterAngles = [-.91, -.66, -.48, -.32, -.16, -.03, .10, .26, .44, .59, .75]
const vuText = '#30271e'

export function vuMeter(canvas: HTMLCanvasElement, channel: string) {
  let current = -.3
  const plate = surface(canvas, (ctx, w, h, font) => {
    const x = w / 2
    const y = h + 8
    const radius = Math.min(w * .55, h * .75)
    const cream = ctx.createLinearGradient(0, 0, 0, h)
    cream.addColorStop(0, '#edcfa0')
    cream.addColorStop(.46, '#f4dab0')
    cream.addColorStop(1, '#cca477')
    ctx.fillStyle = cream
    ctx.fillRect(0, 0, w, h)
    ctx.strokeStyle = '#8c6b4a'
    ctx.strokeRect(3.5, 3.5, w - 7, h - 7)
    ctx.fillStyle = vuText
    ctx.font = font
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    ctx.fillText(channel, 17, h - 14)
    ctx.fillText('VU', w - 20, h - 14)
    ctx.lineWidth = 1.25
    ctx.lineCap = 'round'
    ctx.strokeStyle = vuText
    ctx.beginPath()
    ctx.arc(x, y, radius, -Math.PI / 2 - .93, -Math.PI / 2 + .26)
    ctx.stroke()
    ctx.strokeStyle = '#a93e2c'
    ctx.lineWidth = 2.3
    ctx.beginPath()
    ctx.arc(x, y, radius, -Math.PI / 2 + .26, -Math.PI / 2 + .76)
    ctx.stroke()
    for (let i = 0; i < marks.length; i++) {
      const angle = meterAngles[i]
      const s = Math.sin(angle)
      const c = Math.cos(angle)
      const major = i === 0 || i === 2 || i === 4 || i === 7 || i === 10
      ctx.strokeStyle = angle > .26 ? '#a93e2c' : vuText
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(x + s * radius, y - c * radius)
      ctx.lineTo(x + s * (radius + (major ? 7 : 4)), y - c * (radius + (major ? 7 : 4)))
      ctx.stroke()
      if (major) {
        const tag = marks[i] > 0 ? '+3' : marks[i] < 0 ? `−${-marks[i]}` : '0'
        const labelX = clamp(x + s * (radius + 15), i === 0 ? 20 : 7, w - (i === marks.length - 1 ? 15 : 7))
        ctx.fillText(tag, labelX, y - c * (radius + 15) - (i === 0 ? 6 : 0))
      }
    }
  })
  return (level: number, snap = false) => {
    const angle = -.89 + level * 1.42
    current += (angle - current) * (snap ? 1 : .36)
    const ctx = plate.reset()
    const x = plate.width / 2
    const y = plate.height + 8
    const r = Math.min(plate.width * .55, plate.height * .75) + 2
    ctx.strokeStyle = '#241b16'
    ctx.lineWidth = 1.75
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.sin(current) * r, y - Math.cos(current) * r)
    ctx.stroke()
    ctx.fillStyle = '#43342b'
    ctx.beginPath()
    ctx.arc(x, y, 13, 0, tau)
    ctx.fill()
  }
}

function scope(canvas: HTMLCanvasElement) {
  const plate = surface(canvas, (ctx, w, h, font) => {
    const x = w / 2
    const y = h / 2
    const radius = Math.max(6, Math.min(w * .31, (h - 34) / 2))
    const spread = w * .32
    const ramp = ctx.createRadialGradient(x, y, 0, x, y, w * .54)
    ramp.addColorStop(0, '#132727')
    ramp.addColorStop(1, '#081313')
    ctx.fillStyle = ramp
    ctx.fillRect(0, 0, w, h)
    ctx.strokeStyle = '#365355'
    ctx.setLineDash([2, 3])
    for (const fraction of [.33, .66, 1]) {
      ctx.beginPath()
      ctx.ellipse(x, y, spread * fraction, radius * fraction, 0, 0, tau)
      ctx.stroke()
    }
    ctx.setLineDash([])
    ctx.strokeStyle = '#436360'
    ctx.beginPath()
    ctx.moveTo(x, 11)
    ctx.lineTo(x, h - 11)
    ctx.moveTo(w * .18, y)
    ctx.lineTo(w * .82, y)
    ctx.moveTo(w * .25, y - radius * .72)
    ctx.lineTo(w * .75, y + radius * .72)
    ctx.moveTo(w * .75, y - radius * .72)
    ctx.lineTo(w * .25, y + radius * .72)
    ctx.stroke()
    ctx.font = font
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = scaleColor
    ctx.fillText('L', w * .15, h * .24)
    ctx.fillText('R', w * .85, h * .24)
    ctx.fillText('M', x, 11)
    ctx.fillText('S−', w * .10, y + 4)
    ctx.fillText('S+', w * .90, y + 4)
  })
  return (beat: number, level: number) => {
    const ctx = plate.reset()
    const { width: w, height: h } = plate
    const half = h * .32
    const spread = w * .21
    ctx.lineWidth = 1
    ctx.strokeStyle = '#67f4c395'
    ctx.beginPath()
    for (let i = 0; i < 365; i++) {
      const t = i * .185
      const a = Math.sin(t * 1.43 + beat * .8) * .73
      const b = Math.sin(t * 3.01 + beat * 1.2) * .24
      const envelope = .62 + .30 * Math.sin(t * .119)
      const x = w / 2 + (a * .38 + b + Math.sin(t * .53) * .25) * spread * envelope * level
      const y = h / 2 - (a + b * .5) * half * envelope * level
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.stroke()
  }
}

const frequencies = ['30', '60', '125', '250', '500', '1k', '2k', '4k', '8k', '16k']

export function spectrum(canvas: HTMLCanvasElement) {
  const measure = surface(canvas, (ctx, w, h, font) => {
    ctx.fillStyle = '#0b171f'
    ctx.fillRect(0, 0, w, h)
    ctx.font = font
    ctx.textBaseline = 'middle'
    ctx.fillStyle = scaleColor
    ctx.fillText('SPECTRUM', 15, 16)
    ctx.fillText('Hz', 15, h - 11)
    ctx.textAlign = 'center'
    const start = 111
    const end = w - 26
    for (let i = 0; i < frequencies.length; i++) {
      const x = start + 10 + (end - start - 14) * i / (frequencies.length - 1)
      ctx.fillStyle = '#264049'
      ctx.fillRect(Math.round(x), 1, 1, h - 23)
      ctx.fillStyle = scaleColor
      ctx.fillText(frequencies[i], x, h - 11)
    }
    ctx.fillStyle = '#31464b'
    ctx.fillRect(start - 5, h - 22, end - start + 14, 1)
  })
  return (beat: number, level: number) => {
    const ctx = measure.reset()
    const { width: w, height: h } = measure
    const start = 108
    const end = w - 19
    const count = Math.max(1, Math.floor((end - start) / 7))
    const stride = (end - start) / count
    const base = h - 23
    for (let i = 0; i < count; i++) {
      const fraction = i / count
      const falloff = (1 - fraction) ** .57
      const slope = (falloff * .32 + Math.exp(-((fraction - .18) ** 2) / .013) * .3 + Math.exp(-((fraction - .57) ** 2) / .013) * .21)
      const grain = .61 + .28 * Math.sin(i * .69 + beat * 1.8) + .11 * Math.sin(i * 2.2 - beat * 3)
      const reach = Math.max(1, (base - 2) * slope * grain * level * 1.75)
      ctx.fillStyle = fraction < .32 ? '#56cbb8' : fraction < .62 ? '#6ab8c5' : '#8d9bd6'
      ctx.fillRect(start + i * stride, base - reach, stride - 2, reach)
      ctx.fillStyle = '#bedfd6'
      if (reach > 4) ctx.fillRect(start + i * stride, base - reach - 1, stride - 2, 1)
    }
  }
}

export function mountMeters(root: HTMLElement, read: (el: string) => HTMLElement) {
  const peakLeft = new PeakBar(read('peak-left'))
  const peakRight = new PeakBar(read('peak-right'))
  const vuLeft = vuMeter(root.querySelector<HTMLCanvasElement>('.vu-left')!, 'L')
  const vuRight = vuMeter(root.querySelector<HTMLCanvasElement>('.vu-right')!, 'R')
  const stereo = scope(read('scope') as HTMLCanvasElement)
  const momentary = read('momentary')
  const short = read('short')
  const truePeak = read('true-peak')
  const phase = read('phase')
  const correlation = read('correlation')
  let last = -Infinity
  return (beat: number, now: number, playing: boolean, reduced: boolean) => {
    if (now - last < 72) return
    const dt = Math.min(.13, (now - last) / 1000)
    last = now
    const time = reduced ? 9 : beat
    const left = playing ? .59 + .17 * meterSignal(0, time) : 0
    const right = playing ? .55 + .19 * meterSignal(1, time) : 0
    const peakL = playing ? -5.8 + Math.sin(time * 1.8) * 2.1 : -66
    const peakR = playing ? -7.6 + Math.sin(time * 1.56 + .66) * 2.6 : -66
    peakLeft.draw(peakL, now, dt)
    peakRight.draw(peakR, now, dt)
    vuLeft(left, reduced)
    vuRight(right, reduced)
    stereo(time, playing ? .92 : 0)
    const corr = playing ? .65 + .10 * Math.sin(time * .65) : 0
    correlation.textContent = corr.toFixed(2)
    phase.style.left = `${50 + 50 * corr}%`
    momentary.textContent = playing ? `−${(13.1 + Math.sin(time * 1.16) * .9).toFixed(1)}` : '−∞'
    short.textContent = playing ? `−${(14.7 + Math.sin(time * .43) * .31).toFixed(1)}` : '−∞'
    truePeak.textContent = playing ? `−${(-Math.max(peakL, peakR)).toFixed(1)}` : '−∞'
  }
}
