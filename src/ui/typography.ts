/**
 * Type-size helpers shared by the app and the design kit.
 *
 * Canvas text cannot read the CSS custom properties directly (`--floor` resolves to a
 * `max(...)` expression), so `canvasFont` measures a probe element that uses the
 * `.type-floor` / `.type-label` classes from `tokens.css`.
 */
export type TypeRole = 'floor' | 'label'

export function canvasFont(context: CanvasRenderingContext2D, role: TypeRole = 'floor') {
  const probe = document.createElement('span')
  probe.className = `type-${role}`
  context.canvas.after(probe)
  const size = getComputedStyle(probe).fontSize
  probe.remove()
  const family = getComputedStyle(context.canvas).getPropertyValue('--mono')
  return `500 ${size} ${family}`
}

/** Pixel size of the font returned by `canvasFont`. Falls back to the 15px floor. */
export function fontPixels(font: string) {
  return parseFloat(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? '15')
}

function horizontalAndVerticalScale(matrix: DOMMatrixReadOnly) {
  return Math.min(Math.hypot(matrix.a, matrix.b), Math.hypot(matrix.c, matrix.d))
}

/** Writes `{ floorPx, minimumPx, count, offenders }` as JSON into `output` for every visible text node under `root`. */
export function installSizeAudit(root: HTMLElement, output: HTMLOutputElement) {
  const audit = () => {
    // The floor is whatever `--floor` resolves to, read through a probe like canvas text.
    const probe = document.createElement('span')
    probe.className = 'type-floor'
    root.append(probe)
    const floor = parseFloat(getComputedStyle(probe).fontSize) - .01
    probe.remove()
    let minimum = Infinity
    let count = 0
    const offenders: string[] = []
    for (const element of root.querySelectorAll<HTMLElement | SVGElement>('*')) {
      if (element.closest('[hidden]') || !element.getClientRects().length) continue
      const style = getComputedStyle(element)
      if (style.visibility !== 'visible' || !element.checkVisibility({ opacityProperty: true })) continue
      const isInput = element instanceof HTMLInputElement && element.type !== 'file'
      const text = isInput ? element.value : Array.from(element.childNodes)
        .filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join('').trim()
      if (!text) continue

      let scale = 1
      if (element instanceof SVGElement) {
        if (!(element instanceof SVGTextContentElement)) continue
        const matrix = element.getScreenCTM()
        if (matrix) scale = horizontalAndVerticalScale(matrix)
      } else {
        for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) {
          const { transform, scale: individualScale, zoom } = getComputedStyle(ancestor)
          if (transform !== 'none') scale *= horizontalAndVerticalScale(new DOMMatrixReadOnly(transform))
          if (individualScale !== 'none') {
            const axes = individualScale.split(' ').slice(0, 2).map(value => parseFloat(value))
            scale *= Math.min(...axes.map(Math.abs))
          }
          scale *= parseFloat(zoom) || 1
        }
      }

      const size = parseFloat(style.fontSize) * scale
      count++
      minimum = Math.min(minimum, size)
      if (size < floor) offenders.push(`${size.toFixed(2)}px ${element.tagName}: ${text.slice(0, 64)}`)
    }
    output.textContent = JSON.stringify({ floorPx: Number((floor + .01).toFixed(2)), minimumPx: Number.isFinite(minimum) ? Number(minimum.toFixed(2)) : null, count, offenders })
  }

  let timer = 0
  const schedule = () => {
    clearTimeout(timer)
    timer = window.setTimeout(audit, 250)
  }
  audit()
  void document.fonts.ready.then(audit)
  window.addEventListener('resize', schedule)
  root.addEventListener('click', schedule)
  root.addEventListener('focusin', schedule)
}
