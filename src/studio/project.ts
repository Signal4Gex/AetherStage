import { materials, type MaterialId } from '../acoustics/materials'
import { contain, type Listener, type Room, type Vec3 } from '../acoustics/raytracer'
import { trajectory, type TrajectoryId } from '../acoustics/trajectories'
import type { Instrument } from '../audio/synthesizers'

export const MAX_EMITTERS = 12

export interface Stem {
  audio: AudioBuffer
  peaks: readonly Float32Array[]
  /** Project tempo when the song was added: it plays at its own speed at this BPM and varispeeds with the tempo. */
  bpm: number
  /** Anti-aliased half- and quarter-rate copies of the mid (and side) channel for fast varispeed; built in a worker. */
  mips?: { mid: Float32Array[]; side?: Float32Array[] }
}

export type EmitterSource =
  | { kind: 'synth'; instrument: Instrument }
  | { kind: 'stem'; stem: Stem }
  | { kind: 'mic' }

export interface Emitter {
  slot: number
  name: string
  color: string
  source: EmitterSource
  center: Vec3
  path: TrajectoryId
  speed: number
  radius: number
  gain: number
  doppler: number
  reflect: number
  mute: boolean
  solo: boolean
}

export type ReverbMode = 'fdn' | 'conv'

export interface Project {
  tone?: { enabled: boolean; carrier: number; difference: number; level: number }
  /** Master output gain and tone in dB, applied after the room and before the limiter (so exports match). */
  master?: { output: number; bass: number; treble: number }
  bpm: number
  bars: number
  loop: boolean
  material: MaterialId
  reverb?: ReverbMode
  room: Room
  listener: Listener
  emitters: Emitter[]
  playing: boolean
  epoch: number
  startBeat: number
}

/** Longest arrangement the timeline offers: 512 bars is 34 minutes at 60 BPM. */
export const MAX_BARS = 512

/** Bars needed to play every song to its end (at least 8, at most MAX_BARS). Songs follow the tempo, so this is fixed. */
export function barsForStems(project: Project) {
  let beats = 0
  for (const emitter of project.emitters) {
    if (emitter.source.kind === 'stem') beats = Math.max(beats, emitter.source.stem.audio.duration * emitter.source.stem.bpm / 60)
  }
  return Math.min(MAX_BARS, Math.max(8, Math.ceil(beats / 4 - 1e-9)))
}

/** Arrangement length: the user's chosen bars, lengthened only as far as the longest stem needs. */
export function arrangementBars(project: Project, userBars: number) {
  return Math.max(userBars, barsForStems(project))
}

/** Studio defaults: +6 dB makes a placed song play near its original loudness; a little bass warmth for headphones. */
export const MASTER_DEFAULTS = { output: 6, bass: 3, treble: 0 }

export const emitterColors = ['#00f5d4', '#9b82ff', '#ffad42', '#57a7ff', '#ff82ac', '#b8eb73']

export function createEmitter(project: Project, name: string, source: EmitterSource): Emitter {
  const slot = Array.from({ length: MAX_EMITTERS }, (_, i) => i).find(i => !project.emitters.some(emitter => emitter.slot === i))
  if (slot === undefined) throw new Error(`The room has room for ${MAX_EMITTERS} emitters. Remove an emitter to add another.`)
  return {
    slot, name, source, color: emitterColors[slot % emitterColors.length],
    center: { x: 0, y: 1.5, z: -2 }, path: 'static', speed: 1, radius: 2, gain: 0.58, doppler: 1, reflect: 1, mute: false, solo: false,
  }
}

export function createDemo(): Project {
  const project: Project = {
    bpm: 110, bars: 8, loop: true, material: 'wood',
    room: { width: 14, height: 6, depth: 12 },
    listener: { x: 0, y: 1.65, z: 1.1, yaw: 0, pitch: 0, roll: 0 },
    emitters: [], playing: false, epoch: 0, startBeat: 0,
  }
  const seed = (name: string, instrument: Instrument, center: Vec3, path: TrajectoryId, speed: number, radius: number, gain: number) => {
    project.emitters.push({ ...createEmitter(project, name, { kind: 'synth', instrument }), center, path, speed, radius, gain })
  }
  seed('Sub-Bass Anchor', 'drone', { x: 0, y: 0.32, z: 0 }, 'static', 1, 2, 0.72)
  seed('Harmonic Pad', 'pad', { x: -0.7, y: 2, z: -0.7 }, 'orbit', 0.25, 3.9, 0.85)
  seed('Euclidean Pluck', 'pluck', { x: 1.1, y: 4.05, z: -1.2 }, 'helix', 0.5, 2.5, 0.82)
  seed('Granular Air', 'air', { x: 0.2, y: 2.85, z: -0.8 }, 'swarm', 0.75, 5.4, 0.82)
  return project
}

export function emitterMotion(emitter: Emitter, project: Project, beat: number) {
  const { room } = project
  const time = beat * 60 / project.bpm
  const motion = trajectory(emitter.path, emitter.center, time, project.bpm, emitter.speed, emitter.radius)
  const position = contain(motion.position, room)
  if (position.x !== motion.position.x) motion.velocity.x = 0
  if (position.y !== motion.position.y) motion.velocity.y = 0
  if (position.z !== motion.position.z) motion.velocity.z = 0
  return { position, velocity: motion.velocity }
}

/** Move the anchor so the audible source reaches the requested point at this beat. */
export function positionEmitter(emitter: Emitter, project: Project, beat: number, target: Partial<Vec3>) {
  const motion = trajectory(emitter.path, emitter.center, beat * 60 / project.bpm, project.bpm, emitter.speed, emitter.radius)
  const bounded = contain({ ...motion.position, ...target }, project.room)
  for (const axis of ['x', 'y', 'z'] as const) {
    if (target[axis] !== undefined) emitter.center[axis] += bounded[axis] - motion.position[axis]
  }
}

function eyring(room: Room, absorption: number) {
  const { width, height, depth } = room
  const volume = width * height * depth
  const surface = 2 * (width * height + width * depth + height * depth)
  return 0.161 * volume / (-surface * Math.log(1 - absorption))
}

export function bandDecay(project: Project) {
  return materials[project.material].absorption.map(absorption => eyring(project.room, absorption))
}

export function decayProfile(project: Project) {
  const { room, material } = project
  const volume = room.width * room.height * room.depth
  const [low, mid, high] = materials[material].absorption
  const rt = (absorption: number) => Math.min(9, eyring(room, absorption))
  return { scale: Math.cbrt(volume / 290), low: rt(0.38 * low + 0.62 * mid), high: rt(high), wet: 0.32 * Math.sqrt(1 - mid) }
}
