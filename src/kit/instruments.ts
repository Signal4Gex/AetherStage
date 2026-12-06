import { clamp } from '../acoustics/raytracer'
import { PeakBar } from '../ui/meters'
import { scaleColor, surface } from '../ui/canvas-surface'
import { vuMeter as drawVu } from '../ui/vu'

const tau = Math.PI * 2

export function meterSignal(slot: number, beat: number) {
  const swell = .5 + .5 * Math.sin(tau * (beat * .64 + slot * .37) - Math.PI / 2)
  const flutter = .5 + .5 * Math.sin(beat * (2.9 + slot * .9) + slot)
  return clamp(.40 + .33 * swell + .11 * flutter - (slot % 4) * .045, 0, 1)
}

/** Kit wrapper: `snap` jumps the needle straight to the level for reduced motion. */
export function vuMeter(canvas: HTMLCanvasElement, channel: string) {
  const draw = drawVu(canvas, channel)
  return (level: number, snap = false) => draw(level, snap ? 1 : .36)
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
