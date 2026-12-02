import * as C from 'cesium'
import { readonly, shallowRef } from 'vue'
import { getActiveThreeBenchModel } from '@/modules/rock/three-bench-resource'
import profile from '@/modules/face-sketch/tunnel-normal-sections.json'
import { BENCH_RESPONSE_URL, parseBenchResponse, stressColorIndex, stressPalette, type BenchResponseData, type BenchResponseStage, type BenchResponseScheme } from '@/modules/rock/bench-response-data'
import bench from '@/modules/rock/three-bench.metadata.json'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { excavationSectionPoint } from './ExcavationSectionFrame'
import { markTaskStationCamera } from './TaskCameraView'
import { fitTaskCameraToViewport } from './TaskViewport'
import { createTaskReviewOrbit } from './TaskReviewOrbit'
import { suspendExcavationRockCutaway } from './ExcavationRockCutaway'
import { createScreenSpaceEventHandler } from '@/platform/input/ScreenSpaceEventRegistry'

const stageLabels = { 'upper-support': '上台阶初支后', 'middle-excavated': '中台阶开挖后' }
const archColor = C.Color.fromCssColorString('#edbf68')
const wallColor = C.Color.fromCssColorString('#7fd4d6')
const colors = stressPalette.map(color => C.Color.fromCssColorString(color).withAlpha(.86))
const responseMarkers = { crown: '拱顶', springline: '右拱脚' }
export type BenchResponseFinalPoint = keyof typeof responseMarkers
let active: ReturnType<typeof installBenchResponse> | undefined
export function currentBenchResponse(taskId: string) {
  return active?.taskId === taskId ? active : undefined
}

function meshInstance(points: C.Cartesian3[], color: C.Color) {
  const positions = new Float64Array(points.length * 3)
  points.forEach(({ x, y, z }, index) => positions.set([x, y, z], index * 3))
  const attributes = new C.GeometryAttributes()
  attributes.position = new C.GeometryAttribute({
    componentDatatype: C.ComponentDatatype.DOUBLE, componentsPerAttribute: 3, values: positions,
  })
  const geometry = new C.Geometry({
    attributes,
    primitiveType: C.PrimitiveType.TRIANGLES,
    boundingSphere: C.BoundingSphere.fromPoints(points),
  })
  return new C.GeometryInstance({ geometry, attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(color) } })
}

export function installBenchResponse(viewer: C.Viewer, taskId: string, anchor: number) {
  const excavation = getActiveThreeBenchModel()
  const section = profile.sections.find(item => item.distanceM === bench.middleFront)!
  if (!excavation?.ready) throw Error('三台阶源模型尚未就绪')
  const orbit = createTaskReviewOrbit(viewer)
  const station = anchor + section.distanceM
  const phase = shallowRef<BenchResponseStage>('upper-support')
  const scheme = shallowRef<BenchResponseScheme>('ivb-arch')
  const data = shallowRef<BenchResponseData>()
  const stressVisible = shallowRef(true)
  const pointFocus = shallowRef<BenchResponseFinalPoint>()
  const issue = shallowRef('')
  const controller = new AbortController()
  const primitives: C.Primitive[] = []
  const entities: C.Entity[] = []
  const stress = new Map<string, C.Primitive>()
  const activeScheme = () => data.value?.schemes.find(entry => entry.id === scheme.value)
  let midWalls: C.Primitive | undefined
  let midWallLabel: C.Entity | undefined
  let restoreCutaway: (() => void) | undefined
  let orbitSuspendedCutaway = false
  let markerHandler: ReturnType<typeof createScreenSpaceEventHandler> | undefined
  const referencePoints = new Map<BenchResponseFinalPoint, C.Entity>()
  const supports = {
    upper: { start: anchor, end: anchor + bench.upperFront - 3 },
    middle: { start: anchor, end: anchor + bench.middleFront - 2 },
  }
  const draw = (instances: C.GeometryInstance[], translucent: boolean) => {
    const primitive = viewer.scene.primitives.add(new C.Primitive({
      geometryInstances: instances,
      appearance: new C.PerInstanceColorAppearance({ flat: true, translucent, closed: false }),
      asynchronous: false,
    }))
    primitives.push(primitive)
    return primitive
  }
  const world = (offset: number, x: number, z: number) => C.Matrix4.multiplyByPoint(
    excavation.modelMatrix, excavationSectionPoint(profile.sections[offset], x, z), new C.Cartesian3(),
  )
  const caption = (where: C.Cartesian3, text: string, color: C.Color) => {
    const entity = viewer.entities.add({ position: where, label: {
      text, fillColor: color, font: '600 14px Microsoft YaHei', showBackground: true,
      backgroundColor: C.Color.fromCssColorString('#123141'), pixelOffset: new C.Cartesian2(0, -12),
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    } })
    entities.push(entity)
    return entity
  }
  function lineBand(outline: BenchResponseData['outline'], lower: number, upper: number, end: number, color: C.Color) {
    const points: C.Cartesian3[] = []
    const inside = (z: number) => z >= lower && z <= upper
    for (let index = 0; index < outline.length; index++) {
      const [x1, z1] = outline[index]
      const [x2, z2] = outline[(index + 1) % outline.length]
      if (!inside(z1) || !inside(z2)) continue
      for (let offset = 0; offset < end; offset++) {
        const a = world(offset, .979 * x1, .979 * z1)
        const b = world(offset, .979 * x2, .979 * z2)
        const c = world(offset + 1, .979 * x2, .979 * z2)
        const d = world(offset + 1, .979 * x1, .979 * z1)
        points.push(a, b, c, a, c, d)
      }
    }
    return draw([meshInstance(points, color)], false)
  }
  function refresh() {
    for (const [id, slice] of stress) slice.show = `${scheme.value}/${phase.value}` === id && stressVisible.value
    if (midWalls) midWalls.show = phase.value === 'middle-excavated'
    if (midWallLabel) midWallLabel.show = phase.value === 'middle-excavated'
    for (const [id, marker] of referencePoints) {
      marker.show = stressVisible.value
      marker.point!.pixelSize = new C.ConstantProperty(pointFocus.value === id ? 15 : 8)
      marker.point!.color = new C.ConstantProperty(pointFocus.value === id ? archColor : C.Color.WHITE)
    }
    viewer.scene.requestRender()
  }
  const clear = () => {
    markerHandler?.destroy()
    markerHandler = undefined
    if (viewer.isDestroyed()) return
    for (const primitive of primitives.splice(0)) viewer.scene.primitives.remove(primitive)
    for (const entity of entities.splice(0)) viewer.entities.remove(entity)
    stress.clear()
    referencePoints.clear()
    viewer.scene.requestRender()
  }
  const ready = (async () => {
    try {
      const response = await fetch(BENCH_RESPONSE_URL, { signal: controller.signal })
      if (!response.ok) throw Error(`施工步计算结果不可用（HTTP ${response.status}）`)
      const result = parseBenchResponse(await response.json(), station)
      if (controller.signal.aborted || viewer.isDestroyed()) return
      const worldPoints = result.points.map(([x, z]) => world(section.distanceM, x, z))
      for (const thickness of result.schemes) for (const state of thickness.stages) {
        const bins = stressPalette.map(() => [] as C.Cartesian3[])
        state.sigmaZMPa.forEach((value, index) => {
          if (value === null) return
          const vertices = result.elements[index].map(i => worldPoints[i])
          bins[stressColorIndex(value, result.stressRangeMPa)].push(...vertices)
        })
        stress.set(`${thickness.id}/${state.id}`,
          draw(bins.flatMap((points, index) => points.length ? [meshInstance(points, colors[index])] : []), true))
      }
      const [lower, upper] = result.benchElevations
      lineBand(result.outline, upper, Number.POSITIVE_INFINITY, supports.upper.end - anchor, archColor)
      midWalls = lineBand(result.outline, lower, upper, supports.middle.end - anchor, wallColor)
      caption(world(8, 0, 7.6), '上台阶拱部喷层示意', archColor)
      midWallLabel = caption(world(3, 0, 2.5), '后方中台阶侧墙示意', wallColor)
      caption(world(section.distanceM, 0, result.bounds[3]), chainageService.format(station) + ' 断面 · 计算示例', C.Color.WHITE)
      const marker = (id: BenchResponseFinalPoint, [x, z]: [number, number]) => {
        const pin = caption(world(section.distanceM, x, z), responseMarkers[id], C.Color.WHITE)
        pin.point = new C.PointGraphics({ outlineWidth: 2, outlineColor: C.Color.fromCssColorString('#102735'),
          disableDepthTestDistance: Number.POSITIVE_INFINITY })
        pin.label!.pixelOffset = new C.ConstantProperty(new C.Cartesian2(id === 'springline' ? 28 : 0, -16))
        referencePoints.set(id, pin)
      }
      marker('crown', result.crown)
      marker('springline', result.springline.center)
      markerHandler = createScreenSpaceEventHandler('task.bench-response-pick', viewer.canvas)
      markerHandler.setInputAction(({ position }: { position: C.Cartesian2 }) => {
        if (!stressVisible.value) return
        const picked = viewer.scene.drillPick(position, 8).map(candidate => candidate.id)
        const point = [...referencePoints].find(([, entity]) => picked.includes(entity))
        if (point) {
          pointFocus.value = point[0]
          refresh()
        }
      }, C.ScreenSpaceEventType.LEFT_CLICK)
      data.value = result
      refresh()
    } catch (error) {
      if (controller.signal.aborted) return
      clear()
      issue.value = error instanceof Error ? error.message : String(error)
    }
  })()
  const review = {
    taskId, station, ready, data: readonly(data), phase: readonly(phase), scheme: readonly(scheme), stressVisible: readonly(stressVisible), issue: readonly(issue),
    stageLabels, supports, orbit,
    select(id: BenchResponseStage) {
      if (!activeScheme()?.stages.some(entry => entry.id === id)) throw Error('当前断面没有该施工步计算结果')
      phase.value = id
      refresh()
    },
    selectScheme(id: BenchResponseScheme) {
      if (!data.value?.schemes.some(entry => entry.id === id)) throw Error('当前断面没有该喷层厚度算例')
      scheme.value = id
      refresh()
    },
    focusPoint(point: BenchResponseFinalPoint) {
      if (!referencePoints.has(point)) throw Error('当前断面没有该计算参照点')
      pointFocus.value = point
      refresh()
    },
    showStress(visible: boolean) { stressVisible.value = visible; refresh() },
    locate(view: 'section' | 'longitudinal') {
      orbit.reset()
      orbitSuspendedCutaway = false
      const local = chainageService.positionWithHeadingAt(station)!
      const cross = view === 'section'
      if (!cross && view !== 'longitudinal') throw Error('可选断面或纵向取景')
      if (cross) restoreCutaway ??= suspendExcavationRockCutaway(viewer)
      else {
        restoreCutaway?.()
        restoreCutaway = undefined
      }
      const sphere = new C.BoundingSphere(world(cross ? section.distanceM : 4, 0, 2.4), cross ? 18 : 19)
      viewer.camera.cancelFlight()
      viewer.camera.viewBoundingSphere(sphere, new C.HeadingPitchRange(local.heading + (cross ? .13 : 1.17), cross ? -.12 : -.30, 65))
      viewer.camera.lookAtTransform(C.Matrix4.IDENTITY)
      markTaskStationCamera(viewer)
      fitTaskCameraToViewport(viewer, sphere)
      viewer.scene.requestRender()
    },
    orbitAround() {
      if (!data.value) throw Error('分步计算断面尚未就绪')
      const local = chainageService.positionWithHeadingAt(station)!
      const sphere = new C.BoundingSphere(world(section.distanceM, 0, 2.4), 18)
      orbitSuspendedCutaway = !restoreCutaway || orbitSuspendedCutaway
      restoreCutaway ??= suspendExcavationRockCutaway(viewer)
      try {
        return orbit.start(sphere, local.heading + .6, -.25, 67)
      } catch (error) {
        if (orbitSuspendedCutaway) {
          restoreCutaway?.()
          restoreCutaway = undefined
          orbitSuspendedCutaway = false
        }
        throw error
      }
    },
    restoreOrbit() {
      orbit.restore()
      if (!orbitSuspendedCutaway) return
      restoreCutaway?.()
      restoreCutaway = undefined
      orbitSuspendedCutaway = false
    },
    inspect() {
      const result = data.value
      const variant = activeScheme()
      const current = variant?.stages.find(entry => entry.id === phase.value)
      const other = variant?.stages[0]
      const caseComparison = result?.schemes.map(entry => {
        const stage = entry.stages.find(s => s.id === phase.value)!
        return { id: entry.id, template: entry.template, thicknessMm: entry.thicknessMm, source: entry.source,
          crownSettlementMm: stage.crownSettlementMm, rightSpringlineRockSigmaZMPa: stage.rightSpringlineRockSigmaZMPa }
      })
      return {
        station, phase: phase.value, label: stageLabels[phase.value], source: BENCH_RESPONSE_URL,
        scenario: result?.scenario, basis: result?.kind, stressVisible: stressVisible.value, pointFocus: pointFocus.value,
        scheme: variant && { id: variant.id, template: variant.template, thicknessMm: variant.thicknessMm, source: variant.source },
        caseComparison,
        meshSensitivity: result?.meshChecks.sensitivity.filter(entry => entry.stage === phase.value),
        observation: current && { removed: current.removed, crownSettlementMm: current.crownSettlementMm,
          rightSpringlineRockSigmaZMPa: current.rightSpringlineRockSigmaZMPa },
        changeSinceUpper: current && other && {
          crownSettlementMm: current.crownSettlementMm - other.crownSettlementMm,
          rightSpringlineRockSigmaZMPa: current.rightSpringlineRockSigmaZMPa - other.rightSpringlineRockSigmaZMPa,
        },
        schematicSupport: { upper: supports.upper, middle: phase.value === 'middle-excavated' ? supports.middle : undefined },
        stressRangeMPa: result?.stressRangeMPa,
        issue: issue.value || undefined,
      }
    },
    dispose() {
      orbit.reset()
      controller.abort()
      if (active === review) active = undefined
      restoreCutaway?.()
      clear()
    },
  }
  active = review
  return review
}
