import * as C from 'cesium'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { getActiveThreeBenchModel, isThreeBenchResourceId } from '@/modules/rock/three-bench-resource'
import bench from '@/modules/rock/three-bench.metadata.json'
import { getTestSectionSupportModels, getTestSectionSupportSummaries } from '@/modules/support/test-section-resource'
import { getFocusedTunnelSegment, getTunnelGlbSegment } from '@/utils/Common/DrawLine'
import { captureTaskViewportTarget, fitTaskCameraToViewport } from './TaskViewport'
import { getActiveJetFan, getJetFanPlacement, JET_FAN_ID } from '@/modules/ventilation/axial-fan-resource'

const active = new WeakMap<C.Viewer, { restore: (camera: boolean) => void; range: { start: number; end: number } }>()
export const hasTaskTunnelSection = (viewer: C.Viewer) => active.has(viewer)

export function clearTaskTunnelSection(viewer: C.Viewer, restoreCamera = false) {
  const current = active.get(viewer)
  if (!current) return false
  active.delete(viewer)
  current.restore(restoreCamera)
  return true
}

/** Retain the far half of the original shell in a local longitudinal window. */
export function showTaskTunnelSection(viewer: C.Viewer, ids: readonly string[], chainage: number) {
  const current = active.get(viewer)
  if (current) return current.range
  const section = installTaskTunnelSection(viewer, ids, chainage, true)
  active.set(viewer, section)
  return section.range
}

export function showReviewTunnelSection(viewer: C.Viewer, ids: readonly string[], chainage: number) {
  if (active.has(viewer)) throw Error('当前视窗已有隧道侧剖')
  const section = installTaskTunnelSection(viewer, ids, chainage, false)
  active.set(viewer, section)
  return () => {
    if (active.get(viewer) === section) clearTaskTunnelSection(viewer)
  }
}

export function showHandoffTunnelSection(viewer: C.Viewer, range: { start: number; end: number }, lateralOffset: number, onClear: () => void) {
  if (active.has(viewer)) throw Error('当前视窗已有隧道侧剖')
  const datum = (range.start + range.end) / 2
  const frame = longitudinalFrame(datum, lateralOffset)
  const section = installHandoffWindow(viewer, range, datum, frame) ??
    installLongitudinalCut(viewer, range, datum, frame, { alpha: .48, nearOffset: 0, followCamera: true })
  const managed = { range, restore(camera: boolean) {
    try { section.restore(camera) }
    finally { onClear() }
  } }
  active.set(viewer, managed)
  return { frame, dispose() { if (active.get(viewer) === managed) clearTaskTunnelSection(viewer) } }
}

function installHandoffWindow(viewer: C.Viewer, range: { start: number; end: number }, datum: number, frame: C.Matrix4) {
  const index = getFocusedTunnelSegment()
  const shell = index === null ? undefined : getTunnelGlbSegment(index)
  if (!shell?.ready || shell.clippingPolygons || !C.ClippingPolygonCollection.isSupported(viewer.scene)) return
  if (index === null || range.start < 1116 + index * 500 || range.end > Math.min(9400, 1116 + (index + 1) * 500) || range.start >= range.end) {
    throw Error('侧剖窗口需要位于当前已加载的公共隧道段内')
  }
  const inverse = C.Matrix4.inverseTransformation(frame, new C.Matrix4())
  const eye = new C.Cartesian3()
  const acrossEye = () => C.Matrix4.multiplyByPoint(inverse, viewer.camera.positionWC, eye).x
  let side = acrossEye() > 0 ? 1 : -1
  const buildPolygon = () => new C.ClippingPolygon({ positions: [
    [0, range.start], [20 * side, range.start], [20 * side, range.end], [0, range.end],
  ].map(([x, chainage]) => C.Matrix4.multiplyByPoint(frame, new C.Cartesian3(x, 0, datum - chainage), new C.Cartesian3())) })
  const polygons = new C.ClippingPolygonCollection({ polygons: [buildPolygon()] })
  const originalColor = C.Color.clone(shell.color)
  const camera = viewer.camera
  const before = { destination: C.Cartesian3.clone(camera.positionWC), orientation: {
    direction: C.Cartesian3.clone(camera.directionWC), up: C.Cartesian3.clone(camera.upWC),
  } }
  const restoreViewport = captureTaskViewportTarget(viewer)
  shell.clippingPolygons = polygons
  shell.color = originalColor.withAlpha(.42)
  const stop = viewer.scene.preUpdate.addEventListener(() => {
    if (polygons.isDestroyed()) return
    const across = acrossEye()
    const nextSide = Math.abs(across) < 2 ? side : across > 0 ? 1 : -1
    if (side === nextSide) return
    side = nextSide
    polygons.removeAll()
    polygons.add(buildPolygon())
  })
  viewer.scene.requestRender()
  return { range, restore(restoreCamera: boolean) {
    stop()
    if (viewer.isDestroyed()) return
    if (!shell.isDestroyed() && shell.clippingPolygons === polygons) {
      shell.clippingPolygons = undefined
      shell.color = originalColor
    }
    if (restoreCamera) {
      camera.cancelFlight()
      camera.setView(before)
      restoreViewport()
    }
    viewer.scene.requestRender()
  } }
}

function installTaskTunnelSection(viewer: C.Viewer, ids: readonly string[], chainage: number, reframe: boolean) {
  const excavation = ids.some(isThreeBenchResourceId) ? getActiveThreeBenchModel() : undefined
  const support = getTestSectionSupportSummaries(ids)[0]
  const supportModels = getTestSectionSupportModels(ids).filter(model => model.ready)
  const index = getFocusedTunnelSegment()
  const shell = index === null ? undefined : getTunnelGlbSegment(index)
  const station = chainageService.positionWithHeadingAt(chainage)
  if (!excavation?.ready || !support || !supportModels.length || !shell?.ready || index === null || !station) {
    throw Error('侧面剖切需要已装配的三台阶、后方支护和当前公共隧道段')
  }
  const jet = ids.includes(JET_FAN_ID) ? getActiveJetFan() : undefined
  const jetStation = jet?.ready ? getJetFanPlacement()?.chainage : undefined
  const first = Math.min(chainage-support.lengthM,jetStation===undefined ? chainage : jetStation-1.5)
  const last = Math.max(chainage+bench.end,jetStation===undefined ? chainage : jetStation+1.5)
  const start = Math.max(1116 + index * 500, first - 2)
  const end = Math.min(9400, 1116 + (index + 1) * 500, last + 2)
  if (start > first || end < last) {
    throw Error('当前隧道段边界穿过装配范围，请选用同一公共隧道段内的工点')
  }
  const frame = longitudinalFrame(chainage)
  const fit = reframe ? () => {
    const sphere = C.BoundingSphere.fromBoundingSpheres([excavation.boundingSphere,
      ...supportModels.map(model => model.boundingSphere), ...(jet?.ready ? [jet.boundingSphere] : [])])
    viewer.camera.cancelFlight()
    viewer.camera.viewBoundingSphere(sphere, new C.HeadingPitchRange(station.heading + 1.38, -.28, Math.max(38, sphere.radius * 2.55)))
    viewer.camera.lookAtTransform(C.Matrix4.IDENTITY)
    fitTaskCameraToViewport(viewer, sphere)
  } : undefined
  return installLongitudinalCut(viewer, { start, end }, chainage, frame, {
    nearOffset: -.65, alpha: reframe ? .62 : Math.min(shell.color.alpha, .24), fit,
  })
}

function longitudinalFrame(at: number, offset = 0) {
  const station = chainageService.positionWithHeadingAt(at)
  const origin = chainageService.worldPositionAt(at)
  if (!station || !origin) throw Error('隧道纵剖超出 YK 中线范围')
  const { heading } = station
  const enu = C.Transforms.eastNorthUpToFixedFrame(origin)
  const rotation = C.Matrix3.fromColumnMajorArray([
    Math.cos(heading), -Math.sin(heading), 0,
    0, 0, 1,
    -Math.sin(heading), -Math.cos(heading), 0,
  ])
  const translation = new C.Cartesian3(offset * Math.cos(heading), -offset * Math.sin(heading), 0)
  return C.Matrix4.multiply(enu, C.Matrix4.fromRotationTranslation(rotation, translation), new C.Matrix4())
}

function installLongitudinalCut(viewer: C.Viewer, range: { start: number; end: number }, datum: number, frame: C.Matrix4,
  { alpha, nearOffset, followCamera, fit }: { alpha: number; nearOffset: number; followCamera?: boolean; fit?: () => void }) {
  const index = getFocusedTunnelSegment()
  const shell = index === null ? undefined : getTunnelGlbSegment(index)
  const collection = shell?.clippingPlanes
  if (index === null || !shell?.ready || !collection?.enabled || !collection.unionClippingRegions ||
      range.start < 1116 + index * 500 || range.end > Math.min(9400, 1116 + (index + 1) * 500) || range.start >= range.end) {
    throw Error('侧剖窗口需要位于当前已加载的公共隧道段内')
  }
  const origin = C.Matrix4.getTranslation(frame, new C.Cartesian3())
  const lateral = C.Matrix4.multiplyByPointAsVector(frame, C.Cartesian3.UNIT_X, new C.Cartesian3())
  const along = C.Matrix4.multiplyByPointAsVector(frame, new C.Cartesian3(0, 0, -1), new C.Cartesian3())
  const opposite = (vector: C.Cartesian3) => C.Cartesian3.negate(vector, new C.Cartesian3())
  const atDistance = (vector: C.Cartesian3, distance: number) => C.Cartesian3.add(origin,
    C.Cartesian3.multiplyByScalar(vector, distance, new C.Cartesian3()), new C.Cartesian3())
  const clippingFrame = C.Matrix4.multiply(shell.modelMatrix, collection.modelMatrix, new C.Matrix4())
  const inverse = C.Matrix4.inverse(clippingFrame, new C.Matrix4())
  const localPlane = (point: C.Cartesian3, normal: C.Cartesian3) => {
    const plane = C.Plane.transform(C.Plane.fromPointNormal(point, normal), inverse)
    return new C.ClippingPlane(plane.normal, plane.distance)
  }
  const camera = viewer.camera
  const before = { destination: C.Cartesian3.clone(camera.positionWC), orientation: {
    direction: C.Cartesian3.clone(camera.directionWC), up: C.Cartesian3.clone(camera.upWC),
  } }
  const restoreViewport = captureTaskViewportTarget(viewer)
  const original = { color: C.Color.clone(shell.color), edgeColor: C.Color.clone(collection.edgeColor), edgeWidth: collection.edgeWidth }
  const added: C.ClippingPlane[] = []
  let stopFollowing: (() => void) | undefined
  const restore = (restoreCamera: boolean) => {
    stopFollowing?.()
    if (viewer.isDestroyed()) return
    if (!shell.isDestroyed() && !collection.isDestroyed()) {
      added.forEach(plane => collection.remove(plane))
      collection.edgeColor = original.edgeColor
      collection.edgeWidth = original.edgeWidth
      shell.color = original.color
    }
    if (restoreCamera) {
      camera.cancelFlight()
      camera.setView(before)
      restoreViewport()
    }
    viewer.scene.requestRender()
  }
  try {
    fit?.()
    const eye = new C.Cartesian3()
    const acrossEye = () => C.Cartesian3.dot(C.Cartesian3.subtract(camera.positionWC, origin, eye), lateral)
    let side = acrossEye() > 0 ? 1 : -1
    const nearPlane = () => {
      const towardCamera = side > 0 ? lateral : opposite(lateral)
      return localPlane(atDistance(towardCamera, nearOffset), opposite(towardCamera))
    }
    const lateralCut = nearPlane()
    for (const plane of [lateralCut, localPlane(atDistance(along, range.start - datum), along),
      localPlane(atDistance(along, range.end - datum), opposite(along))]) {
      collection.add(plane)
      added.push(plane)
    }
    if (followCamera) stopFollowing = viewer.scene.preUpdate.addEventListener(() => {
      const across = acrossEye()
      const nextSide = Math.abs(across) < 2 ? side : across > 0 ? 1 : -1
      if (nextSide === side) return
      side = nextSide
      const plane = nearPlane()
      lateralCut.normal = plane.normal
      lateralCut.distance = plane.distance
    })
    shell.color = (fit ? C.Color.WHITE : original.color).withAlpha(alpha)
    collection.edgeColor = C.Color.fromCssColorString('#83d8e0')
    collection.edgeWidth = 1
    viewer.scene.requestRender()
    return { restore, range }
  } catch (error) {
    restore(!!fit)
    throw error
  }
}
