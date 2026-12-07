import { clamp } from '../acoustics/raytracer'
import { surface } from './canvas-surface'

const tau = Math.PI * 2
/** Printed scale in VU, and the needle angle (radians from vertical) of each mark. */
export const vuMarks = [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3]
export const vuAngles = [-.91, -.66, -.48, -.32, -.16, -.03, .10, .26, .44, .59, .75]
const vuText = '#30271e'
const needleRest = -.89
const needleSpan = 1.42

/** 0 VU sits at −18 dBFS RMS, a common digital alignment level. */
export const vuReferenceDb = -18
/** Needle rise time to 99% of a step. A VU meter is specified at 300 ms for 99%. */
export const vuIntegrationSeconds = .3

export const dbfsToVu = (dbfs: number) => dbfs - vuReferenceDb

/** Needle angle for a reading in VU, interpolating the printed marks and clamping to the scale ends. */
export function vuAngle(vu: number) {
  if (vu <= vuMarks[0]) return vuAngles[0]
  for (let i = 1; i < vuMarks.length; i++) {
    if (vu <= vuMarks[i]) {
      const fraction = (vu - vuMarks[i - 1]) / (vuMarks[i] - vuMarks[i - 1])
      return vuAngles[i - 1] + fraction * (vuAngles[i] - vuAngles[i - 1])
    }
  }
  return vuAngles[vuAngles.length - 1]
}

/** Needle position 0–1 across the dial sweep for an RMS amplitude. 0 amplitude rests at the left stop. */
export function vuPosition(rms: number) {
  const vu = rms > 1e-6 ? dbfsToVu(20 * Math.log10(rms)) : -Infinity
  return clamp((vuAngle(vu) - needleRest) / needleSpan, 0, 1)
}

/**
 * One-pole ballistics: advance `current` toward `target` over `dt` seconds so that a step reaches
 * 99% in `vuIntegrationSeconds`.
 */
export function ballistics(current: number, target: number, dt: number) {
  return target + (current - target) * Math.exp(-dt * Math.log(100) / vuIntegrationSeconds)
}

export function vuMeter(canvas: HTMLCanvasElement, channel: string) {
  let current = needleRest
  let plate: ReturnType<typeof surface> | undefined
  const needle = () => {
    if (!plate) return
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
  plate = surface(canvas, (ctx, w, h, font) => {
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
    for (let i = 0; i < vuMarks.length; i++) {
      const angle = vuAngles[i]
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
        const tag = vuMarks[i] > 0 ? '+3' : vuMarks[i] < 0 ? `−${-vuMarks[i]}` : '0'
        const labelX = clamp(x + s * (radius + 15), i === 0 ? 20 : 7, w - (i === vuMarks.length - 1 ? 15 : 7))
        ctx.fillText(tag, labelX, y - c * (radius + 15) - (i === 0 ? 6 : 0))
      }
    }
  }, needle)
  /** `level` is a 0–1 needle position; `smoothing` is the fraction of the remaining distance covered this call. */
  const draw = (level: number, smoothing = .36) => {
    const angle = needleRest + clamp(level, 0, 1) * needleSpan
    current += (angle - current) * smoothing
    needle()
  }
  return draw
}
