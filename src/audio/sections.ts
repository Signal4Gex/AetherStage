/** All boundaries are source frames. The end frame is exclusive. */
export interface AudioSection {
  start: number
  end: number
  copies: number
}

export function assembleSections(original: AudioBuffer, sections: readonly AudioSection[]): AudioBuffer {
  let frames = 0
  for (const { start, end, copies } of sections) {
    if (![start, end, copies].every(Number.isSafeInteger) || start < 0 || end > original.length ||
        end <= start || copies < 1) throw new Error('Choose a valid source range and a whole number of copies.')
    frames += (end - start) * copies
  }
  if (!frames || frames > 0x7fffffff) throw new Error('This edit exceeds the browser audio buffer size.')
  if (sections.length === 1 && frames === original.length && sections[0].copies === 1) return original
  const result = new AudioBuffer({ length: frames, numberOfChannels: original.numberOfChannels, sampleRate: original.sampleRate })
  for (let channel = 0; channel < original.numberOfChannels; channel++) {
    const input = original.getChannelData(channel)
    const output = result.getChannelData(channel)
    let offset = 0
    for (const { start, end, copies } of sections) {
      const source = input.subarray(start, end)
      for (let i = 0; i < copies; i++) {
        output.set(source, offset)
        offset += source.length
      }
    }
  }
  return result
}
