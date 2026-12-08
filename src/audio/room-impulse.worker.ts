import { generateRoomImpulse, type RoomImpulseRequest } from './room-impulse'

self.onmessage = ({ data }: MessageEvent<RoomImpulseRequest>) => {
  const impulse = generateRoomImpulse(data)
  self.postMessage(impulse, { transfer: [impulse.left.buffer, impulse.right.buffer] })
}
