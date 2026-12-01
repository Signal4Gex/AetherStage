import { clamp } from '../acoustics/raytracer'
import type { AudioEngine } from '../audio/engine'

export const asDecibels = (linear: number) => linear > 1e-6 ? 20 * Math.log10(linear) : -120
export const levelLabel = (db: number) => db <= -100 ? '−∞' : db.toFixed(1)

export class StereoScope {
  private readonly l = new Float32Array(2048)
  private readonly r = new Float32Array(2048)
  private readonly paint: CanvasRenderingContext2D | null
  private readonly graticule = document.createElement('canvas')
  private readonly trail = document.createElement('canvas')
  private readonly grid = this.graticule.getContext('2d')!
  private readonly phosphor = this.trail.getContext('2d')!
  private centerX = 0
  private centerY = 0
  private radius = 0
  private correlation = 0

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.paint = canvas.getContext('2d')
  }

  private reset(width: number, height: number, dpr: number) {
    const pw = Math.round(width * dpr)
    const ph = Math.round(height * dpr)
    for (const canvas of [this.canvas, this.graticule, this.trail]) {
      canvas.width = pw
      canvas.height = ph
    }
    this.centerX = width / 2
    this.centerY = height / 2
    this.radius = Math.max(1, Math.min(width, height) / 2 - 19)
    const x = this.centerX
    const y = this.centerY
    const radius = this.radius
    const g = this.grid
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    this.phosphor.setTransform(dpr, 0, 0, dpr, 0, 0)
    const ramp = g.createRadialGradient(x, y, 0, x, y, radius * 1.72)
    ramp.addColorStop(0, '#102420')
    ramp.addColorStop(1, '#070d15')
    g.fillStyle = ramp
    g.fillRect(0, 0, width, height)
    g.lineWidth = 1
    g.strokeStyle = '#26413f'
    for (const ratio of [0.25, 0.5, 0.74, 1]) {
      g.beginPath()
      g.arc(x, y, radius * ratio, 0, Math.PI * 2)
      g.stroke()
    }
    const trace = radius * .7071
    g.strokeStyle = '#315356'
    g.beginPath()
    g.moveTo(x - radius, y)
    g.lineTo(x + radius, y)
    g.moveTo(x, y - radius)
    g.lineTo(x, y + radius)
    g.moveTo(x - trace, y - trace)
    g.lineTo(x + trace, y + trace)
    g.moveTo(x + trace, y - trace)
    g.lineTo(x - trace, y + trace)
    g.stroke()
    g.fillStyle = '#9db6bd'
    g.font = '13px system-ui'
    g.textAlign = 'center'
    g.fillText('M +', x, y - radius - 3)
    g.fillText('M −', x, y + radius + 14)
    g.fillText('L', x - trace - 5, y - trace - 1)
    g.fillText('R', x + trace + 5, y - trace - 1)
    g.fillText('S−', x - radius - 9, y + 3)
    g.fillText('S+', x + radius + 9, y + 3)
    g.fillStyle = '#a6c2bb'
    g.fillText('0', x + radius * 0.84, y + radius * 0.61)
    g.fillText('−6', x + radius * 0.47, y + radius * 0.33)
    g.fillText('−12', x + radius * 0.24, y + radius * 0.27)
    g.fillStyle = '#359988'
    g.fillRect(x - 1, y - 1, 2, 2)
  }

  draw(engine: AudioEngine, playing: boolean, dt: number) {
    const ctx = this.paint
    if (!ctx) return 0
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    if (width < 4 || height < 4) return 0
    const dpr = Math.min(devicePixelRatio || 1, 1.5)
    if (this.canvas.width !== Math.round(width * dpr) || this.canvas.height !== Math.round(height * dpr)) this.reset(width, height, dpr)

    const trail = this.phosphor
    trail.globalCompositeOperation = 'destination-out'
    trail.fillStyle = `rgba(0,0,0,${1 - Math.exp(-dt * 8)})`
    trail.fillRect(0, 0, width, height)
    trail.globalCompositeOperation = 'source-over'
    let raw = 0
    if (playing && engine.left && engine.right) {
      const l = this.l
      const r = this.r
      engine.left.getFloatTimeDomainData(l)
      engine.right.getFloatTimeDomainData(r)
      let ll = 0
      let rr = 0
      let lr = 0
      trail.beginPath()
      for (let i = 0; i < l.length; i++) {
        const left = l[i]
        const right = r[i]
        ll += left * left
        rr += right * right
        lr += left * right
        if (i % 3) continue
        const x = this.centerX + clamp((right - left) * .85, -1, 1) * this.radius
        const y = this.centerY - clamp((left + right) * .85, -1, 1) * this.radius
        if (i === 0) trail.moveTo(x, y)
        else trail.lineTo(x, y)
      }
      if (ll * rr > 1e-12) {
        raw = clamp(lr / Math.sqrt(ll * rr), -1, 1)
        trail.strokeStyle = '#63ffcb98'
        trail.lineWidth = 1
        trail.shadowColor = '#38f5b9'
        trail.shadowBlur = 4
        trail.stroke()
        trail.shadowBlur = 0
      }
    }
    ctx.drawImage(this.graticule, 0, 0)
    ctx.drawImage(this.trail, 0, 0)
    this.correlation += (1 - Math.exp(-13 * dt)) * (raw - this.correlation)
    return this.correlation
  }
}

export class PeakBar {
  private fillDb = -66
  private holdDb = -66
  private lastHold = 0
  private readonly fill: HTMLElement
  private readonly tick: HTMLElement

  constructor(host: HTMLElement) {
    host.innerHTML = '<i class="peak-fill"></i><b class="peak-tick"></b>'
    this.fill = host.querySelector('i')!
    this.tick = host.querySelector('b')!
  }

  draw(db: number, now: number, dt: number) {
    this.fillDb = Math.max(-66, db, this.fillDb - 37 * dt)
    if (db > this.holdDb) {
      this.holdDb = db
      this.lastHold = now
    } else if (now - this.lastHold > 1050) {
      this.holdDb = Math.max(this.fillDb, this.holdDb - 24 * dt)
    }
    const scale = (db: number) => clamp((db + 60) / 63, 0, 1) * 100
    this.fill.style.clipPath = `inset(${100 - scale(this.fillDb)}% 0 0)`
    this.tick.style.bottom = `${scale(this.holdDb)}%`
    this.tick.style.opacity = this.holdDb > -60 ? '1' : '0'
    return this.holdDb <= -65 ? -120 : this.holdDb
  }
}

/** Fixed 600 × 200 face, driven by the existing linked true-peak hold. */
export function drawPeakNeedle(ctx: CanvasRenderingContext2D, decibels: number) {
  ctx.clearRect(0, 0, 600, 200)
  const x = 300, y = 261, radius = 203
  const angle = (db: number) => -Math.PI / 2 + (Math.max(-48, Math.min(0, db)) + 24) / 24 * 0.91
  ctx.textAlign = 'center'
  ctx.font = 'bold 22px system-ui'
  for (let db = -48; db <= 0; db += 3) {
    const major = db % 12 === 0
    const a = angle(db), dx = Math.cos(a), dy = Math.sin(a)
    ctx.strokeStyle = ctx.fillStyle = db >= -6 ? '#8c2721' : '#322b20'
    ctx.lineWidth = major ? 3 : 2
    ctx.beginPath()
    ctx.moveTo(x + dx * radius, y + dy * radius)
    ctx.lineTo(x + dx * (radius - (major ? 12 : 6)), y + dy * (radius - (major ? 12 : 6)))
    ctx.stroke()
    if (major) ctx.fillText(String(db), x + dx * (radius + 24), y + dy * (radius + 24) + 7)
  }
  ctx.fillStyle = '#393125'
  ctx.fillText('TRUE PEAK   ·   dBTP', x, 155)
  const a = angle(decibels)
  ctx.save()
  ctx.beginPath()
  ctx.rect(25, 12, 550, 166)
  ctx.clip()
  ctx.strokeStyle = '#9a3020'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + Math.cos(a) * radius, y + Math.sin(a) * radius)
  ctx.stroke()
  ctx.restore()
}
