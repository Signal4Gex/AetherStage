import type { Bands, SurfaceMaterial } from './materials'

export const SPEED_OF_SOUND = 343
export const HEAD_RADIUS = 0.0875
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export interface Vec3 { x: number; y: number; z: number }
export interface Listener extends Vec3 { yaw: number; pitch: number; roll?: number }
export interface Room { width: number; height: number; depth: number }
type Axis = keyof Vec3
const axes = ['x', 'y', 'z'] as const
const epsilon = 1e-8

export function roomBounds(room: Room) {
  return {
    min: { x: -room.width / 2, y: 0, z: -room.depth / 2 },
    max: { x: room.width / 2, y: room.height, z: room.depth / 2 },
  }
}

/** Keep a source or head inside the six surfaces even as the room changes. */
export function contain(point: Vec3, room: Room, margin = 0.12): Vec3 {
  const { min, max } = roomBounds(room)
  return {
    x: clamp(point.x, min.x + margin, max.x - margin),
    y: clamp(point.y, min.y + margin, max.y - margin),
    z: clamp(point.z, min.z + margin, max.z - margin),
  }
}

const wallNames = ['Left', 'Right', 'Floor', 'Ceiling', 'Front', 'Back'] as const
export type Wall = typeof wallNames[number]
interface Plane { wall: Wall; axis: Axis; coordinate: number }

export interface Reflection {
  walls: readonly Wall[]
  hits: readonly Vec3[]
  distance: number
  delay: number
  cutoff: number
  gain: number
  bandGains: Bands
}

export function distanceBetween(a: Vec3, b: Vec3) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

export function airCutoff(distance: number) {
  return clamp(22_000 / (1 + 0.035 * distance), 1_500, 20_000)
}

/** Spherical spreading on pressure, with a one-metre near-field reference. */
export function distanceGain(distance: number) {
  return 1 / Math.max(1, distance)
}

function mirror(point: Vec3, plane: Plane): Vec3 {
  return { ...point, [plane.axis]: 2 * plane.coordinate - point[plane.axis] }
}

function wallHit(start: Vec3, image: Vec3, plane: Plane, bounds: ReturnType<typeof roomBounds>) {
  const delta = image[plane.axis] - start[plane.axis]
  if (Math.abs(delta) < epsilon) return
  const t = (plane.coordinate - start[plane.axis]) / delta
  if (t < -epsilon || t > 1 + epsilon) return
  const hit = {
    x: start.x + t * (image.x - start.x),
    y: start.y + t * (image.y - start.y),
    z: start.z + t * (image.z - start.z),
    [plane.axis]: plane.coordinate,
  }
  if (axes.some(axis => hit[axis] < bounds.min[axis] - epsilon || hit[axis] > bounds.max[axis] + epsilon)) return
  return hit
}

export function traceReflections(source: Vec3, listener: Vec3, room: Room, material: SurfaceMaterial, order: 1 | 2 | 3 = 1): Reflection[] {
  const bounds = roomBounds(room)
  const planes = axes.flatMap((axis, i): Plane[] => [
    { wall: wallNames[2 * i], axis, coordinate: bounds.min[axis] },
    { wall: wallNames[2 * i + 1], axis, coordinate: bounds.max[axis] },
  ])
  const reflections: Reflection[] = []

  function add(walls: Wall[], hits: Vec3[], distance: number) {
    const spreading = distanceGain(distance)
    const bandGain = (absorption: number) => spreading * Math.sqrt((1 - absorption) * (1 - material.scattering)) ** walls.length
    const bandGains: Bands = [bandGain(material.absorption[0]), bandGain(material.absorption[1]), bandGain(material.absorption[2])]
    reflections.push({
      walls, hits, distance, delay: distance / SPEED_OF_SOUND,
      cutoff: airCutoff(distance),
      gain: Math.sqrt(0.2 * bandGains[0] ** 2 + 0.6 * bandGains[1] ** 2 + 0.2 * bandGains[2] ** 2),
      bandGains,
    })
  }

  for (const first of planes) {
    const image = mirror(source, first)
    const hit = wallHit(listener, image, first, bounds)
    if (hit) add([first.wall], [hit], distanceBetween(listener, image))
  }
  if (order >= 2) {
    for (const first of planes) {
      const firstImage = mirror(source, first)
      for (const second of planes) {
        if (first === second) continue
        const secondImage = mirror(firstImage, second)
        const lastHit = wallHit(listener, secondImage, second, bounds)
        if (lastHit) {
          const firstHit = wallHit(lastHit, firstImage, first, bounds)
          if (firstHit && distanceBetween(firstHit, lastHit) >= epsilon) {
            add([first.wall, second.wall], [firstHit, lastHit], distanceBetween(listener, secondImage))
          }
        }
        if (order !== 3) continue
        for (const third of planes) {
          if (second === third) continue
          const thirdImage = mirror(secondImage, third)
          const end = wallHit(listener, thirdImage, third, bounds)
          if (!end) continue
          const middle = wallHit(end, secondImage, second, bounds)
          if (!middle || distanceBetween(middle, end) < epsilon) continue
          const start = wallHit(middle, firstImage, first, bounds)
          if (!start || distanceBetween(start, middle) < epsilon) continue
          add([first.wall, second.wall, third.wall], [start, middle, end], distanceBetween(listener, thirdImage))
        }
      }
    }
  }
  return reflections
}

export function dopplerRatio(source: Vec3, listener: Vec3, sourceVelocity: Vec3, listenerVelocity: Vec3): number {
  const distance = distanceBetween(source, listener)
  if (distance < epsilon) return 1
  const x = (listener.x - source.x) / distance
  const y = (listener.y - source.y) / distance
  const z = (listener.z - source.z) / distance
  const radial = (v: Vec3) => clamp(v.x * x + v.y * y + v.z * z, -0.9 * SPEED_OF_SOUND, 0.9 * SPEED_OF_SOUND)
  return clamp((SPEED_OF_SOUND - radial(listenerVelocity)) / (SPEED_OF_SOUND - radial(sourceVelocity)), 0.5, 2)
}

export function headRelative(point: Vec3, listener: Listener) {
  const x = point.x - listener.x
  const y = point.y - listener.y
  const z = point.z - listener.z
  const cy = Math.cos(listener.yaw)
  const sy = Math.sin(listener.yaw)
  const cp = Math.cos(listener.pitch)
  const sp = Math.sin(listener.pitch)
  const right = cy * x + sy * z
  const forwardHorizontal = sy * x - cy * z
  const forward = cp * forwardHorizontal + sp * y
  const up = cp * y - sp * forwardHorizontal
  const cr = Math.cos(listener.roll ?? 0)
  const sr = Math.sin(listener.roll ?? 0)
  const earAxis = cr * right + sr * up
  const vertical = cr * up - sr * right
  return {
    azimuth: Math.atan2(earAxis, forward),
    elevation: Math.atan2(vertical, Math.hypot(earAxis, forward)),
    distance: Math.hypot(x, y, z),
  }
}

export function binaural(azimuth: number, elevation: number) {
  const lateral = clamp(Math.sin(azimuth) * Math.cos(elevation), -1, 1)
  const theta = Math.asin(lateral)
  const itd = clamp(HEAD_RADIUS / SPEED_OF_SOUND * (theta + Math.sin(theta)), -0.00075, 0.00075)
  return {
    itd,
    leftShelfDb: -14 * Math.max(0, lateral),
    rightShelfDb: -14 * Math.max(0, -lateral),
    shelfHz: 1_500,
    notchHz: 7_200 + 2_800 * Math.sin(elevation),
    notchDb: -7 - 4 * Math.abs(Math.sin(elevation)),
    notchQ: 3.5,
    peakHz: 3_100 + 450 * Math.sin(elevation),
    peakDb: 2.5,
    peakQ: 1.1,
  }
}
