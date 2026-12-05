export function canvasFont(context: CanvasRenderingContext2D, role: 'floor' | 'label' = 'floor') {
  const probe = document.createElement('span')
  probe.className = `type-${role}`
  context.canvas.after(probe)
  const size = getComputedStyle(probe).fontSize
  probe.remove()
  const family = getComputedStyle(context.canvas).getPropertyValue('--mono')
  return `500 ${size} ${family}`
}

function horizontalAndVerticalScale(matrix: DOMMatrixReadOnly) {
  return Math.min(Math.hypot(matrix.a, matrix.b), Math.hypot(matrix.c, matrix.d))
}

export function installSizeAudit(root: HTMLElement, output: HTMLOutputElement) {
  const audit = () => {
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
      if (size < 14.99) offenders.push(`${size.toFixed(2)}px ${element.tagName}: ${text.slice(0, 64)}`)
    }
    output.textContent = JSON.stringify({ minimumPx: Number.isFinite(minimum) ? Number(minimum.toFixed(2)) : null, count, offenders })
  }

  const schedule = () => {
    clearTimeout(timer)
    timer = window.setTimeout(audit, 250)
  }
  let timer = 0
  audit()
  void document.fonts.ready.then(audit)
  window.addEventListener('resize', schedule)
  root.addEventListener('click', schedule)
  root.addEventListener('focusin', schedule)
}

export function installTooltips(root: HTMLElement) {
  const tooltip = document.createElement('div')
  tooltip.className = 'kit-tooltip'
  tooltip.setAttribute('role', 'tooltip')
  tooltip.hidden = true
  root.append(tooltip)
  let timer = 0
  let anchor: HTMLElement | null = null

  function prepare(element: HTMLElement) {
    const hint = element.getAttribute('title')
    if (hint) {
      element.dataset.hint = hint
      element.removeAttribute('title')
    }
    if (element.matches('.number-pill button') && element.dataset.hint) {
      const label = `${element.dataset.hint} ${element.textContent}`
      if (element.getAttribute('aria-label') !== label) element.setAttribute('aria-label', label)
    }
  }

  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'attributes') {
        const target = record.target as HTMLElement
        if (record.attributeName === 'title' || target.matches('.number-pill button')) prepare(target)
      }
      for (const node of record.addedNodes) {
        if (!(node instanceof HTMLElement)) continue
        if (node.hasAttribute('title')) prepare(node)
        for (const descendant of node.querySelectorAll<HTMLElement>('[title]')) prepare(descendant)
      }
    }
  })
  for (const control of root.querySelectorAll<HTMLElement>('[title]')) prepare(control)
  observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['title', 'aria-label'] })

  function hide() {
    window.clearTimeout(timer)
    anchor = null
    tooltip.hidden = true
  }

  function show(event: Event) {
    const control = (event.target as Element).closest<HTMLElement>('[data-hint]')
    if (!control || anchor === control) return
    hide()
    anchor = control
    timer = window.setTimeout(() => {
      if (!control.isConnected || !control.dataset.hint) return
      const rect = control.getBoundingClientRect()
      tooltip.textContent = control.dataset.hint
      tooltip.hidden = false
      tooltip.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - tooltip.offsetWidth - 8))}px`
      tooltip.style.top = `${rect.bottom + tooltip.offsetHeight + 8 < innerHeight ? rect.bottom + 6 : rect.top - tooltip.offsetHeight - 6}px`
    }, 650)
  }

  root.addEventListener('pointerover', show)
  root.addEventListener('focusin', show)
  root.addEventListener('pointerout', event => {
    if (anchor && !anchor.contains(event.relatedTarget as Node)) hide()
  })
  root.addEventListener('focusout', hide)
  root.addEventListener('pointerdown', hide)
  root.addEventListener('keydown', event => { if (event.key === 'Escape') hide() })
}
