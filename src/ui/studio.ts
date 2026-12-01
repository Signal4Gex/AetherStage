import { materials, type MaterialId } from '../acoustics/materials'
import { clamp, contain, headRelative, type Room, type Vec3 } from '../acoustics/raytracer'
import { trajectories, type TrajectoryId } from '../acoustics/trajectories'
import { NumericPill } from './controls/NumericPill'
import { VOICE_METER_OFFSET, VOICE_PEAK_OFFSET } from '../audio/parameters'
import { RotaryKnob } from './controls/RotaryKnob'
import { SwitchBank } from './controls/SwitchBank'
import { assembleSections, type AudioSection } from '../audio/sections'
import { type Stem } from '../studio/project'
import { AudioEngine, waveform } from '../audio/engine'
import { bounceWav } from '../audio/exporter'
import { instruments, type Instrument } from '../audio/synthesizers'
import { bandDecay, createDemo, createEmitter, emitterMotion, MAX_EMITTERS, positionEmitter, type Emitter } from '../studio/project'
import { AcousticScene, type CameraView } from '../viewport/AcousticScene'
import { drawPeakNeedle, asDecibels, levelLabel, PeakBar, StereoScope } from './meters'
import { Timeline } from './timeline'

const viewModes = [['persp', 'PERSP'], ['top', 'TOP'], ['side', 'SIDE'], ['front', 'FRONT'], ['ears', 'EAR POV']] as const

export function mountStudio(root: HTMLElement) {
  const project = createDemo()
  root.innerHTML = `
    <header class="transport" aria-label="Master transport and room">
      <div class="chassis-badge"><span class="brand-mark" aria-hidden="true"></span><div><h1>AETHERSTAGE</h1><small>6-DOF ACOUSTIC ENGINE</small></div></div>
      <div class="transport-controls">
        <button class="play hw" data-el="play" aria-keyshortcuts="Space" title="Play or pause (Space)"><span class="play-icon" aria-hidden="true"></span><span data-el="play-text">PLAY</span></button>
        <button class="stop hw" data-el="stop" aria-label="Stop and reset" title="Stop and reset"><i aria-hidden="true"></i> STOP</button>
        <button class="loop-switch hw" data-el="loop" aria-label="Loop playback" aria-pressed="true">LOOP</button>
      </div>
      <div class="transport-digits">
        <div data-el="tempo"></div>
        <div class="digit time-digit"><small>BAR : BEAT : 16TH</small><output data-el="timecode">01:01:01</output></div>
        <div class="digit format-digit"><output data-el="rate">48.0 kHz</output><small>BINAURAL HRTF</small></div>
      </div>
      <div class="room-controls">
        <div data-el="material"></div>
        <div class="room-dials"><div data-el="width"></div><div data-el="height"></div><div data-el="depth"></div></div>
      </div>
      <div class="transport-end">
        <button class="pov-button hw" data-el="pov" aria-pressed="false" title="Listener POV (first-person ears)">EAR POV</button>
        <button class="help-toggle hw" data-el="help-toggle" title="Keyboard shortcuts (H or ?)" aria-label="Keyboard shortcuts" aria-expanded="false">?</button>
        <button class="export-button hw" data-el="export" title="Bounce 24-bit binaural WAV"><span data-el="export-text">BOUNCE</span><small>24-BIT WAV</small></button>
      </div>
    </header>
    <div class="workspace">
      <div class="work-grid">
        <section class="panel rack" aria-label="Emitter rack">
          <div class="panel-heading rail-heading"><h2>Channel strips <small data-el="count"></small></h2>
            <details class="add-menu" data-el="add">
              <summary aria-label="Add emitter" title="Add emitter">+</summary>
              <div class="add-popover">
                <span>Procedural synth</span>
                ${Object.entries(instruments).map(([id, name]) => `<button type="button" data-instrument="${id}">${name}</button>`).join('')}
                <hr>
                <button type="button" data-el="load">Load audio file</button>
                <button type="button" data-el="mic">Live microphone</button>
              </div>
            </details>
          </div>
          <div class="rack-list" data-el="rack"></div>
          <section class="emitter-controls" data-el="settings">
            <div class="selected-title"><i data-el="selected-dot"></i><h3 data-el="selected-name"></h3><button class="remove-button" data-el="remove" title="Remove selected emitter" aria-label="Remove selected emitter">×</button></div>
            <details class="track-editor" data-el="track-editor" hidden>
              <summary>Edit track sections</summary>
              <p data-el="clip-info"></p>
              <div class="section-fields">
                <label>From (s)<input data-el="clip-in" type="number" min="0" step="any"></label>
                <label>To (s)<input data-el="clip-out" type="number" min="0" step="any"></label>
                <label>Copies<input data-el="clip-copies" type="number" min="1" step="1" value="1"></label>
              </div>
              <div class="section-actions">
                <button data-edit="replace">Use section</button><button data-edit="append">Append section</button>
                <button data-edit="undo">Undo edit</button><button data-edit="restore">Restore full track</button>
              </div>
            </details>
            <div class="inspector-controls">
              <div data-el="gain"></div><div data-el="speed"></div><div data-el="radius"></div><div data-el="doppler"></div><div data-el="reflect"></div>
            </div>
            <div data-el="path"></div>
            <div class="coords" aria-label="Emitter coordinates in metres">
              <div><span>X</span><div data-el="x"></div></div>
              <div><span>Y</span><div data-el="y"></div></div>
              <div><span>Z</span><div data-el="z"></div></div>
            </div>
            <div class="listener-bank" aria-label="Place source around listener">${['Left', 'Front', 'Right', 'Behind'].map(side => `<button type="button" data-side="${side}" title="Place two metres ${side.toLowerCase()} of the listener, relative to their heading">${side}</button>`).join('')}</div>
            <div class="snap-bank"><button data-el="snap-center">CENTER</button><button data-el="snap-overhead">OVERHEAD</button></div>
          </section>
          <p class="empty-rack" data-el="empty" hidden>Add a synth, audio stem, or microphone to the room.</p>
          <button class="import-zone" data-el="import"><strong>IMPORT TRACKS</strong><small>WAV / MP3 / OGG / FLAC</small></button>
        </section>
        <div class="center-deck">
          <section class="panel viewport-panel" aria-label="Acoustic viewport">
              <div class="camera-strip">
                <div data-el="cameras"></div>
                <button data-el="focus" title="Frame selected emitter (F)">FOCUS</button>
                <div class="view-tools">
                  <button data-el="rays" aria-pressed="true">RAYS</button>
                  <button data-el="order" aria-pressed="false" title="Toggle second-order reflection visualization">1 BOUNCE</button>
                  <button data-el="frame" aria-label="Frame room" title="Frame room">FIT</button>
                </div>
              </div>
            <div class="viewport" data-el="viewport">
              <div class="viewport-unavailable" data-el="webgl" hidden>WebGL 2 is unavailable. You can still play, mix, and export the scene.</div>
              <div class="drop-overlay" data-el="drop" hidden><b>Drop to place emitter</b><span>The sound source will appear at this point.</span></div>
            </div>
              <div class="viewport-info"><span data-el="view-mode">ACOUSTIC CHAMBER</span><small data-el="room-size"></small></div>
            <div class="source-guide" tabindex="0" aria-label="Sound source guide">
              <table><thead><tr><th>Sound source</th><th>Motion</th><th>Range / elevation</th></tr></thead>
              <tbody data-el="source-guide"></tbody></table>
            </div>
              <div class="viewport-bottom"><span><i></i> Reflection paths</span><span data-el="view-help">Drag to orbit · Shift + drag objects to elevate</span></div>
          </section>

        </div>
        <aside class="panel mastering" aria-label="Mastering and acoustic telemetry">
          <div class="panel-heading rail-heading"><h2>Master bus</h2><span class="stereo-tag">L / R</span></div>
          <canvas class="analog-meter" data-el="analog-meter" width="600" height="200" aria-label="Master true peak in dBTP"></canvas>
          <section class="meter-section stereo-section">
            <div class="instrument-title"><h3>STEREO FIELD</h3><span>M/S</span></div>
            <canvas data-el="scope" aria-label="Stereo goniometer"></canvas>
            <div class="meter-label"><span>PHASE CORRELATION</span><output data-el="correlation">0.00</output></div>
            <div class="phase-bar"><i data-el="phase"></i></div><div class="scale"><span>−1.0</span><span>0</span><span>+1.0</span></div>
          </section>
          <section class="meter-section levels">
            <div class="instrument-title"><h3>MASTER LEVEL</h3><span>dBTP / LUFS</span></div>
            <div class="level-instrument">
              <div class="stereo-peak" aria-label="Ballistic stereo true peak meters">
                <div class="peak-scale" aria-hidden="true"><span>0</span><span>−6</span><span>−12</span><span>−24</span><span>−36</span><span>−48</span><span>−60</span></div>
                <div class="peak-column"><div data-el="peak-left" class="peak-bar"></div><small>L</small></div>
                <div class="peak-column"><div data-el="peak-right" class="peak-bar"></div><small>R</small></div>
              </div>
              <div class="master-digits">
                <div><span>MOMENTARY</span><output data-el="momentary">−∞</output></div>
                <div><span>SHORT-TERM</span><output data-el="short">−∞</output></div>
                <div><span>TRUE PEAK</span><output data-el="true-peak">−∞</output></div>
              </div>
            </div>
          </section>
          <section class="meter-section acoustics">
            <div class="instrument-title"><h3>ACOUSTIC ENGINE</h3></div>
            <div class="meter-label"><span>REFLECTION RAYS</span><output class="amber" data-el="reflections">24</output></div>
            <div class="meter-label"><span>WORKLET LOAD</span><output data-el="load-value">0.0%</output></div>
            <div class="load-track"><i data-el="load-meter"></i></div>
          </section>
          <section class="meter-section absorption">
            <div class="instrument-title"><h3>WALL ABSORPTION</h3><span>RT60</span></div>
            ${[['low', '125 Hz'], ['mid', '1 kHz'], ['high', '8 kHz']].map(([id, band]) => `
              <div class="band-row"><span>${band}</span><div class="band-track"><i data-el="${id}-bar"></i></div>
                <output data-el="${id}-abs"></output><output data-el="${id}"></output></div>`).join('')}
          </section>
        </aside>
      </div>
      <section class="panel timeline" aria-label="Arrangement" data-el="timeline"></section>
      <section class="tone-strip" aria-label="Headphone tone generator">
        <label><input data-el="tone-enabled" type="checkbox"> Binaural tones</label>
        <label>Beat preset <select data-el="tone-preset"><option value="">Custom</option><option value="2">Delta · 2 Hz</option><option value="6">Theta · 6 Hz</option><option value="10" selected>Alpha · 10 Hz</option><option value="18">Beta · 18 Hz</option><option value="40">Gamma · 40 Hz</option></select></label>
        <label>Beat difference (Hz) <input data-el="tone-diff" type="number" min="0" max="20000" step="any" value="10"></label>
        <label>Carrier (Hz) <input data-el="tone-carrier" type="number" min="0" max="20000" step="any" value="200"></label>
        <label>Level <input data-el="tone-level" type="range" min="-60" max="-12" value="-32" aria-label="Tone level in dBFS"></label>
        <output data-el="tone-readout"></output>
      </section>
      <footer class="status-line">
        <span data-el="status" role="status"><i></i> Ready to play</span>
        <span data-el="mode">Binaural stereo</span>
      </footer>
    </div>
    <input data-el="file" type="file" accept=".wav,.mp3,.ogg,.flac" multiple hidden>
    <div class="key-sheet" data-el="help" aria-label="Keyboard shortcuts" hidden>
      <header><b>KEYBOARD SHORTCUTS</b><button data-el="help-close" aria-label="Close keyboard shortcuts">×</button></header>
      <dl>
        <dt>Play / Pause</dt><dd><kbd>Space</kbd></dd>
        <dt>Return to start</dt><dd><kbd>Enter</kbd> / <kbd>0</kbd></dd>
        <dt>Mute / Solo selected</dt><dd><kbd>M</kbd> / <kbd>S</kbd></dd>
        <dt>Persp / Top / Side / Front / Ears</dt><dd><kbd>1</kbd>–<kbd>5</kbd></dd>
        <dt>Focus selected emitter</dt><dd><kbd>F</kbd></dd>
        <dt>Reorder focused channel</dt><dd><kbd>Alt</kbd> + <kbd>↑</kbd> / <kbd>↓</kbd></dd>
        <dt>Move listener in viewport</dt><dd><kbd>W</kbd> <kbd>A</kbd> <kbd>D</kbd> <kbd>Shift</kbd>+<kbd>S</kbd></dd>
        <dt>Elevate / roll listener</dt><dd><kbd>Q</kbd> / <kbd>E</kbd> · <kbd>Z</kbd> / <kbd>C</kbd></dd>
        <dt>Toggle this sheet</dt><dd><kbd>H</kbd> / <kbd>?</kbd></dd>
      </dl>
    </div>
    <div class="toast" data-el="toast" role="status" hidden></div>`

  function element<T extends HTMLElement = HTMLElement>(name: string): T {
    return root.querySelector<T>(`[data-el="${name}"]`)!
  }

  const tone = project.tone = { enabled: false, carrier: 200, difference: 10, level: 10 ** (-32 / 20) }
  const difference = element<HTMLInputElement>('tone-diff')
  const carrier = element<HTMLInputElement>('tone-carrier')
  const preset = element<HTMLSelectElement>('tone-preset')
  function updateTone() {
    if (!Number.isFinite(difference.valueAsNumber) || !Number.isFinite(carrier.valueAsNumber)) return
    tone.difference = clamp(difference.valueAsNumber, 0, 20000)
    tone.carrier = clamp(carrier.valueAsNumber, 0, 20000 - tone.difference)
    carrier.value = String(tone.carrier)
    difference.value = String(tone.difference)
    const level = element<HTMLInputElement>('tone-level').valueAsNumber
    tone.level = 10 ** (level / 20)
    project.tone!.enabled = element<HTMLInputElement>('tone-enabled').checked
    preset.value = [...preset.options].find(option => option.value && Number(option.value) === tone.difference)?.value ?? ''
    element('tone-readout').textContent = `L ${tone.carrier} Hz · R ${tone.carrier + tone.difference} Hz · ${level} dBFS`
  }
  preset.addEventListener('change', () => { if (preset.value) difference.value = preset.value; updateTone() })
  for (const control of [difference, carrier, element('tone-enabled')]) control.addEventListener('change', updateTone)
  element('tone-level').addEventListener('input', updateTone)
  updateTone()
  const viewport = element('viewport')
  const rack = element('rack')
  const gear = element('settings')
  const play = element<HTMLButtonElement>('play')
  const file = element<HTMLInputElement>('file')
  const add = element<HTMLDetailsElement>('add')
  const toast = element('toast')
  const needle = element<HTMLCanvasElement>('analog-meter').getContext('2d')
  const scope = new StereoScope(element('scope'))
  const scopeCorrelation = element('correlation')
  const scopePhase = element('phase')
  const meterL = new PeakBar(element('peak-left'))
  const meterR = new PeakBar(element('peak-right'))
  const abort = new AbortController()
  const signal = abort.signal
  let toastTimer = 0
  let selectedSlot = 0
  let frame = 0
  let lastMeterTime = -Infinity
  let previousFrame = 0
  let playbackRequest = 0
  let busy = false
  let exporting = false
  let disposed = false
  let dragDepth = 0
  let scene: AcousticScene | undefined
  const engine = new AudioEngine(message => {
    showToast(message)
    renderRack()
    syncTransport()
  })
  let editorTrack: Emitter | undefined
  let fitTracks = false
  const edits = new WeakMap<Emitter, { original: Stem; sections: AudioSection[]; history: AudioSection[][] }>()
  function fitArrangement() {
    const seconds = Math.max(0, ...project.emitters.map(track => track.source.kind === 'stem' ? track.source.stem.audio.duration : 0))
    if (seconds > 0) project.bars = seconds * project.bpm / 240
  }
  const timeline = new Timeline(element('timeline'), project, seek, select, bars => {
    fitTracks = false
    project.bars = bars
    timeline.refresh()
    syncAudio(true)
  })
  const activeTrack = () => project.emitters.find(emitter => emitter.slot === selectedSlot)
  const trackKnobs = ([
    ['gain', 'GAIN', -48, 12, 0.1, 0, 'var(--cyan)', ' dB'],
    ['speed', 'SPEED', 0.1, 4, 0.01, 1, 'var(--violet)', '×'],
    ['radius', 'RADIUS', 0.5, 8, 0.01, 2, 'var(--violet)', ' m'],
    ['doppler', 'DOPPLER', 0, 150, 1, 100, 'var(--cyan)', '%'],
    ['reflect', 'REFLECT', 0, 100, 1, 100, 'var(--amber)', '%'],
  ] as const).map(([key, label, min, max, step, initial, color, unit]) => [key, new RotaryKnob(element(key), {
    label, min, max, step, initial, color,
    display: value => `${value.toFixed(key === 'speed' || key === 'radius' ? 2 : key === 'gain' ? 1 : 0)}${unit}`,
    onChange: value => {
      const emitter = activeTrack()
      if (!emitter) return
      const next = key === 'gain' ? 10 ** (value / 20) : key === 'doppler' || key === 'reflect' ? value / 100 : value
      emitter[key] = next
      if (key === 'gain') {
        const strip = rack.querySelector(`[data-slot="${emitter.slot}"] .strip-gain`)
        if (strip) {
          strip.querySelector('input')!.value = String(value)
          strip.querySelector('output')!.value = `${value.toFixed(1)} dB`
        }
      }
      if (key === 'speed') timeline.refresh()
      syncAudio(true)
    },
  })] as const)
  const coordinates = (['x', 'y', 'z'] as const).map(axis => [axis, new NumericPill(element(axis), `${axis.toUpperCase()} coordinate in metres`, value => {
    const emitter = activeTrack()
    if (!emitter) return
    placeEmitter(emitter, { [axis]: value })
  })] as const)
  const pathBank = new SwitchBank<TrajectoryId>(element('path'), [
    ['static', 'STATIC'], ['orbit', 'ORBIT'], ['helix', 'HELIX'], ['pendulum', 'PENDULUM'], ['swarm', 'FIG-8'],
    ['sweep', 'SWEEP'], ['depth', 'PASS'], ['lift', 'LIFT'], ['wheel', 'WHEEL'], ['bank', 'BANK'],
  ], 'Trajectory mode', value => {
    const emitter = activeTrack()
    if (!emitter) return
    emitter.path = value
    if (value === 'pendulum') {
      const y = Math.min(project.room.height - 0.54, project.listener.y + 1.1)
      emitter.center.y = Math.max(emitter.center.y, y)
    }
    syncSettings()
    timeline.refresh()
    syncAudio(true)
  })
  const channelMeters = new Map<number, { fill: HTMLElement; peak: HTMLElement; level: number; hold: number }>()
  let reorderSlot: number | undefined
  const cameraBank = new SwitchBank<CameraView>(element('cameras'), viewModes, 'Camera projection', setCamera)
  cameraBank.set('persp')
  let previousView: CameraView = 'persp'
  const materialBank = new SwitchBank<MaterialId>(element('material'), [
    ['foam', 'ANECHOIC'], ['wood', 'WOOD'], ['concrete', 'CONCRETE'], ['stone', 'CATHEDRAL'], ['glass', 'GLASS'],
  ], 'Room material', value => {
    project.material = value
    syncRoom()
    syncAudio(true)
  })
  new RotaryKnob(element('tempo'), {
    label: 'BPM', min: 60, max: 180, step: 1, initial: project.bpm, compact: true,
    onChange: value => {
      project.bpm = value
      if (fitTracks) fitArrangement()
      timeline.refresh()
      syncAudio(true)
    },
  })
  const roomKnobs = (['width', 'height', 'depth'] as const).map(key => [key, new RotaryKnob(element(key), {
    label: key[0].toUpperCase(), min: key === 'height' ? 2.5 : 4, max: key === 'height' ? 16 : 36,
    step: 0.5, initial: project.room[key], compact: true,
    display: value => value.toFixed(1),
    onChange: value => {
      const room: Room = { ...project.room, [key]: value }
      project.room = room
      Object.assign(project.listener, contain(project.listener, room))
      for (const emitter of project.emitters) emitter.center = contain(emitter.center, room)
      syncRoom()
      syncAudio(true)
    },
  })] as const)
  const readouts = {
    reflections: element('reflections'), moment: element('momentary'), short: element('short'),
    load: element('load-value'), loadBar: element('load-meter'), truePeak: element('true-peak'), time: element('timecode'),
  }

  try {
    scene = new AcousticScene(viewport, project, {
      onSelect: select,
      onChange: () => syncAudio(true),
      onError: showToast,
    })
  } catch (error) {
    element('webgl').hidden = false
    element<HTMLButtonElement>('pov').disabled = true
    element<HTMLButtonElement>('rays').disabled = true
    element<HTMLButtonElement>('order').disabled = true
    element<HTMLButtonElement>('frame').disabled = true
    element<HTMLButtonElement>('focus').disabled = true
    cameraBank.disable()
    console.info('AetherStage viewport unavailable', error)
  }

  function showToast(message: string) {
    clearTimeout(toastTimer)
    toast.textContent = message
    toast.hidden = false
    toastTimer = window.setTimeout(() => { toast.hidden = true }, 6500)
  }

  function syncAudio(force = false) {
    engine.update(project, engine.read(project).beat, performance.now(), force)
  }

  function syncTransport() {
    play.setAttribute('aria-label', project.playing ? 'Pause' : 'Play')
    play.classList.toggle('playing', project.playing)
    play.setAttribute('aria-pressed', String(project.playing))
    element('play-text').textContent = project.playing ? 'PAUSE' : 'PLAY'
    element('loop').setAttribute('aria-pressed', String(project.loop))
    element('rate').textContent = `${(engine.sampleRate / 1000).toFixed(1)} kHz`
    const status = element('status')
    status.classList.toggle('running', project.playing)
    const icon = document.createElement('i')
    status.replaceChildren(icon, project.playing ? ' Playback running' : engine.ready ? ' Transport idle' : ' Ready to play')
    element('mode').textContent = engine.ready ? `Binaural stereo · ${engine.transportMode}` : 'Binaural stereo'
  }

  async function togglePlayback() {
    if (busy) return
    if (project.playing) {
      project.playing = false
      syncAudio(true)
      syncTransport()
      return
    }
    busy = true
    const request = ++playbackRequest
    play.disabled = true
    try {
      await engine.unlock(project)
      if (disposed || request !== playbackRequest) return
      if (engine.read(project).ended) seek(0)
      project.playing = true
      syncAudio(true)
      syncTransport()
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Audio could not start.')
    } finally {
      busy = false
      play.disabled = false
    }
  }

  function seek(beat: number) {
    project.startBeat = clamp(beat, 0, Math.max(0, project.bars * 4 - 0.000001))
    project.epoch++
    syncAudio(true)
    timeline.update(project.startBeat)
  }

  function select(slot: number) {
    selectedSlot = slot
    if (scene) scene.selected = slot
    timeline.setSelected(slot)
    for (const row of rack.querySelectorAll<HTMLElement>('.emitter-row')) {
      const current = Number(row.dataset.slot) === slot
      row.classList.toggle('selected', current)
      row.querySelector('button')!.setAttribute('aria-pressed', String(current))
    }
    syncSettings()
  }

  function placeEmitter(emitter: Emitter, target: Partial<Vec3>) {
    positionEmitter(emitter, project, engine.read(project).beat, target)
    syncAudio(true)
  }

  function toggleChannel(emitter: Emitter, action: 'mute' | 'solo') {
    emitter[action] = !emitter[action]
    rack.querySelector(`[data-slot="${emitter.slot}"] [data-mix="${action}"]`)?.setAttribute('aria-pressed', String(emitter[action]))
    timeline.refresh()
    if (action === 'mute' && !emitter.mute && emitter.source.kind === 'mic') showToast('Microphone monitoring enabled. Keep speakers off to avoid feedback.')
    syncAudio(true)
  }

  function reorderTrack(source: number, target: number) {
    if (source === target || source < 0 || target < 0 || target >= project.emitters.length) return
    const [track] = project.emitters.splice(source, 1)
    project.emitters.splice(target, 0, track)
    renderRack()
  }

  function sourceName(emitter: Emitter) {
    if (emitter.source.kind === 'mic') return 'Live microphone'
    if (emitter.source.kind === 'stem') return 'Audio stem'
    return instruments[emitter.source.instrument]
  }

  const guideRows = new Map<number, { motion: HTMLTableCellElement; location: HTMLTableCellElement }>()
  function renderGuide() {
    const body = element<HTMLTableSectionElement>('source-guide')
    body.replaceChildren()
    guideRows.clear()
    for (const emitter of project.emitters) {
      const row = body.insertRow()
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = emitter.name
      button.title = sourceName(emitter)
      button.style.setProperty('--source-color', emitter.color)
      button.addEventListener('click', () => select(emitter.slot))
      row.insertCell().append(button)
      const motion = row.insertCell()
      motion.textContent = trajectories[emitter.path]
      guideRows.set(emitter.slot, { motion, location: row.insertCell() })
    }
  }

  function renderRack() {
    renderGuide()
    channelMeters.clear()
    const rows = project.emitters.map(emitter => {
      const row = document.createElement('div')
      row.className = 'emitter-row'
      row.style.setProperty('--source-color', emitter.color)
      row.dataset.slot = String(emitter.slot)
      row.innerHTML = `
        <button class="emitter-select" type="button" title="Double-click to rename"><span class="channel-meter" aria-hidden="true"><i></i><b></b></span>
          <span class="emitter-meta"><strong></strong><small></small></span></button>
        <input class="rename-entry" type="text" maxlength="64" aria-label="Track name" hidden>
        <label class="strip-gain"><input type="range" min="-48" max="12" step="0.1"><output></output></label>
        <div class="mix-buttons">
          <button data-mix="mute" type="button" aria-label="Mute" title="Mute">M</button>
          <button data-mix="solo" type="button" aria-label="Solo" title="Solo">S</button>
        </div>
        <span class="track-grip" draggable="true" aria-hidden="true" title="Drag to reorder">⠿</span>`
      channelMeters.set(emitter.slot, {
        fill: row.querySelector('.channel-meter i')!, peak: row.querySelector('.channel-meter b')!, level: 0, hold: 0,
      })
      const fader = row.querySelector<HTMLInputElement>('.strip-gain input')!
      const gainOutput = row.querySelector<HTMLOutputElement>('.strip-gain output')!
      fader.setAttribute('aria-label', `Gain for ${emitter.name} in decibels`)
      const db = Math.max(-48, 20 * Math.log10(emitter.gain))
      fader.value = String(db)
      gainOutput.value = `${db.toFixed(1)} dB`
      fader.addEventListener('input', () => {
        emitter.gain = 10 ** (fader.valueAsNumber / 20)
        gainOutput.value = `${fader.valueAsNumber.toFixed(1)} dB`
        if (selectedSlot === emitter.slot) syncSettings()
        syncAudio(true)
      })
      row.querySelector('strong')!.textContent = emitter.name
      row.querySelector('small')!.textContent = sourceName(emitter)
      for (const control of row.querySelectorAll<HTMLButtonElement>('[data-mix]')) {
        const action = control.dataset.mix as 'mute' | 'solo'
        control.setAttribute('aria-label', `${action === 'mute' ? 'Mute' : 'Solo'} ${emitter.name}`)
        control.setAttribute('aria-pressed', String(emitter[action]))
      }
      return row
    })
    rack.replaceChildren(...rows)
    element('count').textContent = String(project.emitters.length).padStart(2, '0')
    select(selectedSlot)
    timeline.refresh()
  }

  function syncSettings() {
    const emitter = activeTrack()
    gear.hidden = !emitter
    element('empty').hidden = project.emitters.length > 0
    if (!emitter) return
    element('selected-name').textContent = emitter.name
    element('selected-dot').style.background = emitter.color
    const edit = edits.get(emitter)
    element('track-editor').hidden = !edit
    if (edit && emitter.source.kind === 'stem') {
      const duration = edit.original.audio.duration
      if (editorTrack !== emitter) {
        element<HTMLInputElement>('clip-in').value = '0'
        element<HTMLInputElement>('clip-out').value = String(duration)
        element<HTMLInputElement>('clip-copies').value = '1'
      }
      element('clip-info').textContent = `Original ${duration.toFixed(2)} s · Edited ${emitter.source.stem.audio.duration.toFixed(2)} s`
      root.querySelector<HTMLButtonElement>('[data-edit="undo"]')!.disabled = edit.history.length === 0
    }
    editorTrack = emitter
    pathBank.set(emitter.path)
    const guide = guideRows.get(emitter.slot)
    if (guide) guide.motion.textContent = trajectories[emitter.path]
    for (const [key, knob] of trackKnobs) {
      const value = emitter[key]
      knob.set(key === 'gain' ? Math.max(-48, 20 * Math.log10(value)) : key === 'doppler' || key === 'reflect' ? value * 100 : value)
    }
  }

  function syncRoom() {
    for (const [key, knob] of roomKnobs) knob.set(project.room[key])
    const { width, height, depth } = project.room
    element('room-size').textContent = `${width} × ${height} × ${depth} m`
    materialBank.set(project.material)
    const decay = bandDecay(project)
    for (const [i, band] of ['low', 'mid', 'high'].entries()) {
      const coefficient = materials[project.material].absorption[i]
      element(`${band}-abs`).textContent = `${Math.round(coefficient * 100)}%`
      element(`${band}-bar`).style.width = `${coefficient * 100}%`
      element(band).textContent = `${decay[i].toFixed(2)} s`
    }
  }

  function insert(emitter: Emitter) {
    project.emitters.push(emitter)
    selectedSlot = emitter.slot
    renderRack()
    syncAudio(true)
  }

  async function loadFiles(files: File[], point?: Vec3) {
    const errors: string[] = []
    let loaded = 0
    for (const file of files) {
      try {
        if (project.emitters.length >= MAX_EMITTERS) throw new Error(`The room supports up to ${MAX_EMITTERS} emitters.`)
        const stem = await engine.decode(file)
        if (disposed) return
        const emitter = createEmitter(project, file.name.replace(/\.[^.]+$/, ''), { kind: 'stem', stem })
        if (point) emitter.center = contain({ ...point, x: point.x + 0.24 * loaded }, project.room)
        engine.installStem(emitter.slot, stem)
        edits.set(emitter, { original: stem, sections: [{ start: 0, end: stem.audio.length, copies: 1 }], history: [] })
        insert(emitter)
        fitTracks = true
        fitArrangement()
        timeline.refresh()
        syncAudio(true)
        loaded++
      } catch (error) {
        errors.push(error instanceof Error ? error.message : `Could not load ${file.name}.`)
      }
    }
    if (errors.length) showToast(errors.join(' '))
    else if (loaded) showToast(loaded === 1 ? 'Full track added. The arrangement fits the imported audio.' : `${loaded} tracks added to the room.`)
  }

  element('track-editor').addEventListener('click', event => {
    const action = (event.target as HTMLElement).closest<HTMLButtonElement>('button')?.dataset.edit
    const track = activeTrack()
    if (!action || !track || track.source.kind !== 'stem') return
    const edit = edits.get(track)
    if (!edit) return
    const original = edit.original.audio
    try {
      let sections: AudioSection[]
      if (action === 'undo') {
        const previous = edit.history.at(-1)
        if (!previous) return
        sections = previous
      } else if (action === 'restore') {
        sections = [{ start: 0, end: original.length, copies: 1 }]
      } else {
        const section = {
          start: Math.round(element<HTMLInputElement>('clip-in').valueAsNumber * original.sampleRate),
          end: Math.round(element<HTMLInputElement>('clip-out').valueAsNumber * original.sampleRate),
          copies: element<HTMLInputElement>('clip-copies').valueAsNumber,
        }
        sections = action === 'append' ? [...edit.sections, section] : [section]
      }
      const audio = assembleSections(original, sections)
      const stem = audio === original ? edit.original : { audio, peaks: waveform(audio) }
      engine.installStem(track.slot, stem)
      track.source.stem = stem
      if (action === 'undo') edit.history.pop()
      else edit.history.push(edit.sections)
      edit.sections = sections
      fitTracks = true
      fitArrangement()
      seek(0)
      timeline.refresh()
      syncSettings()
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not apply this track edit.')
    }
  }, { signal })

  async function addMic() {
    add.open = false
    let emitter: Emitter | undefined
    try {
      emitter = createEmitter(project, 'Live Mic', { kind: 'mic' })
      emitter.mute = true
      insert(emitter)
      await engine.attachMicrophone(emitter, project)
      if (disposed) return
      syncTransport()
      showToast('Live mic is muted to prevent feedback. Wear headphones before unmuting.')
    } catch (error) {
      if (emitter && project.emitters.includes(emitter)) removeEmitter(emitter)
      showToast(error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Microphone permission was denied.' : error instanceof Error ? error.message : 'Microphone input could not start.')
    }
  }

  function removeEmitter(emitter: Emitter) {
    engine.remove(emitter.slot)
    project.emitters = project.emitters.filter(track => track !== emitter)
    if (fitTracks) fitArrangement()
    if (selectedSlot === emitter.slot) selectedSlot = project.emitters[0]?.slot ?? -1
    renderRack()
    syncAudio(true)
  }

  async function exportMix() {
    if (exporting) return
    if (!project.tone?.enabled && !project.emitters.some(emitter => emitter.source.kind !== 'mic')) {
      showToast('Add a synth or audio stem to export.')
      return
    }
    exporting = true
    const button = element<HTMLButtonElement>('export')
    const title = element('export-text')
    button.disabled = true
    button.setAttribute('aria-busy', 'true')
    if (project.emitters.some(emitter => emitter.source.kind === 'mic')) showToast('The WAV bounce includes synths and stems. Live microphone input is omitted.')
    try {
      const wav = await bounceWav(project, fraction => {
        const percent = Math.round(fraction * 100)
        title.textContent = `Rendering ${percent}%`
        button.style.setProperty('--progress', `${percent}%`)
      })
      if (disposed) return
      const url = URL.createObjectURL(wav)
      const link = document.createElement('a')
      link.href = url
      link.download = 'AetherStage-binaural-24bit.wav'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      showToast('Binaural WAV exported at 24-bit / 48 kHz.')
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'The WAV export failed.')
    } finally {
      button.style.removeProperty('--progress')
      button.removeAttribute('aria-busy')
      title.textContent = 'BOUNCE'
      button.disabled = false
      exporting = false
    }
  }

  play.addEventListener('click', togglePlayback, { signal })
  element('stop').addEventListener('click', () => {
    playbackRequest++
    project.playing = false
    seek(0)
    syncTransport()
  }, { signal })
  element('loop').addEventListener('click', () => {
    if (engine.read(project).ended) seek(0)
    project.loop = !project.loop
    syncTransport()
    syncAudio(true)
  }, { signal })
  const pov = element<HTMLButtonElement>('pov')
  function setCamera(view: CameraView) {
    if (!scene) return
    if (view === 'ears' && scene.view !== 'ears') previousView = scene.view
    scene.setView(view)
    cameraBank.set(view)
    pov.setAttribute('aria-pressed', String(scene.pov))
    element('view-mode').textContent = { persp: 'ACOUSTIC CHAMBER', ears: 'LISTENER POV', top: 'TOP / XZ', side: 'SIDE / YZ', front: 'FRONT / XY' }[view]
    element('view-help').textContent = scene.pov ? 'Drag to look · W/A/D move · Shift+S back · Q/E elevate · Z/C roll' : 'Drag emitter · Shift changes elevation'
  }
  pov.addEventListener('click', () => setCamera(scene?.pov ? previousView : 'ears'), { signal })
  element('focus').addEventListener('click', () => {
    if (scene?.pov) setCamera('persp')
    scene?.focusEmitter()
  }, { signal })
  element('rays').addEventListener('click', event => {
    if (!scene) return
    scene.showRays = !scene.showRays
    const button = event.currentTarget as HTMLButtonElement
    button.setAttribute('aria-pressed', String(scene.showRays))
  }, { signal })
  element('order').addEventListener('click', event => {
    if (!scene) return
    scene.secondOrder = !scene.secondOrder
    const button = event.currentTarget as HTMLButtonElement
    button.setAttribute('aria-pressed', String(scene.secondOrder))
    button.textContent = scene.secondOrder ? '2 BOUNCES' : '1 BOUNCE'
  }, { signal })
  element('frame').addEventListener('click', () => scene?.resetCamera(), { signal })
  element('export').addEventListener('click', exportMix, { signal })
  rack.addEventListener('click', event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button')
    const row = button?.closest<HTMLElement>('.emitter-row')
    const emitter = project.emitters.find(track => track.slot === Number(row?.dataset.slot))
    if (!button || !emitter) return
    const action = button.dataset.mix
    if (action === 'mute' || action === 'solo') toggleChannel(emitter, action)
    else select(emitter.slot)
  }, { signal })
  element('remove').addEventListener('click', () => {
    const emitter = activeTrack()
    if (emitter) removeEmitter(emitter)
  }, { signal })
  add.addEventListener('click', event => {
    const instrument = (event.target as HTMLElement).closest<HTMLButtonElement>('button')?.dataset.instrument as Instrument | undefined
    if (!instrument) return
    add.open = false
    try {
      insert(createEmitter(project, instruments[instrument], { kind: 'synth', instrument }))
    } catch (error) {
      showToast((error as Error).message)
    }
  }, { signal })
  root.addEventListener('click', event => {
    if (add.open && !add.contains(event.target as Node)) add.open = false
  }, { signal })
  const openFile = () => { add.open = false; file.click() }
  element('load').addEventListener('click', openFile, { signal })
  element('import').addEventListener('click', openFile, { signal })
  element('mic').addEventListener('click', addMic, { signal })
  file.addEventListener('change', () => {
    void loadFiles(Array.from(file.files ?? []))
    file.value = ''
  }, { signal })
  const bearings: Record<string, number> = { Left: -Math.PI / 2, Front: 0, Right: Math.PI / 2, Behind: Math.PI }
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-side]')) {
    button.addEventListener('click', () => {
      const emitter = activeTrack()
      if (!emitter) return
      const listener = project.listener
      const angle = listener.yaw + bearings[button.dataset.side!]
      placeEmitter(emitter, {
        x: listener.x + 2 * Math.sin(angle),
        y: listener.y,
        z: listener.z - 2 * Math.cos(angle),
      })
    }, { signal })
  }
  for (const [id, height] of [['snap-center', 0.5], ['snap-overhead', 0.8]] as const) {
    element(id).addEventListener('click', () => {
      const emitter = activeTrack()
      if (emitter) placeEmitter(emitter, { x: 0, y: project.room.height * height, z: 0 })
    }, { signal })
  }
  rack.addEventListener('dblclick', event => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('.emitter-select')
    const row = button?.closest<HTMLElement>('.emitter-row')
    const emitter = project.emitters.find(track => track.slot === Number(row?.dataset.slot))
    const input = row?.querySelector<HTMLInputElement>('.rename-entry')
    if (!emitter || !input || !button) return
    input.value = emitter.name
    input.hidden = false
    button.hidden = true
    input.focus()
    input.select()
    const commit = () => {
      emitter.name = input.value.trim() || emitter.name
      renderRack()
    }
    input.addEventListener('blur', commit, { once: true })
    input.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return
      e.preventDefault()
      if (e.key === 'Escape') input.value = emitter.name
      input.blur()
    }, { once: false, signal })
  }, { signal })
  rack.addEventListener('dragstart', event => {
    const grip = (event.target as HTMLElement).closest('.track-grip')
    const row = grip?.closest<HTMLElement>('.emitter-row')
    if (!row || !event.dataTransfer) return
    reorderSlot = Number(row.dataset.slot)
    event.dataTransfer.setData('application/x-aetherstage-track', String(reorderSlot))
    event.dataTransfer.effectAllowed = 'move'
    row.classList.add('dragging')
  }, { signal })
  rack.addEventListener('dragover', event => {
    if (reorderSlot === undefined) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  }, { signal })
  rack.addEventListener('dragend', () => {
    reorderSlot = undefined
    rack.querySelector('.dragging')?.classList.remove('dragging')
  }, { signal })
  rack.addEventListener('drop', event => {
    if (reorderSlot === undefined) return
    event.preventDefault()
    const row = (event.target as HTMLElement).closest<HTMLElement>('.emitter-row')
    const source = project.emitters.findIndex(track => track.slot === reorderSlot)
    const target = project.emitters.findIndex(track => track.slot === Number(row?.dataset.slot))
    reorderSlot = undefined
    rack.querySelector('.dragging')?.classList.remove('dragging')
    reorderTrack(source, target)
  }, { signal })
  rack.addEventListener('keydown', event => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    const row = (event.target as HTMLElement).closest<HTMLElement>('.emitter-row')
    const source = project.emitters.findIndex(track => track.slot === Number(row?.dataset.slot))
    if (source < 0) return
    event.preventDefault()
    reorderTrack(source, source + (event.key === 'ArrowUp' ? -1 : 1))
    rack.querySelector<HTMLButtonElement>(`[data-slot="${row?.dataset.slot}"] .emitter-select`)?.focus()
  }, { signal })

  const help = element('help')
  const helpButton = element('help-toggle')
  function showHelp(open: boolean) {
    help.hidden = !open
    helpButton.setAttribute('aria-expanded', String(open))
  }
  helpButton.addEventListener('click', () => showHelp(Boolean(help.hidden)), { signal })
  element('help-close').addEventListener('click', () => { showHelp(false); helpButton.focus() }, { signal })
  root.addEventListener('pointerdown', event => {
    if (!help.hidden && !help.contains(event.target as Node) && !helpButton.contains(event.target as Node)) showHelp(false)
  }, { signal })

  window.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
    const target = event.target instanceof HTMLElement ? event.target : null
    if (target?.closest('input, textarea, [contenteditable]')) return
    const key = event.key.toLowerCase()
    if (key === 'escape') {
      if (!help.hidden) showHelp(false)
      else if (add.open) add.open = false
      return
    }
    if (key === ' ' || event.code === 'Space') {
      event.preventDefault()
      void togglePlayback()
    } else if (key === '0' || (key === 'enter' && !target?.closest('button:focus-visible, summary:focus-visible'))) {
      event.preventDefault()
      seek(0)
    } else if (key === 'm' || (key === 's' && !event.shiftKey)) {
      event.preventDefault()
      const emitter = activeTrack()
      if (emitter) toggleChannel(emitter, key === 'm' ? 'mute' : 'solo')
    } else if ('12345'.includes(key) && key.length === 1) {
      event.preventDefault()
      setCamera(viewModes[Number(key) - 1][0])
    } else if (key === 'f' && scene) {
      event.preventDefault()
      if (scene.pov) setCamera('persp')
      scene.focusEmitter()
    } else if (key === 'h' || key === '?') {
      event.preventDefault()
      showHelp(Boolean(help.hidden))
    }
  }, { signal })
  const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files')
  window.addEventListener('dragenter', event => {
    if (!hasFiles(event)) return
    event.preventDefault()
    dragDepth++
    element('drop').hidden = false
  }, { signal })
  window.addEventListener('dragover', event => {
    if (!hasFiles(event)) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  }, { signal })
  window.addEventListener('dragleave', event => {
    if (!hasFiles(event)) return
    dragDepth = Math.max(0, dragDepth - 1)
    if (dragDepth === 0) element('drop').hidden = true
  }, { signal })
  window.addEventListener('drop', event => {
    if (!hasFiles(event)) return
    event.preventDefault()
    dragDepth = 0
    element('drop').hidden = true
    const rect = viewport.getBoundingClientRect()
    const inside = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom
    const point = inside ? scene?.dropPoint(event.clientX, event.clientY) : undefined
    void loadFiles(Array.from(event.dataTransfer?.files ?? []), point)
  }, { signal })

  let lastGuideUpdate = -Infinity
  function draw(now: number) {
    const data = engine.read(project)
    if (data.ended && project.playing) {
      project.playing = false
      syncAudio(true)
      syncTransport()
    }
    const musicalBeat = data.ended ? project.bars * 4 - 0.0001 : data.beat % (project.bars * 4)
    const bar = Math.floor(musicalBeat / 4) + 1
    const beat = Math.floor(musicalBeat % 4) + 1
    const sixteenth = Math.floor((musicalBeat % 1) * 4) + 1
    readouts.time.textContent = `${String(bar).padStart(2, '0')}:${String(beat).padStart(2, '0')}:${String(sixteenth).padStart(2, '0')}`
    scene?.render(data.beat, now, data.levels)
    if (now - lastGuideUpdate >= 200) {
      for (const track of project.emitters) {
        const row = guideRows.get(track.slot)
        if (!row) continue
        const { position } = emitterMotion(track, project, data.beat)
        const { distance, elevation } = headRelative(position, project.listener)
        const location = `${distance.toFixed(1)} m / ${Math.round(elevation * 180 / Math.PI)}°`
        if (row.location.textContent !== location) row.location.textContent = location
      }
      lastGuideUpdate = now
    }
    engine.update(project, data.beat, now)
    timeline.update(musicalBeat, data.levels)
    const emitter = activeTrack()
    if (emitter) {
      const { position } = emitterMotion(emitter, project, data.beat)
      for (const [axis, pill] of coordinates) pill.set(position[axis])
    }
    for (const [slot, meter] of channelMeters) {
      const rms = project.playing ? data.levels[VOICE_METER_OFFSET + slot] : 0
      const peak = project.playing ? data.levels[VOICE_PEAK_OFFSET + slot] : 0
      meter.level = Math.max(rms, meter.level * 0.86)
      meter.hold = Math.max(peak, meter.hold * 0.985)
      const scale = (amplitude: number) => clamp((20 * Math.log10(Math.max(1e-6, amplitude)) + 54) / 54, 0, 1)
      meter.fill.style.transform = `scaleY(${scale(meter.level)})`
      meter.peak.style.bottom = `${100 * scale(meter.hold)}%`
      meter.peak.style.opacity = meter.hold > 0.002 ? '1' : '0'
    }
    const dt = previousFrame ? clamp((now - previousFrame) * 0.001, 0, 0.1) : 1 / 60
    previousFrame = now
    const correlation = scope.draw(engine, project.playing, dt)
    const hold = Math.max(meterL.draw(asDecibels(data.truePeakL), now, dt), meterR.draw(asDecibels(data.truePeakR), now, dt))
    scopePhase.style.left = `${50 + correlation * 50}%`
    scopePhase.classList.toggle('out-of-phase', correlation < -0.2)
    if (now - lastMeterTime > 40) {
      if (needle) drawPeakNeedle(needle, hold)
      scopeCorrelation.textContent = `${correlation > 0.005 ? '+' : ''}${correlation.toFixed(2)}`
      scopeCorrelation.classList.toggle('amber', correlation < -0.2)
      readouts.moment.textContent = levelLabel(data.momentary)
      readouts.short.textContent = levelLabel(data.shortTerm)
      readouts.truePeak.textContent = levelLabel(hold)
      readouts.truePeak.classList.toggle('amber', hold >= 0)
      readouts.reflections.textContent = String(scene?.reflectionCount ?? 6 * project.emitters.length)
      readouts.load.textContent = `${data.estimated && project.playing ? '~' : ''}${data.load.toFixed(1)}%`
      readouts.load.title = data.estimated ? 'Estimated from active voices and a local DSP benchmark' : 'Measured inside the audio worklet'
      readouts.loadBar.style.width = `${data.load}%`
      lastMeterTime = now
    }
    frame = requestAnimationFrame(draw)
  }

  syncRoom()
  renderRack()
  syncTransport()
  frame = requestAnimationFrame(draw)

  return () => {
    disposed = true
    abort.abort()
    clearTimeout(toastTimer)
    cancelAnimationFrame(frame)
    timeline.dispose()
    scene?.dispose()
    void engine.dispose()
  }
}
