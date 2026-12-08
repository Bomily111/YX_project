import * as C from 'cesium'
import { readonly, shallowRef } from 'vue'
import { getActiveThreeBenchModel } from '@/modules/rock/three-bench-resource'
import profile from '@/modules/face-sketch/tunnel-normal-sections.json'
import { BENCH_RESPONSE_URL, compareBenchStageStress, formatStressChange, newlyExcavatedColor, parseBenchResponse, pickBenchElement, stressChangeColorIndex,
  stressChangePalette, stressColorIndex, stressPalette, type BenchResponseData, type BenchResponseStage,
  type BenchResponseScheme, type BenchStressView } from '@/modules/rock/bench-response-data'
import bench from '@/modules/rock/three-bench.metadata.json'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { excavationSectionPoint } from './ExcavationSectionFrame'
import { markTaskStationCamera } from './TaskCameraView'
import { fitTaskCameraToViewport } from './TaskViewport'
import { createTaskReviewOrbit } from './TaskReviewOrbit'
import type { ReviewLabelLayout } from './ConstructionReviewLabelLayout'
import { suspendExcavationRockCutaway } from './ExcavationRockCutaway'
import { createScreenSpaceEventHandler, modelControlPivotPickId } from '@/platform/input/ScreenSpaceEventRegistry'

const stageLabels = { 'upper-support': '上台阶初支后', 'middle-excavated': '中台阶开挖后' }
const archColor = C.Color.fromCssColorString('#edbf68')
const wallColor = C.Color.fromCssColorString('#7fd4d6')
const colors = stressPalette.map(color => C.Color.fromCssColorString(color).withAlpha(.86))
const changeColors = stressChangePalette.map(color => C.Color.fromCssColorString(color).withAlpha(.91))
const excavationColor = C.Color.fromCssColorString(newlyExcavatedColor).withAlpha(.69)
const responseMarkers = { crown: '拱顶', springline: '右拱脚' }
export type BenchResponseFinalPoint = keyof typeof responseMarkers
let active: ReturnType<typeof installBenchResponse> | undefined
export function currentBenchResponse(taskId: string) {
  return active?.taskId === taskId ? active : undefined
}

function meshInstance(points: C.Cartesian3[], color: C.Color, id?: string) {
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
  return new C.GeometryInstance({ geometry, id, attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(color) } })
}

export function installBenchResponse(viewer: C.Viewer, taskId: string, anchor: number, labelLayout?: ReviewLabelLayout) {
  const excavation = getActiveThreeBenchModel()
  const section = profile.sections.find(item => item.distanceM === bench.middleFront)!
  if (!excavation?.ready) throw Error('三台阶源模型尚未就绪')
  const orbit = createTaskReviewOrbit(viewer, labelLayout?.schedule)
  const station = anchor + section.distanceM
  const phase = shallowRef<BenchResponseStage>('upper-support')
  const stressView = shallowRef<BenchStressView>('phase')
  const scheme = shallowRef<BenchResponseScheme>('ivb-arch')
  const data = shallowRef<BenchResponseData>()
  const differences = shallowRef<ReturnType<typeof compareBenchStageStress>>()
  const stressVisible = shallowRef(true)
  const pointFocus = shallowRef<BenchResponseFinalPoint>()
  const selectedCell = shallowRef<number>()
  const issue = shallowRef('')
  const controller = new AbortController()
  const primitives: C.Primitive[] = []
  const entities: C.Entity[] = []
  const contextLabels = viewer.entities.values.filter(entity => entity.properties?.excavationSupportContext?.getValue())
  const stress = new Map<string, C.Primitive>()
  const activeScheme = () => data.value?.schemes.find(entry => entry.id === scheme.value)
  const activeDifference = () => differences.value?.cases.find(entry => entry.id === scheme.value)
  const displayPhase = () => stressView.value === 'change' ? 'middle-excavated' : phase.value
  const cellShown = (index: number) => {
    if (stressView.value === 'change') {
      const difference = activeDifference()
      return typeof difference?.values[index] === 'number' || difference?.excavated[index] === true
    }
    return typeof activeScheme()?.stages.find(stage => stage.id === phase.value)?.sigmaZMPa[index] === 'number'
  }
  let midWalls: C.Primitive | undefined
  let midWallLabel: C.Entity | undefined
  let sectionLabel: C.Entity | undefined
  let cellOutline: C.Entity | undefined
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
    const showingChange = stressView.value === 'change'
    const currentPhase = displayPhase()
    const activeId = `${scheme.value}/${showingChange ? 'change' : currentPhase}`
    for (const [id, slice] of stress) slice.show = activeId === id && stressVisible.value
    if (midWalls) midWalls.show = currentPhase === 'middle-excavated'
    if (midWallLabel) midWallLabel.show = currentPhase === 'middle-excavated'
    const caption = `${chainageService.format(station)} ${showingChange ? '竖向应力变化 · Δσz' : '断面 · 计算示例'}`
    if (sectionLabel?.label && sectionLabel.label.text?.getValue(viewer.clock.currentTime) !== caption) {
      sectionLabel.label.text = new C.ConstantProperty(caption)
    }
    if (cellOutline) {
      const triangle = selectedCell.value === undefined ? undefined : data.value?.elements[selectedCell.value]
      cellOutline.show = stressVisible.value && selectedCell.value !== undefined && cellShown(selectedCell.value)
      if (triangle && data.value) {
        const points = triangle.map(index => world(section.distanceM, ...data.value!.points[index]))
        cellOutline.polyline!.positions = new C.ConstantProperty([...points, points[0]])
        const center = points.reduce((sum, point) => C.Cartesian3.add(sum, point, sum), new C.Cartesian3())
        cellOutline.position = new C.ConstantPositionProperty(C.Cartesian3.divideByScalar(center, points.length, center))
      }
    }
    for (const [id, marker] of referencePoints) {
      marker.show = stressVisible.value
      const selected = pointFocus.value === id
      marker.point!.pixelSize = new C.ConstantProperty(selected ? 15 : 8)
      marker.point!.color = new C.ConstantProperty(selected ? archColor : C.Color.WHITE)
      const delta = showingChange && selected && id === 'springline' ? activeDifference()?.springlineMPa : undefined
      const text = delta === undefined ? responseMarkers[id] : `${responseMarkers[id]} Δσz ${formatStressChange(delta)} MPa`
      if (marker.label!.text!.getValue(viewer.clock.currentTime) !== text) marker.label!.text = new C.ConstantProperty(text)
    }
    labelLayout?.schedule()
    viewer.scene.requestRender()
  }
  function selectCell(x: number, z: number) {
    const result = data.value
    if (!result) return
    const cell = pickBenchElement(result, x, z, cellShown)
    if (cell === undefined) return
    selectedCell.value = cell
    pointFocus.value = undefined
    refresh()
  }
  function readSelectedCell() {
    const result = data.value
    const variant = activeScheme()
    const index = selectedCell.value
    if (!result || !variant || index === undefined) return
    const center = result.elements[index].map(vertex => result.points[vertex]).reduce(
      ([x, z], [nextX, nextZ]) => [x + nextX / 3, z + nextZ / 3] as const, [0, 0] as readonly [number, number])
    const upperMPa = variant.stages[0].sigmaZMPa[index]
    const middleMPa = variant.stages[1].sigmaZMPa[index]
    return { index, center, upperMPa, middleMPa, deltaMPa: upperMPa === null || middleMPa === null ? null : middleMPa - upperMPa,
      shownInSection: cellShown(index) }
  }
  function selectSceneCell(position: C.Cartesian2) {
    const ray = viewer.camera.getPickRay(position)
    if (!ray) return
    const origin = world(section.distanceM, 0, 0)
    const lateral = C.Cartesian3.subtract(world(section.distanceM, 1, 0), origin, new C.Cartesian3())
    const up = C.Cartesian3.subtract(world(section.distanceM, 0, 1), origin, new C.Cartesian3())
    const normal = C.Cartesian3.cross(lateral, up, new C.Cartesian3())
    if (C.Cartesian3.magnitudeSquared(normal) < 1e-12) return
    C.Cartesian3.normalize(normal, normal)
    const hit = C.IntersectionTests.rayPlane(ray, C.Plane.fromPointNormal(origin, normal))
    if (!hit) return
    const offset = C.Cartesian3.subtract(hit, origin, new C.Cartesian3())
    const lateralLength = C.Cartesian3.dot(lateral, lateral), upLength = C.Cartesian3.dot(up, up)
    const mixed = C.Cartesian3.dot(lateral, up)
    const lateralDistance = C.Cartesian3.dot(offset, lateral), upDistance = C.Cartesian3.dot(offset, up)
    const determinant = lateralLength * upLength - mixed * mixed
    selectCell((lateralDistance * upLength - upDistance * mixed) / determinant,
      (upDistance * lateralLength - lateralDistance * mixed) / determinant)
  }
  const clear = () => {
    markerHandler?.destroy()
    markerHandler = undefined
    if (viewer.isDestroyed()) return
    for (const primitive of primitives.splice(0)) viewer.scene.primitives.remove(primitive)
    for (const entity of contextLabels) labelLayout?.untrack(entity)
    for (const entity of entities.splice(0)) {
      labelLayout?.untrack(entity)
      viewer.entities.remove(entity)
    }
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
      const changeData = compareBenchStageStress(result)
      const worldPoints = result.points.map(([x, z]) => world(section.distanceM, x, z))
      function drawStress(key: string, values: (number | null)[], palette: C.Color[], colorIndex: (value: number) => number, excavated?: boolean[]) {
        const bins = palette.map(() => [] as C.Cartesian3[])
        const removed: C.Cartesian3[] = []
        values.forEach((value, index) => {
          if (value === null && !excavated?.[index]) return
          const vertices = result.elements[index].map(i => worldPoints[i])
          if (value === null) removed.push(...vertices)
          else bins[colorIndex(value)].push(...vertices)
        })
        const instances = bins.flatMap((points, index) => points.length ? [meshInstance(points, palette[index], `bench-response/${key}/${index}`)] : [])
        if (removed.length) instances.push(meshInstance(removed, excavationColor, `bench-response/${key}/excavated`))
        stress.set(key, draw(instances, true))
      }
      for (const thickness of result.schemes) for (const state of thickness.stages) {
        drawStress(`${thickness.id}/${state.id}`, state.sigmaZMPa, colors, value => stressColorIndex(value, result.stressRangeMPa))
      }
      for (const entry of changeData.cases) {
        drawStress(`${entry.id}/change`, entry.values, changeColors, value => stressChangeColorIndex(value, changeData.rangeMPa[1]), entry.excavated)
      }
      const [lower, upper] = result.benchElevations
      lineBand(result.outline, upper, Number.POSITIVE_INFINITY, supports.upper.end - anchor, archColor)
      midWalls = lineBand(result.outline, lower, upper, supports.middle.end - anchor, wallColor)
      caption(world(8, 0, 7.6), '上台阶拱部喷层示意', archColor)
      midWallLabel = caption(world(3, 0, 2.5), '后方中台阶侧墙示意', wallColor)
      sectionLabel = caption(world(section.distanceM, 0, result.bounds[3]), chainageService.format(station) + ' 断面 · 计算示例', C.Color.WHITE)
      const cellColor = C.Color.fromCssColorString('#ffdf9a')
      const cellBorder = C.Color.fromCssColorString('#152630')
      cellOutline = viewer.entities.add({ name: '断面选中单元', show: false,
        point: { pixelSize: 7, color: cellColor, outlineColor: cellBorder, outlineWidth: 1.5,
          disableDepthTestDistance: Number.POSITIVE_INFINITY },
        polyline: { width: 4, arcType: C.ArcType.NONE,
          material: new C.PolylineOutlineMaterialProperty({ color: cellColor, outlineColor: cellBorder, outlineWidth: 1 }),
        },
      })
      entities.push(cellOutline)
      const marker = (id: BenchResponseFinalPoint, [x, z]: [number, number]) => {
        const pin = caption(world(section.distanceM, x, z), responseMarkers[id], C.Color.WHITE)
        pin.name = responseMarkers[id]
        pin.point = new C.PointGraphics({ outlineWidth: 2, outlineColor: C.Color.fromCssColorString('#102735'),
          disableDepthTestDistance: Number.POSITIVE_INFINITY })
        pin.label!.pixelOffset = new C.ConstantProperty(new C.Cartesian2(id === 'springline' ? 28 : 0, -16))
        referencePoints.set(id, pin)
      }
      marker('crown', result.crown)
      marker('springline', result.springline.center)
      for (const entity of entities) labelLayout?.track(entity, false, entity.position?.getValue(viewer.clock.currentTime))
      for (const entity of contextLabels) labelLayout?.track(entity, true, entity.position?.getValue(viewer.clock.currentTime))
      markerHandler = createScreenSpaceEventHandler('task.bench-response-pick', viewer.canvas)
      markerHandler.setInputAction(({ position }: { position: C.Cartesian2 }) => {
        if (!stressVisible.value) return
        let front = viewer.scene.pick(position, 1, 1)?.id
        if (front === modelControlPivotPickId) {
          // The camera draws its temporary pivot on pointer-down, above the selected surface.
          front = viewer.scene.drillPick(position, 2, 1, 1).find(pick => pick.id !== modelControlPivotPickId)?.id
        }
        if ((typeof front === 'string' && front.startsWith('bench-response/')) || front === cellOutline) {
          selectSceneCell(position)
          return
        }
        const picked = viewer.scene.drillPick(position, 8).map(candidate => candidate.id)
        const point = [...referencePoints].find(([, entity]) => picked.includes(entity))
        if (point) {
          pointFocus.value = point[0]
          selectedCell.value = undefined
          refresh()
        }
      }, C.ScreenSpaceEventType.LEFT_CLICK)
      differences.value = changeData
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
    stageLabels, supports, orbit, activeDifference, selectCell,
    clearCell() { selectedCell.value = undefined; refresh() },
    select(id: BenchResponseStage) {
      if (!activeScheme()?.stages.some(entry => entry.id === id)) throw Error('当前断面没有该施工步计算结果')
      phase.value = id
      stressView.value = 'phase'
      refresh()
    },
    selectStressView(view: BenchStressView) {
      if (view !== 'phase' && (view !== 'change' || !activeDifference())) throw Error('当前断面没有对应的应力变化视图')
      stressView.value = view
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
      selectedCell.value = undefined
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
    orbitAround(signal?: AbortSignal) {
      if (!data.value) throw Error('分步计算断面尚未就绪')
      if (signal?.aborted || viewer.canvas.ownerDocument.hidden) return Promise.resolve(false)
      const local = chainageService.positionWithHeadingAt(station)!
      const sphere = new C.BoundingSphere(world(section.distanceM, 0, 2.4), 18)
      orbitSuspendedCutaway = !restoreCutaway || orbitSuspendedCutaway
      restoreCutaway ??= suspendExcavationRockCutaway(viewer)
      try {
        return orbit.start(sphere, local.heading + .6, -.25, 67, signal)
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
      const selected = displayPhase()
      const difference = stressView.value === 'change' ? activeDifference() : undefined
      const current = variant?.stages.find(entry => entry.id === selected)
      const other = variant?.stages[0]
      const caseComparison = result?.schemes.map(entry => {
        const stage = entry.stages.find(s => s.id === selected)!
        return { id: entry.id, template: entry.template, thicknessMm: entry.thicknessMm, source: entry.source,
          crownSettlementMm: stage.crownSettlementMm, rightSpringlineRockSigmaZMPa: stage.rightSpringlineRockSigmaZMPa }
      })
      return {
        station, phase: selected, label: stageLabels[selected], stressView: stressView.value, cell: readSelectedCell(), source: BENCH_RESPONSE_URL,
        difference: difference && { extentMPa: difference.extentMPa, rangeMPa: differences.value!.rangeMPa,
          pairedCount: difference.pairedCount, excavatedCount: difference.excavatedCount, springlineMPa: difference.springlineMPa },
        scenario: result?.scenario, basis: result?.kind, stressVisible: stressVisible.value, pointFocus: pointFocus.value,
        scheme: variant && { id: variant.id, template: variant.template, thicknessMm: variant.thicknessMm, source: variant.source },
        caseComparison,
        meshSensitivity: result?.meshChecks.sensitivity.filter(entry => entry.stage === selected),
        observation: current && { removed: current.removed, crownSettlementMm: current.crownSettlementMm,
          rightSpringlineRockSigmaZMPa: current.rightSpringlineRockSigmaZMPa },
        changeSinceUpper: current && other && {
          crownSettlementMm: current.crownSettlementMm - other.crownSettlementMm,
          rightSpringlineRockSigmaZMPa: current.rightSpringlineRockSigmaZMPa - other.rightSpringlineRockSigmaZMPa,
        },
        schematicSupport: { upper: supports.upper, middle: selected === 'middle-excavated' ? supports.middle : undefined },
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
