/**
 * Replaces native `title` tooltips, which the browser draws at its own small size, with a
 * tooltip that follows the 16px label size. The text moves to `data-hint` and `aria-description`.
 */
export function installTooltips(root: HTMLElement) {
  const tooltip = document.createElement('div')
  tooltip.className = 'ui-tooltip'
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
      // Keep the hint available to assistive technology now that the native tooltip is gone.
      if (!element.hasAttribute('aria-description')) element.setAttribute('aria-description', hint)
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
