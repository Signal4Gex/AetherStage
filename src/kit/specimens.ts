import { createDemo } from '../studio/project'
import { NumericPill } from '../ui/controls/NumericPill'
import { RotaryKnob } from '../ui/controls/RotaryKnob'
import { SwitchBank } from '../ui/controls/SwitchBank'
import { channelRow, dialDefinitions } from './composite'
import { vuMeter } from './instruments'
import { KitRoom } from './room'
import './specimens.css'

const typeSamples = [
  ['timecode', 'Timecode', '03:02:01'],
  ['value', 'Value readout', '−12.3 LUFS'],
  ['heading', 'Panel heading', 'EMITTER CONSOLE'],
  ['label', 'Control label', 'Phase correlation'],
  ['floor', 'Scale and status', '125 Hz · 1 kHz · 8 kHz'],
] as const
const tokens = [
  ['Primary text', '--ink', '#4c4c43'],
  ['Secondary text', '--muted', '#383831'],
  ['Readout', '--readout', '#4c4c43'],
  ['VU ink', '--meter-ink', '#cca477'],
  ['Cyan', '--cyan', '#060e15'],
  ['Violet', '--violet', '#060e15'],
  ['Amber', '--amber', '#060e15'],
  ['Blue', '--blue', '#060e15'],
  ['Pad violet', '#9b82ff', '#060e15'],
  ['Pluck amber', '#ffad42', '#060e15'],
] as const

function luminance(hex: string) {
  const channel = (offset: number) => {
    const s = parseInt(hex.slice(offset, offset + 2), 16) / 255
    return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4
  }
  return .2126 * channel(1) + .7152 * channel(3) + .0722 * channel(5)
}

function contrast(foreground: string, background: string) {
  const a = luminance(foreground)
  const b = luminance(background)
  return ((Math.max(a, b) + .05) / (Math.min(a, b) + .05)).toFixed(2)
}

export function mountSpecimens(root: HTMLElement) {
  const computed = getComputedStyle(document.documentElement)
  root.className = 'specimen-kit'
  root.innerHTML = `
    ${dialDefinitions}
    <header class="specimen-header">
      <div><h1>AETHERSTAGE</h1><p>Studio design kit</p></div>
      <a class="composite-link" href="kit.html?view=composite">Open studio composite <span aria-hidden="true">↗</span></a>
    </header>
    <div class="specimen-grid">
      <section class="specimen-surface metal type-board">
        <h2>TYPE SCALE</h2>
        <dl>
          ${typeSamples.map(([role, label, sample]) => `
            <div><dt>${label} <span data-size="${role}"></span></dt><dd class="sample-${role}">${sample}</dd></div>`).join('')}
        </dl>
      </section>
      <section class="specimen-surface metal control-board">
        <h2>CONSOLE CONTROLS</h2>
        <div class="controls-samples">
          <div class="sample-knob"></div>
          <div class="sample-actions">
            <div class="sample-buttons" role="group" aria-label="Lit button states">
              <button class="lit" aria-pressed="false">OFF</button>
              <button class="lit" aria-pressed="true">ON</button>
              <button class="lit" disabled>DISABLED</button>
              <button class="lit focus-sample" aria-pressed="false">FOCUSED</button>
            </div>
            <div class="sample-coordinate"><span>X</span><div></div></div>
          </div>
        </div>
        <div class="sample-bank"></div>
        <div class="sample-channel"></div>
        <div class="specimen-vu">
          <div class="vu-housing"><canvas aria-label="VU needle meter sample"></canvas></div>
          <div><h3>VU METER</h3><p>Volume unit</p></div>
        </div>
      </section>
      <section class="specimen-surface metal window-board">
        <h2>MACHINED BEZEL</h2>
        <div class="specimen-bezel viewport-panel">
          ${'<i class="screw" aria-hidden="true"></i>'.repeat(4)}
          <div class="viewport specimen-window">
            <div class="camera-strip"><div class="sample-camera"></div></div>
            <div class="viewport-info"><h3>STUDIO WOOD</h3><output>14 × 6 × 12 m</output></div>
            <div class="viewport-unavailable" role="status" hidden>WebGL 2 is unavailable. Console specimens are available.</div>
            <div class="acoustics specimen-reflections" aria-label="Reflection count"><span>REFLECTION RAYS</span><output data-el="reflections">24</output></div>
          </div>
        </div>
      </section>
      <section class="specimen-surface metal finish-board">
        <h2>PANEL FINISHES</h2>
        <div class="finish-samples">
          <figure><div class="finish-chip brushed"></div><figcaption>Brushed chassis</figcaption></figure>
          <figure><div class="finish-chip anodised"></div><figcaption>Anodised bezel</figcaption></figure>
          <figure><div class="finish-chip cream"></div><figcaption>Warm VU face</figcaption></figure>
        </div>
      </section>
      <section class="specimen-surface metal colour-board">
        <h2>COLOUR TOKENS &amp; CONTRAST</h2>
        <div class="colour-tokens">
          ${tokens.map(([name, token, bg]) => {
            const fg = token.startsWith('#') ? token : computed.getPropertyValue(token).trim()
            return `<div class="colour-token">
              <span class="token-chip" style="--token:${fg};--chip-bg:${bg}" aria-hidden="true"></span>
              <strong>${name}</strong><output>${contrast(fg, bg)}:1</output>
              <small>${fg} / ${bg}</small>
            </div>`
          }).join('')}
        </div>
      </section>
    </div>`

  for (const [role] of typeSamples) {
    const size = getComputedStyle(root.querySelector(`.sample-${role}`)!).fontSize
    root.querySelector(`[data-size="${role}"]`)!.textContent = size
  }

  const project = createDemo()
  const emitter = project.emitters[0]
  let room: KitRoom | undefined
  const display = root.querySelector<HTMLElement>('.specimen-window')!
  const meter = vuMeter(root.querySelector('.vu-housing canvas')!, 'L')
  let level = .73
  new RotaryKnob(root.querySelector('.sample-knob')!, {
    label: 'GAIN', min: -48, max: 12, step: .1, initial: -2.9,
    display: value => `${value.toFixed(1)} dB`,
    onChange: value => {
      level = .18 + .77 * (value + 48) / 60
      row.style.setProperty('--level', String(level))
    },
  })

  const number = new NumericPill(root.querySelector('.sample-coordinate > div')!, 'X coordinate in metres', value => {
    number.set(value)
    emitter.center.x = Math.min(project.room.width / 2 - .12, Math.max(-project.room.width / 2 + .12, value))
    room?.invalidate()
  })
  number.set(0)

  const bank = new SwitchBank(root.querySelector('.sample-bank')!, [
    ['static', 'STATIC'], ['orbit', 'ORBIT'], ['helix', 'HELIX'], ['pendulum', 'PENDULUM'], ['swarm', 'FIG-8'],
  ] as const, 'Trajectory mode', value => {
    bank.set(value)
    emitter.path = value
    room?.invalidate()
  })
  bank.set('static')
  const row = channelRow(emitter, true)
  root.querySelector('.sample-channel')!.append(row)
  const select = row.querySelector<HTMLButtonElement>('.emitter-select')!
  const name = select.querySelector('strong')!
  const rename = row.querySelector<HTMLInputElement>('.rename-entry')!
  const grip = row.querySelector<HTMLButtonElement>('.track-grip')!
  const markSelected = (chosen: boolean) => {
    row.classList.toggle('selected', chosen)
    select.ariaPressed = String(chosen)
    room?.select(chosen ? emitter.slot : -1)
  }
  select.addEventListener('click', () => markSelected(select.ariaPressed !== 'true'))
  function editName() {
    rename.hidden = false
    rename.value = name.textContent ?? ''
    rename.focus()
    rename.select()
  }
  select.addEventListener('dblclick', editName)
  select.addEventListener('keydown', event => {
    if (event.key === 'F2') {
      event.preventDefault()
      editName()
    }
  })
  function finishName(commit: boolean) {
    if (rename.hidden) return
    rename.hidden = true
    if (commit && rename.value.trim()) {
      emitter.name = name.textContent = rename.value.trim()
      room?.syncEmitters()
    }
  }
  rename.addEventListener('blur', () => finishName(true))
  rename.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === 'Escape') {
      event.preventDefault()
      finishName(event.key === 'Enter')
      select.focus()
    }
  })
  for (const button of row.querySelectorAll<HTMLButtonElement>('[data-mix]')) {
    button.addEventListener('click', () => {
      const action = button.dataset.mix as 'mute' | 'solo'
      emitter[action] = !emitter[action]
      button.ariaPressed = String(emitter[action])
      row.style.setProperty('--level', String(emitter.mute ? .02 : level))
      room?.invalidate()
    })
  }
  grip.addEventListener('click', () => row.classList.toggle('dragging'))
  grip.addEventListener('dragstart', () => row.classList.add('dragging'))
  grip.addEventListener('dragend', () => row.classList.remove('dragging'))
  grip.addEventListener('keydown', event => {
    if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    row.classList.toggle('dragging')
  })
  for (const button of root.querySelectorAll<HTMLButtonElement>('.sample-buttons button:not(:disabled)')) {
    button.addEventListener('click', () => { button.ariaPressed = String(button.ariaPressed !== 'true') })
  }

  const views = new SwitchBank(root.querySelector('.sample-camera')!, [['persp', 'PERSP'], ['top', 'TOP'], ['front', 'FRONT']] as const,
    'Camera projection', value => { views.set(value); room?.setView(value) })
  views.set('persp')

  try {
    room = new KitRoom(display, project, slot => markSelected(slot === emitter.slot), () => number.set(emitter.center.x))
    room.select(emitter.slot)
  } catch (error) {
    display.querySelector<HTMLElement>('.viewport-unavailable')!.hidden = false
    console.info('AetherStage specimen viewport unavailable', error)
  }
  let last = -Infinity
  function frame(now: number) {
    room?.render(9, now, false)
    if (now - last > 95) {
      last = now
      meter(emitter.mute ? .08 : level, true)
    }
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}
