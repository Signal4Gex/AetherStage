export type Bands = readonly [low: number, mid: number, high: number]

export interface SurfaceMaterial {
  name: string
  /** Representative energy absorption at 125 Hz, 1 kHz and 8 kHz. */
  absorption: Bands
  /** Fraction of surviving energy scattered outside the specular path. */
  scattering: number
  color: number
  opacity: number
}

export const materials = {
  foam: { name: 'Anechoic Foam', absorption: [0.32, 0.88, 0.97], scattering: 0.36, color: 0x526283, opacity: 0.11 },
  wood: { name: 'Studio Wood', absorption: [0.27, 0.13, 0.17], scattering: 0.21, color: 0x6177a3, opacity: 0.085 },
  concrete: { name: 'Concrete Bunker', absorption: [0.01, 0.02, 0.05], scattering: 0.07, color: 0x80899c, opacity: 0.13 },
  stone: { name: 'Cathedral Stone', absorption: [0.02, 0.04, 0.07], scattering: 0.33, color: 0x967ee0, opacity: 0.1 },
  glass: { name: 'Glass Atrium', absorption: [0.18, 0.04, 0.02], scattering: 0.04, color: 0x53bbc6, opacity: 0.06 },
} as const satisfies Record<string, SurfaceMaterial>

export type MaterialId = keyof typeof materials
