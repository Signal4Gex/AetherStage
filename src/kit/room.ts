import {
  AdditiveBlending, Color, DoubleSide, Group, HalfFloatType, Mesh, MeshBasicMaterial, OrthographicCamera,
  PerspectiveCamera, Plane, Raycaster, Scene, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { materials } from '../acoustics/materials'
import { clamp, contain, headRelative, traceReflections, type Vec3 } from '../acoustics/raytracer'
import { emitterMotion, positionEmitter, type Emitter, type Project } from '../studio/project'
import { ReflectionLines, WallHits } from '../viewport/visuals'
import type { CameraView } from '../viewport/AcousticScene'
import { RoomGeometry, sharedShapes, SourceGeometry } from './room-geometry'
import { meterSignal } from './instruments'

interface SourceView {
  emitter: Emitter
  visual: SourceGeometry
  label: HTMLElement
  text: HTMLElement
  name: HTMLElement
  leader: SVGLineElement
  before: Vec3
  after: Vec3
  level: number
  pulseCycle: number
}

const svg = 'http://www.w3.org/2000/svg'
const offsets = [0, -53, 53, -106, 106, -159, 159]
const orientations = [-1, 1]
const listenerOffset = { x: 0, y: 0, z: 0 }
const degree = 180 / Math.PI

export class KitRoom {
  private readonly renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
  private readonly scene = new Scene()
  private readonly perspective = new PerspectiveCamera(39.8, 1, .05, 130)
  private readonly ortho = new OrthographicCamera(-1, 1, 1, -1, .05, 180)
  private readonly ears = new PerspectiveCamera(66, 1, .05, 130)
  private readonly orbit: OrbitControls
  private readonly architecture = new RoomGeometry()
  private readonly composer = new EffectComposer(this.renderer, new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 }))
  private readonly renderPass = new RenderPass(this.scene, this.perspective)
  private readonly bloom = new UnrealBloomPass(new Vector2(1, 1), .58, .40, .70)
  private readonly rays = new ReflectionLines()
  private readonly hits = new WallHits()
  private readonly head = new Group()
  private readonly headLabel: HTMLElement
  private readonly headLeader: SVGLineElement
  private readonly labels = document.createElement('div')
  private readonly leaders = document.createElementNS(svg, 'svg')
  private readonly views = new Map<number, SourceView>()
  private sources: SourceView[] = []
  private readonly point = new Vector3()
  private readonly target = new Vector3()
  private readonly aim = new Vector3()
  private readonly raycaster = new Raycaster()
  private readonly pointer = new Vector2()
  private readonly dragPlane = new Plane(new Vector3(0, 1, 0), 0)
  private readonly intersection = new Vector3()
  private readonly labelBounds = new Float32Array(13 * 4)
  private readonly overlays: NodeListOf<HTMLElement>
  private readonly hasSpectrum: boolean
  private readonly rayCount: HTMLElement
  private readonly canvas = this.renderer.domElement
  private readonly resize: ResizeObserver
  private readonly pressed = new Set<string>()
  private drag?: { source: SourceView; id: number; y: number; startY: number; offsetX: number; offsetZ: number }
  private labelCount = 0
  private width = 1
  private height = 1
  private pixelRatio = 1
  private selected = 0
  private beat = 9
  private nextBeat = 9
  private sampleTime = 0
  private travel = 0
  private renderedTime = 0
  private dirty = true
  private layoutDirty = true
  private focused = false
  private fullPaths = true
  private drawRays = true
  private high = true
  private view: CameraView = 'persp'
  private activeCamera = this.perspective as PerspectiveCamera | OrthographicCamera

  constructor(private readonly host: HTMLElement, private readonly project: Project, private readonly choose: (slot: number) => void,
    private readonly changed: () => void) {
    this.canvas.className = 'viewport-canvas'
    this.canvas.tabIndex = 0
    this.canvas.setAttribute('aria-label', '3D acoustic room. Use W, A, D and Shift plus S to move the listener. Q and E change height. Arrow keys turn. Z and C roll.')
    this.labels.className = 'scene-labels'
    this.leaders.classList.add('label-leaders')
    this.leaders.setAttribute('aria-hidden', 'true')
    this.host.append(this.canvas, this.leaders, this.labels)
    this.overlays = host.querySelectorAll('.camera-strip, .viewport-info, .scene-axis, .viewport-hint, .acoustics')
    this.hasSpectrum = !!host.querySelector('.spectrum-frame')
    this.rayCount = host.querySelector('[data-el="reflections"]')!
    this.headLabel = document.createElement('span')
    this.headLabel.className = 'object-label head-label'
    this.headLabel.textContent = 'Listener'
    this.labels.append(this.headLabel)
    this.headLeader = this.addLeader('#abecf5')

    this.scene.background = new Color('#07131d')
    this.scene.add(this.architecture, this.rays.mesh, this.hits.mesh, this.head)
    this.makeHead()
    this.composer.addPass(this.renderPass)
    this.composer.addPass(this.bloom)
    this.composer.addPass(new OutputPass())
    this.orbit = new OrbitControls(this.perspective, this.canvas)
    this.orbit.enablePan = false
    this.orbit.minDistance = 3.5
    this.orbit.maxDistance = 95
    this.orbit.maxPolarAngle = 1.56
    this.orbit.addEventListener('change', () => { this.dirty = this.layoutDirty = true })
    this.canvas.addEventListener('pointerdown', this.onPointerDown, { capture: true })
    this.canvas.addEventListener('pointermove', this.onPointerMove)
    this.canvas.addEventListener('lostpointercapture', this.finishDrag)
    this.canvas.addEventListener('pointercancel', this.finishDrag)
    this.canvas.addEventListener('pointerup', this.finishDrag)
    this.canvas.addEventListener('keydown', event => {
      if (!/^(Key[WADQEZC]|Arrow(Up|Down|Left|Right))$/.test(event.code) && !(event.code === 'KeyS' && event.shiftKey)) return
      event.preventDefault()
      this.pressed.add(event.code)
    })
    window.addEventListener('keyup', event => this.pressed.delete(event.code))
    this.canvas.addEventListener('blur', () => this.pressed.clear())
    this.canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault()
      host.querySelector<HTMLElement>('.viewport-unavailable')!.hidden = false
    })
    this.canvas.addEventListener('webglcontextrestored', () => {
      host.querySelector<HTMLElement>('.viewport-unavailable')!.hidden = true
      this.dirty = true
    })
    this.resize = new ResizeObserver(this.resizeViewport)
    this.resize.observe(host)
    this.updateRoom()
    this.resizeViewport()
    this.syncEmitters()
  }

  private addLeader(color: string) {
    const leader = document.createElementNS(svg, 'line')
    leader.setAttribute('stroke', color)
    leader.setAttribute('stroke-opacity', '.72')
    this.leaders.append(leader)
    return leader
  }

  private makeHead() {
    const surface = new MeshBasicMaterial({ color: new Color('#92d8e7').multiplyScalar(1.22), transparent: true, opacity: .82, wireframe: true })
    const skull = new Mesh(sharedShapes.orb, surface)
    skull.scale.set(.255, .325, .252)
    const shape = new Mesh(sharedShapes.orb, new MeshBasicMaterial({ color: '#244b5c' }))
    shape.scale.set(.248, .318, .246)
    const bone = new MeshBasicMaterial({ color: '#dcf9ff' })
    const earL = new Mesh(sharedShapes.orb, bone)
    const earR = new Mesh(sharedShapes.orb, bone)
    earL.position.x = -.29
    earR.position.x = .29
    earL.scale.set(.065, .13, .09)
    earR.scale.copy(earL.scale)
    const halo = new Mesh(sharedShapes.ring, new MeshBasicMaterial({
      color: new Color('#b0f2ff').multiplyScalar(1.5), side: DoubleSide, transparent: true, opacity: .72, blending: AdditiveBlending,
    }))
    halo.scale.setScalar(.63)
    halo.position.y = -.49
    halo.rotation.x = -Math.PI / 2
    const direction = new Mesh(sharedShapes.marker, bone)
    direction.position.set(0, -.48, -.78)
    direction.scale.set(.075, .035, .16)
    this.head.add(shape, skull, earL, earR, halo, direction)
  }

  syncEmitters() {
    for (const [slot, source] of this.views) {
      if (this.project.emitters.includes(source.emitter)) continue
      source.visual.dispose()
      source.label.remove()
      source.leader.remove()
      this.views.delete(slot)
    }
    for (const emitter of this.project.emitters) {
      const current = this.views.get(emitter.slot)
      if (current) {
        current.name.textContent = emitter.name
        continue
      }
      const visual = new SourceGeometry(emitter.color)
      const label = document.createElement('span')
      const name = document.createElement('strong')
      const text = document.createElement('small')
      label.className = 'object-label'
      label.style.setProperty('--source-color', emitter.color)
      name.textContent = emitter.name
      label.append(name, text)
      this.labels.append(label)
      this.scene.add(visual)
      const leader = this.addLeader(emitter.color)
      this.views.set(emitter.slot, { emitter, visual, label, name, text, leader, before: emitter.center, after: emitter.center, level: 0, pulseCycle: -1 })
    }
    this.sources = Array.from(this.views.values())
    this.invalidate()
  }

  updateRoom() {
    this.architecture.setRoom(this.project.room, materials[this.project.material].color)
    this.invalidate()
  }

  select(slot: number) {
    this.selected = slot
    for (const source of this.views.values()) source.label.classList.toggle('selected', source.emitter.slot === slot)
    this.invalidate()
  }

  setView(view: CameraView) {
    this.view = view
    this.activeCamera = view === 'persp' ? this.perspective : view === 'ears' ? this.ears : this.ortho
    this.renderPass.camera = this.activeCamera
    this.orbit.enabled = view === 'persp'
    this.fit()
    if (view === 'ears') this.canvas.focus({ preventScroll: true })
  }

  setQuality(high: boolean) {
    this.high = high
    this.dirty = true
  }

  setRays(visible: boolean) {
    this.drawRays = visible
    this.invalidate()
  }

  setPathVisibility(full: boolean) {
    this.fullPaths = full
    this.invalidate()
  }

  fit() {
    this.focused = false
    const { width, height, depth } = this.project.room
    const spread = Math.max(width, depth, height * 1.75)
    const factor = Math.max(1, 1.9 / (this.width / this.height))
    this.orbit.target.set(0, height * .47, 0)
    this.perspective.position.set(spread * .37 * factor, height * .65 + spread * .28 * factor, spread * 1.33 * factor)
    this.orbit.update()
    this.sizeOrthographic()
    this.invalidate()
  }

  focus() {
    const source = this.views.get(this.selected)
    if (!source) return
    this.focused = true
    this.target.copy(source.visual.body.position)
    if (this.view === 'persp') {
      this.perspective.position.sub(this.orbit.target).setLength(8.6).add(this.target)
      this.orbit.target.copy(this.target)
      this.orbit.update()
    } else if (this.view === 'ears') {
      const listener = this.project.listener
      this.aim.copy(this.target).sub(listener)
      listener.yaw = Math.atan2(this.aim.x, -this.aim.z)
      listener.pitch = Math.atan2(this.aim.y, Math.hypot(this.aim.x, this.aim.z))
    } else this.sizeOrthographic()
    this.invalidate()
  }

  private sizeOrthographic() {
    if (this.activeCamera !== this.ortho) return
    const { width, height, depth } = this.project.room
    const aspect = this.width / this.height
    const span = this.focused ? 5.8 : Math.max(this.view === 'top' ? depth : height, (this.view === 'side' ? depth : width) / aspect) * 1.23
    if (!this.focused) this.target.set(0, height / 2, 0)
    this.ortho.left = -span * aspect / 2
    this.ortho.right = -this.ortho.left
    this.ortho.top = span / 2
    this.ortho.bottom = -this.ortho.top
    this.ortho.position.copy(this.target)
    this.ortho.up.set(0, 1, 0)
    if (this.view === 'top') {
      this.ortho.position.y += 72
      this.ortho.up.set(0, 0, -1)
    } else if (this.view === 'side') this.ortho.position.x += 72
    else this.ortho.position.z += 72
    this.ortho.lookAt(this.target)
    this.ortho.updateProjectionMatrix()
  }

  private resizeViewport = () => {
    const first = this.width === 1
    this.width = Math.max(1, this.host.clientWidth)
    this.height = Math.max(1, this.host.clientHeight)
    this.pixelRatio = Math.min(window.devicePixelRatio, 1.5)
    this.renderer.setPixelRatio(this.pixelRatio)
    this.renderer.setSize(this.width, this.height, false)
    this.composer.setPixelRatio(this.pixelRatio)
    this.composer.setSize(this.width, this.height)
    this.perspective.aspect = this.ears.aspect = this.width / this.height
    this.perspective.setViewOffset(this.width, this.height, Math.min(55, this.width * .048), this.height * .126, this.width, this.height)
    this.ears.updateProjectionMatrix()
    if (first) this.fit()
    else this.sizeOrthographic()
    this.invalidate()
  }

  invalidate() {
    this.sampleTime = -Infinity
    this.dirty = this.layoutDirty = true
  }

  private sample(beat: number, now: number, moving: boolean) {
    this.beat = beat
    this.sampleTime = now
    this.nextBeat = beat + (moving ? this.project.bpm / 60 * .12 : 0)
    const { listener, room, material } = this.project
    let count = 0
    const solo = this.project.emitters.some(emitter => emitter.solo)
    for (const source of this.views.values()) {
      const { emitter, visual, text } = source
      const { position } = emitterMotion(emitter, this.project, beat)
      source.before = position
      source.after = moving ? emitterMotion(emitter, this.project, this.nextBeat).position : position
      const relative = headRelative(position, listener)
      const tag = `${relative.distance.toFixed(1)} m · ${Math.round(relative.elevation * degree)}°`
      if (text.textContent !== tag) text.textContent = tag
      visual.updatePaths(emitter, this.project, beat)
      const active = !emitter.mute && (!solo || emitter.solo)
      source.level = active ? meterSignal(emitter.slot, beat) : 0
      const cycle = Math.floor(beat * .64 + emitter.slot * .37 - .22)
      if (active && cycle !== source.pulseCycle && (moving || source.pulseCycle === -1)) {
        visual.pulse(source.pulseCycle === -1 ? this.travel - .46 - (emitter.slot % 4) * .15 : this.travel)
        source.pulseCycle = cycle
      }
      if (!active || emitter.reflect === 0) continue
      const paths = traceReflections(position, listener, room, materials[material])
      count += paths.length
      if (!this.drawRays) continue
      for (const path of paths) {
        const hit = path.hits[0]
        const high = path.bandGains[2] / Math.max(1e-6, path.gain)
        const gain = Math.sqrt(path.gain * emitter.reflect) * .79
        this.rays.segment(position, hit, gain, false, high)
        if (this.fullPaths) this.rays.segment(hit, listener, gain * .64, false, high)
        this.hits.hit(hit, gain)
      }
    }
    const reflections = String(count)
    if (this.rayCount.textContent !== reflections) this.rayCount.textContent = reflections
    this.rays.commit()
    this.hits.commit()
    this.layoutDirty = true
  }

  render(beat: number, now: number, moving: boolean) {
    const dt = this.renderedTime ? Math.min(.06, (now - this.renderedTime) / 1000) : 0
    this.renderedTime = now
    if (this.pressed.size) this.moveListener(dt)
    if (!moving && !this.dirty) return
    if (this.renderer.getContext().isContextLost()) return
    if (moving) this.travel += dt
    if (now - this.sampleTime >= 120 || (!moving && this.beat !== beat)) this.sample(beat, now, moving)
    const step = this.nextBeat - this.beat
    const blend = step > 0 ? clamp((beat - this.beat) / step, 0, 1) : 0
    for (let i = 0; i < this.sources.length; i++) {
      const { visual, before, after, emitter, level } = this.sources[i]
      visual.render(before, after, blend, this.travel, level, emitter.slot === this.selected)
    }
    this.rays.animate(this.travel)
    this.hits.animate(this.travel, this.pixelRatio)
    const listener = this.project.listener
    this.head.position.set(listener.x, listener.y, listener.z)
    this.head.rotation.set(listener.pitch, -listener.yaw, listener.roll ?? 0, 'YXZ')
    this.head.visible = this.view !== 'ears'
    if (!this.head.visible) {
      this.ears.position.copy(this.head.position)
      this.ears.quaternion.copy(this.head.quaternion)
    }
    this.activeCamera.updateMatrixWorld()
    if (this.layoutDirty) this.layoutLabels()
    if (this.high) this.composer.render(0)
    else this.renderer.render(this.scene, this.activeCamera)
    this.dirty = false
  }

  private layoutLabels() {
    this.labelCount = 0
    const selected = this.views.get(this.selected)
    if (selected) this.placeLabel(selected.label, selected.leader, selected.visual.body.position, 1)
    for (const source of this.views.values()) {
      if (source === selected) continue
      this.placeLabel(source.label, source.leader, source.visual.body.position, source.emitter.slot % 2 === 1 ? -1 : 1)
    }
    if (this.head.visible) this.placeLabel(this.headLabel, this.headLeader, this.head.position, -1)
    else {
      this.headLabel.hidden = true
      this.headLeader.style.display = 'none'
    }
    this.layoutDirty = false
  }

  private placeLabel(label: HTMLElement, leader: SVGLineElement, position: Vector3, side: number) {
    const projected = this.point.copy(position).project(this.activeCamera)
    const x = Math.round((projected.x + 1) * this.width / 2)
    const y = Math.round((1 - projected.y) * this.height / 2)
    label.hidden = false
    const width = label.offsetWidth
    const height = label.offsetHeight
    const bottom = this.height - (this.hasSpectrum ? 66 : 10)
    if (projected.z > -1 && projected.z < 1 && x > 8 && y > 8 && x < this.width - 8 && y < bottom) {
      for (const offset of offsets) {
        for (const flip of orientations) {
          const right = flip * side > 0
          const left = right ? x + 23 : x - width - 23
          const top = y - height / 2 + offset
          if (left < 12 || left + width > this.width - 12 || top < 8 || top + height > bottom) continue
          let overlap = false
          for (let i = 0; i < this.overlays.length; i++) {
            const panel = this.overlays[i]
            if (left < panel.offsetLeft + panel.offsetWidth + 7 && left + width + 7 > panel.offsetLeft &&
                top < panel.offsetTop + panel.offsetHeight + 6 && top + height + 6 > panel.offsetTop) {
              overlap = true
              break
            }
          }
          if (overlap) continue
          for (let i = 0; i < this.labelCount; i += 4) {
            const box = this.labelBounds
            if (left < box[i + 2] + 8 && left + width + 8 > box[i] &&
                top < box[i + 3] + 7 && top + height + 7 > box[i + 1]) {
              overlap = true
              break
            }
          }
          if (overlap) continue
          const i = this.labelCount
          this.labelCount += 4
          this.labelBounds[i] = left
          this.labelBounds[i + 1] = top
          this.labelBounds[i + 2] = left + width
          this.labelBounds[i + 3] = top + height
          label.style.left = `${left}px`
          label.style.top = `${Math.round(top)}px`
          leader.style.display = ''
          leader.setAttribute('x1', String(x))
          leader.setAttribute('y1', String(y))
          leader.setAttribute('x2', String(right ? left : left + width))
          leader.setAttribute('y2', String(Math.round(top + height / 2)))
          return
        }
      }
    }
    label.hidden = true
    leader.style.display = 'none'
  }

  private getRay(event: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect()
    this.pointer.set((event.clientX - rect.left) / this.width * 2 - 1, 1 - (event.clientY - rect.top) / this.height * 2)
    this.raycaster.setFromCamera(this.pointer, this.activeCamera)
    return this.raycaster.ray
  }

  private onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || this.view === 'ears') return
    const ray = this.getRay(event)
    let nearest: SourceView | undefined
    let threshold = .46 ** 2
    for (const source of this.views.values()) {
      const distance = ray.distanceSqToPoint(source.visual.body.position)
      if (distance >= threshold) continue
      nearest = source
      threshold = distance
    }
    if (!nearest) return
    const { x, y, z } = nearest.visual.body.position
    this.dragPlane.constant = -y
    const hit = ray.intersectPlane(this.dragPlane, this.intersection)
    this.drag = { source: nearest, id: event.pointerId, y: event.clientY, startY: y, offsetX: hit ? x - hit.x : 0, offsetZ: hit ? z - hit.z : 0 }
    this.canvas.setPointerCapture(event.pointerId)
    this.canvas.focus({ preventScroll: true })
    this.orbit.enabled = false
    event.stopImmediatePropagation()
    this.choose(nearest.emitter.slot)
  }

  private onPointerMove = (event: PointerEvent) => {
    const drag = this.drag
    if (!drag || event.pointerId !== drag.id) return
    if (event.shiftKey) positionEmitter(drag.source.emitter, this.project, this.beat, { y: drag.startY + (drag.y - event.clientY) * .031 })
    else {
      const point = this.getRay(event).intersectPlane(this.dragPlane, this.intersection)
      if (!point) return
      positionEmitter(drag.source.emitter, this.project, this.beat, { x: point.x + drag.offsetX, z: point.z + drag.offsetZ })
    }
    this.invalidate()
    this.changed()
  }

  private finishDrag = () => {
    if (!this.drag) return
    this.drag = undefined
    this.orbit.enabled = this.view === 'persp'
  }

  private moveListener(dt: number) {
    const listener = this.project.listener
    const keys = this.pressed
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'))
    const side = Number(keys.has('KeyD')) - Number(keys.has('KeyA'))
    const up = Number(keys.has('KeyE')) - Number(keys.has('KeyQ'))
    const sin = Math.sin(listener.yaw)
    const cos = Math.cos(listener.yaw)
    const stride = dt * 2.8
    listenerOffset.x = listener.x + (forward * sin + side * cos) * stride
    listenerOffset.y = listener.y + up * stride
    listenerOffset.z = listener.z + (-forward * cos + side * sin) * stride
    Object.assign(listener, contain(listenerOffset, this.project.room))
    listener.yaw += dt * (Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft')))
    listener.pitch = clamp(listener.pitch + dt * (Number(keys.has('ArrowUp')) - Number(keys.has('ArrowDown'))), -1.52, 1.52)
    listener.roll = clamp((listener.roll ?? 0) + dt * (Number(keys.has('KeyZ')) - Number(keys.has('KeyC'))), -1.52, 1.52)
    this.invalidate()
  }
}
