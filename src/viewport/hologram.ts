/**
 * Holographic look for the 3D room: grid-etched glass walls with a scan sweep, a radar floor centred on the
 * listener, fading motion trails and floor beams under each source. Every buffer is preallocated and updated in
 * place; the only per-frame work is writing uniforms and trail vertices.
 */
import {
  AdditiveBlending, BackSide, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, LineSegments, ShaderMaterial,
  Vector2, Vector3,
} from 'three'
import { MAX_EMITTERS } from '../studio/project'

/** Box walls drawn from inside: faint glass, a metre grid, glowing edges and a scan band that climbs the walls. */
export function hologramWalls() {
  return new ShaderMaterial({
    uniforms: {
      uColor: { value: new Color('#5ce7eb') }, uTint: { value: new Color() }, uSize: { value: new Vector3(1, 1, 1) },
      uTime: { value: 0 }, uLevel: { value: 0 }, uOpacity: { value: 0.2 },
    },
    vertexShader: `
      varying vec3 vLocal;
      varying vec3 vAxis;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vLocal = position;
        vAxis = abs(normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform vec3 uTint;
      uniform vec3 uSize;
      uniform float uTime;
      uniform float uLevel;
      uniform float uOpacity;
      varying vec3 vLocal;
      varying vec3 vAxis;
      varying vec3 vNormal;
      varying vec3 vView;
      float line(float coordinate, float width) {
        float f = abs(fract(coordinate - 0.5) - 0.5) / fwidth(coordinate);
        return 1.0 - clamp(f / width, 0.0, 1.0);
      }
      void main() {
        vec3 metres = (vLocal + 0.5) * uSize;
        vec3 edge = 0.5 - abs(vLocal);
        vec3 axis = vAxis;
        // Distance to the nearest edge of this face, in metres, ignoring the face's own normal axis.
        vec3 edgeMetres = edge * uSize + axis * 1e3;
        float nearest = min(edgeMetres.x, min(edgeMetres.y, edgeMetres.z));
        float rim = exp(-nearest * 5.5);
        vec2 face = axis.x > 0.5 ? metres.zy : axis.y > 0.5 ? metres.xz : metres.xy;
        float grid = max(line(face.x, 0.9), line(face.y, 0.9));
        float fine = max(line(face.x * 4.0, 0.6), line(face.y * 4.0, 0.6)) * 0.25;
        float sweep = fract(uTime * 0.11);
        float band = exp(-pow((metres.y / uSize.y - sweep) * 9.0, 2.0)) * (axis.y > 0.5 ? 0.0 : 1.0);
        float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.0);
        vec3 color = mix(uTint, uColor, 0.62);
        float alpha = uOpacity * (0.18 + 0.5 * fresnel)
          + (grid * 0.075 + fine * 0.03) * (0.6 + 0.4 * uLevel)
          + band * (0.05 + 0.12 * uLevel) * (0.3 + grid)
          + rim * (0.16 + 0.2 * uLevel);
        gl_FragColor = vec4(color * (0.75 + rim * 0.6 + band * 0.4), clamp(alpha, 0.0, 0.7));
        #include <colorspace_fragment>
      }`,
    side: BackSide, transparent: true, depthWrite: false, blending: AdditiveBlending,
  })
}

/** Radar floor: range rings around the listener, a rotating sweep and a soft level-driven glow. */
export function radarFloor() {
  return new ShaderMaterial({
    uniforms: {
      uCenter: { value: new Vector2() }, uSize: { value: new Vector2(1, 1) }, uTime: { value: 0 }, uLevel: { value: 0 },
      uBase: { value: new Color('#0a1322') }, uColor: { value: new Color('#38c6d0') },
    },
    vertexShader: `
      varying vec2 vMetres;
      uniform vec2 uSize;
      void main() {
        vMetres = (uv - 0.5) * uSize * vec2(1.0, -1.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec2 uCenter;
      uniform vec2 uSize;
      uniform float uTime;
      uniform float uLevel;
      uniform vec3 uBase;
      uniform vec3 uColor;
      varying vec2 vMetres;
      void main() {
        vec2 offset = vMetres - uCenter;
        float r = length(offset);
        float rings = 1.0 - clamp(abs(fract(r - 0.5) - 0.5) / fwidth(r) / 1.1, 0.0, 1.0);
        float angle = atan(offset.y, offset.x);
        float sweep = fract((angle / 6.2831853) + uTime * 0.16);
        float wedge = pow(sweep, 14.0) * exp(-r * 0.09);
        float pulse = exp(-pow(r - fract(uTime * 0.45) * 9.0, 2.0) * 2.0) * uLevel;
        float glow = exp(-r * 0.32);
        vec2 edge = uSize * 0.5 - abs(vMetres);
        float border = exp(-min(edge.x, edge.y) * 4.0);
        vec3 color = uBase + uColor * (rings * 0.09 * (0.4 + glow) + wedge * 0.22 + pulse * 0.16 + glow * (0.03 + 0.05 * uLevel) + border * 0.18);
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
  })
}

const TRAIL = 40

/**
 * Comet trails behind every source: one LineSegments draw for all emitters. Each slot keeps a ring of recent
 * positions; every frame the segments are rewritten oldest-to-newest with alpha that fades towards the tail.
 */
export class Trails {
  private readonly history = new Float32Array(MAX_EMITTERS * TRAIL * 3)
  private readonly heads = new Int32Array(MAX_EMITTERS)
  private readonly filled = new Int32Array(MAX_EMITTERS)
  private readonly colors = Array.from({ length: MAX_EMITTERS }, () => new Color())
  private readonly position = new BufferAttribute(new Float32Array(MAX_EMITTERS * (TRAIL - 1) * 2 * 3), 3).setUsage(DynamicDrawUsage)
  private readonly tint = new BufferAttribute(new Float32Array(MAX_EMITTERS * (TRAIL - 1) * 2 * 4), 4).setUsage(DynamicDrawUsage)
  private readonly geometry = new BufferGeometry()
  readonly mesh = new LineSegments(this.geometry, new ShaderMaterial({
    vertexShader: `
      attribute vec4 tint;
      varying vec4 vTint;
      void main() {
        vTint = tint;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying vec4 vTint;
      void main() {
        gl_FragColor = vTint;
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, blending: AdditiveBlending,
  }))
  private count = 0
  private sampleClock = 0

  constructor() {
    this.geometry.setAttribute('position', this.position)
    this.geometry.setAttribute('tint', this.tint)
    this.geometry.setDrawRange(0, 0)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 1
  }

  /** Starts a frame; returns whether this frame records a new trail sample (about 30 per second). */
  begin(dt: number) {
    this.count = 0
    this.sampleClock += dt
    if (this.sampleClock < 1 / 30) return false
    this.sampleClock = 0
    return true
  }

  reset(slot: number) { this.filled[slot] = 0 }

  setColor(slot: number, color: string) { this.colors[slot].set(color) }

  /** Records the source position (when sampling) and writes its trail segments. */
  trace(slot: number, point: Vector3, sample: boolean, level: number) {
    const base = slot * TRAIL * 3
    const last = base + this.heads[slot] * 3
    // A seek or loop wrap teleports the source; start a fresh trail instead of drawing a streak across the room.
    if (this.filled[slot] && Math.hypot(point.x - this.history[last], point.y - this.history[last + 1], point.z - this.history[last + 2]) > 1.5) {
      this.filled[slot] = 0
    }
    if (sample || this.filled[slot] === 0) {
      const head = this.heads[slot] = (this.heads[slot] + 1) % TRAIL
      this.history[base + head * 3] = point.x
      this.history[base + head * 3 + 1] = point.y
      this.history[base + head * 3 + 2] = point.z
      this.filled[slot] = Math.min(TRAIL, this.filled[slot] + 1)
    }
    const tint = this.colors[slot]
    const filled = this.filled[slot]
    const head = this.heads[slot]
    const brightness = 0.55 + 0.45 * level
    for (let age = 0; age < filled - 1; age++) {
      const a = (head - age + TRAIL) % TRAIL
      const b = (head - age - 1 + TRAIL) % TRAIL
      const v = this.count * 2
      // The newest segment starts at the live position so the trail stays attached between samples.
      if (age === 0) this.position.setXYZ(v, point.x, point.y, point.z)
      else this.position.setXYZ(v, this.history[base + a * 3], this.history[base + a * 3 + 1], this.history[base + a * 3 + 2])
      this.position.setXYZ(v + 1, this.history[base + b * 3], this.history[base + b * 3 + 1], this.history[base + b * 3 + 2])
      const near = (1 - age / TRAIL) ** 1.6 * brightness
      const far = (1 - (age + 1) / TRAIL) ** 1.6 * brightness
      this.tint.setXYZW(v, tint.r, tint.g, tint.b, Math.min(1, near * 1.3))
      this.tint.setXYZW(v + 1, tint.r, tint.g, tint.b, Math.min(1, far * 1.3))
      this.count++
    }
  }

  commit() {
    this.geometry.setDrawRange(0, this.count * 2)
    for (const attribute of [this.position, this.tint]) {
      attribute.clearUpdateRanges()
      if (this.count) {
        attribute.addUpdateRange(0, this.count * 2 * attribute.itemSize)
        attribute.needsUpdate = true
      }
    }
  }
}

/** A vertical light beam from the floor to a source; scaled on y to the source height. */
export function beamMaterial(color: string) {
  return new ShaderMaterial({
    uniforms: { uColor: { value: new Color(color) }, uLevel: { value: 0 } },
    vertexShader: `
      varying float vHeight;
      void main() {
        vHeight = position.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uLevel;
      varying float vHeight;
      void main() {
        // position.y runs from -1 (floor) to 0 (source).
        float fade = smoothstep(-1.0, 0.0, vHeight);
        gl_FragColor = vec4(uColor, (0.10 + 0.5 * fade * fade) * (0.5 + 0.5 * uLevel));
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, blending: AdditiveBlending,
  })
}
