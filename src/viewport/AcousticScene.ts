import {
  BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, DynamicDrawUsage, Euler, Fog, Group, HalfFloatType,
  Line, LineBasicMaterial, LineDashedMaterial, Mesh, MeshBasicMaterial, OrthographicCamera, PerspectiveCamera, Plane, Points,
  PlaneGeometry, Raycaster, RingGeometry, Scene, SphereGeometry, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { beamMaterial, Trails } from './hologram'
import { materials } from '../acoustics/materials'
import { clamp, contain, headRelative, HEAD_RADIUS, traceReflections, type Vec3 } from '../acoustics/raytracer'
import { VOICE_METER_OFFSET } from '../audio/parameters'
import { emitterMotion, MAX_EMITTERS, positionEmitter, type Emitter, type Project } from '../studio/project'
import { Architecture, facingCone, glowMaterial, ReflectionLines, WallHits, waveMaterial } from './visuals'

export type CameraView = 'persp' | 'top' | 'side' | 'front' | 'ears'

interface EmitterVisual {
  emitter: Emitter
  body: Group
  core: Mesh
  wave: Mesh<PlaneGeometry, ReturnType<typeof waveMaterial>>
  rings: Group
  path: Line<BufferGeometry, LineDashedMaterial>
  pathKey: string
  label: HTMLSpanElement
  beam: Mesh<CylinderGeometry, ReturnType<typeof beamMaterial>>
  footprint: Mesh<RingGeometry, MeshBasicMaterial>
  phase: number
}

/** 'high' renders through bloom; 'performance' draws straight to the canvas for weaker GPUs. */
export type VisualQuality = 'high' | 'performance'

type Drag =
  | { kind: 'look'; id: number; x: number; y: number }
  | { kind: 'object'; id: number; x: number; y: number; object: EmitterVisual | 'head'; start: Vector3; offset: Vector3; metersPerPixel: number; vertical: boolean }

interface SceneOptions {
  onSelect: (slot: number) => void
  onChange: () => void
  onError: (message: string) => void
}

const pathSamples = 112
/** Candidate label tops relative to the projected point, in label heights (above, below, further out). */
const labelOffsets = [-1.25, 0.4, -2.35, 1.5, -3.45, 2.6, -4.55, 3.7]
const visualEarOffset = HEAD_RADIUS * 3.3
const movement = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyZ', 'KeyC', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])

export class AcousticScene {
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly orbitCamera = new PerspectiveCamera(43, 1, 0.035, 130)
  private readonly orthographic = new OrthographicCamera(-1, 1, 1, -1, 0.035, 360)
  private readonly orthoTarget = new Vector3()
  private focusZoom = false
  private readonly earsCamera = new PerspectiveCamera(66, 1, 0.035, 130)
  private readonly orbit: OrbitControls
  private readonly architecture = new Architecture()
  private readonly rays = new ReflectionLines()
  private readonly hits = new WallHits()
  private readonly sphere = new SphereGeometry(1, 20, 14)
  private readonly ring = new RingGeometry(0.94, 1, 40)
  private readonly wavePlane = new PlaneGeometry(1, 1)
  private readonly head = new Group()
  private readonly headCore = new Mesh(this.sphere, glowMaterial('#58e8ea'))
  private readonly labelLayer = document.createElement('div')
  private readonly headLabel = document.createElement('span')
  private readonly objects = new Map<number, EmitterVisual>()
  private readonly trails = new Trails()
  // Shared by every source: a unit-height open tube whose top sits at the source, scaled to its height.
  private readonly beamGeometry = new CylinderGeometry(0.03, 0.06, 1, 10, 1, true).translate(0, -0.5, 0)
  private readonly composer: EffectComposer
  private readonly renderPass: RenderPass
  private readonly bloom = new UnrealBloomPass(new Vector2(256, 256), 0.7, 0.35, 0.42)
  private readonly reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  private quality: VisualQuality = 'high'
  private clock = 0
  private readonly abort = new AbortController()
  private readonly resize: ResizeObserver
  private readonly raycaster = new Raycaster()
  private readonly pointer = new Vector2()
  private readonly plane = new Plane(new Vector3(0, 1, 0), 0)
  private readonly hitPoint = new Vector3()
  private readonly screenPoint = new Vector3()
  private readonly labelBounds = new Float32Array((MAX_EMITTERS + 1) * 3)
  private labelCount = 0
  /** Label layout in CSS px, measured from the label font on resize: average glyph width, box height and padding. */
  private labelGlyph = 8
  private labelHeight = 26
  private labelPadding = 20
  /** Screen bands kept clear of labels: the HUD across the top and the spectrum/hints along the bottom. */
  private labelTop = 45
  private labelBottom = 12
  private readonly labelMeasure = document.createElement('canvas').getContext('2d')
  private readonly look = new Euler(0, 0, 0, 'YXZ')
  private readonly earLeft = new Vector3()
  private readonly earRight = new Vector3()
  private readonly keys = new Set<string>()
  private drag?: Drag
  private frameWidth = 1
  private frameHeight = 1
  private previousTime = 0
  private previousRayTime = -Infinity
  private roomKey = ''
  private contextLost = false
  private latestBeat = 0
  selected = 0
  view: CameraView = 'persp'
  get pov() { return this.view === 'ears' }
  showRays = true
  secondOrder = false
  reflectionCount = 0

  constructor(private readonly host: HTMLElement, private readonly project: Project, private readonly options: SceneOptions) {
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    const canvas = this.renderer.domElement
    canvas.className = 'viewport-canvas'
    canvas.tabIndex = 0
    canvas.setAttribute('aria-label', '3D acoustic room. Use W, A and D to move the listener, Shift and S to move backward, Q and E for height, arrow keys to turn, and Z and C to roll.')
    this.labelLayer.className = 'scene-labels'
    this.headLabel.className = 'object-label head-label'
    this.headLabel.textContent = 'LISTENER'
    this.labelLayer.append(this.headLabel)
    host.append(canvas, this.labelLayer)

    this.scene.background = new Color(0x080d15)
    this.scene.fog = new Fog(0x080d15, 22, 82)
    this.scene.add(this.architecture, this.rays.mesh, this.hits.mesh, this.trails.mesh, this.head)
    this.composer = new EffectComposer(this.renderer, new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 }))
    this.renderPass = new RenderPass(this.scene, this.orbitCamera)
    this.composer.addPass(this.renderPass)
    this.composer.addPass(this.bloom)
    this.composer.addPass(new OutputPass())
    this.makeHead()
    this.orbit = new OrbitControls(this.orbitCamera, canvas)
    this.orbit.enableDamping = true
    this.orbit.dampingFactor = 0.095
    this.orbit.minDistance = 2
    this.orbit.maxDistance = 82
    this.orbit.maxPolarAngle = Math.PI * 0.48
    this.resetCamera()

    const signal = this.abort.signal
    canvas.addEventListener('pointerdown', this.pointerDown, { capture: true, signal })
    canvas.addEventListener('pointermove', this.pointerMove, { signal })
    canvas.addEventListener('pointerup', this.pointerUp, { signal })
    canvas.addEventListener('lostpointercapture', this.pointerUp, { signal })
    canvas.addEventListener('pointercancel', this.pointerUp, { signal })
    canvas.addEventListener('keydown', this.keyDown, { signal })
    window.addEventListener('keyup', event => this.keys.delete(event.code), { signal })
    canvas.addEventListener('blur', () => this.keys.clear(), { signal })
    canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault()
      this.contextLost = true
      this.options.onError('The graphics context was lost. Waiting for the browser to restore it.')
    }, { signal })
    canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false
      this.options.onError('The graphics context was restored.')
    }, { signal })
    this.resize = new ResizeObserver(this.resizeViewport)
    this.resize.observe(host)
    this.resizeViewport()
  }

  private get camera() { return this.pov ? this.earsCamera : this.view === 'persp' ? this.orbitCamera : this.orthographic }

  private get orbitFit() { return Math.max(1, 1.46 / Math.max(0.55, this.frameWidth / this.frameHeight)) }

  resetCamera() {
    const { width, height, depth } = this.project.room
    const spread = Math.max(width, depth, height * 1.9)
    const fit = this.orbitFit
    this.orbit.target.set(0, height * 0.28, 0)
    this.orbitCamera.position.set(spread * 0.81 * fit, height * 0.45 + spread * 0.54 * fit, spread * 1.19 * fit)
    this.orbit.update()
    this.focusZoom = false
    this.orthoTarget.set(0, height / 2, 0)
    this.updateOrthographic()
  }

  setView(view: CameraView) {
    if (this.drag) this.finishDrag()
    this.view = view
    this.orbit.enabled = view === 'persp'
    if (this.pov) this.renderer.domElement.focus({ preventScroll: true })
    this.focusZoom = false
    this.orthoTarget.set(0, this.project.room.height / 2, 0)
    this.updateOrthographic()
    this.syncListener()
  }

  focusEmitter() {
    const visual = this.objects.get(this.selected)
    if (!visual || this.pov) return
    const point = visual.body.position
    if (this.view === 'persp') {
      this.orbitCamera.position.sub(this.orbit.target).setLength(6.8 * this.orbitFit).add(point)
      this.orbit.target.copy(point)
      this.orbit.update()
    } else {
      this.focusZoom = true
      this.orthoTarget.copy(point)
      this.updateOrthographic()
    }
  }

  private updateOrthographic() {
    if (this.view === 'persp' || this.pov) return
    const cam = this.orthographic
    const { width, height, depth } = this.project.room
    const aspect = this.frameWidth / this.frameHeight
    const target = this.orthoTarget
    const horizontal = this.view === 'side' ? depth : width
    const vertical = this.view === 'top' ? depth : height
    const span = this.focusZoom ? Math.max(5 / aspect, 4) : Math.max(horizontal / aspect, vertical) * 1.24
    cam.left = -span * aspect / 2
    cam.right = -cam.left
    cam.top = span / 2
    cam.bottom = -cam.top
    cam.position.copy(target)
    cam.up.set(0, 1, 0)
    if (this.view === 'top') {
      cam.position.y += 90
      cam.up.set(0, 0, -1)
    } else if (this.view === 'front') cam.position.z += 90
    else cam.position.x += 90
    cam.lookAt(target)
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
  }

  private resizeViewport = () => {
    const { width, height } = this.host.getBoundingClientRect()
    const first = this.frameWidth === 1
    const previousFit = this.orbitFit
    this.frameWidth = Math.max(1, width)
    this.frameHeight = Math.max(1, height)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
    this.renderer.setSize(this.frameWidth, this.frameHeight, false)
    this.composer.setPixelRatio(this.renderer.getPixelRatio())
    this.composer.setSize(this.frameWidth, this.frameHeight)
    for (const camera of [this.orbitCamera, this.earsCamera]) {
      camera.aspect = this.frameWidth / this.frameHeight
      camera.updateProjectionMatrix()
    }
    this.updateOrthographic()
    this.measureLabels()
    if (first) this.resetCamera()
    else if (this.orbitFit !== previousFit) {
      this.orbitCamera.position.sub(this.orbit.target).multiplyScalar(this.orbitFit / previousFit).add(this.orbit.target)
      this.orbit.update()
    }
  }

  private makeHead() {
    this.headCore.scale.setScalar(0.22)
    const earMaterial = new MeshBasicMaterial({ color: 0xd1ffff })
    const earL = new Mesh(this.sphere, earMaterial)
    const earR = new Mesh(this.sphere, earMaterial)
    earL.position.set(-visualEarOffset, 0, 0)
    earR.position.set(visualEarOffset, 0, 0)
    earL.scale.setScalar(0.075)
    earR.scale.setScalar(0.075)
    const axis = new Line(new BufferGeometry().setFromPoints([new Vector3(0, 0, -0.27), new Vector3(0, 0, -1.48)]),
      new LineBasicMaterial({ color: 0x5ce7eb, transparent: true, opacity: 0.74 }))
    const cone = new Mesh(new ConeGeometry(0.53, 2, 20, 1, true), facingCone())
    cone.position.z = -1.29
    cone.rotation.x = Math.PI / 2
    const halo = new Mesh(this.ring, new MeshBasicMaterial({ color: 0x72e7ee, transparent: true, opacity: 0.44, depthWrite: false }))
    halo.rotation.x = -Math.PI / 2
    halo.scale.setScalar(0.43)
    this.head.add(this.headCore, earL, earR, axis, cone, halo)
  }

  private addEmitter(emitter: Emitter): EmitterVisual {
    const body = new Group()
    const core = new Mesh(this.sphere, glowMaterial(emitter.color))
    core.scale.setScalar(0.19)
    const wave = new Mesh(this.wavePlane, waveMaterial())
    wave.material.uniforms.uColor.value.set(emitter.color)
    wave.rotation.x = -Math.PI / 2
    wave.scale.setScalar(2.3)
    const rings = new Group()
    for (let i = 0; i < 3; i++) {
      const color = new Color(emitter.color).lerp(new Color(i === 0 ? 0x77e0ff : i === 1 ? 0xffb156 : 0x9d83fb), 0.22)
      const ring = new Mesh(this.ring, new MeshBasicMaterial({
        color, transparent: true, opacity: 0.65 - i * 0.13, depthWrite: false,
      }))
      ring.scale.setScalar(0.3 + 0.18 * i)
      ring.rotation.x = -Math.PI / 2
      rings.add(ring)
    }
    const beam = new Mesh(this.beamGeometry, beamMaterial(emitter.color))
    const footprint = new Mesh(this.ring, new MeshBasicMaterial({ color: emitter.color, transparent: true, opacity: 0.5, depthWrite: false }))
    footprint.rotation.x = -Math.PI / 2
    body.add(core, wave, rings, beam, footprint)
    this.trails.reset(emitter.slot)
    this.trails.setColor(emitter.slot, emitter.color)
    const points = new BufferAttribute(new Float32Array(3 * (pathSamples + 1)), 3).setUsage(DynamicDrawUsage)
    const distances = new BufferAttribute(new Float32Array(pathSamples + 1), 1).setUsage(DynamicDrawUsage)
    const path = new Line(new BufferGeometry().setAttribute('position', points).setAttribute('lineDistance', distances),
      new LineDashedMaterial({ color: emitter.color, dashSize: 0.18, gapSize: 0.14, transparent: true, depthWrite: false, opacity: 0.5 }))
    path.frustumCulled = false
    const label = document.createElement('span')
    label.className = 'object-label'
    label.style.setProperty('--source-color', emitter.color)
    label.textContent = emitter.name
    this.labelLayer.append(label)
    this.scene.add(body, path)
    const visual = { emitter, body, core, wave, rings, path, label, beam, footprint, pathKey: '', phase: emitter.slot * 0.17 % 1 }
    this.objects.set(emitter.slot, visual)
    return visual
  }

  private removeEmitter(visual: EmitterVisual) {
    this.scene.remove(visual.body, visual.path)
    visual.body.traverse(object => { if (object instanceof Mesh) object.material.dispose() })
    visual.path.material.dispose()
    visual.path.geometry.dispose()
    visual.label.remove()
    this.objects.delete(visual.emitter.slot)
  }

  private syncPath(visual: EmitterVisual) {
    const emitter = visual.emitter
    visual.path.visible = emitter.path !== 'static'
    if (!visual.path.visible) return
    const { x, y, z } = emitter.center
    const key = [this.roomKey, x, y, z, emitter.path, emitter.speed, emitter.radius].join('/')
    if (key === visual.pathKey) return
    visual.pathKey = key
    const attribute = visual.path.geometry.getAttribute('position')
    const distance = visual.path.geometry.getAttribute('lineDistance')
    let length = 0
    let previous: Vec3 | undefined
    for (let i = 0; i <= pathSamples; i++) {
      const { position } = emitterMotion(emitter, this.project, (i / pathSamples) * 8 / emitter.speed)
      attribute.setXYZ(i, position.x, position.y, position.z)
      if (previous) length += Math.hypot(position.x - previous.x, position.y - previous.y, position.z - previous.z)
      distance.setX(i, length)
      previous = position
    }
    attribute.needsUpdate = distance.needsUpdate = true
  }

  private syncListener() {
    const listener = this.project.listener
    this.head.position.set(listener.x, listener.y, listener.z)
    this.look.set(listener.pitch, -listener.yaw, listener.roll ?? 0)
    this.head.quaternion.setFromEuler(this.look)
    this.head.visible = !this.pov
    this.earLeft.set(-visualEarOffset, 0, 0).applyQuaternion(this.head.quaternion).add(this.head.position)
    this.earRight.set(visualEarOffset, 0, 0).applyQuaternion(this.head.quaternion).add(this.head.position)
    if (this.pov) {
      this.earsCamera.position.copy(this.head.position)
      this.earsCamera.quaternion.copy(this.head.quaternion)
      this.earsCamera.updateMatrixWorld()
    }
  }

  private syncRays() {
    const { listener, room, material } = this.project
    let count = 0
    const solo = this.project.emitters.some(emitter => emitter.solo)
    for (const { body, emitter } of this.objects.values()) {
      if (emitter.mute || (solo && !emitter.solo) || emitter.reflect === 0) continue
      if (!this.showRays) {
        count += 6
        continue
      }
      const send = Math.sqrt(emitter.reflect ?? 1)
      const paths = traceReflections(body.position, listener, room, materials[material], this.secondOrder ? 2 : 1)
      count += paths.length
      for (const path of paths) {
        let last: Vec3 = body.position
        const second = path.hits.length === 2
        const high = path.bandGains[2] / Math.max(1e-6, path.gain)
        for (const hit of path.hits) {
          this.rays.segment(last, hit, path.gain * send, second, high)
          if (!second) this.hits.hit(hit, path.gain * send)
          last = hit
        }
        this.rays.segment(last, this.earLeft, path.gain * send * 0.7, second, high)
        this.rays.segment(last, this.earRight, path.gain * send * 0.7, second, high)
      }
    }
    this.reflectionCount = count
    this.rays.commit()
    this.hits.commit()
  }

  /** Keeps labels out of the top `top` px and bottom `bottom` px of the viewport (overlaid controls). */
  setLabelInsets(top: number, bottom: number) {
    this.labelTop = Math.max(0, top)
    this.labelBottom = Math.max(0, bottom)
  }

  private measureLabels() {
    const style = getComputedStyle(this.headLabel)
    const size = parseFloat(style.fontSize) || 16
    if (this.labelMeasure) {
      this.labelMeasure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      const sample = 'Sub-Bass Anchor · 12.4 m · −50°'
      this.labelGlyph = this.labelMeasure.measureText(sample).width / sample.length
    }
    this.labelHeight = Math.ceil(size * 1.2 + (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0))
    this.labelPadding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0) + (parseFloat(style.borderLeftWidth) || 0) + 4
  }

  private labelAt(label: HTMLElement, point: Vector3, low = false) {
    const projected = this.screenPoint.copy(point).project(this.camera)
    const x = (projected.x + 1) * this.frameWidth * 0.5
    const y = (1 - projected.y) * this.frameHeight * 0.5
    const floor = this.frameHeight - this.labelBottom
    if (projected.z <= -1 || projected.z >= 1 || x < 8 || x > this.frameWidth - 8 || y < 8 || y > this.frameHeight - 8) {
      label.hidden = true
      return
    }
    const width = (label.textContent?.length ?? 0) * this.labelGlyph + this.labelPadding
    const height = this.labelHeight
    const flip = x + width + 19 > this.frameWidth && x > this.frameWidth * 0.52
    const left = clamp(flip ? x - width - 16 : x + 16, 5, Math.max(5, this.frameWidth - width - 5))
    for (let i = 0; i < labelOffsets.length; i++) {
      const index = low && i < 2 ? 1 - i : i
      const top = Math.round(y + labelOffsets[index] * height)
      if (top < this.labelTop || top + height > floor) continue
      let overlap = false
      for (let j = 0; j < this.labelCount; j++) {
        const offset = j * 3
        if (Math.abs(top - this.labelBounds[offset + 2]) < height + 2 &&
            left < this.labelBounds[offset + 1] + 7 && left + width + 7 > this.labelBounds[offset]) {
          overlap = true
          break
        }
      }
      if (overlap) continue
      const offset = this.labelCount++ * 3
      this.labelBounds[offset] = left
      this.labelBounds[offset + 1] = left + width
      this.labelBounds[offset + 2] = top
      const dx = x - (flip ? left + width : left)
      const dy = y - (top + height / 2)
      label.hidden = false
      label.classList.toggle('tag-left', flip)
      label.style.transform = `translate3d(${Math.round(left)}px,${top}px,0)`
      label.style.setProperty('--line-angle', `${Math.atan2(dy, dx).toFixed(3)}rad`)
      label.style.setProperty('--line-size', `${Math.round(Math.hypot(dx, dy))}px`)
      return
    }
    label.hidden = true
  }

  render(beat: number, now: number, levels: Float32Array) {
    if (this.contextLost) return
    this.latestBeat = beat
    const dt = this.previousTime ? Math.min(0.06, (now - this.previousTime) * 0.001) : 0
    this.previousTime = now
    this.moveListener(dt)
    if (this.view === 'persp' && !this.drag) this.orbit.update(dt)
    this.orbitCamera.updateMatrixWorld()
    this.syncListener()
    const { room, material } = this.project
    const roomKey = `${room.width}/${room.height}/${room.depth}/${material}`
    if (this.roomKey !== roomKey) {
      this.roomKey = roomKey
      this.architecture.setRoom(room, materials[material])
      if (!this.focusZoom) this.orthoTarget.set(0, room.height / 2, 0)
      this.updateOrthographic()
      this.previousRayTime = -Infinity
    }
    for (const visual of this.objects.values()) {
      if (!this.project.emitters.includes(visual.emitter)) this.removeEmitter(visual)
    }
    if (!this.reducedMotion.matches) this.clock += dt
    const sample = this.trails.begin(dt)
    let loudest = 0
    for (const emitter of this.project.emitters) {
      const visual = this.objects.get(emitter.slot) ?? this.addEmitter(emitter)
      const point = emitterMotion(emitter, this.project, beat).position
      visual.body.position.set(point.x, point.y, point.z)
      const level = this.project.playing ? clamp((levels[VOICE_METER_OFFSET + emitter.slot] || 0) * 17, 0, 1) : 0
      loudest = Math.max(loudest, level)
      visual.beam.scale.set(1, Math.max(0.01, point.y), 1)
      visual.beam.material.uniforms.uLevel.value = level
      visual.footprint.position.y = 0.012 - point.y
      visual.footprint.scale.setScalar(0.32 + 0.22 * level)
      visual.footprint.material.opacity = 0.35 + 0.5 * level
      if (emitter.path !== 'static' && !this.reducedMotion.matches) this.trails.trace(emitter.slot, visual.body.position, sample, level)
      else this.trails.reset(emitter.slot)
      visual.core.scale.setScalar(0.20 + 0.08 * level + (this.selected === emitter.slot ? 0.025 : 0))
      visual.rings.scale.setScalar(1 + 0.2 * level)
      if (!this.reducedMotion.matches) visual.phase = (visual.phase + dt * (0.64 + 0.42 * level)) % 1
      visual.wave.scale.setScalar(2.3 + level * 2.1)
      visual.wave.material.uniforms.uPulse.value = level
      visual.wave.material.uniforms.uPhase.value = visual.phase
      visual.label.classList.toggle('selected', this.selected === emitter.slot)
      const relative = headRelative(point, this.project.listener)
      const name = emitter.name.length > 36 ? emitter.name.slice(0, 35) + '…' : emitter.name
      const tag = `${name} · ${relative.distance.toFixed(1)} m · ${Math.round(relative.elevation * 180 / Math.PI)}°`
      if (visual.label.textContent !== tag) visual.label.textContent = tag
      this.syncPath(visual)
      visual.path.material.opacity = this.selected === emitter.slot ? 0.68 : 0.45
    }
    this.trails.commit()
    const listener = this.project.listener
    this.architecture.animate(this.clock, loudest, listener.x, listener.z)
    this.labelCount = 0
    const selected = this.objects.get(this.selected)
    if (selected) this.labelAt(selected.label, selected.body.position)
    for (const visual of this.objects.values()) {
      if (visual !== selected) this.labelAt(visual.label, visual.body.position, visual.emitter.slot % 2 === 1)
    }
    if (this.pov) this.headLabel.hidden = true
    else this.labelAt(this.headLabel, this.head.position)
    this.rays.mesh.visible = this.hits.mesh.visible = this.showRays
    if (now - this.previousRayTime > (this.secondOrder ? 48 : 26)) {
      this.syncRays()
      this.previousRayTime = now
    }
    this.rays.animate(this.project.playing && !this.reducedMotion.matches ? beat * 60 / this.project.bpm : 0)
    this.hits.animate(this.clock, this.renderer.getPixelRatio())
    if (this.quality === 'high') {
      this.renderPass.camera = this.camera
      this.composer.render(dt)
    } else this.renderer.render(this.scene, this.camera)
  }

  setQuality(quality: VisualQuality) { this.quality = quality }

  private getRay(clientX: number, clientY: number) {
    const rect = this.host.getBoundingClientRect()
    this.pointer.set((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2)
    this.raycaster.setFromCamera(this.pointer, this.camera)
    return this.raycaster.ray
  }

  private setPointerPlane(point: Vec3) {
    if (this.view === 'side') this.plane.setComponents(1, 0, 0, -point.x)
    else if (this.view === 'front') this.plane.setComponents(0, 0, 1, -point.z)
    else this.plane.setComponents(0, 1, 0, -point.y)
  }

  dropPoint(clientX: number, clientY: number) {
    this.setPointerPlane({ x: 0, y: 0.6, z: 0 })
    const ray = this.getRay(clientX, clientY)
    const point = ray.intersectPlane(this.plane, this.hitPoint) ?? ray.at(4, this.hitPoint)
    return contain(point, this.project.room)
  }

  private pointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || this.drag) return
    this.getRay(event.clientX, event.clientY)
    const picker = [...this.objects.values()].map(visual => visual.core)
    if (!this.pov) picker.push(this.headCore)
    const picked = this.raycaster.intersectObjects(picker, false)[0]?.object
    const object = picked === this.headCore ? 'head' : [...this.objects.values()].find(visual => visual.core === picked)
    if (!object && !this.pov) return
    event.stopImmediatePropagation()
    event.preventDefault()
    const canvas = this.renderer.domElement
    canvas.focus({ preventScroll: true })
    canvas.setPointerCapture(event.pointerId)
    this.orbit.enabled = false
    if (!object) {
      this.drag = { kind: 'look', id: event.pointerId, x: event.clientX, y: event.clientY }
      return
    }
    if (object !== 'head') this.options.onSelect(object.emitter.slot)
    const start = (object === 'head' ? this.head.position : object.body.position).clone()
    this.setPointerPlane(start)
    const hit = this.raycaster.ray.intersectPlane(this.plane, this.hitPoint)
    const offset = hit ? start.clone().sub(hit) : new Vector3()
    const cam = this.camera
    const span = cam instanceof PerspectiveCamera ? 2 * cam.position.distanceTo(start) * Math.tan(cam.fov * Math.PI / 360) : cam.top - cam.bottom
    const metersPerPixel = span / this.frameHeight
    this.drag = { kind: 'object', id: event.pointerId, x: event.clientX, y: event.clientY, object, start, offset, metersPerPixel, vertical: event.shiftKey }
    canvas.style.cursor = 'grabbing'
  }

  private pointerMove = (event: PointerEvent) => {
    const drag = this.drag
    if (!drag || drag.id !== event.pointerId) return
    event.preventDefault()
    if (drag.kind === 'look') {
      const head = this.project.listener
      head.yaw -= (event.clientX - drag.x) * 0.005
      head.pitch = clamp(head.pitch - (event.clientY - drag.y) * 0.005, -1.52, 1.52)
      drag.x = event.clientX
      drag.y = event.clientY
    } else {
      const { object, start, offset } = drag
      const vertical = drag.vertical || event.shiftKey
      let desired: Vector3 | null
      if (vertical) {
        desired = this.hitPoint.set(start.x, start.y + (drag.y - event.clientY) * drag.metersPerPixel, start.z)
      } else {
        this.setPointerPlane(start)
        desired = this.getRay(event.clientX, event.clientY).intersectPlane(this.plane, this.hitPoint)
        desired?.add(offset)
      }
      if (!desired) return
      const point = contain(desired, this.project.room)
      if (object === 'head') {
        Object.assign(this.project.listener, point)
      } else {
        const target = vertical ? { y: point.y }
          : this.view === 'side' ? { y: point.y, z: point.z }
            : this.view === 'front' ? { x: point.x, y: point.y } : { x: point.x, z: point.z }
        positionEmitter(object.emitter, this.project, this.latestBeat, target)
      }
    }
    this.options.onChange()
  }

  private pointerUp = (event: PointerEvent) => {
    if (this.drag?.id === event.pointerId) this.finishDrag()
  }

  private finishDrag() {
    const canvas = this.renderer.domElement
    const id = this.drag?.id
    this.drag = undefined
    if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
    canvas.style.cursor = ''
    this.orbit.enabled = this.view === 'persp'
  }

  private keyDown = (event: KeyboardEvent) => {
    if (!movement.has(event.code) || (event.code === 'KeyS' && !event.shiftKey)) return
    event.preventDefault()
    this.keys.add(event.code)
  }

  private moveListener(dt: number) {
    if (!this.keys.size) return
    const listener = this.project.listener
    const keys = this.keys
    const f = Number(keys.has('KeyW')) - Number(keys.has('KeyS'))
    const t = Number(keys.has('KeyD')) - Number(keys.has('KeyA'))
    const y = Number(keys.has('KeyE')) - Number(keys.has('KeyQ'))
    const step = 3 * dt / Math.max(1, Math.hypot(f, t, y))
    listener.yaw += dt * 1.5 * (Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft')))
    listener.pitch = clamp(listener.pitch + dt * (Number(keys.has('ArrowUp')) - Number(keys.has('ArrowDown'))), -1.52, 1.52)
    listener.roll = clamp((listener.roll ?? 0) + dt * (Number(keys.has('KeyZ')) - Number(keys.has('KeyC'))), -1.52, 1.52)
    const s = Math.sin(listener.yaw)
    const c = Math.cos(listener.yaw)
    Object.assign(listener, contain({
      x: listener.x + step * (f * s + t * c), y: listener.y + step * y, z: listener.z + step * (-f * c + t * s),
    }, this.project.room))
    this.options.onChange()
  }

  dispose() {
    this.finishDrag()
    this.abort.abort()
    this.resize.disconnect()
    this.orbit.dispose()
    for (const visual of this.objects.values()) this.removeEmitter(visual)
    const geometries = new Set<BufferGeometry>()
    const materialSet = new Set<{ dispose(): void }>()
    this.scene.traverse(object => {
      if (!(object instanceof Mesh || object instanceof Line || object instanceof Points)) return
      geometries.add(object.geometry)
      materialSet.add(object.material)
    })
    geometries.add(this.sphere).add(this.ring).add(this.wavePlane)
    geometries.add(this.beamGeometry)
    for (const geometry of geometries) geometry.dispose()
    for (const material of materialSet) material.dispose()
    this.composer.dispose()
    this.bloom.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.renderer.domElement.remove()
    this.labelLayer.remove()
  }
}
