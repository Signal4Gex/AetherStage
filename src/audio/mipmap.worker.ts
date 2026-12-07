/** Builds varispeed mipmaps off the main thread so importing a long song never freezes the studio. */
import { mipmaps } from './dsp'

export type MipRequest = { mid: Float32Array; side?: Float32Array }
export type MipReply = { mid: Float32Array[]; side?: Float32Array[] }

self.onmessage = ({ data }: MessageEvent<MipRequest>) => {
  const reply: MipReply = { mid: mipmaps(data.mid), side: data.side && mipmaps(data.side) }
  self.postMessage(reply, { transfer: [...reply.mid, ...reply.side ?? []].map(level => level.buffer) })
}
