import { materials, type MaterialId } from '../acoustics/materials'
import { clamp, contain } from '../acoustics/raytracer'
import type { TrajectoryId } from '../acoustics/trajectories'
import { instruments, type Instrument } from '../audio/synthesizers'
import { bandDecay, createDemo, createEmitter, emitterMotion, MAX_EMITTERS, positionEmitter, type Emitter } from '../studio/project'
import { NumericPill } from '../ui/controls/NumericPill'
import { RotaryKnob } from '../ui/controls/RotaryKnob'
import { SwitchBank } from '../ui/controls/SwitchBank'
import type { CameraView } from '../viewport/AcousticScene'
import { KitArrangement } from './arrangement'
import { meterSignal, mountMeters, spectrum } from './instruments'
import { KitRoom } from './room'

const cameras = [['persp', 'PERSP'], ['top', 'TOP'], ['side', 'SIDE'], ['front', 'FRONT'], ['ears', 'EAR POV']] as const
const paths = [['static', 'STATIC'], ['orbit', 'ORBIT'], ['helix', 'HELIX'], ['pendulum', 'PENDULUM'], ['swarm', 'FIG-8']] as const
const finishes = [['foam', 'ANECHOIC'], ['wood', 'WOOD'], ['concrete', 'CONCRETE'], ['stone', 'CATHEDRAL'], ['glass', 'GLASS']] as const
const names = { drone: 'Sub-bass synth', pad: 'Pad synth', pluck: 'Pluck synth', air: 'Granular synth' }
const axes = ['x', 'y', 'z'] as const
const dimensions = ['width', 'height', 'depth'] as const
const trackSettings = [
  ['gain', 'GAIN', -48, 12, .1, 1, ' dB'], ['speed', 'SPEED', .1, 4, .01, 2, '×'],
  ['radius', 'RADIUS', .5, 8, .01, 2, ' m'], ['doppler', 'DOPPLER', 0, 150, 1, 0, '%'], ['reflect', 'REFLECT', 0, 100, 1, 0, '%'],
] as const
const screw = '<i class="screw" aria-hidden="true"></i>'

export const dialDefinitions = `
<svg xmlns="http://www.w3.org/2000/svg" class="dial-definitions" aria-hidden="true"><defs>
  <linearGradient id="kit-dial-finish" x1=".2" x2=".8" y1="0" y2="1" gradientUnits="objectBoundingBox">
    <stop stop-color="#858373"/><stop offset=".31" stop-color="#4c4d44"/><stop offset=".52" stop-color="#34362f"/><stop offset="1" stop-color="#242720"/>
  </linearGradient>
</defs></svg>`

export function channelRow(emitter: Emitter, selected: boolean) {
  const row = document.createElement('div')
  row.className = 'emitter-row'
  row.classList.toggle('selected', selected)
  row.style.setProperty('--source-color', emitter.color)
  row.dataset.slot = String(emitter.slot)
  row.innerHTML = `
    <button class="emitter-select" type="button" title="Double-click to rename" aria-pressed="${selected}">
      <span class="channel-meter" aria-hidden="true"><i></i><b></b></span>
      <span class="emitter-meta"><strong></strong><small></small></span>
    </button>
    <input class="rename-entry" type="text" maxlength="64" aria-label="Track name" hidden>
    <div class="mix-buttons">
      <button data-mix="mute" type="button" title="Mute" aria-pressed="${emitter.mute}">M</button>
      <button data-mix="solo" type="button" title="Solo" aria-pressed="${emitter.solo}">S</button>
    </div>
    <button class="track-grip" draggable="true" type="button" title="Drag to reorder or use Alt + arrow keys" aria-label="Reorder track" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"></button>`
  row.querySelector('strong')!.textContent = emitter.name
  row.querySelector('small')!.textContent = emitter.source.kind === 'synth' ? names[emitter.source.instrument]
    : emitter.source.kind === 'mic' ? 'Live microphone' : 'Audio stem'
  for (const action of ['mute', 'solo']) row.querySelector(`[data-mix="${action}"]`)!.setAttribute('aria-label', `${action === 'mute' ? 'Mute' : 'Solo'} ${emitter.name}`)
  return row
}

const axisMarker = `
  <svg viewBox="0 0 58 55" aria-hidden="true">
    <path d="M25 36H43 M25 36V16 M25 36L13 44" fill="none" stroke="#92c8c7" stroke-width="1.5"/>
    <circle cx="25" cy="36" r="2" fill="#b8e5e5"/>
    <text x="47" y="41">X</text><text x="21" y="13">Y</text><text x="4" y="55">Z</text>
  </svg>`

function renderComposite(root: HTMLElement) {
  root.className = 'studio-kit'
  root.innerHTML = `
    ${dialDefinitions}
    <header class="transport metal" aria-label="Master transport and room">
      <div class="chassis-badge">
        <svg class="brand-mark" viewBox="0 0 28 25" aria-hidden="true"><path d="M2 22 14 3l12 19M7 22l7-11 7 11M9 18h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"/></svg>
        <h1>AETHERSTAGE</h1>
      </div>
      <div class="transport-controls">
        <button class="play hw" data-el="play" aria-keyshortcuts="Space" title="Play or pause (Space)" aria-pressed="true"><span class="play-icon" aria-hidden="true"></span><span data-el="play-text">PAUSE</span></button>
        <button class="stop hw" data-el="stop" aria-label="Stop and reset" title="Stop and reset"><i aria-hidden="true"></i> STOP</button>
        <button class="loop-switch hw lit" data-el="loop" aria-label="Loop playback" aria-pressed="true">LOOP</button>
      </div>
      <div class="transport-digits">
        <div data-el="tempo"></div>
        <div class="digit time-digit"><small>BAR / BEAT / 16TH</small><output data-el="timecode">03:02:01</output></div>
        <div class="digit format-digit"><output data-el="rate">48.0 kHz</output><small>BINAURAL HRTF</small></div>
      </div>
      <div class="room-controls">
        <div data-el="material"></div>
        <div class="room-dials">${dimensions.map(axis => `<div data-el="${axis}"></div>`).join('')}</div>
      </div>
      <div class="transport-end">
        <button class="pov-button hw" data-el="pov" aria-pressed="false" title="Listener POV (first-person ears)">EAR POV</button>
        <button class="help-toggle hw" data-el="help-toggle" title="Keyboard shortcuts (H or ?)" aria-label="Keyboard shortcuts" aria-expanded="false">?</button>
        <button class="export-button hw" data-el="export" title="Preview bounce controls"><span data-el="export-text">BOUNCE</span><small>24-BIT WAV</small></button>
      </div>
    </header>
    <div class="work-grid">
      <section class="panel rack metal" aria-label="Emitter rack">
        <div class="panel-heading rail-heading">
          <h2>EMITTER CONSOLE <output data-el="count">04</output></h2>
          <details class="add-menu" data-el="add">
            <summary aria-label="Add emitter" title="Add emitter">+</summary>
            <div class="add-popover">
              <span>Procedural synth</span>
              ${Object.entries(instruments).map(([id, name]) => `<button type="button" data-instrument="${id}">${name}</button>`).join('')}
              <button type="button" data-el="load">Load audio file</button>
              <button type="button" data-el="mic">Live microphone</button>
            </div>
          </details>
        </div>
        <div class="rack-list" data-el="rack"></div>
        <p class="empty-rack" data-el="empty" hidden>Add a synth, audio stem, or microphone to the room.</p>
        <button class="import-zone" data-el="import"><strong>IMPORT STEMS</strong><small>WAV / MP3 / OGG / FLAC</small></button>
        ${screw}
      </section>
      <section class="panel viewport-panel" aria-label="Acoustic viewport">
        ${screw.repeat(4)}
        <div class="viewport" data-el="viewport">
          <div class="camera-strip">
            <div data-el="cameras"></div>
            <button data-el="focus" title="Frame selected emitter (F)">FOCUS</button>
            <div class="view-tools">
              <button class="lit" data-el="rays" aria-pressed="true">RAYS</button>
              <button data-el="order" aria-pressed="true" title="Toggle the return legs of first-order reflections">1 BOUNCE</button>
              <button data-el="frame" aria-label="Frame room" title="Frame room">FIT</button>
            </div>
            <div class="quality"><div data-el="quality"></div></div>
          </div>
          <div class="viewport-info"><h2 data-el="view-mode">STUDIO WOOD</h2><output data-el="room-size"></output></div>
          <div class="scene-axis" aria-label="Room axes">${axisMarker}</div>
          <div class="viewport-unavailable" data-el="webgl" role="status" hidden>WebGL 2 is unavailable. The console controls are available.</div>
          <div class="viewport-hint"><span data-el="view-help">Drag to orbit · Shift + drag a source to elevate</span></div>
          <div class="drop-overlay" data-el="drop" hidden>Drop to preview stem selection</div>
          <section class="acoustics" aria-label="Acoustic engine">
            <h3>ACOUSTIC ENGINE</h3>
            <div class="meter-label"><span>REFLECTION RAYS</span><output data-el="reflections">24</output></div>
            <div class="meter-label"><span>WORKLET LOAD</span><output data-el="load-value">12.4%</output></div>
            <div class="load-track" aria-hidden="true"><i data-el="load-meter" style="width:12.4%"></i></div>
            <div class="bands">
              <span class="band-heading">BAND</span><span class="band-heading">ABSORB</span><span class="band-heading">RT60</span>
              ${[['low', '125 Hz'], ['mid', '1 kHz'], ['high', '8 kHz']].map(([id, label]) => `
                <span>${label}</span><output data-el="${id}-abs"></output><output data-el="${id}"></output>`).join('')}
            </div>
          </section>
          <div class="spectrum-frame"><canvas aria-label="Frequency spectrum analyser"></canvas></div>
        </div>
      </section>
      <aside class="panel mastering metal" aria-label="Mastering">
        <div class="panel-heading rail-heading"><h2>MASTER BUS</h2><span class="stereo-tag">L / R</span></div>
        <div class="vu-pair">
          <div class="vu-housing"><canvas class="vu-left" aria-label="Left VU needle meter"></canvas></div>
          <div class="vu-housing"><canvas class="vu-right" aria-label="Right VU needle meter"></canvas></div>
        </div>
        <section class="level-instrument" aria-label="Master level">
          <div class="stereo-peak" aria-label="Stereo true peak meters">
            <div class="peak-scale" aria-hidden="true"><span>0</span><span>−6</span><span>−12</span><span>−24</span><span>−36</span><span>−60</span></div>
            <div class="peak-column"><div data-el="peak-left" class="peak-bar"></div><small>L</small></div>
            <div class="peak-column"><div data-el="peak-right" class="peak-bar"></div><small>R</small></div>
          </div>
          <div class="master-digits">
            <div><span>MOMENTARY</span><output data-el="momentary"></output><span class="unit">LUFS</span></div>
            <div><span>SHORT-TERM</span><output data-el="short"></output><span class="unit">LUFS</span></div>
            <div><span>TRUE PEAK</span><output data-el="true-peak"></output><span class="unit">dBTP</span></div>
          </div>
        </section>
        <section class="scope-instrument">
          <div class="instrument-title"><h3>GONIOMETER</h3><span>M / S</span></div>
          <div class="scope-well"><canvas class="scope" data-el="scope" aria-label="Stereo goniometer"></canvas></div>
          <div class="meter-label"><span>PHASE CORRELATION</span><output data-el="correlation"></output></div>
          <div class="phase-bar"><i data-el="phase"></i></div>
          <div class="phase-scale"><span>−1.0</span><span>0</span><span>+1.0</span></div>
        </section>
      </aside>
    </div>
    <div class="bottom-deck">
      <section class="panel emitter-controls metal" aria-label="Selected emitter">
        <div class="selected-title">
          <i data-el="selected-dot" aria-hidden="true"></i><span>SELECTED EMITTER</span><h2 data-el="selected-name"></h2>
          <button class="remove-button" data-el="remove" title="Remove selected emitter" aria-label="Remove selected emitter">×</button>
        </div>
        <div data-el="settings">
          <div class="inspector-controls">${trackSettings.map(([key]) => `<div data-el="${key}"></div>`).join('')}</div>
          <div class="deck-tools">
            <div data-el="path"></div>
            <div class="coords" aria-label="Emitter coordinates in metres">
              ${axes.map(axis => `<div><span>${axis.toUpperCase()}</span><div data-el="${axis}"></div></div>`).join('')}
            </div>
            <div class="snap-bank"><button data-el="snap-center">CENTER</button><button data-el="snap-overhead">OVERHEAD</button></div>
          </div>
        </div>
        <p class="empty-deck" hidden>Select or add an emitter to edit it.</p>
      </section>
      <section class="panel timeline metal" aria-label="Arrangement" data-el="timeline"></section>
    </div>
    <footer class="status-line">
      <span data-el="status" class="running" role="status"><i></i><span>Playback running</span></span>
      <span data-el="mode">Binaural stereo</span>
    </footer>
    <input data-el="file" type="file" accept=".wav,.mp3,.ogg,.flac" multiple hidden>
    <section class="key-sheet" data-el="help" aria-label="Keyboard shortcuts" hidden>
      <header><b>KEYBOARD SHORTCUTS</b><button data-el="help-close" aria-label="Close keyboard shortcuts">×</button></header>
      <dl>
        <dt>Play / Pause</dt><dd><kbd>Space</kbd></dd>
        <dt>Return to start</dt><dd><kbd>Enter</kbd> / <kbd>0</kbd></dd>
        <dt>Mute / Solo selected</dt><dd><kbd>M</kbd> / <kbd>S</kbd></dd>
        <dt>Persp / Top / Side / Front / Ears</dt><dd><kbd>1</kbd>–<kbd>5</kbd></dd>
        <dt>Focus selected emitter</dt><dd><kbd>F</kbd></dd>
        <dt>Reorder focused channel</dt><dd><kbd>Alt</kbd> + <kbd>↑</kbd> / <kbd>↓</kbd></dd>
        <dt>Move listener in viewport</dt><dd><kbd>W</kbd> <kbd>A</kbd> <kbd>D</kbd> <kbd>Shift</kbd>+<kbd>S</kbd></dd>
        <dt>Elevate / Roll listener</dt><dd><kbd>Q</kbd> / <kbd>E</kbd> · <kbd>Z</kbd> / <kbd>C</kbd></dd>
        <dt>Zoom focused timeline</dt><dd><kbd>+</kbd> / <kbd>−</kbd></dd>
        <dt>Toggle this sheet</dt><dd><kbd>H</kbd> / <kbd>?</kbd></dd>
      </dl>
    </section>
    <div class="toast" data-el="toast" role="status" hidden></div>`
}

export function mountComposite(root: HTMLElement) {
  renderComposite(root)
  const project = createDemo()
  project.playing = true
  let beat = 9
  let selected = 0
  let camera: CameraView = 'persp'
  let previousCamera: CameraView = 'persp'
  let room: KitRoom | undefined
  let toastTimer = 0
  let lastTick = -1
  let draggedSlot: number | undefined
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const element = <T extends HTMLElement = HTMLElement>(el: string) => root.querySelector<T>(`[data-el="${el}"]`)!
  const button = (el: string) => element<HTMLButtonElement>(el)
  const connect = (el: string, callback: () => void) => button(el).addEventListener('click', callback)
  const active = () => project.emitters.find(emitter => emitter.slot === selected)
  const roster = element('rack')
  const scene = element('viewport')
  const timecode = element('timecode')
  const status = element('status')
  const play = button('play')
  const file = element<HTMLInputElement>('file')
  const add = element<HTMLDetailsElement>('add')
  const show = (message: string) => {
    clearTimeout(toastTimer)
    const toast = element('toast')
    toast.textContent = message
    toast.hidden = false
    toastTimer = window.setTimeout(() => { toast.hidden = true }, 3500)
  }

  const arrangement = new KitArrangement(element('timeline'), project, seek, select)
  const metering = mountMeters(root, element)
  const analyse = spectrum(scene.querySelector('canvas')!)
  try {
    room = new KitRoom(scene, project, select, syncCoordinates)
  } catch (error) {
    element('webgl').hidden = false
    button('frame').disabled = true
    console.info('AetherStage kit viewport unavailable', error)
  }

  const knobs = trackSettings.map(([key, label, min, max, step, decimals, unit]) => [key, new RotaryKnob(element(key), {
    label, min, max, step, initial: min, color: 'var(--source-color)',
    display: value => `${value.toFixed(decimals)}${unit}`,
    onChange: value => {
      const emitter = active()
      if (!emitter) return
      emitter[key] = key === 'gain' ? 10 ** (value / 20) : key === 'doppler' || key === 'reflect' ? value / 100 : value
      room?.invalidate()
      if (key === 'speed') arrangement.refresh()
    },
  })] as const)
  const pathBank = new SwitchBank<TrajectoryId>(element('path'), paths, 'Trajectory mode', value => {
    const emitter = active()
    if (!emitter) return
    emitter.path = value
    pathBank.set(value)
    if (value === 'pendulum') emitter.center.y = Math.max(emitter.center.y, Math.min(project.room.height - .54, project.listener.y + 1.1))
    syncCoordinates()
    arrangement.refresh()
    room?.invalidate()
  })
  const coordinates = axes.map(axis => [axis, new NumericPill(element(axis), `${axis.toUpperCase()} coordinate in metres`, value => {
    const emitter = active()
    if (emitter) positionEmitter(emitter, project, beat, { [axis]: value })
    syncCoordinates()
    room?.invalidate()
  })] as const)
  const materialBank = new SwitchBank<MaterialId>(element('material'), finishes, 'Room material', value => {
    project.material = value
    syncRoom()
  })
  const cameraBank = new SwitchBank<CameraView>(element('cameras'), cameras, 'Camera projection', setCamera)
  const quality = new SwitchBank(element('quality'), [['high', 'HIGH'], ['performance', 'PERFORMANCE']] as const, 'Rendering quality', value => {
    quality.set(value)
    room?.setQuality(value === 'high')
  })
  quality.set('high')
  new RotaryKnob(element('tempo'), {
    label: 'BPM', min: 60, max: 180, step: 1, initial: project.bpm, compact: true,
    onChange: value => {
      project.bpm = value
      arrangement.refresh()
      room?.invalidate()
    },
  })
  for (const axis of dimensions) {
    new RotaryKnob(element(axis), {
      label: axis[0].toUpperCase(), min: axis === 'height' ? 2.5 : 4, max: axis === 'height' ? 16 : 36,
      step: .5, initial: project.room[axis], compact: true, display: value => value.toFixed(1),
      onChange: value => {
        project.room[axis] = value
        Object.assign(project.listener, contain(project.listener, project.room))
        for (const emitter of project.emitters) emitter.center = contain(emitter.center, project.room)
        syncRoom()
        syncCoordinates()
      },
    })
  }

  function syncRoom() {
    const { width, height, depth } = project.room
    const material = materials[project.material]
    element('view-mode').textContent = material.name.toUpperCase()
    element('room-size').textContent = `${width} × ${height} × ${depth} m`
    materialBank.set(project.material)
    const decay = bandDecay(project)
    const bands = ['low', 'mid', 'high']
    for (let i = 0; i < bands.length; i++) {
      element(`${bands[i]}-abs`).textContent = `${Math.round(material.absorption[i] * 100)}%`
      element(bands[i]).textContent = `${decay[i].toFixed(2)} s`
    }
    room?.updateRoom()
  }

  function setCamera(view: CameraView) {
    if (camera !== 'ears') previousCamera = camera
    camera = view
    room?.setView(view)
    cameraBank.set(view)
    button('pov').setAttribute('aria-pressed', String(view === 'ears'))
    element('view-help').textContent = view === 'ears' ? 'W A S D to move · Arrow keys to turn'
      : view === 'persp' ? 'Drag to orbit · Shift + drag a source to elevate' : 'Drag a source · Shift + drag to elevate'
  }

  function seek(value: number) {
    beat = value
    updateTimecode()
    arrangement.update(beat)
    syncCoordinates()
    room?.invalidate()
  }

  function syncTransport() {
    play.classList.toggle('playing', project.playing)
    play.setAttribute('aria-pressed', String(project.playing))
    play.setAttribute('aria-label', project.playing ? 'Pause' : 'Play')
    element('play-text').textContent = project.playing ? 'PAUSE' : 'PLAY'
    status.classList.toggle('running', project.playing)
    status.querySelector('span')!.textContent = project.playing ? 'Playback running' : 'Ready to play'
    button('loop').setAttribute('aria-pressed', String(project.loop))
    room?.invalidate()
  }

  function syncCoordinates() {
    const emitter = active()
    if (!emitter) return
    const position = emitterMotion(emitter, project, beat).position
    for (const [axis, coordinate] of coordinates) coordinate.set(position[axis])
  }

  function select(slot: number) {
    selected = slot
    const emitter = active()
    for (const row of roster.querySelectorAll<HTMLElement>('.emitter-row')) {
      const current = Number(row.dataset.slot) === slot
      row.classList.toggle('selected', current)
      row.querySelector('.emitter-select')!.setAttribute('aria-pressed', String(current))
    }
    arrangement.setSelected(slot)
    room?.select(slot)
    const deck = root.querySelector<HTMLElement>('.emitter-controls')!
    element('settings').hidden = !emitter
    button('remove').hidden = !emitter
    button('focus').disabled = !emitter || !room
    deck.querySelector<HTMLElement>('.empty-deck')!.hidden = !!emitter
    element('selected-name').textContent = emitter?.name ?? ''
    root.style.setProperty('--source-color', emitter?.color ?? 'var(--cyan)')
    if (!emitter) return
    pathBank.set(emitter.path)
    for (const [key, knob] of knobs) {
      const value = key === 'gain' ? Math.max(-48, 20 * Math.log10(emitter.gain))
        : key === 'doppler' || key === 'reflect' ? emitter[key] * 100 : emitter[key]
      knob.set(value)
      knob.resetTo(value)
    }
    syncCoordinates()
  }

  function mix(emitter: Emitter, action: 'mute' | 'solo') {
    emitter[action] = !emitter[action]
    roster.querySelector(`[data-slot="${emitter.slot}"] [data-mix="${action}"]`)?.setAttribute('aria-pressed', String(emitter[action]))
    arrangement.refresh()
    room?.invalidate()
  }

  function reorder(source: number, target: number) {
    if (source === target || source < 0 || target < 0 || target >= project.emitters.length) return
    const [emitter] = project.emitters.splice(source, 1)
    project.emitters.splice(target, 0, emitter)
    updateChannels()
    roster.querySelector<HTMLButtonElement>(`[data-slot="${emitter.slot}"] .track-grip`)?.focus()
  }

  function updateChannels() {
    roster.replaceChildren(...project.emitters.map(emitter => {
      const row = channelRow(emitter, emitter.slot === selected)
      const choose = row.querySelector<HTMLButtonElement>('.emitter-select')!
      const rename = row.querySelector<HTMLInputElement>('.rename-entry')!
      const grip = row.querySelector<HTMLButtonElement>('.track-grip')!
      choose.addEventListener('click', () => select(emitter.slot))
      const edit = () => {
        rename.hidden = false
        rename.value = emitter.name
        rename.focus()
        rename.select()
      }
      choose.addEventListener('dblclick', edit)
      choose.addEventListener('keydown', event => {
        if (event.key !== 'F2') return
        event.preventDefault()
        edit()
      })
      const finish = (commit: boolean) => {
        if (rename.hidden) return
        rename.hidden = true
        if (commit && rename.value.trim()) {
          emitter.name = rename.value.trim()
          updateChannels()
          roster.querySelector<HTMLButtonElement>(`[data-slot="${emitter.slot}"] .emitter-select`)?.focus()
        } else choose.focus()
      }
      rename.addEventListener('blur', () => finish(true))
      rename.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault()
          finish(event.key === 'Enter')
        }
      })
      for (const action of ['mute', 'solo'] as const) row.querySelector(`[data-mix="${action}"]`)!.addEventListener('click', () => mix(emitter, action))
      grip.addEventListener('click', () => {
        select(emitter.slot)
        show('Reorder with Alt + Up or Down, or drag the grip.')
      })
      grip.addEventListener('dragstart', event => {
        draggedSlot = emitter.slot
        row.classList.add('dragging')
        event.dataTransfer?.setData('text/plain', String(emitter.slot))
      })
      grip.addEventListener('dragend', () => {
        draggedSlot = undefined
        row.classList.remove('dragging')
      })
      row.addEventListener('dragover', event => { if (draggedSlot !== undefined) event.preventDefault() })
      row.addEventListener('drop', event => {
        if (draggedSlot === undefined) return
        event.preventDefault()
        reorder(project.emitters.findIndex(track => track.slot === draggedSlot), project.emitters.indexOf(emitter))
        draggedSlot = undefined
      })
      row.addEventListener('keydown', event => {
        if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
        event.preventDefault()
        const index = project.emitters.indexOf(emitter)
        reorder(index, index + (event.key === 'ArrowUp' ? -1 : 1))
      })
      return row
    }))
    element('count').textContent = String(project.emitters.length).padStart(2, '0')
    element('empty').hidden = project.emitters.length !== 0
    arrangement.refresh()
    room?.syncEmitters()
    select(selected)
  }

  function addEmitter(instrument?: Instrument) {
    add.open = false
    if (project.emitters.length >= MAX_EMITTERS) {
      show(`The room supports ${MAX_EMITTERS} emitters.`)
      return
    }
    const emitter = instrument ? createEmitter(project, instruments[instrument], { kind: 'synth', instrument })
      : createEmitter(project, 'Live Mic', { kind: 'mic' })
    project.emitters.push(emitter)
    selected = emitter.slot
    updateChannels()
  }

  function stop() {
    project.playing = false
    seek(0)
    syncTransport()
  }
  function togglePlay() {
    if (!project.playing && beat >= project.bars * 4 - .02) seek(0)
    project.playing = !project.playing
    syncTransport()
  }
  const help = element('help')
  function toggleHelp(open = help.hidden) {
    help.hidden = !open
    button('help-toggle').setAttribute('aria-expanded', String(open))
    button(open ? 'help-close' : 'help-toggle').focus()
  }

  connect('play', togglePlay)
  connect('stop', stop)
  connect('loop', () => { project.loop = !project.loop; syncTransport() })
  connect('pov', () => setCamera(camera === 'ears' ? previousCamera : 'ears'))
  connect('help-toggle', () => toggleHelp())
  connect('help-close', () => toggleHelp(false))
  connect('export', () => show('24-bit WAV bounce selected. This kit previews the controls.'))
  connect('import', () => file.click())
  connect('load', () => { add.open = false; file.click() })
  connect('mic', () => addEmitter())
  connect('focus', () => room?.focus())
  connect('frame', () => room?.fit())
  connect('rays', () => {
    const visible = button('rays').ariaPressed !== 'true'
    button('rays').ariaPressed = String(visible)
    room?.setRays(visible)
  })
  connect('order', () => {
    const full = button('order').ariaPressed !== 'true'
    button('order').ariaPressed = String(full)
    button('order').textContent = full ? '1 BOUNCE' : 'WALL HITS'
    room?.setPathVisibility(full)
  })
  connect('remove', () => {
    project.emitters = project.emitters.filter(emitter => emitter.slot !== selected)
    selected = project.emitters[0]?.slot ?? -1
    updateChannels()
    roster.querySelector<HTMLButtonElement>('.emitter-select')?.focus()
  })
  for (const [control, height] of [['snap-center', 1.65], ['snap-overhead', Infinity]] as const) {
    connect(control, () => {
      const emitter = active()
      if (!emitter) return
      positionEmitter(emitter, project, beat, { x: 0, y: Math.min(height, project.room.height - .25), z: 0 })
      syncCoordinates()
      room?.invalidate()
    })
  }
  for (const option of add.querySelectorAll<HTMLButtonElement>('[data-instrument]')) {
    option.addEventListener('click', () => addEmitter(option.dataset.instrument as Instrument))
  }
  const previewFiles = (files: FileList | null) => {
    if (!files?.length) return
    show(files.length === 1 ? `Stem selected: ${files[0].name}` : `${files.length} stems selected`)
  }
  file.addEventListener('change', () => { previewFiles(file.files); file.value = '' })
  scene.addEventListener('dragover', event => {
    if (!event.dataTransfer?.types.includes('Files')) return
    event.preventDefault()
    element('drop').hidden = false
  })
  scene.addEventListener('dragleave', event => {
    if (!scene.contains(event.relatedTarget as Node)) element('drop').hidden = true
  })
  scene.addEventListener('drop', event => {
    event.preventDefault()
    element('drop').hidden = true
    previewFiles(event.dataTransfer?.files ?? null)
  })

  root.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key === 'Escape' && !help.hidden) { toggleHelp(false); return }
    const target = event.target as HTMLElement
    if (target.matches('input,textarea') || target.isContentEditable) return
    const key = event.key.toLowerCase()
    if ((key === ' ' || key === 'enter') && target.closest('button, summary, [role=slider]')) return
    if (key === ' ') { event.preventDefault(); togglePlay() }
    if (key === '0' || key === 'enter') { event.preventDefault(); stop() }
    if (key === 'h' || key === '?') toggleHelp()
    if (key === 'f') room?.focus()
    const view = cameras[Number(key) - 1]?.[0]
    if (view) setCamera(view)
    const emitter = active()
    if (emitter && (key === 'm' || (key === 's' && !event.shiftKey))) mix(emitter, key === 'm' ? 'mute' : 'solo')
  })

  syncRoom()
  setCamera('persp')
  updateChannels()
  syncTransport()

  let last = 0
  let lastUi = -Infinity
  let lastCoordinates = -Infinity

  function updateTimecode() {
    const sixteenth = Math.floor(beat * 4)
    if (lastTick === sixteenth) return
    const bar = String(Math.floor(beat / 4) + 1).padStart(2, '0')
    const measure = String(Math.floor(beat % 4) + 1).padStart(2, '0')
    const step = String(sixteenth % 4 + 1).padStart(2, '0')
    timecode.textContent = `${bar}:${measure}:${step}`
    lastTick = sixteenth
  }

  function tick(now: number) {
    const dt = last ? Math.min(.08, (now - last) / 1000) : 0
    last = now
    const moving = project.playing && !reducedMotion.matches
    if (moving) {
      beat += dt * project.bpm / 60
      const end = project.bars * 4
      if (beat >= end && project.loop) {
        beat %= end
        room?.invalidate()
      } else if (beat >= end) {
        beat = end - .01
        project.playing = false
        syncTransport()
      }
    }
    arrangement.update(beat)
    room?.render(beat, now, moving)
    updateTimecode()
    if (now - lastUi > 82) {
      lastUi = now
      metering(beat, now, project.playing, reducedMotion.matches)
      analyse(beat, project.playing ? .81 + .2 * meterSignal(2, beat) : 0)
      const solo = project.emitters.some(emitter => emitter.solo)
      for (const row of roster.children) {
        const channel = row as HTMLElement
        const emitter = project.emitters.find(track => track.slot === Number(channel.dataset.slot))
        if (!emitter) continue
        const level = project.playing && !emitter.mute && (!solo || emitter.solo) ? meterSignal(emitter.slot, beat) * Math.min(1.2, .44 + emitter.gain * .75) : .02
        channel.style.setProperty('--level', String(level))
        channel.style.setProperty('--hold', `${Math.min(1, level + .1) * 100}%`)
      }
      const load = project.playing ? 11.9 + meterSignal(3, beat) * 1.1 : 0
      element('load-value').textContent = `${load.toFixed(1)}%`
      element('load-meter').style.width = `${load}%`
    }
    if (moving && now - lastCoordinates > 240 && active()?.path !== 'static') {
      lastCoordinates = now
      syncCoordinates()
    }
    requestAnimationFrame(tick)
  }

  requestAnimationFrame(tick)
}
