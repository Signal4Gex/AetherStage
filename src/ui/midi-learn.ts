import type { RotaryKnob } from './controls/RotaryKnob'

interface ControlChange {
  channel: number
  cc: number
  value: number
}

export function parseControlChange(bytes: Uint8Array): ControlChange | undefined {
  if (bytes.length !== 3) return
  const [status, cc, value] = bytes
  if (status < 0xb0 || status > 0xbf || cc > 127 || value > 127) return
  return { channel: status - 0xb0 + 1, cc, value }
}

export function ccToKnobValue(value0to127: number, min: number, max: number, step: number): number {
  const fraction = Math.min(127, Math.max(0, value0to127)) / 127
  const value = min + fraction * (max - min)
  const snapped = Number((Math.round(value / step) * step).toFixed(8))
  return Math.min(max, Math.max(min, snapped))
}

type MidiKnob = Pick<RotaryKnob, 'host' | 'range' | 'setAndNotify'>
type MidiInput = Pick<MIDIInput, 'state' | 'addEventListener' | 'removeEventListener'>
type MidiAccess = Pick<MIDIAccess, 'addEventListener'> & { inputs: { values(): Iterable<MidiInput> } }
type Mapping = Pick<ControlChange, 'channel' | 'cc'> & { knobId: string }
type MidiStorage = Pick<Storage, 'getItem' | 'setItem'>

interface MidiLearnOptions {
  onMessage: (text: string) => void
  onLearningChange?: (learning: boolean) => void
  requestAccess?: (options: MIDIOptions) => Promise<MidiAccess>
  storage?: MidiStorage
}

const STORAGE_KEY = 'aetherstage.midi'
const NO_INPUTS = 'No MIDI inputs are connected. Connect a MIDI controller to get started.'
const mappingKey = (channel: number, cc: number) => `${channel}:${cc}`

export class MidiLearn {
  private readonly abort = new AbortController()
  private readonly knobs = new Map<string, MidiKnob>()
  private readonly mappings = new Map<string, Mapping>()
  private readonly inputs = new Set<MidiInput>()
  private readonly storage?: MidiStorage
  private access?: MidiAccess
  private accessRequest?: Promise<string | undefined>
  private learnMode = false
  private armedId?: string

  constructor(private readonly options: MidiLearnOptions) {
    try {
      this.storage = options.storage ?? globalThis.localStorage
      const saved: unknown = JSON.parse(this.storage?.getItem(STORAGE_KEY) ?? '[]')
      if (!Array.isArray(saved)) return
      for (const mapping of saved) {
        if (!mapping || typeof mapping.knobId !== 'string' || !mapping.knobId ||
          !Number.isInteger(mapping.channel) || mapping.channel < 1 || mapping.channel > 16 ||
          !Number.isInteger(mapping.cc) || mapping.cc < 0 || mapping.cc > 127) continue
        const { channel, cc, knobId } = mapping
        this.assign({ channel, cc, knobId })
      }
    } catch {
      // Unreadable storage or invalid JSON leaves the studio with no saved mappings.
    }
  }

  get learning() { return this.learnMode }

  register(id: string, knob: MidiKnob) {
    const { signal } = this.abort
    if (signal.aborted || this.knobs.has(id)) return
    this.knobs.set(id, knob)
    const options = { capture: true, signal }
    const arm = (event: Event) => {
      if (!this.learning) return
      event.preventDefault()
      event.stopPropagation()
      this.armedId = id
      this.renderKnobs()
    }
    knob.host.addEventListener('click', arm, options)
    knob.host.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') arm(event)
    }, options)
    knob.host.addEventListener('pointerdown', event => {
      if (this.learning) event.stopPropagation()
    }, options)
    knob.host.addEventListener('dblclick', event => {
      if (this.learning) event.stopPropagation()
    }, options)
    knob.host.addEventListener('contextmenu', event => {
      if (!this.learning) return
      event.preventDefault()
      if (this.armedId === id) this.armedId = undefined
      const key = this.keyForKnob(id)
      if (key !== undefined) this.mappings.delete(key)
      this.renderKnobs()
      if (key !== undefined) this.save()
    }, options)
    this.renderKnob(id, knob)
  }

  setLearning(learning: boolean) {
    if (this.abort.signal.aborted || this.learnMode === learning) return
    this.learnMode = learning
    this.armedId = undefined
    this.renderKnobs()
    this.options.onLearningChange?.(learning)
  }

  async restoreConnection() {
    if (!this.mappings.size || this.abort.signal.aborted) return
    try {
      const permission = { name: 'midi' as PermissionName, sysex: false }
      if ((await globalThis.navigator?.permissions?.query(permission))?.state === 'granted') await this.start(false)
    } catch {
      // A browser without a MIDI permission query can connect from the MIDI button.
    }
  }

  async start(interactive = true) {
    if (this.abort.signal.aborted) return
    const request = this.accessRequest ??= this.connect()
    const error = await request
    if (this.abort.signal.aborted) return
    if (error) {
      if (this.accessRequest === request) this.accessRequest = undefined
      if (interactive) {
        this.setLearning(false)
        this.options.onMessage(error)
      }
    } else if (interactive && !this.inputs.size) {
      this.options.onMessage(NO_INPUTS)
    }
  }

  dispose() {
    this.setLearning(false)
    this.abort.abort()
    for (const input of this.inputs) input.removeEventListener('midimessage', this.handleMessage)
    this.inputs.clear()
    this.knobs.clear()
    this.access = undefined
  }

  private async connect(): Promise<string | undefined> {
    const navigator = globalThis.navigator
    const request = this.options.requestAccess ?? navigator?.requestMIDIAccess?.bind(navigator)
    if (!request) return 'This browser does not support MIDI here. Open the studio in a browser with Web MIDI support.'

    let access: MidiAccess
    try {
      access = await request({ sysex: false })
    } catch {
      return 'MIDI access was denied or could not be opened. Check your browser’s MIDI permissions.'
    }
    if (this.abort.signal.aborted) return
    this.access = access
    access.addEventListener('statechange', this.syncInputs, { signal: this.abort.signal })
    this.syncInputs()
  }

  private readonly syncInputs = () => {
    const hadInputs = this.inputs.size > 0
    const available = new Set(this.access?.inputs.values())
    for (const input of this.inputs) {
      if (available.has(input) && input.state === 'connected') continue
      input.removeEventListener('midimessage', this.handleMessage)
      this.inputs.delete(input)
    }
    for (const input of available) {
      if (input.state !== 'connected' || this.inputs.has(input)) continue
      this.inputs.add(input)
      input.addEventListener('midimessage', this.handleMessage)
    }
    if (hadInputs && !this.inputs.size) this.options.onMessage(NO_INPUTS)
  }

  private readonly handleMessage = (event: MIDIMessageEvent) => {
    const message = event.data && parseControlChange(event.data)
    if (!message) return
    const { channel, cc, value } = message
    if (this.armedId !== undefined) {
      this.assign({ channel, cc, knobId: this.armedId })
      this.armedId = undefined
      this.renderKnobs()
      this.save()
      return
    }
    const mapping = this.mappings.get(mappingKey(channel, cc))
    const knob = mapping && this.knobs.get(mapping.knobId)
    if (!knob) return
    const { min, max, step } = knob.range
    knob.setAndNotify(ccToKnobValue(value, min, max, step))
  }

  private keyForKnob(id: string) {
    for (const [key, { knobId }] of this.mappings) if (knobId === id) return key
  }

  private assign(mapping: Mapping) {
    const previous = this.keyForKnob(mapping.knobId)
    if (previous !== undefined) this.mappings.delete(previous)
    this.mappings.set(mappingKey(mapping.channel, mapping.cc), mapping)
  }

  private renderKnobs() {
    for (const [id, knob] of this.knobs) this.renderKnob(id, knob)
  }

  private renderKnob(id: string, { host }: MidiKnob) {
    host.classList.toggle('midi-learnable', this.learning)
    host.classList.toggle('midi-armed', this.armedId === id)
    const key = this.learning ? this.keyForKnob(id) : undefined
    if (key !== undefined) host.dataset.midiCc = `CC ${this.mappings.get(key)!.cc}`
    else delete host.dataset.midiCc
  }

  private save() {
    try {
      if (this.storage) {
        this.storage.setItem(STORAGE_KEY, JSON.stringify([...this.mappings.values()]))
        return
      }
    } catch {
      // The mappings can still be used for this visit.
    }
    this.options.onMessage('MIDI mappings could not be saved in this browser.')
  }
}
