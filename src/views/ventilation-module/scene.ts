import * as Cesium from 'cesium'
import { enableUndergroundTerrainBackground } from '@/utils/Common/UndergroundTerrain'
import { captureVentilationFrame } from './spatialFrame'
import { viewerService } from '@/platform/viewer/ViewerService'
import { createScreenSpaceEventHandler, modelControlPivotPickId } from '@/platform/input/ScreenSpaceEventRegistry'

interface ViewerSnapshot {
  backgroundColor: Cesium.Color
  light: Cesium.Light
  pickTranslucentDepth: boolean
  requestRenderMode: boolean
  maximumRenderTimeChange: number
  enableCollisionDetection: boolean
  enableInputs: boolean
  enableRotate: boolean
  enableTranslate: boolean
  enableZoom: boolean
  enableTilt: boolean
  enableLook: boolean
  zoomFactor: number
  minimumZoomDistance: number
  maximumZoomDistance: number
}

const viewerSnapshots = new WeakMap<Cesium.Viewer, ViewerSnapshot>()

const localFlightTokens = new WeakMap<Cesium.Viewer, object>()
const topicFrame = captureVentilationFrame(false)
const ventilationVectorToWorld = topicFrame.vectorToWorld
const MODEL_UP = Cesium.Cartesian3.normalize(
  ventilationVectorToWorld(Cesium.Cartesian3.UNIT_Y),
  new Cesium.Cartesian3(),
)
const MODEL_RIGHT = Cesium.Cartesian3.normalize(
  ventilationVectorToWorld(Cesium.Cartesian3.UNIT_X),
  new Cesium.Cartesian3(),
)

function cameraUpForModel(direction: Cesium.Cartesian3, modelUp = MODEL_UP, modelRight = MODEL_RIGHT) {
  let right = Cesium.Cartesian3.cross(direction, modelUp, new Cesium.Cartesian3())
  if (Cesium.Cartesian3.magnitudeSquared(right) < Cesium.Math.EPSILON8) {
    right = Cesium.Cartesian3.clone(modelRight)
  }
  Cesium.Cartesian3.normalize(right, right)
  return Cesium.Cartesian3.normalize(
    Cesium.Cartesian3.cross(right, direction, new Cesium.Cartesian3()),
    new Cesium.Cartesian3(),
  )
}

export function createVentilationViewer(container: HTMLElement): Cesium.Viewer {
  const existing = viewerService.current
  const viewer = existing
    ? viewerService.attachTo(container, 'ventilation-module')
    : viewerService.create(container, {
        owner: 'ventilation-module',
        cesium: {
          baseLayer: false as any,
          baseLayerPicker: false,
          geocoder: false,
          timeline: false,
          animation: false,
          sceneModePicker: false,
          navigationHelpButton: false,
          homeButton: false,
          fullscreenButton: false,
          infoBox: false,
          selectionIndicator: false,
          scene3DOnly: true,
          requestRenderMode: false,
        },
      })

  const scene = viewer.scene
  const cameraController = scene.screenSpaceCameraController
  if (existing && !viewerSnapshots.has(viewer)) {
    viewerSnapshots.set(viewer, {
      backgroundColor: Cesium.Color.clone(scene.backgroundColor),
      light: scene.light,
      pickTranslucentDepth: scene.pickTranslucentDepth,
      requestRenderMode: scene.requestRenderMode,
      maximumRenderTimeChange: scene.maximumRenderTimeChange,
      enableCollisionDetection: cameraController.enableCollisionDetection,
      enableInputs: cameraController.enableInputs,
      enableRotate: cameraController.enableRotate,
      enableTranslate: cameraController.enableTranslate,
      enableZoom: cameraController.enableZoom,
      enableTilt: cameraController.enableTilt,
      enableLook: cameraController.enableLook,
      zoomFactor: cameraController.zoomFactor,
      minimumZoomDistance: cameraController.minimumZoomDistance,
      maximumZoomDistance: cameraController.maximumZoomDistance,
    })
  }
  scene.backgroundColor = Cesium.Color.fromCssColorString('#07131f')
  // 通风粒子动画和 Model.readyEvent 都依赖连续帧；离开模块时恢复主场景的按需渲染配置。
  scene.requestRenderMode = false
  // Cesium's translucent-depth pass can replay consumed compute commands
  // when the shared scene is loading terrain or models.
  scene.pickTranslucentDepth = false
  cameraController.enableCollisionDetection = false
  // 与主页面保持一致的缩放手感和距离范围。
  cameraController.zoomFactor = 1.5
  cameraController.minimumZoomDistance = 5
  cameraController.maximumZoomDistance = 50000
  scene.light = new Cesium.DirectionalLight({
    direction: new Cesium.Cartesian3(0.35, -0.8, -0.4),
    intensity: 2.2,
  })

  const credit = viewer.cesiumWidget.creditContainer as HTMLElement
  if (credit) credit.style.display = 'none'
  if (!existing) enableUndergroundTerrainBackground(viewer)
  return viewer
}

export function releaseVentilationViewer(viewer: Cesium.Viewer): void {
  // 使尚未结束的自定义飞行动画立即失效，避免离开页面后继续改写主场景相机。
  localFlightTokens.delete(viewer)
  const snapshot = viewerSnapshots.get(viewer)
  if (snapshot) {
    const scene = viewer.scene
    const controls = scene.screenSpaceCameraController
    scene.backgroundColor = snapshot.backgroundColor
    scene.light = snapshot.light
    scene.pickTranslucentDepth = snapshot.pickTranslucentDepth
    scene.requestRenderMode = snapshot.requestRenderMode
    scene.maximumRenderTimeChange = snapshot.maximumRenderTimeChange
    controls.enableCollisionDetection = snapshot.enableCollisionDetection
    controls.enableInputs = snapshot.enableInputs
    controls.enableRotate = snapshot.enableRotate
    controls.enableTranslate = snapshot.enableTranslate
    controls.enableZoom = snapshot.enableZoom
    controls.enableTilt = snapshot.enableTilt
    controls.enableLook = snapshot.enableLook
    controls.zoomFactor = snapshot.zoomFactor
    controls.minimumZoomDistance = snapshot.minimumZoomDistance
    controls.maximumZoomDistance = snapshot.maximumZoomDistance
    viewerSnapshots.delete(viewer)
    scene.requestRender()
    return
  }
  if (viewerService.currentOwner === 'ventilation-module') viewerService.destroy(viewer)
}

export function lookAtLocal(
  viewer: Cesium.Viewer,
  target: Cesium.Cartesian3,
  offset: Cesium.Cartesian3,
) {
  localFlightTokens.delete(viewer)
  viewer.camera.cancelFlight()
  const destination = Cesium.Cartesian3.add(target, offset, new Cesium.Cartesian3())
  const direction = Cesium.Cartesian3.normalize(
    Cesium.Cartesian3.subtract(target, destination, new Cesium.Cartesian3()),
    new Cesium.Cartesian3(),
  )
  const up = cameraUpForModel(direction)
  viewer.camera.setView({
    destination,
    orientation: { direction, up },
  })
  viewer.scene.requestRender()
}

export function flyToLocal(
  viewer: Cesium.Viewer,
  target: Cesium.Cartesian3,
  offset: Cesium.Cartesian3,
  duration = 1.15,
) {
  const destination = Cesium.Cartesian3.add(target, offset, new Cesium.Cartesian3())
  const endDirection = Cesium.Cartesian3.normalize(
    Cesium.Cartesian3.subtract(target, destination, new Cesium.Cartesian3()),
    new Cesium.Cartesian3(),
  )
  const endUp = cameraUpForModel(endDirection)
  const camera = viewer.camera
  camera.cancelFlight()
  const flightToken = {}
  localFlightTokens.set(viewer, flightToken)
  const startPosition = Cesium.Cartesian3.clone(camera.positionWC)
  const startDirection = Cesium.Cartesian3.clone(camera.directionWC)
  const startUp = Cesium.Cartesian3.clone(camera.upWC)
  const startedAt = performance.now()
  const durationMs = Math.max(1, duration * 1000)
  const animate = (now: number) => {
    if (viewer.isDestroyed() || localFlightTokens.get(viewer) !== flightToken) return
    const progress = Cesium.Math.clamp((now - startedAt) / durationMs, 0, 1)
    const eased = progress < 0.5 ? 16 * progress ** 5 : 1 - ((-2 * progress + 2) ** 5) / 2
    const position = Cesium.Cartesian3.lerp(startPosition, destination, eased, new Cesium.Cartesian3())
    const direction = Cesium.Cartesian3.normalize(
      Cesium.Cartesian3.lerp(startDirection, endDirection, eased, new Cesium.Cartesian3()),
      new Cesium.Cartesian3(),
    )
    const interpolatedUp = Cesium.Cartesian3.normalize(
      Cesium.Cartesian3.lerp(startUp, endUp, eased, new Cesium.Cartesian3()),
      new Cesium.Cartesian3(),
    )
    const right = Cesium.Cartesian3.normalize(
      Cesium.Cartesian3.cross(direction, interpolatedUp, new Cesium.Cartesian3()),
      new Cesium.Cartesian3(),
    )
    const up = Cesium.Cartesian3.normalize(
      Cesium.Cartesian3.cross(right, direction, new Cesium.Cartesian3()),
      new Cesium.Cartesian3(),
    )
    camera.setView({ destination: position, orientation: { direction, up } })
    viewer.scene.requestRender()
    if (progress < 1) requestAnimationFrame(animate)
    else localFlightTokens.delete(viewer)
  }
  requestAnimationFrame(animate)
}

/**
 * 工程模型查看器控制：
 * - 左键：围绕鼠标落点旋转（空白处使用当前观察平面）
 * - 中键 / 右键 / Shift+左键：平移
 * - 滚轮：朝鼠标指向的位置缩放
 * - 双指：缩放并平移
 *
 * 隧道虽然已锚定到真实地理坐标，但交互仍按原工程模型的局部 Y-up
 * 坐标进行环绕，保持加入地形前的旋转手感。
 */
export interface ModelControlFrame {
  up: Cesium.Cartesian3
  right: Cesium.Cartesian3
  orbitSign?: 1 | -1
  centerOrbitOnPivot?: boolean
  toLocal: (position: Cesium.Cartesian3) => Cesium.Cartesian3
  toWorld: (position: Cesium.Cartesian3) => Cesium.Cartesian3
}

export function installModelControls(
  viewer: Cesium.Viewer,
  getDefaultFocus: () => Cesium.Cartesian3,
  onFocusChange?: (focus: Cesium.Cartesian3) => void,
  frame: ModelControlFrame = {
    up: MODEL_UP,
    right: MODEL_RIGHT,
    orbitSign: -1,
    centerOrbitOnPivot: true,
    toLocal: topicFrame.toLocal,
    toWorld: topicFrame.toWorld,
  },
  owner = 'ventilation.camera-controls',
) {
  const scene = viewer.scene
  const camera = viewer.camera
  const canvas = scene.canvas
  const controller = scene.screenSpaceCameraController
  controller.enableInputs = false
  controller.enableRotate = false
  controller.enableTranslate = false
  controller.enableZoom = false
  controller.enableTilt = false
  controller.enableLook = false

  const MIN_DISTANCE = 1.5
  const MAX_DISTANCE = 50000
  const ORBIT_SPEED = 0.0042
  const PAN_SPEED = 0.00125
  const ZOOM_IN_FACTOR = 0.86
  const ZOOM_OUT_FACTOR = 1.16
  const pivot = Cesium.Cartesian3.clone(getDefaultFocus())
  const lastPointer = new Cesium.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2)
  const handler = createScreenSpaceEventHandler(owner, canvas)
  const pivotPoints = scene.primitives.add(new Cesium.PointPrimitiveCollection())
  const pivotPoint = pivotPoints.add({
    id: modelControlPivotPickId,
    position: pivot,
    pixelSize: 14,
    color: Cesium.Color.fromCssColorString('#00eaff').withAlpha(0.92),
    outlineColor: Cesium.Color.fromCssColorString('#00101f').withAlpha(0.95),
    outlineWidth: 3,
    disableDepthTestDistance: Number.POSITIVE_INFINITY,
    show: false,
  })
  let mode: 'orbit' | 'pan' | null = null
  let pinching = false
  let hidePivotTimer: ReturnType<typeof setTimeout> | undefined

  const publishFocus = (focus: Cesium.Cartesian3, hold = 700) => {
    Cesium.Cartesian3.clone(focus, pivot)
    pivotPoint.position = Cesium.Cartesian3.clone(focus)
    pivotPoint.show = true
    if (hidePivotTimer) clearTimeout(hidePivotTimer)
    if (hold > 0) {
      hidePivotTimer = setTimeout(() => {
        pivotPoint.show = false
        scene.requestRender()
      }, hold)
    }
    onFocusChange?.(Cesium.Cartesian3.clone(focus))
    scene.requestRender()
  }

  const copyPointer = (position?: Cesium.Cartesian2) => {
    if (position) Cesium.Cartesian2.clone(position, lastPointer)
  }

  const midpoint = (a: Cesium.Cartesian2, b: Cesium.Cartesian2) => new Cesium.Cartesian2(
    (a.x + b.x) * 0.5,
    (a.y + b.y) * 0.5,
  )

  const setLookAt = (position: Cesium.Cartesian3, target: Cesium.Cartesian3) => {
    const direction = Cesium.Cartesian3.normalize(
      Cesium.Cartesian3.subtract(target, position, new Cesium.Cartesian3()),
      new Cesium.Cartesian3(),
    )
    const up = cameraUpForModel(direction, frame.up, frame.right)
    camera.setView({ destination: position, orientation: { direction, up } })
  }

  const pointOnViewPlane = (screenPosition: Cesium.Cartesian2, reference: Cesium.Cartesian3) => {
    const ray = camera.getPickRay(screenPosition)
    if (!ray) return undefined
    const plane = Cesium.Plane.fromPointNormal(reference, camera.directionWC)
    return Cesium.IntersectionTests.rayPlane(ray, plane, new Cesium.Cartesian3())
  }

  const pickWorld = (screenPosition: Cesium.Cartesian2, fallback = true) => {
    let picked: Cesium.Cartesian3 | undefined
    const hit = scene.pick(screenPosition)?.primitive
    if (hit instanceof Cesium.PointPrimitive) {
      picked = hit.position
    } else if (hit instanceof Cesium.Model && !scene.pickTranslucentDepth && hit.color?.alpha < 1) {
      // The opaque depth behind a translucent lining may belong to terrain.
      return pointOnViewPlane(screenPosition, pivot)
    } else if (hit && scene.pickPositionSupported) {
      try {
        picked = scene.pickPosition(screenPosition)
      } catch {
        // 模型尚未完成深度写入时退回当前观察平面。
      }
    }
    const pickLimit = Math.min(MAX_DISTANCE, Math.max(100, Cesium.Cartesian3.distance(camera.positionWC, pivot) * 4))
    if (picked && Cesium.Cartesian3.distance(camera.positionWC, picked) <= pickLimit) return Cesium.Cartesian3.clone(picked)
    return fallback ? pointOnViewPlane(screenPosition, pivot) : undefined
  }

  const begin = (nextMode: 'orbit' | 'pan', event: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
    localFlightTokens.delete(viewer)
    mode = nextMode
    copyPointer(event.position)
    if (nextMode === 'orbit') {
      const nextPivot = pickWorld(event.position)
      if (nextPivot) publishFocus(nextPivot, 0)
    }
    canvas.style.cursor = nextMode === 'orbit' ? 'grabbing' : 'move'
  }

  const end = () => {
    mode = null
    canvas.style.cursor = 'grab'
    if (pivotPoint.show) publishFocus(pivot, 500)
  }

  const panByPixels = (dx: number, dy: number, target = pivot) => {
    const distance = Math.max(Cesium.Cartesian3.distance(camera.positionWC, target), MIN_DISTANCE)
    const scale = distance * PAN_SPEED
    const horizontal = Cesium.Cartesian3.multiplyByScalar(camera.rightWC, -dx * scale, new Cesium.Cartesian3())
    const vertical = Cesium.Cartesian3.multiplyByScalar(camera.upWC, dy * scale, new Cesium.Cartesian3())
    const delta = Cesium.Cartesian3.add(horizontal, vertical, new Cesium.Cartesian3())
    const position = Cesium.Cartesian3.add(camera.positionWC, delta, new Cesium.Cartesian3())
    Cesium.Cartesian3.add(target, delta, target)
    // Panning preserves the current view even after pointer zoom moved the
    // interaction pivot away from the optical axis.
    camera.setView({destination:position,orientation:{direction:Cesium.Cartesian3.clone(camera.directionWC),up:Cesium.Cartesian3.clone(camera.upWC)}})
  }

  const orbitByPixels = (dx: number, dy: number) => {
    if (dx === 0 && dy === 0) return
    const localPivot = frame.toLocal(pivot)
    const localCamera = frame.toLocal(camera.positionWC)
    const offset = Cesium.Cartesian3.subtract(localCamera, localPivot, new Cesium.Cartesian3())
    const distance = Cesium.Cartesian3.magnitude(offset)
    if (distance < Cesium.Math.EPSILON6) return
    const horizontal = Math.hypot(offset.x, offset.z)
    const yaw = Math.atan2(offset.x, offset.z) + dx * ORBIT_SPEED * (frame.orbitSign ?? 1)
    const currentPitch = Math.atan2(offset.y, horizontal)
    // A preset top view can start past the interactive pitch limit. Allow
    // movement away from the pole without clamping the first drag to the limit.
    const pitch = Cesium.Math.clamp(currentPitch + dy * ORBIT_SPEED, Math.min(-1.47, currentPitch), Math.max(1.47, currentPitch))
    const projected = Math.cos(pitch) * distance
    const localPosition = new Cesium.Cartesian3(
      localPivot.x + Math.sin(yaw) * projected,
      localPivot.y + Math.sin(pitch) * distance,
      localPivot.z + Math.cos(yaw) * projected,
    )
    const position = frame.toWorld(localPosition)
    if (frame.centerOrbitOnPivot) {
      setLookAt(position, pivot)
      return
    }
    // Rotate the viewing direction and up by the same rotation as the
    // camera position, keeping an off-centre pivot at its screen position.
    const before = Cesium.Cartesian3.subtract(camera.positionWC, pivot, new Cesium.Cartesian3())
    const after = Cesium.Cartesian3.subtract(position, pivot, new Cesium.Cartesian3())
    Cesium.Cartesian3.normalize(before, before)
    Cesium.Cartesian3.normalize(after, after)
    const axis = Cesium.Cartesian3.cross(before, after, new Cesium.Cartesian3())
    const sine = Cesium.Cartesian3.magnitude(axis)
    if (sine < Cesium.Math.EPSILON10) return
    const angle = Math.atan2(sine, Cesium.Cartesian3.dot(before, after))
    const rotation = Cesium.Matrix3.fromQuaternion(Cesium.Quaternion.fromAxisAngle(axis, angle))
    const direction = Cesium.Matrix3.multiplyByVector(rotation, camera.directionWC, new Cesium.Cartesian3())
    const up = Cesium.Matrix3.multiplyByVector(rotation, camera.upWC, new Cesium.Cartesian3())
    camera.setView({ destination: position, orientation: { direction, up } })
  }

  const zoomAt = (screenPosition: Cesium.Cartesian2, zoomIn: boolean, factor?: number) => {
    const anchor = pickWorld(screenPosition) ?? Cesium.Cartesian3.clone(pivot)
    const offset = Cesium.Cartesian3.subtract(camera.positionWC, anchor, new Cesium.Cartesian3())
    const distance = Math.max(Cesium.Cartesian3.magnitude(offset), Cesium.Math.EPSILON6)
    const nextDistance = Cesium.Math.clamp(
      distance * (factor ?? (zoomIn ? ZOOM_IN_FACTOR : ZOOM_OUT_FACTOR)),
      MIN_DISTANCE,
      MAX_DISTANCE,
    )
    if (Math.abs(nextDistance - distance) < Cesium.Math.EPSILON6) return
    Cesium.Cartesian3.multiplyByScalar(offset, nextDistance / distance, offset)
    Cesium.Cartesian3.clone(anchor, pivot)
    // 指向缩放只改变相机位置，不重新朝向拾取点；否则光标偏离屏幕中心时
    // 会产生额外的航向/俯仰变化，视觉上就像隧道随滚轮发生旋转。
    const direction = Cesium.Cartesian3.clone(camera.directionWC)
    const up = Cesium.Cartesian3.clone(camera.upWC)
    camera.setView({
      destination: Cesium.Cartesian3.add(anchor, offset, new Cesium.Cartesian3()),
      orientation: { direction, up },
    })
  }

  const move = (event: Cesium.ScreenSpaceEventHandler.MotionEvent) => {
    copyPointer(event.endPosition)
    if (!mode || pinching) return
    const dx = event.endPosition.x - event.startPosition.x
    const dy = event.endPosition.y - event.startPosition.y
    if (mode === 'orbit') orbitByPixels(dx, dy)
    else panByPixels(dx, dy)
    scene.requestRender()
  }

  const wheel = (delta: number) => {
    localFlightTokens.delete(viewer)
    zoomAt(lastPointer, delta > 0)
    scene.requestRender()
  }

  const pinchStart = (event: Cesium.ScreenSpaceEventHandler.TwoPointEvent) => {
    localFlightTokens.delete(viewer)
    pinching = true
    mode = null
    const center = midpoint(event.position1, event.position2)
    copyPointer(center)
    const nextPivot = pickWorld(center)
    if (nextPivot) publishFocus(nextPivot, 0)
  }

  const pinchMove = (event: Cesium.ScreenSpaceEventHandler.TwoPointMotionEvent) => {
    const previousCenter = midpoint(event.previousPosition1, event.previousPosition2)
    const center = midpoint(event.position1, event.position2)
    const previousDistance = Cesium.Cartesian2.distance(event.previousPosition1, event.previousPosition2)
    const distance = Cesium.Cartesian2.distance(event.position1, event.position2)
    panByPixels(center.x - previousCenter.x, center.y - previousCenter.y)
    if (previousDistance > Cesium.Math.EPSILON6 && distance > Cesium.Math.EPSILON6) {
      zoomAt(center, distance > previousDistance, previousDistance / distance)
    }
    copyPointer(center)
    scene.requestRender()
  }

  const T = Cesium.ScreenSpaceEventType
  const K = Cesium.KeyboardEventModifier
  const orbitModifiers: (Cesium.KeyboardEventModifier | undefined)[] = [undefined, K.CTRL, K.ALT]
  const allModifiers: (Cesium.KeyboardEventModifier | undefined)[] = [undefined, K.CTRL, K.SHIFT, K.ALT]
  for (const modifier of orbitModifiers) handler.setInputAction((event: any) => begin('orbit', event), T.LEFT_DOWN, modifier)
  handler.setInputAction((event: any) => begin('pan', event), T.LEFT_DOWN, K.SHIFT)
  for (const modifier of allModifiers) {
    handler.setInputAction((event: any) => begin('pan', event), T.MIDDLE_DOWN, modifier)
    handler.setInputAction((event: any) => begin('pan', event), T.RIGHT_DOWN, modifier)
    handler.setInputAction(end, T.LEFT_UP, modifier)
    handler.setInputAction(end, T.MIDDLE_UP, modifier)
    handler.setInputAction(end, T.RIGHT_UP, modifier)
    handler.setInputAction(move, T.MOUSE_MOVE, modifier)
    handler.setInputAction(wheel, T.WHEEL, modifier)
  }
  handler.setInputAction(pinchStart, T.PINCH_START)
  handler.setInputAction(pinchMove, T.PINCH_MOVE)
  handler.setInputAction(() => { pinching = false; end() }, T.PINCH_END)
  handler.setInputAction((event: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
    const target = pickWorld(event.position, false)
    if (!target) return
    const currentDistance = Cesium.Cartesian3.distance(camera.positionWC, target)
    const focusDistance = Cesium.Math.clamp(currentDistance * 0.42, 18, 900)
    const direction = Cesium.Cartesian3.clone(camera.directionWC)
    const position = Cesium.Cartesian3.subtract(
      target,
      Cesium.Cartesian3.multiplyByScalar(direction, focusDistance, new Cesium.Cartesian3()),
      new Cesium.Cartesian3(),
    )
    publishFocus(target, 1300)
    setLookAt(position, target)
    scene.requestRender()
  }, T.LEFT_DOUBLE_CLICK)

  const preventContextMenu = (event: Event) => event.preventDefault()
  canvas.addEventListener('contextmenu', preventContextMenu)
  canvas.style.cursor = 'grab'
  canvas.style.touchAction = 'none'

  return {
    isInteracting: () => mode !== null || pinching,
    getDistance: () => Cesium.Cartesian3.distance(camera.positionWC, pivot),
    setFocus(focus: Cesium.Cartesian3, showMarker = true) {
      if (showMarker) publishFocus(focus, 900)
      else {
        Cesium.Cartesian3.clone(focus, pivot)
        onFocusChange?.(Cesium.Cartesian3.clone(focus))
      }
    },
    reset() {
      Cesium.Cartesian3.clone(getDefaultFocus(), pivot)
      camera.lookAtTransform(Cesium.Matrix4.IDENTITY)
      canvas.style.cursor = 'grab'
    },
    destroy() {
      if (hidePivotTimer) clearTimeout(hidePivotTimer)
      handler.destroy()
      scene.primitives.remove(pivotPoints)
      canvas.removeEventListener('contextmenu', preventContextMenu)
      canvas.style.cursor = ''
      canvas.style.touchAction = ''
    },
  }
}
