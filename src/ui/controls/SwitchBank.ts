export class SwitchBank<Key extends string> {
  private readonly buttons = new Map<Key, HTMLButtonElement>()

  constructor(host: HTMLElement, choices: readonly (readonly [Key, string])[], label: string, change: (key: Key) => void) {
    host.classList.add('switch-bank')
    host.setAttribute('role', 'group')
    host.setAttribute('aria-label', label)
    for (const [key, name] of choices) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = name
      button.dataset.choice = key
      button.setAttribute('aria-pressed', 'false')
      button.addEventListener('click', () => change(key))
      host.append(button)
      this.buttons.set(key, button)
    }
    host.addEventListener('keydown', event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      const buttons = [...this.buttons.values()]
      const current = buttons.indexOf(event.target as HTMLButtonElement)
      if (current < 0) return
      event.preventDefault()
      const next = buttons[(current + buttons.length + (event.key === 'ArrowRight' ? 1 : -1)) % buttons.length]
      next.focus()
      next.click()
    })
  }

  set(key: Key) {
    for (const [value, button] of this.buttons) button.setAttribute('aria-pressed', String(value === key))
  }

  disable() { for (const button of this.buttons.values()) button.disabled = true }
}
