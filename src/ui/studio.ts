import { materials, type MaterialId } from '../acoustics/materials'
import { clamp, contain, type Room, type Vec3 } from '../acoustics/raytracer'
import type { TrajectoryId } from '../acoustics/trajectories'
import { NumericPill } from './controls/NumericPill'
import { VOICE_METER_OFFSET, VOICE_PEAK_OFFSET } from '../audio/parameters'
import { RotaryKnob, type KnobOptions } from './controls/RotaryKnob'
import { SwitchBank } from './controls/SwitchBank'
import { AUDIO_ACCEPT, AudioEngine } from '../audio/engine'
import { bounceAmbix, bounceMp3, bounceWav, type ExportFormat } from '../audio/exporter'
import { instruments, type Instrument } from '../audio/synthesizers'
import { serializeSession, type PendingStem, type RestoredSession } from '../studio/session'
import { clearSession, deleteFile, loadFile, saveSession, storeFile } from '../studio/storage'
import { arrangementBars, bandDecay, createDemo, MASTER_DEFAULTS, createEmitter, emitterMotion, MAX_EMITTERS, positionEmitter, type Emitter, type Project, type ReverbMode, type Stem } from '../studio/project'
import { AcousticScene, type CameraView } from '../viewport/AcousticScene'
import { asDecibels, levelLabel, PeakBar, StereoScope } from './meters'
import { MidiLearn } from './midi-learn'
import { Timeline } from './timeline'
import { dialDefinitions } from './controls/dial-definitions'
import { FrameStats, frameLabel } from './frame-stats'
import { SpectrumAnalyser } from './spectrum'
import { ballistics, vuMeter, vuPosition } from './vu'

const viewModes = [['persp', 'PERSP'], ['top', 'TOP'], ['side', 'SIDE'], ['front', 'FRONT'], ['ears', 'EAR POV']] as const

const screw = '<i class="screw" aria-hidden="true"></i>'

export function mountStudio(root: HTMLElement, restored?: RestoredSession, restoreFailed = false) {
  const project = restored?.project ?? createDemo()
  root.innerHTML = `
    ${dialDefinitions}
    <header class="transport metal" aria-label="Master transport and room">
      <div class="chassis-badge">
        <svg class="brand-mark" viewBox="0 0 28 25" aria-hidden="true"><path d="M2 22 14 3l12 19M7 22l7-11 7 11M9 18h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"/></svg>
        <h1>AETHERSTAGE</h1>
      </div>
      <div class="transport-controls">
        <button class="play hw" data-el="play" aria-keyshortcuts="Space" title="Play or pause (Space)"><span class="play-icon" aria-hidden="true"></span><span data-el="play-text">PLAY</span></button>
        <button class="stop hw" data-el="stop" aria-label="Stop and reset" title="Stop and reset"><i aria-hidden="true"></i> STOP</button>
        <button class="loop-switch hw lit" data-el="loop" aria-label="Loop playback" aria-pressed="true">LOOP</button>
      </div>
      <div class="transport-digits">
        <div data-el="tempo" title="Tempo. Songs play at their own speed at the BPM they were added at and speed up or slow down with it, pitch included, like a turntable."></div>
        <div class="digit time-digit"><small>BAR : BEAT : 16TH</small><output data-el="timecode">01:01:01</output></div>
        <div class="digit format-digit"><output data-el="rate">48.0 kHz</output><small>BINAURAL HRTF</small></div>
      </div>
      <div class="room-controls">
        <div class="room-switches">
          <div data-el="material"></div>
          <div class="reverb-controls">
            <span>REVERB</span><div data-el="reverb" title="FDN uses feedback delays. CONV uses a locally generated room impulse response."></div>
          </div>
        </div>
        <div class="room-dials"><div data-el="width"></div><div data-el="height"></div><div data-el="depth"></div></div>
      </div>
      <div class="transport-end">
        <button class="pov-button hw" data-el="pov" aria-pressed="false" title="Listener POV (first-person ears)">EAR POV</button>
        <div class="session-buttons">
          <button class="new-button hw" data-el="new" title="Start a new project (clears the autosave)">NEW</button>
          <button class="help-toggle hw" data-el="help-toggle" title="Keyboard shortcuts (H or ?)" aria-label="Keyboard shortcuts" aria-expanded="false">?</button>
        </div>
        <div class="export-format" data-el="export-format"></div>
        <button class="export-button hw" data-el="export" title="Bounce the mix to a file: binaural MP3 or WAV, or 4-channel AmbiX for 360° players"><span data-el="export-text">BOUNCE</span><small data-el="export-detail">MP3 320K</small></button>
      </div>
    </header>
    <div class="work-grid">
      <section class="panel rack metal" aria-label="Emitter rack">
        <div class="panel-heading rail-heading"><h2>EMITTER CONSOLE <output data-el="count"></output></h2>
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
        <p class="empty-rack" data-el="empty" hidden>Add a synth, audio stem, or microphone to the room.</p>
        <button class="import-zone" data-el="import"><strong>IMPORT STEMS</strong><small>MP3 · WAV · FLAC · M4A · OGG</small></button>
        ${screw}
      </section>
      <section class="panel viewport-panel" aria-label="Acoustic viewport">
        ${screw.repeat(4)}
        <div class="viewport" data-el="viewport">
          <div class="viewport-hud">
            <div class="camera-strip">
              <div data-el="cameras"></div>
              <button data-el="focus" title="Frame selected emitter (F)">FOCUS</button>
              <div class="view-tools">
                <button class="lit" data-el="rays" aria-pressed="true">RAYS</button>
                <button data-el="order" aria-pressed="false" title="Toggle second-order reflection visualization">1 BOUNCE</button>
                <button class="lit" data-el="glow" aria-pressed="true" title="Bloom glow on the room and sources. Turn off for smoother frames on slower graphics.">GLOW</button>
                <button data-el="frame" aria-label="Frame room" title="Frame room">FIT</button>
              </div>
            </div>
            <div class="viewport-info"><h2 data-el="view-mode">ACOUSTIC CHAMBER</h2><output data-el="room-size"></output></div>
          </div>
          <div class="scene-axis" aria-label="Room axes"><svg viewBox="0 0 58 55" aria-hidden="true">
            <path d="M25 36H43 M25 36V16 M25 36L13 44" fill="none" stroke="#92c8c7" stroke-width="1.5"/>
            <circle cx="25" cy="36" r="2" fill="#b8e5e5"/><text x="47" y="41">X</text><text x="21" y="13">Y</text><text x="4" y="55">Z</text>
          </svg></div>
          <div class="viewport-unavailable" data-el="webgl" role="status" hidden>WebGL 2 is unavailable. You can still play, mix, and export the scene.</div>
          <div class="viewport-hint"><span data-el="view-help">Drag to orbit · Shift + drag objects to elevate</span></div>
          <div class="drop-overlay" data-el="drop" hidden><b>Drop to place emitter</b><span>The sound source will appear at this point.</span></div>
          <div class="spectrum-frame">
            <button type="button" class="mask-switch" data-el="mask" aria-pressed="false" aria-label="Spectrum masking view" title="Show per-track octave bands. Amber marks tracks within 6 dB of one another above −40 dBFS.">MASK</button>
            <canvas data-el="spectrum" aria-label="Frequency spectrum analyser"></canvas>
          </div>
        </div>
        <section class="acoustics" aria-label="Acoustic engine">
          <h3>ACOUSTIC ENGINE</h3>
          <div class="meter-label"><span>REFLECTION RAYS</span><output class="amber" data-el="reflections">24</output></div>
          <div class="meter-label"><span>WORKLET LOAD</span><output data-el="load-value">0.0%</output></div>
          <div class="load-track" aria-hidden="true"><i data-el="load-meter"></i></div>
          <div class="meter-label" title="Frames per second and average main-thread draw time. Budget: 60 fps and under 12 ms."><span>FRAME TIME</span><output data-el="frame-time">—</output></div>
          <div class="bands">
            <span class="band-heading">BAND</span><span class="band-heading">ABSORB</span><span class="band-heading">RT60</span>
            ${[['low', '125 Hz'], ['mid', '1 kHz'], ['high', '8 kHz']].map(([id, band]) => `
              <span>${band}</span><output data-el="${id}-abs"></output><output data-el="${id}"></output>
              <div class="band-track" aria-hidden="true"><i data-el="${id}-bar"></i></div>`).join('')}
          </div>
        </section>
      </section>
      <aside class="panel mastering metal" aria-label="Mastering and acoustic telemetry">
        <div class="panel-heading rail-heading"><h2>MASTER BUS</h2><span class="stereo-tag">L / R</span></div>
        <div class="master-knobs" role="group" aria-label="Master output and tone">
          <div data-el="master-output" title="Master volume for playback and exports (the limiter keeps peaks below -1 dBFS)"></div>
          <div data-el="master-bass" title="Low shelf at 105 Hz"></div>
          <div data-el="master-treble" title="High shelf at 7.5 kHz"></div>
        </div>
        <div class="vu-pair">
          <div class="vu-housing"><canvas class="vu-left" data-el="vu-left" aria-label="Left VU needle meter"></canvas></div>
          <div class="vu-housing"><canvas class="vu-right" data-el="vu-right" aria-label="Right VU needle meter"></canvas></div>
        </div>
        <section class="level-instrument" aria-label="Master level">
          <div class="stereo-peak" aria-label="Ballistic stereo true peak meters">
            <div class="peak-scale" aria-hidden="true"><span>0</span><span>−6</span><span>−12</span><span>−24</span><span>−36</span><span>−60</span></div>
            <div class="peak-column"><div data-el="peak-left" class="peak-bar"></div><small>L</small></div>
            <div class="peak-column"><div data-el="peak-right" class="peak-bar"></div><small>R</small></div>
          </div>
          <div class="master-digits">
            <div><span>MOMENTARY</span><output data-el="momentary">−∞</output><span class="unit">LUFS</span></div>
            <div><span>SHORT-TERM</span><output data-el="short">−∞</output><span class="unit">LUFS</span></div>
            <div><span>TRUE PEAK</span><output data-el="true-peak">−∞</output><span class="unit">dBTP</span></div>
          </div>
        </section>
        <section class="scope-instrument">
          <div class="instrument-title"><h3>GONIOMETER</h3><span>M / S</span></div>
          <div class="scope-well"><canvas class="scope" data-el="scope" aria-label="Stereo goniometer"></canvas></div>
          <div class="meter-label"><span>PHASE CORRELATION</span><output data-el="correlation">0.00</output></div>
          <div class="phase-bar"><i data-el="phase"></i></div>
          <div class="phase-scale"><span>−1.0</span><span>0</span><span>+1.0</span></div>
        </section>
      </aside>
    </div>
    <div class="bottom-deck">
      <section class="panel emitter-controls metal" aria-label="Selected emitter" data-el="settings">
        <div class="selected-title">
          <i data-el="selected-dot" aria-hidden="true"></i><span>SELECTED EMITTER</span><h2 data-el="selected-name"></h2>
          <button class="remove-button" data-el="remove" title="Remove selected emitter" aria-label="Remove selected emitter">×</button>
        </div>
        <div class="inspector-controls">
          <div data-el="gain"></div><div data-el="speed"></div><div data-el="radius"></div><div data-el="doppler"></div><div data-el="reflect"></div>
        </div>
        <div class="deck-tools">
          <div data-el="path"></div>
          <div class="coords" aria-label="Emitter coordinates in metres">
            <div><span>X</span><div data-el="x"></div></div>
            <div><span>Y</span><div data-el="y"></div></div>
            <div><span>Z</span><div data-el="z"></div></div>
          </div>
          <div class="snap-bank"><button data-el="snap-center">CENTER</button><button data-el="snap-overhead">OVERHEAD</button></div>
        </div>
      </section>
      <p class="panel emitter-controls metal empty-deck" data-el="empty-deck" hidden>Select or add an emitter to edit it.</p>
      <section class="panel timeline metal" aria-label="Arrangement" data-el="timeline"></section>
      <section class="panel tone-panel metal" aria-label="Binaural beat generator" data-el="tone">
        <div class="panel-heading tone-heading"><h2>BINAURAL BEATS</h2>
          <button class="lit" data-el="tone-enabled" aria-pressed="false" title="Mix a binaural beat into the headphone output">ON</button></div>
        <div data-el="tone-preset"></div>
        <div class="tone-knobs"><div data-el="tone-beat"></div><div data-el="tone-carrier"></div><div data-el="tone-level"></div></div>
        <output class="tone-readout" data-el="tone-readout"></output>
      </section>
    </div>
    <footer class="status-line">
      <span data-el="status" role="status"><i></i> Ready to play</span>
      <div class="status-actions">
        <button type="button" data-el="midi" aria-pressed="false" title="MIDI learn. Click a studio knob, then move a MIDI control. Right-click a knob to clear its mapping. Press Escape or click MIDI again to exit.">MIDI</button>
        <span data-el="mode">Binaural stereo</span>
      </div>
    </footer>
    <input data-el="file" type="file" accept="${AUDIO_ACCEPT}" multiple hidden>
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
        <dt>Elevate / roll listener</dt><dd><kbd>Q</kbd> / <kbd>E</kbd> · <kbd>Z</kbd> / <kbd>C</kbd></dd>
        <dt>Toggle this sheet</dt><dd><kbd>H</kbd> / <kbd>?</kbd></dd>
      </dl>
      <p class="credits">MP3 export uses LAME via @breezystack/lamejs, licensed LGPL-3.0; source at github.com/shijinyu/lamejs. See THIRD_PARTY_NOTICES.md.</p>
    </section>
    <div class="toast" data-el="toast" role="status" hidden></div>`

  function element<T extends HTMLElement = HTMLElement>(name: string): T {
    return root.querySelector<T>(`[data-el="${name}"]`)!
  }

  const viewport = element('viewport')
  const rack = element('rack')
  const gear = element('settings')
  const play = element<HTMLButtonElement>('play')
  const file = element<HTMLInputElement>('file')
  const add = element<HTMLDetailsElement>('add')
  const toast = element('toast')
  const scope = new StereoScope(element('scope'))
  const scopeCorrelation = element('correlation')
  const scopePhase = element('phase')
  const meterL = new PeakBar(element('peak-left'))
  const meterR = new PeakBar(element('peak-right'))
  const vuLeft = vuMeter(element<HTMLCanvasElement>('vu-left'), 'L')
  const vuRight = vuMeter(element<HTMLCanvasElement>('vu-right'), 'R')
  const needles = { left: 0, right: 0, drawnLeft: -1, drawnRight: -1 }
  const spectrum = new SpectrumAnalyser(element<HTMLCanvasElement>('spectrum'))
  const abort = new AbortController()
  const signal = abort.signal
  const maskButton = element<HTMLButtonElement>('mask')
  maskButton.addEventListener('click', () => {
    engine.masking = !engine.masking
    maskButton.setAttribute('aria-pressed', String(engine.masking))
    spectrum.setMasking(engine.masking)
    syncAudio(true)
  }, { signal })
  const midiButton = element<HTMLButtonElement>('midi')
  const midi = new MidiLearn({
    onMessage: showToast,
    onLearningChange: learning => midiButton.setAttribute('aria-pressed', String(learning)),
  })
  midiButton.addEventListener('click', () => {
    midi.setLearning(!midi.learning)
    if (midi.learning) void midi.start()
  }, { signal })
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
  // The length the user chose; stems may lengthen the arrangement beyond it, never shorten it below.
  let userBars = restored?.userBars ?? project.bars
  const timeline = new Timeline(element('timeline'), project, seek, select, bars => {
    userBars = bars
    project.bars = bars
    timeline.refresh()
    syncAudio(true)
  })
  function createKnob(id: string, host: string, options: KnobOptions) {
    const knob = new RotaryKnob(element(host), options)
    midi.register(id, knob)
    return knob
  }

  const activeTrack = () => project.emitters.find(emitter => emitter.slot === selectedSlot)
  const trackKnobs = ([
    ['gain', 'GAIN', -48, 12, 0.1, 0, 'var(--accent)', ' dB'],
    ['speed', 'SPEED', 0.1, 4, 0.01, 1, 'var(--accent)', '×'],
    ['radius', 'RADIUS', 0.5, 8, 0.01, 2, 'var(--accent)', ' m'],
    ['doppler', 'DOPPLER', 0, 150, 1, 100, 'var(--accent)', '%'],
    ['reflect', 'REFLECT', 0, 100, 1, 100, 'var(--accent)', '%'],
  ] as const).map(([key, label, min, max, step, initial, color, unit]) => [key, createKnob(`track.${key}`, key, {
    label, min, max, step, initial, color,
    display: value => `${value.toFixed(key === 'speed' || key === 'radius' ? 2 : key === 'gain' ? 1 : 0)}${unit}`,
    onChange: value => {
      const emitter = activeTrack()
      if (!emitter) return
      const next = key === 'gain' ? 10 ** (value / 20) : key === 'doppler' || key === 'reflect' ? value / 100 : value
      emitter[key] = next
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
  const reverbBank = new SwitchBank<ReverbMode>(element('reverb'), [['fdn', 'FDN'], ['conv', 'CONV']], 'Reverb mode', mode => {
    project.reverb = mode
    reverbBank.set(mode)
    syncAudio(true)
  })
  reverbBank.set(project.reverb ?? 'fdn')
  createKnob('bpm', 'tempo', {
    label: 'BPM', min: 60, max: 180, step: 1, initial: project.bpm, compact: true,
    onChange: value => {
      project.bpm = value
      timeline.refresh()
      syncAudio(true)
    },
  })
  const roomKnobs = (['width', 'height', 'depth'] as const).map(key => [key, createKnob(`room.${key}`, key, {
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
    frame: element('frame-time'),
  }
  const frameStats = new FrameStats()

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
    element<HTMLButtonElement>('glow').disabled = true
    element<HTMLButtonElement>('focus').disabled = true
    cameraBank.disable()
    console.info('AetherStage viewport unavailable', error)
  }

  // Master output and tone, remembered between visits.
  const savedMaster = (() => {
    try { return { ...MASTER_DEFAULTS, ...JSON.parse(localStorage.getItem('aetherstage.master') ?? '{}') } } catch { return { ...MASTER_DEFAULTS } }
  })()
  const master: NonNullable<Project['master']> = project.master = {
    output: Math.round(clamp(Number(savedMaster.output) || 0, -24, 12)),
    bass: Math.round(clamp(Number(savedMaster.bass) || 0, -6, 12)),
    treble: Math.round(clamp(Number(savedMaster.treble) || 0, -6, 9)),
  }
  const masterKnob = (key: keyof typeof master, label: string, min: number, max: number) => createKnob(`master.${key}`, `master-${key}`, {
    label, min, max, step: 1, initial: master[key], compact: true,
    display: value => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(0)}`,
    onChange: value => {
      master[key] = value
      localStorage.setItem('aetherstage.master', JSON.stringify(master))
      syncAudio(true)
    },
  })
  masterKnob('output', 'OUT', -24, 12)
  masterKnob('bass', 'BASS', -6, 12)
  masterKnob('treble', 'TREB', -6, 9)

  // Binaural beat generator: a pure tone at the carrier in the left ear and carrier + beat in the right.
  type BeatPreset = '2' | '6' | '10' | '18' | '40'
  const tone: NonNullable<Project['tone']> = project.tone ?? { enabled: false, carrier: 200, difference: 10, level: 10 ** (-32 / 20) }
  project.tone = tone
  const toneButton = element<HTMLButtonElement>('tone-enabled')
  const syncTone = () => {
    toneButton.setAttribute('aria-pressed', String(tone.enabled))
    tonePresets.set(String(tone.difference) as BeatPreset)
    element('tone-readout').textContent = `L ${tone.carrier.toFixed(0)} Hz · R ${(tone.carrier + tone.difference).toFixed(1)} Hz · ${(20 * Math.log10(tone.level)).toFixed(0)} dB`
    syncAudio(true)
  }
  const tonePresets = new SwitchBank<BeatPreset>(element('tone-preset'), [
    ['2', 'δ 2'], ['6', 'θ 6'], ['10', 'α 10'], ['18', 'β 18'], ['40', 'γ 40'],
  ], 'Beat frequency preset in hertz', value => {
    tone.difference = Number(value)
    toneKnobs.beat.set(tone.difference)
    syncTone()
  })
  const toneKnobs = {
    beat: createKnob('tone.beat', 'tone-beat', {
      label: 'BEAT', min: 0.5, max: 40, step: 0.1, initial: tone.difference, compact: true,
      display: value => value.toFixed(1),
      onChange: value => { tone.difference = value; syncTone() },
    }),
    carrier: createKnob('tone.carrier', 'tone-carrier', {
      label: 'CARRIER', min: 60, max: 1000, step: 1, initial: tone.carrier, compact: true,
      display: value => value.toFixed(0),
      onChange: value => { tone.carrier = value; syncTone() },
    }),
    level: createKnob('tone.level', 'tone-level', {
      label: 'LEVEL', min: -60, max: -12, step: 0.5, initial: Math.round(40 * Math.log10(tone.level)) / 2, compact: true,
      display: value => value.toFixed(1),
      onChange: value => { tone.level = 10 ** (value / 20); syncTone() },
    }),
  }
  toneButton.addEventListener('click', () => {
    tone.enabled = !tone.enabled
    if (tone.enabled) showToast('Binaural beats need headphones: each ear hears a different tone.')
    syncTone()
  }, { signal })

  // At the smallest layouts the acoustic card moves from under the window into the right rail (see studio.css).
  const acousticCard = root.querySelector<HTMLElement>('.acoustics')!
  const cardHome = acousticCard.parentElement!
  const smallLayout = matchMedia('(max-width: 1500px), (max-height: 800px)')
  const placeCard = () => {
    if (smallLayout.matches) root.querySelector('.mastering')!.append(acousticCard)
    else cardHome.append(acousticCard)
  }
  smallLayout.addEventListener('change', placeCard, { signal })
  placeCard()

  // Keep 3D labels clear of the full-width bands overlaid on the window: the camera strip and the spectrum.
  const cameraStrip = viewport.querySelector<HTMLElement>('.camera-strip')!
  const spectrumFrame = viewport.querySelector<HTMLElement>('.spectrum-frame')!
  const hud = cameraStrip.parentElement!
  const labelInsets = new ResizeObserver(() => scene?.setLabelInsets(hud.offsetTop + cameraStrip.offsetHeight + 6, spectrumFrame.offsetHeight + 4))
  labelInsets.observe(cameraStrip)
  labelInsets.observe(viewport)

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
    project.startBeat = clamp(beat, 0, project.bars * 4 - 0.01)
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

  function renderRack() {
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
        <div class="mix-buttons">
          <button data-mix="mute" type="button" aria-label="Mute" title="Mute">M</button>
          <button data-mix="solo" type="button" aria-label="Solo" title="Solo">S</button>
        </div>
        <span class="track-grip" draggable="true" aria-hidden="true" title="Drag to reorder"></span>`
      channelMeters.set(emitter.slot, {
        fill: row.querySelector('.channel-meter i')!, peak: row.querySelector('.channel-meter b')!, level: 0, hold: 0,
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
    element('empty-deck').hidden = !!emitter
    if (!emitter) return
    element('selected-name').textContent = emitter.name
    element('selected-dot').style.background = emitter.color
    // The selected source's colour runs through the knob rings, the window edge and the deck.
    root.style.setProperty('--source-color', emitter.color)
    pathBank.set(emitter.path)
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
        const stem = { ...await engine.decode(file), bpm: project.bpm }
        if (disposed) return
        const emitter = createEmitter(project, file.name.replace(/\.[^.]+$/, ''), { kind: 'stem', stem })
        // Songs arrive already mixed and mastered: start them at unity rather than the synth level.
        emitter.gain = 1
        if (point) emitter.center = contain({ ...point, x: point.x + 0.24 * loaded }, project.room)
        engine.installStem(emitter.slot, stem)
        insert(emitter)
        // Stored after insert so any autosave from here on references it (saves prune unreferenced files).
        const id = crypto.randomUUID()
        fileIds.set(stem, id)
        void storeFile(id, file).catch(error => showToast(error instanceof DOMException && error.name === 'QuotaExceededError'
          ? `“${file.name}” plays, but there is no disk space to keep it for next time.`
          : `“${file.name}” plays, but could not be saved for next time.`))
        loaded++
      } catch (error) {
        errors.push(error instanceof Error ? error.message : `Could not load ${file.name}.`)
      }
    }
    const bars = project.bars
    if (loaded && fitStems()) {
      timeline.refresh()
      syncAudio(true)
    }
    const fitted = project.bars > bars ? ` Arrangement extended to ${project.bars} bars to play it in full.` : ''
    if (errors.length) showToast(errors.join(' '))
    else if (loaded) showToast((loaded === 1 ? 'Audio stem added to the room.' : `${loaded} audio stems added to the room.`) + fitted)
  }

  /** Sizes the arrangement to the user's length or the longest stem, whichever is longer; returns whether it changed. */
  function fitStems() {
    const bars = arrangementBars(project, userBars)
    if (bars === project.bars) return false
    project.bars = bars
    return true
  }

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
    const file = emitter.source.kind === 'stem' ? fileIds.get(emitter.source.stem) : undefined
    if (file) void deleteFile(file).catch(() => undefined)
    engine.remove(emitter.slot)
    project.emitters = project.emitters.filter(track => track !== emitter)
    if (selectedSlot === emitter.slot) selectedSlot = project.emitters[0]?.slot ?? -1
    if (fitStems()) timeline.refresh()
    renderRack()
    syncAudio(true)
  }

  /** File name from the first stem (or "mix"), safe for every OS. */
  function exportName(format: ExportFormat) {
    const stem = project.emitters.find(emitter => emitter.source.kind === 'stem')?.name ?? 'mix'
    const slug = stem.normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'mix'
    if (format === 'ambix') return `AetherStage-${slug}-ambix.wav`
    return `AetherStage-${slug}-binaural.${format === 'mp3' ? 'mp3' : 'wav'}`
  }

  async function exportMix() {
    if (exporting) return
    if (!project.emitters.some(emitter => emitter.source.kind !== 'mic') && !project.tone?.enabled) {
      showToast('Add a synth or audio stem, or turn on binaural beats, to export.')
      return
    }
    if (exportFormat === 'ambix' && !project.emitters.some(emitter => emitter.source.kind !== 'mic')) {
      showToast('AmbiX places tracks in the room. Add a synth or audio stem to export it.')
      return
    }
    exporting = true
    const button = element<HTMLButtonElement>('export')
    const title = element('export-text')
    button.disabled = true
    button.setAttribute('aria-busy', 'true')
    if (project.emitters.some(emitter => emitter.source.kind === 'mic')) showToast('The bounce includes synths and stems. Live microphone input is omitted.')
    else if (exportFormat === 'ambix' && project.tone?.enabled) showToast('Binaural beats only work on headphones, so the AmbiX file leaves them out.')
    const format = exportFormat
    try {
      const bounce = format === 'mp3' ? bounceMp3 : format === 'ambix' ? bounceAmbix : bounceWav
      const file = await bounce(project, fraction => {
        const percent = Math.round(fraction * 100)
        // Only the percentage goes on the key so the header never reflows mid-render; the full phrase is the accessible name.
        title.textContent = `${percent}%`
        button.setAttribute('aria-label', `Rendering ${percent}%`)
        button.style.setProperty('--progress', `${percent}%`)
      })
      if (disposed) return
      const url = URL.createObjectURL(file)
      const link = document.createElement('a')
      link.href = url
      link.download = exportName(format)
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      const megabytes = (file.size / 1_048_576).toFixed(1)
      showToast(format === 'mp3'
        ? `Binaural MP3 exported (320 kbps, ${megabytes} MB). Listen on headphones to hear the 3D placement.`
        : format === 'ambix'
          ? `AmbiX WAV exported: 4 channels (W, Y, Z, X), 24-bit / 48 kHz (${megabytes} MB). Play it in a 360° or head-tracked player.`
          : `Binaural WAV exported at 24-bit / 48 kHz (${megabytes} MB).`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'The export failed.')
    } finally {
      button.style.removeProperty('--progress')
      button.removeAttribute('aria-busy')
      button.removeAttribute('aria-label')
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
  const glow = element<HTMLButtonElement>('glow')
  const setGlow = (on: boolean) => {
    scene?.setQuality(on ? 'high' : 'performance')
    glow.setAttribute('aria-pressed', String(on))
    localStorage.setItem('aetherstage.glow', on ? 'on' : 'off')
  }
  glow.addEventListener('click', () => setGlow(glow.getAttribute('aria-pressed') !== 'true'), { signal })
  setGlow(localStorage.getItem('aetherstage.glow') !== 'off')
  element('export').addEventListener('click', exportMix, { signal })
  const savedFormat = localStorage.getItem('aetherstage.export')
  let exportFormat: ExportFormat = savedFormat === 'wav' || savedFormat === 'ambix' ? savedFormat : 'mp3'
  const formatDetail = (format: ExportFormat) => format === 'mp3' ? 'MP3 320K' : format === 'wav' ? '24-BIT WAV' : 'AMBIX 4CH'
  const formatBank = new SwitchBank<ExportFormat>(element('export-format'), [['mp3', 'MP3'], ['wav', 'WAV'], ['ambix', 'AMBI']], 'Export format', value => {
    exportFormat = value
    formatBank.set(value)
    localStorage.setItem('aetherstage.export', value)
    element('export-detail').textContent = formatDetail(value)
  })
  formatBank.set(exportFormat)
  element('export-detail').textContent = formatDetail(exportFormat)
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
    if (event.key === 'Escape' && midi.learning) {
      midi.setLearning(false)
      return
    }
    if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
    const target = event.target instanceof HTMLElement ? event.target : null
    if (target?.closest('input, textarea, [contenteditable]')) return
    const key = event.key.toLowerCase()
    if ((target === midiButton || target === maskButton || target?.closest('[data-el="reverb"]'))
        && (key === ' ' || key === 'enter')) return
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

  function draw(now: number) {
    const workStart = performance.now()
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
    const frameInterval = previousFrame ? now - previousFrame : Infinity
    const dt = previousFrame ? clamp((now - previousFrame) * 0.001, 0, 0.1) : 1 / 60
    previousFrame = now
    const correlation = scope.draw(engine, project.playing, dt)
    // VU needles integrate the goniometer's per-block RMS; when stopped the RMS is 0 and they fall to rest.
    needles.left = ballistics(needles.left, vuPosition(scope.rmsLeft), dt)
    needles.right = ballistics(needles.right, vuPosition(scope.rmsRight), dt)
    if (Math.abs(needles.left - needles.drawnLeft) > 1e-4) vuLeft(needles.drawnLeft = needles.left, 1)
    if (Math.abs(needles.right - needles.drawnRight) > 1e-4) vuRight(needles.drawnRight = needles.right, 1)
    if (engine.masking) spectrum.drawMask(engine.sampleRate, project.emitters, project.playing ? data.levels : undefined)
    else spectrum.draw(engine, project.playing, dt)
    const hold = Math.max(meterL.draw(asDecibels(data.truePeakL), now, dt), meterR.draw(asDecibels(data.truePeakR), now, dt))
    scopePhase.style.left = `${50 + correlation * 50}%`
    scopePhase.classList.toggle('out-of-phase', correlation < -0.2)
    if (now - lastMeterTime > 40) {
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
      readouts.frame.textContent = frameLabel(frameStats.summary())
      lastMeterTime = now
    }
    // A gap over 250 ms means the tab was hidden; it is not a stutter worth reporting.
    if (frameInterval > 250) frameStats.reset()
    else frameStats.record(frameInterval, performance.now() - workStart)
    frame = requestAnimationFrame(draw)
  }

  // Autosave: the arrangement as JSON plus each song's original file, all in IndexedDB on this machine.
  const fileIds = new WeakMap<Stem, string>()
  let restoring = !!restored?.stems.length
  let savedJson = ''
  let saveWarned = false
  function autosave() {
    if (restoring || disposed) return
    const session = serializeSession(project, userBars, stem => fileIds.get(stem))
    const json = JSON.stringify(session)
    if (json === savedJson) return
    savedJson = json
    saveSession(json).catch(() => {
      savedJson = ''
      if (!saveWarned) showToast('This project could not be saved in the browser; it will not survive a reload.')
      saveWarned = true
    })
  }
  const saveTimer = window.setInterval(autosave, 2000)
  document.addEventListener('visibilitychange', () => { if (document.hidden) autosave() }, { signal })

  async function restoreStems(stems: PendingStem[]) {
    const missing: string[] = []
    for (const { emitter, file, bpm } of stems) {
      try {
        const blob = await loadFile(file)
        if (!blob) throw new Error('missing')
        const stem: Stem = { ...await engine.decode(blob instanceof File ? blob : new File([blob], `${emitter.name}.wav`, { type: blob.type })), bpm }
        if (disposed) return
        fileIds.set(stem, file)
        emitter.source = { kind: 'stem', stem }
        // A synth added while songs were loading may have taken this slot.
        if (project.emitters.some(other => other.slot === emitter.slot)) {
          if (project.emitters.length >= MAX_EMITTERS) throw new Error('full')
          emitter.slot = createEmitter(project, emitter.name, emitter.source).slot
        }
        engine.installStem(emitter.slot, stem)
        project.emitters.push(emitter)
        renderRack()
      } catch {
        missing.push(emitter.name)
      }
    }
    restoring = false
    // Songs joined as they decoded; put every track back in its saved order (anything added meanwhile goes last).
    const rank = (emitter: Emitter) => { const i = restored!.order.indexOf(emitter); return i < 0 ? Infinity : i }
    project.emitters.sort((a, b) => rank(a) - rank(b))
    fitStems()
    renderRack()
    timeline.refresh()
    syncAudio(true)
    if (missing.length) showToast(`Could not restore ${missing.length === 1 ? `“${missing[0]}”` : `${missing.length} songs`}; the rest of the project is back.`)
  }

  element('new').addEventListener('click', () => {
    if (!confirm('Start a new project? The current arrangement and its saved songs will be removed from this browser.')) return
    window.clearInterval(saveTimer)
    restoring = true
    void clearSession().catch(() => undefined).then(() => location.reload())
  }, { signal })

  syncRoom()
  renderRack()
  syncTransport()
  syncTone()
  void midi.restoreConnection()
  frame = requestAnimationFrame(draw)
  if (restored?.stems.length) void restoreStems(restored.stems)
  if (restoreFailed) showToast('The saved project could not be read, so the demo room was loaded instead.')

  return () => {
    disposed = true
    abort.abort()
    midi.dispose()
    clearTimeout(toastTimer)
    window.clearInterval(saveTimer)
    cancelAnimationFrame(frame)
    timeline.dispose()
    spectrum.dispose()
    labelInsets.disconnect()
    scene?.dispose()
    void engine.dispose()
  }
}
