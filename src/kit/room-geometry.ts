import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage,
  Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, OctahedronGeometry, PlaneGeometry,
  RingGeometry, ShaderMaterial, SphereGeometry, type InterleavedBufferAttribute,
} from 'three'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { emitterMotion, type Emitter, type Project } from '../studio/project'
import type { Room, Vec3 } from '../acoustics/raytracer'
import { waveMaterial } from '../viewport/visuals'

const pathSteps = 50
export const sharedShapes = {
  orb: new SphereGeometry(1, 20, 14),
  ring: new RingGeometry(.92, 1, 64),
  marker: new OctahedronGeometry(1),
  plane: new PlaneGeometry(1, 1),
}

const vertex = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`

function lightPool(color: string) {
  return new Mesh(sharedShapes.plane, new ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: `
      uniform vec3 tint;
      varying vec2 vUv;
      void main() {
        float r = length(vUv - .5) * 2.;
        float fade = pow(max(1. - r, 0.), 3.2);
        float ring = 1. - smoothstep(.007, .024, abs(r - .44));
        gl_FragColor = vec4(tint, fade * .78 + ring * .18);
        #include <colorspace_fragment>
      }`,
    uniforms: { tint: { value: new Color(color) } },
    transparent: true, depthWrite: false, blending: AdditiveBlending,
  }))
}

function line(points: number, material: LineMaterial, colors?: Float32Array) {
  const geometry = new LineGeometry().setPositions(new Float32Array(points * 3))
  if (colors) geometry.setColors(colors)
  const mesh = new Line2(geometry, material)
  mesh.frustumCulled = false
  const starts = geometry.getAttribute('instanceStart') as InterleavedBufferAttribute
  const ends = geometry.getAttribute('instanceEnd') as InterleavedBufferAttribute
  starts.data.setUsage(DynamicDrawUsage)
  return { mesh, starts, ends }
}

function updateRail(rail: ReturnType<typeof line>, points: readonly (readonly [number, number, number])[]) {
  for (let index = 0; index < points.length - 1; index++) {
    rail.starts.setXYZ(index, ...points[index])
    rail.ends.setXYZ(index, ...points[index + 1])
  }
  rail.starts.data.needsUpdate = true
}

export class RoomGeometry extends Group {
  private readonly edge = new LineMaterial({
    color: new Color('#52c9d7').multiplyScalar(1.45), linewidth: 2.55, transparent: true, opacity: .92, depthWrite: false,
  })
  private readonly foreground = new LineMaterial({
    color: '#36a5b9', linewidth: 1.85, transparent: true, opacity: .58, depthWrite: false,
  })
  private readonly rails = [
    line(5, this.edge), line(4, this.edge), line(2, this.foreground),
    line(2, this.edge), line(2, this.edge), line(2, this.edge), line(2, this.foreground),
  ] as const
  private readonly floor = new Mesh(sharedShapes.plane, new ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: `
      uniform vec2 size;
      varying vec2 vUv;
      void main() {
        vec2 pos = (vUv - .5) * size;
        vec2 spacing = abs(fract(pos + .5) - .5) / max(fwidth(pos), vec2(.001));
        float rule = 1. - min(min(spacing.x, spacing.y), 1.);
        vec2 halfStep = abs(fract(pos * 2. + .5) - .5) / max(fwidth(pos * 2.), vec2(.001));
        float fine = 1. - min(min(halfStep.x, halfStep.y), 1.);
        float axis = 1. - smoothstep(.012, .044, min(abs(pos.x), abs(pos.y)));
        float fade = 1. - .46 * length(vUv - vec2(.5));
        vec3 base = mix(vec3(.004, .022, .034), vec3(.007, .042, .065), fade);
        gl_FragColor = vec4(base + fade * (rule * vec3(.010, .063, .080) + fine * .008 + axis * vec3(.014, .12, .14)), 1.);
        #include <colorspace_fragment>
      }`,
    uniforms: { size: { value: { x: 14, y: 12 } } },
    side: DoubleSide,
  }))
  private readonly wallMaterial = new MeshBasicMaterial({ color: '#183645', transparent: true, opacity: .25, side: DoubleSide, depthWrite: false })
  private readonly back = new Mesh(sharedShapes.plane, this.wallMaterial)
  private readonly side = new Mesh(sharedShapes.plane, this.wallMaterial)
  private readonly ticks = new BufferAttribute(new Float32Array(3 * 2 * 400), 3).setUsage(DynamicDrawUsage)
  private readonly grid = new LineSegments(new BufferGeometry().setAttribute('position', this.ticks),
    new LineBasicMaterial({ color: '#418899', transparent: true, opacity: .29, depthWrite: false }))

  constructor() {
    super()
    this.floor.rotation.x = -Math.PI / 2
    this.side.rotation.y = -Math.PI / 2
    this.grid.frustumCulled = false
    this.add(this.floor, this.back, this.side, this.grid)
    for (const rail of this.rails) this.add(rail.mesh)
  }

  setRoom(room: Room, tint: number) {
    const { width, height, depth } = room
    const w = width / 2
    const d = depth / 2
    const a = [-w, 0, -d] as const
    const b = [-w, 0, d] as const
    const c = [w, 0, d] as const
    const e = [w, 0, -d] as const
    const at = [-w, height, -d] as const
    const bt = [-w, height, d] as const
    const ct = [w, height, d] as const
    const et = [w, height, -d] as const
    updateRail(this.rails[0], [a, b, c, e, a])
    updateRail(this.rails[1], [ct, et, at, bt])
    updateRail(this.rails[2], [bt, ct])
    updateRail(this.rails[3], [a, at])
    updateRail(this.rails[4], [b, bt])
    updateRail(this.rails[5], [e, et])
    updateRail(this.rails[6], [c, ct])
    this.floor.scale.set(width, depth, 1)
    this.floor.material.uniforms.size.value.x = width
    this.floor.material.uniforms.size.value.y = depth
    this.back.scale.set(width, height, 1)
    this.back.position.set(0, height / 2, -d)
    this.side.scale.set(depth, height, 1)
    this.side.position.set(-w, height / 2, 0)
    this.wallMaterial.color.setHex(tint).multiplyScalar(.24)
    let n = 0
    for (let x = Math.ceil(-w); x <= w; x++) {
      this.ticks.setXYZ(n++, x, 0, -d)
      this.ticks.setXYZ(n++, x, height, -d)
      this.ticks.setXYZ(n++, x, .014, d)
      this.ticks.setXYZ(n++, x, .014, d - (x % 2 ? .10 : .26))
    }
    for (let z = Math.ceil(-d); z <= d; z++) {
      this.ticks.setXYZ(n++, -w, 0, z)
      this.ticks.setXYZ(n++, -w, height, z)
      this.ticks.setXYZ(n++, w, .014, z)
      this.ticks.setXYZ(n++, w - (z % 2 ? .10 : .26), .014, z)
    }
    for (let y = 1; y < height; y++) {
      this.ticks.setXYZ(n++, -w, y, d)
      this.ticks.setXYZ(n++, -w, y, -d)
      this.ticks.setXYZ(n++, -w, y, -d)
      this.ticks.setXYZ(n++, w, y, -d)
    }
    this.grid.geometry.setDrawRange(0, n)
    this.ticks.needsUpdate = true
  }
}

class MotionPath {
  readonly rail: ReturnType<typeof line>
  private readonly distanceStart: InterleavedBufferAttribute
  private readonly distanceEnd: InterleavedBufferAttribute

  constructor(color: string, private readonly future: boolean) {
    const material = new LineMaterial({
      color: future ? color : '#ffffff', linewidth: future ? 2 : 2.8, vertexColors: !future,
      dashed: future, dashSize: .26, gapSize: .17, transparent: true, opacity: future ? .48 : .82,
      depthWrite: false, blending: AdditiveBlending,
    })
    const colors = new Float32Array((pathSteps + 1) * 3)
    const tint = new Color(color)
    for (let index = 0; index <= pathSteps; index++) {
      const strength = .05 + .95 * (index / pathSteps) ** 1.55
      colors.set([tint.r * strength, tint.g * strength, tint.b * strength], index * 3)
    }
    this.rail = line(pathSteps + 1, material, future ? undefined : colors)
    this.rail.mesh.computeLineDistances()
    this.distanceStart = this.rail.mesh.geometry.getAttribute('instanceDistanceStart') as InterleavedBufferAttribute
    this.distanceEnd = this.rail.mesh.geometry.getAttribute('instanceDistanceEnd') as InterleavedBufferAttribute
    this.distanceStart.data.setUsage(DynamicDrawUsage)
  }

  update(emitter: Emitter, project: Project, beat: number) {
    this.rail.mesh.visible = emitter.path !== 'static'
    if (!this.rail.mesh.visible) return
    const duration = 8 / emitter.speed * (this.future ? .79 : .21)
    const start = this.future ? beat : beat - duration
    let position = emitterMotion(emitter, project, start).position
    let distance = 0
    for (let i = 0; i < pathSteps; i++) {
      const next = emitterMotion(emitter, project, start + duration * (i + 1) / pathSteps).position
      this.rail.starts.setXYZ(i, position.x, position.y, position.z)
      this.rail.ends.setXYZ(i, next.x, next.y, next.z)
      this.distanceStart.setX(i, distance)
      distance += Math.hypot(next.x - position.x, next.y - position.y, next.z - position.z)
      this.distanceEnd.setX(i, distance)
      position = next
    }
    this.rail.starts.data.needsUpdate = this.distanceStart.data.needsUpdate = true
  }
}

export class SourceGeometry extends Group {
  readonly body = new Group()
  private readonly core: Mesh
  private readonly floor: Mesh
  private readonly wave: Mesh<PlaneGeometry, ReturnType<typeof waveMaterial>>
  private readonly ring: Mesh
  private readonly stem = new BufferAttribute(new Float32Array(6), 3).setUsage(DynamicDrawUsage)
  private readonly drop: LineSegments
  private readonly future: MotionPath
  private readonly past: MotionPath
  private readonly pulseMaterial: MeshBasicMaterial
  private pulseTime = -Infinity

  constructor(color: string) {
    super()
    const tint = new Color(color)
    const hot = new MeshBasicMaterial({ color: tint.clone().lerp(new Color('#ffffff'), .75).multiplyScalar(3.2) })
    this.core = new Mesh(sharedShapes.orb, hot)
    const diamond = new Mesh(sharedShapes.marker, new MeshBasicMaterial({
      color: tint, transparent: true, opacity: .82, wireframe: true, depthWrite: false,
    }))
    diamond.scale.setScalar(.36)
    diamond.rotation.z = Math.PI / 4
    this.pulseMaterial = new MeshBasicMaterial({
      color: tint.clone().multiplyScalar(1.48), transparent: true, opacity: .82, side: DoubleSide, depthWrite: false, blending: AdditiveBlending,
    })
    this.ring = new Mesh(sharedShapes.ring, this.pulseMaterial)
    this.ring.rotation.x = -Math.PI / 2
    this.ring.scale.setScalar(.49)
    this.wave = new Mesh(sharedShapes.plane, waveMaterial())
    this.wave.material.uniforms.uColor.value.set(color)
    this.wave.rotation.x = -Math.PI / 2
    this.wave.scale.setScalar(7.7)
    this.floor = lightPool(color)
    this.floor.rotation.x = -Math.PI / 2
    this.floor.scale.setScalar(5.1)
    this.drop = new LineSegments(new BufferGeometry().setAttribute('position', this.stem),
      new LineBasicMaterial({ color: tint, transparent: true, opacity: .52 }))
    this.drop.frustumCulled = false
    this.future = new MotionPath(color, true)
    this.past = new MotionPath(color, false)
    this.body.add(this.wave, this.ring, this.core, diamond)
    this.add(this.floor, this.drop, this.future.rail.mesh, this.past.rail.mesh, this.body)
  }

  updatePaths(emitter: Emitter, project: Project, beat: number) {
    this.future.update(emitter, project, beat)
    this.past.update(emitter, project, beat)
  }

  pulse(time: number) {
    this.pulseTime = time
  }

  render(before: Vec3, after: Vec3, blend: number, time: number, level: number, selected: boolean) {
    const x = before.x + (after.x - before.x) * blend
    const y = before.y + (after.y - before.y) * blend
    const z = before.z + (after.z - before.z) * blend
    this.body.position.set(x, y, z)
    this.floor.position.set(x, .021, z)
    this.stem.setXYZ(0, x, y, z)
    this.stem.setXYZ(1, x, .024, z)
    this.stem.needsUpdate = true
    this.core.scale.setScalar((selected ? .17 : .145) + .06 * level)
    this.ring.scale.setScalar((selected ? .55 : .43) + .13 * level)
    this.pulseMaterial.opacity = (selected ? .68 : .46) + level * .16
    const phase = Math.min(1, (time - this.pulseTime) / 1.85)
    this.wave.material.uniforms.uPhase.value = phase
    this.wave.material.uniforms.uPulse.value = phase < 1 ? .76 : 0
  }

  dispose() {
    this.traverse(object => {
      if (object instanceof Mesh || object instanceof LineSegments) {
        if (!(Object.values(sharedShapes) as BufferGeometry[]).includes(object.geometry)) object.geometry.dispose()
        object.material.dispose()
      }
    })
    this.removeFromParent()
  }
}
