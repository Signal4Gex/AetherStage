export class NumericPill {
  private readonly button: HTMLButtonElement
  private readonly input: HTMLInputElement
  private value = 0
  private editing = false

  constructor(host: HTMLElement, label: string, apply: (value: number) => void, private readonly digits = 2) {
    host.classList.add('number-pill')
    host.innerHTML = '<button type="button"></button><input type="text" inputmode="decimal" hidden>'
    this.button = host.querySelector('button')!
    this.input = host.querySelector('input')!
    this.input.setAttribute('aria-label', label)
    this.button.title = label
    this.set(0)
    const commit = (confirm: boolean) => {
      if (!this.editing) return
      this.editing = false
      const text = this.input.value.trim().replace(',', '.')
      const number = Number(text)
      if (confirm && text && Number.isFinite(number)) apply(number)
      this.input.hidden = true
      this.button.hidden = false
    }
    this.button.addEventListener('click', () => {
      this.editing = true
      this.input.value = this.value.toFixed(this.digits)
      this.input.hidden = false
      this.button.hidden = true
      this.input.focus()
      this.input.select()
    })
    this.input.addEventListener('blur', () => commit(true))
    this.input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return
      event.preventDefault()
      commit(event.key === 'Enter')
      this.button.focus()
    })
  }

  set(value: number) {
    this.value = value
    const text = value.toFixed(this.digits)
    if (text !== this.button.textContent) {
      this.button.textContent = text
      this.button.setAttribute('aria-label', `${this.button.title} ${text}`)
    }
  }
}
