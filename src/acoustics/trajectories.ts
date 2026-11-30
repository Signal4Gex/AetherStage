import type { Vec3 } from './raytracer'

export const trajectories = {
  static: 'Static',
  orbit: 'Horizontal Orbit',
  helix: 'Helix Spiral',
  pendulum: 'Pendulum Overhead',
  sweep: 'Left–right sweep',
  depth: 'Front–back pass',
  lift: 'Vertical lift',
  wheel: 'Vertical wheel',
  bank: 'Banked orbit',
  swarm: 'Figure-8 Swarm',
} as const

export type TrajectoryId = keyof typeof trajectories
export interface Motion { position: Vec3; velocity: Vec3 }

/** Speed scales the base cycle of eight beats. Radius is in metres. */
export function trajectory(kind: TrajectoryId, center: Vec3, seconds: number, bpm: number, speed: number, radius: number): Motion {
  const omega = 2 * Math.PI * bpm * speed / (60 * 8)
  const phase = omega * seconds
  const sine = Math.sin(phase)
  const cosine = Math.cos(phase)
  const tangent = radius * omega
  switch (kind) {
    case 'static':
      return { position: { ...center }, velocity: { x: 0, y: 0, z: 0 } }
    case 'orbit':
      return {
        position: { x: center.x + radius * cosine, y: center.y, z: center.z + radius * sine },
        velocity: { x: -tangent * sine, y: 0, z: tangent * cosine },
      }
    case 'helix':
      // Periodic vertical ascent and descent keep the spiral continuous on repeat.
      return {
        position: { x: center.x + radius * Math.cos(2 * phase), y: center.y + 0.5 * radius * sine, z: center.z + radius * Math.sin(2 * phase) },
        velocity: { x: -2 * tangent * Math.sin(2 * phase), y: 0.5 * tangent * cosine, z: 2 * tangent * Math.cos(2 * phase) },
      }
    case 'pendulum': {
      const swing = 0.85 * sine
      const rate = 0.85 * tangent * cosine
      return {
        position: { x: center.x + radius * Math.sin(swing), y: center.y + radius * (1 - Math.cos(swing)), z: center.z },
        velocity: { x: rate * Math.cos(swing), y: rate * Math.sin(swing), z: 0 },
      }
    }
    case 'sweep':
      return {
        position: { x: center.x + radius * sine, y: center.y, z: center.z },
        velocity: { x: tangent * cosine, y: 0, z: 0 },
      }
    case 'depth':
      return {
        position: { x: center.x, y: center.y, z: center.z + radius * sine },
        velocity: { x: 0, y: 0, z: tangent * cosine },
      }
    case 'lift':
      return {
        position: { x: center.x, y: center.y + radius * sine, z: center.z },
        velocity: { x: 0, y: tangent * cosine, z: 0 },
      }
    case 'wheel':
      return {
        position: { x: center.x + radius * cosine, y: center.y + radius * sine, z: center.z },
        velocity: { x: -tangent * sine, y: tangent * cosine, z: 0 },
      }
    case 'bank':
      // Rotate a horizontal orbit 45 degrees about the room's X axis.
      return {
        position: { x: center.x + radius * cosine, y: center.y + Math.SQRT1_2 * radius * sine, z: center.z + Math.SQRT1_2 * radius * sine },
        velocity: { x: -tangent * sine, y: Math.SQRT1_2 * tangent * cosine, z: Math.SQRT1_2 * tangent * cosine },
      }
    case 'swarm':
      return {
        position: { x: center.x + radius * sine, y: center.y + 0.25 * radius * cosine, z: center.z + 0.55 * radius * Math.sin(2 * phase) },
        velocity: { x: tangent * cosine, y: -0.25 * tangent * sine, z: 1.1 * tangent * Math.cos(2 * phase) },
      }
  }
}
