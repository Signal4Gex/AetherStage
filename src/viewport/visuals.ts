import {
  AdditiveBlending, BackSide, BoxGeometry, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, EdgesGeometry,
  Group, InstancedBufferAttribute, InstancedBufferGeometry, LineBasicMaterial, LineSegments, Mesh,
  MeshBasicMaterial, PlaneGeometry, Points, ShaderMaterial,
} from 'three'
import { clamp, type Room, type Vec3 } from '../acoustics/raytracer'
import type { SurfaceMaterial } from '../acoustics/materials'
import { MAX_EMITTERS } from '../studio/project'

function gridLine(attribute: BufferAttribute, index: number, x: number, z: number, endX: number, endZ: number) {
  attribute.setXYZ(index, x, 0.004, z)
  attribute.setXYZ(index + 1, endX, 0.004, endZ)
}

export class Architecture extends Group {
  private readonly solid = new BoxGeometry(1, 1, 1)
  private readonly sides = new Mesh(this.solid, new MeshBasicMaterial({ transparent: true, depthWrite: false }))
  private readonly perimeter = new LineSegments(new EdgesGeometry(this.solid), new LineBasicMaterial({
    color: 0xa89a80, transparent: true, opacity: 0.13,
  }))
  private readonly floor = new Mesh(new PlaneGeometry(1, 1), new ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { finish: { value: new Color() } },
    vertexShader: `
      varying vec2 floorUv;
      void main() {
        floorUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 finish;
      varying vec2 floorUv;
      void main() {
        vec2 p = floorUv * 2.0 - 1.0;
        float edge = max(abs(p.x), abs(p.y));
        float rail = 1.0 - smoothstep(0.0, max(fwidth(edge), 0.002), abs(edge - 0.97));
        float wash = exp(-2.2 * dot(p - vec2(-0.25, 0.2), p - vec2(-0.25, 0.2)));
        float halo = exp(-4.0 * dot(p, p));
        float radius = length(p);
        float contour = 1.0 - smoothstep(0.002, 0.002 + fwidth(radius), abs(fract(radius * 4.0 + 0.5) - 0.5));
        float fade = 1.0 - smoothstep(0.70, 1.02, edge);
        vec3 light = finish * (0.6 + wash) + vec3(0.12, 0.24, 0.21) * contour;
        gl_FragColor = vec4(light, fade * (0.32 + halo * 0.42 + contour * 0.17) + rail * 0.08);
        #include <colorspace_fragment>
      }`,
  }))
  private readonly grid = new LineSegments(new BufferGeometry(), new ShaderMaterial({
    vertexShader: `
      attribute float major;
      varying float vMajor;
      varying float vDepth;
      void main() {
        vec4 eye = modelViewMatrix * vec4(position, 1.0);
        vMajor = major;
        vDepth = -eye.z;
        gl_Position = projectionMatrix * eye;
      }`,
    fragmentShader: `
      varying float vMajor;
      varying float vDepth;
      void main() {
        float fade = 1.0 - smoothstep(17.0, 56.0, vDepth);
        gl_FragColor = vec4(mix(vec3(0.20, 0.31, 0.43), vec3(0.31, 0.66, 0.69), vMajor),
          (0.27 + vMajor * 0.53) * (0.27 + 0.73 * fade));
      }`,
    transparent: true, depthWrite: false,
  }))
  private readonly brackets = new LineSegments(new BufferGeometry(), new LineBasicMaterial({
    color: 0x87a8bd, transparent: true, opacity: 0.74, depthWrite: false,
  }))
  private readonly bracketPositions = new BufferAttribute(new Float32Array(8 * 3 * 6), 3).setUsage(DynamicDrawUsage)
  private readonly gridMajor = new BufferAttribute(new Float32Array(512 * 2), 1).setUsage(DynamicDrawUsage)
  private readonly marks = new LineSegments(new BufferGeometry(), new LineBasicMaterial({
    color: 0x5798a4, transparent: true, opacity: 0.45,
  }))
  private readonly gridPositions = new BufferAttribute(new Float32Array(512 * 6), 3).setUsage(DynamicDrawUsage)
  private readonly markPositions = new BufferAttribute(new Float32Array(150 * 6), 3).setUsage(DynamicDrawUsage)

  constructor() {
    super()
    this.sides.material.side = BackSide
    this.floor.rotation.x = -Math.PI / 2
    this.floor.position.y = -0.018
    this.brackets.geometry.setAttribute('position', this.bracketPositions)
    this.brackets.frustumCulled = false
    this.grid.geometry.setAttribute('major', this.gridMajor)
    this.grid.geometry.setAttribute('position', this.gridPositions)
    this.marks.geometry.setAttribute('position', this.markPositions)
    this.grid.frustumCulled = this.marks.frustumCulled = false
    this.add(this.floor, this.grid, this.marks, this.sides, this.perimeter, this.brackets)
  }

  showWalls(visible: boolean) {
    this.sides.visible = this.perimeter.visible = this.brackets.visible = visible
    this.grid.visible = this.marks.visible = visible
  }

  setRoom(room: Room, material: SurfaceMaterial) {
    const { width, height, depth } = room
    this.sides.scale.set(width, height, depth)
    this.perimeter.scale.copy(this.sides.scale)
    this.perimeter.position.y = this.sides.position.y = height / 2
    this.sides.material.color.setHex(material.color)
    this.sides.material.opacity = material.opacity * 0.16
    this.floor.scale.set(width, depth, 1)
    this.floor.material.uniforms.finish.value.setHex(0x1d2b30).lerp(this.sides.material.color, 0.08)
    const w = width / 2
    const d = depth / 2
    let corner = 0
    const bracket = Math.min(w, d, height) * 0.085
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * w
      const y = sy < 0 ? 0.01 : height
      const z = sz * d
      for (let axis = 0; axis < 3; axis++) {
        this.bracketPositions.setXYZ(corner++, x, y, z)
        this.bracketPositions.setXYZ(corner++, x - (axis === 0 ? sx * bracket : 0),
          y - (axis === 1 ? sy * bracket : 0), z - (axis === 2 ? sz * bracket : 0))
      }
    }
    this.bracketPositions.needsUpdate = true
    let g = 0
    let m = 0
    for (let x = Math.ceil(-w); x <= w; x++) {
      gridLine(this.gridPositions, g, x, -d, x, d)
      this.gridMajor.setX(g, x === 0 ? 0.75 : x % 5 === 0 ? 0.38 : 0)
      this.gridMajor.setX(g + 1, this.gridMajor.getX(g))
      gridLine(this.markPositions, m, x, d, x, d - (x % 2 === 0 ? 0.18 : 0.08))
      g += 2
      m += 2
    }
    for (let z = Math.ceil(-d); z <= d; z++) {
      gridLine(this.gridPositions, g, -w, z, w, z)
      this.gridMajor.setX(g, z === 0 ? 0.75 : z % 5 === 0 ? 0.38 : 0)
      this.gridMajor.setX(g + 1, this.gridMajor.getX(g))
      gridLine(this.markPositions, m, -w, z, -w + (z % 2 === 0 ? 0.18 : 0.08), z)
      g += 2
      m += 2
    }
    gridLine(this.gridPositions, g, -0.65, 0, 0.65, 0)
    gridLine(this.gridPositions, g + 2, 0, -0.65, 0, 0.65)
    for (let i = g; i < g + 4; i++) this.gridMajor.setX(i, 1)
    g += 4
    this.gridMajor.needsUpdate = true
    this.grid.geometry.setDrawRange(0, g)
    this.marks.geometry.setDrawRange(0, m)
    this.gridPositions.needsUpdate = this.markPositions.needsUpdate = true
  }
}

export class ReflectionLines {
  private readonly capacity = MAX_EMITTERS * (6 * 3 + 30 * 4)
  private readonly start = this.attribute(3)
  private readonly end = this.attribute(3)
  private readonly tint = this.attribute(4)
  private readonly geometry = new InstancedBufferGeometry()
  private readonly amber = new Color('#ff9e31')
  private readonly dim = new Color('#7d617b')
  private readonly color = new Color()
  private readonly material = new ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      attribute vec3 segmentStart;
      attribute vec3 segmentEnd;
      attribute vec4 tint;
      varying vec4 vTint;
      varying float vTravel;
      void main() {
        vTint = tint;
        vTravel = position.x * length(segmentEnd - segmentStart);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(mix(segmentStart, segmentEnd, position.x), 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec4 vTint;
      varying float vTravel;
      void main() {
        float signal = smoothstep(0.42, 0.95, sin(vTravel * 4.7 - uTime * 6.0));
        gl_FragColor = vec4(vTint.rgb, vTint.a * (0.35 + 0.65 * signal));
        #include <colorspace_fragment>
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending,
  })
  readonly mesh = new LineSegments(this.geometry, this.material)
  private count = 0

  constructor() {
    this.geometry.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0]), 3))
    this.geometry.setAttribute('segmentStart', this.start)
    this.geometry.setAttribute('segmentEnd', this.end)
    this.geometry.setAttribute('tint', this.tint)
    this.geometry.instanceCount = 0
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 2
  }

  private attribute(size: number) {
    return new InstancedBufferAttribute(new Float32Array(this.capacity * size), size).setUsage(DynamicDrawUsage)
  }

  segment(a: Vec3, b: Vec3, gain: number, secondOrder: boolean, highRatio: number) {
    if (this.count >= this.capacity) return
    const i = this.count++
    const weight = clamp(2.7 * gain, 0.04, 1)
    this.start.setXYZ(i, a.x, a.y, a.z)
    this.end.setXYZ(i, b.x, b.y, b.z)
    this.color.copy(this.dim).lerp(this.amber, clamp(0.25 + highRatio * 0.6, 0, 1))
    this.tint.setXYZW(i, this.color.r, this.color.g, this.color.b, (0.09 + 0.71 * weight) * (secondOrder ? 0.52 : 1))
  }

  commit() {
    this.geometry.instanceCount = this.count
    for (const attribute of [this.start, this.end, this.tint]) {
      attribute.clearUpdateRanges()
      if (this.count) {
        attribute.addUpdateRange(0, this.count * attribute.itemSize)
        attribute.needsUpdate = true
      }
    }
    this.count = 0
  }

  animate(time: number) { this.material.uniforms.uTime.value = time }
}

/** First-order impacts share a single preallocated additive point draw. */
export class WallHits {
  private readonly capacity = MAX_EMITTERS * 6
  private readonly position = new BufferAttribute(new Float32Array(this.capacity * 3), 3).setUsage(DynamicDrawUsage)
  private readonly power = new BufferAttribute(new Float32Array(this.capacity), 1).setUsage(DynamicDrawUsage)
  private readonly geometry = new BufferGeometry()
  private readonly material = new ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPixel: { value: 1 } },
    vertexShader: `
      uniform float uTime;
      uniform float uPixel;
      attribute float power;
      varying float vPower;
      void main() {
        vPower = power * (0.72 + 0.28 * sin(uTime * 5.0 + position.x * 2.2 + position.z));
        gl_PointSize = (9.0 + 13.0 * power) * uPixel;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying float vPower;
      void main() {
        float r = distance(gl_PointCoord, vec2(0.5)) * 2.0;
        float halo = (1.0 - smoothstep(0.0, 1.0, r));
        float rim = 1.0 - smoothstep(0.05, 0.14, abs(r - 0.55));
        gl_FragColor = vec4(vec3(1.0, 0.50, 0.14), vPower * (0.7 * halo * halo + 0.2 * rim));
      }`,
    transparent: true, depthWrite: false, depthTest: false, blending: AdditiveBlending,
  })
  readonly mesh = new Points(this.geometry, this.material)
  private count = 0

  constructor() {
    this.geometry.setAttribute('position', this.position)
    this.geometry.setAttribute('power', this.power)
    this.geometry.setDrawRange(0, 0)
    this.mesh.renderOrder = 3
    this.mesh.frustumCulled = false
  }

  hit(point: Vec3, gain: number) {
    if (this.count >= this.capacity) return
    this.position.setXYZ(this.count, point.x, point.y, point.z)
    this.power.setX(this.count++, clamp(gain * 4.2, 0, 1))
  }

  commit() {
    this.geometry.setDrawRange(0, this.count)
    this.position.needsUpdate = this.power.needsUpdate = this.count > 0
    this.count = 0
  }

  animate(time: number, dpr: number) {
    this.material.uniforms.uTime.value = time
    this.material.uniforms.uPixel.value = dpr
  }
}

export function glowMaterial(color: string) {
  return new ShaderMaterial({
    uniforms: { uColor: { value: new Color(color) } },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(vView);
        vec3 light = normalize(vec3(-0.45, 0.75, 0.65));
        float rim = pow(1.0 - abs(dot(n, v)), 2.7);
        float diffuse = max(dot(n, light), 0.0);
        float glint = pow(max(dot(n, normalize(light + v)), 0.0), 28.0);
        vec3 enamel = uColor * (0.17 + diffuse * 0.92 + rim * 1.25);
        gl_FragColor = vec4(enamel + vec3(0.8, 0.91, 1.0) * glint, 1.0);
        #include <colorspace_fragment>
      }
    `,
  })
}

export function waveMaterial() {
  return new ShaderMaterial({
    uniforms: { uColor: { value: new Color() }, uPulse: { value: 0 }, uPhase: { value: 0 } },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uPulse;
      uniform float uPhase;
      varying vec2 vUv;
      void main() {
        float r = length(vUv - 0.5) * 2.0;
        float wave = 0.20 + 0.70 * uPhase;
        float ring = 1.0 - smoothstep(0.013, 0.046, abs(r - wave));
        float echo = 1.0 - smoothstep(0.009, 0.027, abs(r - wave * 0.72));
        float halo = pow(max(0.0, 1.0 - r), 3.0);
        float pressure = uPulse * (1.0 - uPhase) * (ring + 0.45 * echo);
        gl_FragColor = vec4(uColor, pressure * 0.80 + halo * (0.16 + 0.55 * uPulse));
        #include <colorspace_fragment>
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending,
  })
}

export function facingCone() {
  return new ShaderMaterial({
    uniforms: { uColor: { value: new Color('#00f5d4') } },
    vertexShader: `
      varying float vExtent;
      void main() {
        vExtent = position.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      varying float vExtent;
      void main() {
        gl_FragColor = vec4(uColor, smoothstep(-0.78, 0.7, vExtent) * 0.15);
        #include <colorspace_fragment>
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending,
  })
}

