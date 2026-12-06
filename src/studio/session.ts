/**
 * Serialises a project for autosave and validates it on the way back in. Songs are not stored here: each stem
 * emitter keeps the id of its original file, which lives in IndexedDB (see storage.ts) and is re-decoded on load.
 * Live mics are never saved (they need fresh permission). Any malformed field rejects the whole save.
 */
import { contain, type Vec3 } from '../acoustics/raytracer'
import { materials, type MaterialId } from '../acoustics/materials'
import { trajectories, type TrajectoryId } from '../acoustics/trajectories'
import { instruments, type Instrument } from '../audio/synthesizers'
import { MAX_BARS, MAX_EMITTERS, type Emitter, type Project, type Stem } from './project'

export const SESSION_VERSION = 1

type SavedSource = { kind: 'synth'; instrument: Instrument } | { kind: 'stem'; file: string; bpm: number }
export type SavedEmitter = Omit<Emitter, 'source'> & { source: SavedSource }

export interface SavedSession {
  version: typeof SESSION_VERSION
  userBars: number
  project: Omit<Project, 'emitters' | 'playing' | 'epoch' | 'startBeat' | 'master'> & { emitters: SavedEmitter[] }
}

/** A stem emitter waiting for its file to be decoded; `emitter.source` is filled in once it is. */
export interface PendingStem { emitter: Emitter; file: string; bpm: number }

export interface RestoredSession { project: Project; userBars: number; stems: PendingStem[] }

/** Snapshot of everything the user arranged. `fileOf` gives the stored file id for each song. */
export function serializeSession(project: Project, userBars: number, fileOf: (stem: Stem) => string | undefined): SavedSession {
  const emitters: SavedEmitter[] = []
  for (const emitter of project.emitters) {
    const { source, ...rest } = emitter
    const copy = { ...rest, center: { ...rest.center } }
    if (source.kind === 'synth') emitters.push({ ...copy, source: { kind: 'synth', instrument: source.instrument } })
    else if (source.kind === 'stem') {
      const file = fileOf(source.stem)
      if (file) emitters.push({ ...copy, source: { kind: 'stem', file, bpm: source.stem.bpm } })
    }
  }
  return {
    version: SESSION_VERSION,
    userBars,
    project: {
      tone: project.tone && { ...project.tone }, bpm: project.bpm, bars: project.bars, loop: project.loop,
      material: project.material, room: { ...project.room }, listener: { ...project.listener }, emitters,
    },
  }
}

class Invalid extends Error {}

function num(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Invalid()
  return value
}

function bool(value: unknown) {
  if (typeof value !== 'boolean') throw new Invalid()
  return value
}

function oneOf<T extends string>(value: unknown, options: Record<T, unknown>): T {
  if (typeof value !== 'string' || !Object.hasOwn(options, value)) throw new Invalid()
  return value as T
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object') throw new Invalid()
  return value as Record<string, unknown>
}

function vec(value: unknown, bound: number): Vec3 {
  const v = record(value)
  return { x: num(v.x, -bound, bound), y: num(v.y, -bound, bound), z: num(v.z, -bound, bound) }
}

/** Parses saved JSON back into a playable project; returns undefined for anything missing, foreign or corrupt. */
export function restoreSession(json: string): RestoredSession | undefined {
  try {
    const saved = record(JSON.parse(json))
    if (saved.version !== SESSION_VERSION) return undefined
    const p = record(saved.project)
    const r = record(p.room)
    const room = { width: num(r.width, 4, 36), height: num(r.height, 2.5, 16), depth: num(r.depth, 4, 36) }
    const l = record(p.listener)
    const listener = {
      ...contain(vec(l, 100), room), yaw: num(l.yaw, -1e3, 1e3), pitch: num(l.pitch, -1e3, 1e3),
      roll: l.roll === undefined ? 0 : num(l.roll, -1e3, 1e3),
    }
    let tone: Project['tone']
    if (p.tone !== undefined) {
      const t = record(p.tone)
      tone = { enabled: bool(t.enabled), carrier: num(t.carrier, 60, 1000), difference: num(t.difference, 0.5, 40), level: num(t.level, 1e-3, 0.26) }
    }
    const project: Project = {
      tone, bpm: num(p.bpm, 60, 180), bars: Math.round(num(p.bars, 8, MAX_BARS)), loop: bool(p.loop),
      material: oneOf<MaterialId>(p.material, materials), room, listener,
      emitters: [], playing: false, epoch: 0, startBeat: 0,
    }
    if (!Array.isArray(p.emitters) || p.emitters.length > MAX_EMITTERS) return undefined
    const stems: PendingStem[] = []
    const slots = new Set<number>()
    for (const raw of p.emitters) {
      const e = record(raw)
      const slot = num(e.slot, 0, MAX_EMITTERS - 1)
      if (!Number.isInteger(slot) || slots.has(slot)) return undefined
      slots.add(slot)
      const s = record(e.source)
      if (typeof e.name !== 'string' || typeof e.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(e.color)) return undefined
      const emitter: Emitter = {
        slot, name: e.name.slice(0, 120), color: e.color, source: { kind: 'mic' },
        center: contain(vec(e.center, 100), room), path: oneOf<TrajectoryId>(e.path, trajectories),
        speed: num(e.speed, 0.1, 4), radius: num(e.radius, 0.5, 8), gain: num(e.gain, 0, 4),
        doppler: num(e.doppler, 0, 1.5), reflect: num(e.reflect, 0, 1), mute: bool(e.mute), solo: bool(e.solo),
      }
      if (s.kind === 'synth') {
        emitter.source = { kind: 'synth', instrument: oneOf<Instrument>(s.instrument, instruments) }
        project.emitters.push(emitter)
      } else if (s.kind === 'stem' && typeof s.file === 'string') {
        stems.push({ emitter, file: s.file, bpm: num(s.bpm, 60, 180) })
      } else return undefined
    }
    const userBars = Math.round(num(saved.userBars, 8, MAX_BARS))
    return { project, userBars, stems }
  } catch {
    return undefined
  }
}
