/** Runs the MP3 encode off the main thread so the studio stays responsive during long exports. */
import { encodeMp3 } from './mp3'

export type Mp3Request = { left: Float32Array; right: Float32Array; rate: number; kbps: number }
export type Mp3Reply = { type: 'progress'; fraction: number } | { type: 'done'; parts: Uint8Array[] } | { type: 'error'; message: string }

self.onmessage = ({ data }: MessageEvent<Mp3Request>) => {
  const post = (reply: Mp3Reply, transfer: Transferable[] = []) => self.postMessage(reply, { transfer })
  try {
    const parts = encodeMp3(data.left, data.right, data.rate, data.kbps, fraction => post({ type: 'progress', fraction }))
    post({ type: 'done', parts }, parts.map(part => part.buffer))
  } catch (error) {
    post({ type: 'error', message: error instanceof Error ? error.message : 'MP3 encoding failed.' })
  }
}
