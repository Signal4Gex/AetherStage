import { canvasFont } from './typography'

export const scaleColor = '#bfc2c2'

/**
 * A canvas with a cached static face. `face` paints the unchanging background once per resize or
 * font load; `reset()` blits it back so every frame starts from the face without repainting it.
 */
export function surface(canvas: HTMLCanvasElement, face: (ctx: CanvasRenderingContext2D, width: number, height: number, font: string) => void,
  /** Called after every re-measure, once the face is back on screen, to repaint live content. */
  repaint?: () => void) {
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
    repaint?.()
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
  return { reset, get width() { return width }, get height() { return height }, dispose: () => observer.disconnect() }
}
