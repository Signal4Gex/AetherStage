import { describe, expect, it, vi } from 'vitest'
import { ccToKnobValue, MidiLearn, parseControlChange } from '../midi-learn'

const storageKey = 'aetherstage.midi'

class FakeInput extends EventTarget {
  state: MIDIPortDeviceState = 'connected'

  send(...bytes: number[]) {
    this.dispatchEvent(Object.assign(new Event('midimessage'), { data: Uint8Array.from(bytes) }))
  }
}

class FakeAccess extends EventTarget {
  readonly inputs = new Map<string, FakeInput>()

  connect(id: string, input: FakeInput) {
    this.inputs.set(id, input)
    this.dispatchEvent(new Event('statechange'))
  }
}

function fakeKnob() {
  const classes = new Set<string>()
  const dataset: DOMStringMap = {}
  const host = Object.assign(new EventTarget(), {
    classList: { toggle: (name: string, force: boolean) => force ? classes.add(name) : classes.delete(name) },
    dataset,
  }) as unknown as HTMLElement
  return {
    host, classes, dataset,
    range: { min: -12, max: 12, step: 0.5 },
    setAndNotify: vi.fn(),
    click: () => host.dispatchEvent(new Event('click', { cancelable: true })),
    contextMenu: () => host.dispatchEvent(new Event('contextmenu', { cancelable: true })),
  }
}

function fakeStorage(saved?: string) {
  const items = new Map<string, string>()
  if (saved !== undefined) items.set(storageKey, saved)
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value) },
  }
}

function setup(storage = fakeStorage()) {
  const access = new FakeAccess()
  const input = new FakeInput()
  access.connect('first', input)
  const requestAccess = vi.fn(async () => access)
  const onMessage = vi.fn()
  const midi = new MidiLearn({ requestAccess, storage, onMessage })
  return { access, input, requestAccess, storage, onMessage, midi }
}

describe('parseControlChange', () => {
  it('decodes channel 1 through 16 with seven-bit data', () => {
    for (let channel = 1; channel <= 16; channel++) {
      const bytes = Uint8Array.of(0xb0 + channel - 1, channel, 127)
      expect(parseControlChange(bytes)).toEqual({ channel, cc: channel, value: 127 })
    }
    expect(parseControlChange(Uint8Array.of(0xb0, 127, 0))).toEqual({ channel: 1, cc: 127, value: 0 })
  })

  it('ignores notes, other statuses, and malformed messages', () => {
    for (const bytes of [[0x80, 7, 1], [0x90, 7, 1], [0xe0, 7, 1], [0xf8], [0xb0, 7], [0xb0, 128, 0], [0xb0, 7, 128], [0xb0, 7, 0, 0]]) {
      expect(parseControlChange(Uint8Array.from(bytes))).toBeUndefined()
    }
  })
})

describe('ccToKnobValue', () => {
  it('maps the endpoints and clamps out-of-range inputs and snapped values', () => {
    expect(ccToKnobValue(0, -48, 12, 0.1)).toBe(-48)
    expect(ccToKnobValue(127, -48, 12, 0.1)).toBe(12)
    expect(ccToKnobValue(-1, 0.1, 1.9, 0.5)).toBe(0.1)
    expect(ccToKnobValue(128, 0.1, 1.9, 0.5)).toBe(1.9)
  })

  it('snaps fractional and integer steps like the rotary knob', () => {
    expect(ccToKnobValue(64, 0, 1, 0.1)).toBe(0.5)
    expect(ccToKnobValue(63, -10, 10, 0.5)).toBe(0)
    expect(ccToKnobValue(64, 60, 180, 1)).toBe(120)
  })
})

describe('MidiLearn', () => {
  it('requests MIDI lazily once with system exclusive access disabled', async () => {
    const { midi, requestAccess } = setup()
    midi.register('gain', fakeKnob())
    expect(requestAccess).not.toHaveBeenCalled()
    await Promise.all([midi.start(), midi.start()])
    await midi.start()
    expect(requestAccess).toHaveBeenCalledExactlyOnceWith({ sysex: false })
  })

  it('arms in learn mode, binds the next CC, and drives the knob after leaving learn mode', async () => {
    const { midi, input, storage } = setup()
    const knob = fakeKnob()
    midi.register('track.gain', knob)
    expect(knob.click()).toBe(true)
    midi.setLearning(true)
    await midi.start()
    expect(knob.classes.has('midi-learnable')).toBe(true)
    expect(knob.click()).toBe(false)
    input.send(0x90, 21, 127)
    expect(knob.classes.has('midi-armed')).toBe(true)
    input.send(0xb2, 21, 100)
    expect(knob.classes.has('midi-armed')).toBe(false)
    expect(knob.dataset.midiCc).toBe('CC 21')
    expect(JSON.parse(storage.getItem(storageKey)!)).toEqual([{ channel: 3, cc: 21, knobId: 'track.gain' }])

    midi.setLearning(false)
    expect(knob.dataset.midiCc).toBeUndefined()
    expect(knob.classes.has('midi-learnable')).toBe(false)
    input.send(0xb0, 21, 127)
    input.send(0xb2, 22, 127)
    input.send(0xb2, 21, 32)
    expect(knob.setAndNotify).toHaveBeenCalledExactlyOnceWith(-6)
  })

  it('moves a CC to a different knob, replaces the target’s old CC, and persists an unbind', async () => {
    const { midi, input, storage } = setup()
    const gain = fakeKnob()
    const speed = fakeKnob()
    midi.register('gain', gain)
    midi.register('speed', speed)
    midi.setLearning(true)
    await midi.start()
    gain.click()
    input.send(0xb0, 10, 0)
    speed.click()
    input.send(0xb0, 11, 0)
    speed.click()
    input.send(0xb0, 10, 0)
    expect(gain.dataset.midiCc).toBeUndefined()
    expect(speed.dataset.midiCc).toBe('CC 10')
    input.send(0xb0, 11, 127)
    input.send(0xb0, 10, 127)
    expect(gain.setAndNotify).not.toHaveBeenCalled()
    expect(speed.setAndNotify).toHaveBeenCalledExactlyOnceWith(12)

    const restored = setup(storage)
    const restoredSpeed = fakeKnob()
    restored.midi.register('speed', restoredSpeed)
    await restored.midi.start()
    restored.input.send(0xb0, 10, 0)
    expect(restoredSpeed.setAndNotify).toHaveBeenCalledExactlyOnceWith(-12)

    expect(speed.contextMenu()).toBe(false)
    expect(speed.dataset.midiCc).toBeUndefined()
    input.send(0xb0, 10, 0)
    expect(speed.setAndNotify).toHaveBeenCalledTimes(1)
    expect(JSON.parse(storage.getItem(storageKey)!)).toEqual([])
    midi.setLearning(false)
    expect(speed.contextMenu()).toBe(true)
  })

  it('ignores unreadable JSON and invalid mappings', async () => {
    for (const saved of ['{', 'null', '[null,{"channel":17,"cc":21,"knobId":"gain"}]']) {
      const { midi, input } = setup(fakeStorage(saved))
      const knob = fakeKnob()
      midi.register('gain', knob)
      midi.setLearning(true)
      await midi.start()
      expect(knob.dataset.midiCc).toBeUndefined()
      input.send(0xb0, 21, 127)
      expect(knob.setAndNotify).not.toHaveBeenCalled()
    }
  })

  it('handles new, disconnected, and reconnected inputs without duplicate listeners', async () => {
    const { midi, access, input, onMessage } = setup(fakeStorage('[{"channel":1,"cc":21,"knobId":"gain"}]'))
    const knob = fakeKnob()
    midi.register('gain', knob)
    await midi.start()
    const second = new FakeInput()
    access.connect('second', second)
    access.dispatchEvent(new Event('statechange'))
    input.send(0xb0, 21, 127)
    second.send(0xb0, 21, 0)
    expect(knob.setAndNotify.mock.calls).toEqual([[12], [-12]])

    access.inputs.delete('first')
    second.state = 'disconnected'
    access.dispatchEvent(new Event('statechange'))
    input.send(0xb0, 21, 127)
    second.send(0xb0, 21, 127)
    expect(knob.setAndNotify).toHaveBeenCalledTimes(2)
    expect(onMessage).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('No MIDI inputs'))

    second.state = 'connected'
    access.dispatchEvent(new Event('statechange'))
    second.send(0xb0, 21, 127)
    expect(knob.setAndNotify.mock.calls).toEqual([[12], [-12], [12]])

    midi.dispose()
    second.send(0xb0, 21, 0)
    access.connect('first', input)
    input.send(0xb0, 21, 0)
    expect(knob.setAndNotify).toHaveBeenCalledTimes(3)
  })

  it('reports missing inputs and MIDI permission failure', async () => {
    const { midi, access, onMessage } = setup()
    access.inputs.clear()
    await midi.start()
    expect(onMessage).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('No MIDI inputs'))

    const onDenied = vi.fn()
    const denied = new MidiLearn({
      onMessage: onDenied, storage: fakeStorage(),
      requestAccess: async () => { throw new Error('Permission denied') },
    })
    denied.setLearning(true)
    await denied.start()
    expect(denied.learning).toBe(false)
    expect(onDenied).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('MIDI access was denied'))
  })

  it('reports when Web MIDI is unavailable', async () => {
    vi.stubGlobal('navigator', {})
    try {
      const onMessage = vi.fn()
      const midi = new MidiLearn({ onMessage, storage: fakeStorage() })
      await midi.start()
      expect(onMessage).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('does not support MIDI'))
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('retries MIDI access after a denial', async () => {
    const access = new FakeAccess()
    const requestAccess = vi.fn<() => Promise<FakeAccess>>()
      .mockRejectedValueOnce(new Error('Permission denied')).mockResolvedValue(access)
    const midi = new MidiLearn({ requestAccess, onMessage: vi.fn(), storage: fakeStorage() })
    await midi.start()
    await midi.start()
    expect(requestAccess).toHaveBeenCalledTimes(2)
  })

  it('reconnects saved mappings when permission has already been granted', async () => {
    vi.stubGlobal('navigator', { permissions: { query: async () => ({ state: 'granted' }) } })
    try {
      const { midi, input, requestAccess } = setup(fakeStorage('[{"channel":1,"cc":21,"knobId":"gain"}]'))
      const knob = fakeKnob()
      midi.register('gain', knob)
      await midi.restoreConnection()
      input.send(0xb0, 21, 127)
      expect(requestAccess).toHaveBeenCalledOnce()
      expect(knob.setAndNotify).toHaveBeenCalledExactlyOnceWith(12)
      expect(midi.learning).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('clears a pending learn and ignores a MIDI connection that resolves after dispose', async () => {
    const access = new FakeAccess()
    const listen = vi.spyOn(access, 'addEventListener')
    const onMessage = vi.fn()
    const midi = new MidiLearn({ requestAccess: async () => access, storage: fakeStorage(), onMessage })
    const knob = fakeKnob()
    midi.register('gain', knob)
    midi.setLearning(true)
    knob.click()
    const starting = midi.start()
    midi.dispose()
    await starting
    expect(knob.classes.size).toBe(0)
    expect(knob.click()).toBe(true)
    expect(listen).not.toHaveBeenCalled()
    expect(onMessage).not.toHaveBeenCalled()
  })
})
