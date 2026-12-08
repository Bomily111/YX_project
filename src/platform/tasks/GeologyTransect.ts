import * as C from 'cesium'
import { shallowRef } from 'vue'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { getDesignRockGradeSegments } from '@/utils/Common/DrawLine'
import bench from '@/modules/rock/three-bench.metadata.json'
import { activeReviewRockLayer, reviewRockLayers, selectReviewRockLayer } from '@/modules/rock/resources'
import { fusedAtlasXToDisplayStation, temDisplayRange } from '@/modules/rock/tem-display-frame'
import { fitTaskCameraToViewport } from './TaskViewport'
import { markTaskStationCamera } from './TaskCameraView'
import { createScreenSpaceEventHandler } from '@/platform/input/ScreenSpaceEventRegistry'
import { applyTaskVolumeWindow } from './TaskVolumeCut'

type Span = { start: number; end: number; label: string; color: string }
export type GeologyReviewView = {
  station: number
  layerId?: string
  windowM?: number
  anomaly?: { start: number; end: number; label: string }
}
const layerLabels = {
  'rock.geophysical-grade': '融合围岩分级',
  'rock.tsp-hardness': 'TSP 坚硬度',
  'rock.tsp-integrity': 'TSP 完整度',
  'rock.tsp-vp': 'TSP 纵波速度 Vp',
  'rock.tsp-vs': 'TSP 横波速度 Vs',
  'rock.tsp-ratio': 'TSP 波速比 Vp/Vs',
  'rock.tsp-anomaly': 'TSP 异常',
  'rock.tem-resistivity': 'TEM 视电阻率',
  'rock.tem-resistivity-absolute': 'TEM 电阻率原值',
  'rock.tem-water': 'TEM 低阻解释',
  'rock.tem-anomaly-model': 'TEM 异常体网格',
} satisfies Record<typeof reviewRockLayers[number]['id'], string>
const tspCoverage = { start: 2244, end: 2344 }
const temCoverage = temDisplayRange
const layers = reviewRockLayers.map(({ id, range }) => ({
  id, range: range && (id === 'rock.geophysical-grade' || id.startsWith('rock.tem-') ? temCoverage : range), label: layerLabels[id],
}))
const grades: Record<string, string> = { '2': 'II', '3': 'III', '4': 'IV', '5': 'V' }
const designPath = '/data/tunnel/design-rock-grades.json'
const fusedPath = '/data/geophysical_grade/metadata.json'
const tspPath = '/data/tsp_actual/tsp_feature_layer.json'
type Inputs = {
  designProfile: typeof import('../../../public/data/tunnel/design-rock-grades.json')
  interpretation: typeof import('../../../public/data/geophysical_grade/metadata.json')
  tspFeatures: typeof import('../../../public/data/tsp_actual/tsp_feature_layer.json')
}
export async function loadGeologyTransectInputs(signal: AbortSignal): Promise<Inputs> {
  const [designProfile, interpretation, tspFeatures] = await Promise.all([designPath, fusedPath, tspPath].map(async url => {
    const asset = await fetch(url, { signal })
    if (!asset.ok) throw Error(`围岩纵向资料不可用（HTTP ${asset.status}）`)
    return asset.json()
  }))
  if (!Array.isArray(designProfile?.segments) || !interpretation?.colours ||
      !Array.isArray(interpretation?.axialProfile?.segments) || !Array.isArray(tspFeatures?.anomalyZones)) {
    throw Error('围岩分段或异常区资料格式无效')
  }
  return { designProfile, interpretation, tspFeatures }
}

const contains = (span: { start: number; end: number }, value: number) => value >= span.start && value <= span.end
function labelAt(spans: readonly Span[], station: number) {
  return spans.find(span => station >= span.start && station < span.end)?.label ??
    spans.find(span => station === span.end)?.label
}

let active: ReturnType<typeof installGeologyTransect> | undefined
export function currentGeologyTransect(taskId: string) {
  return active?.taskId === taskId ? active : undefined
}

export function installGeologyTransect(viewer: C.Viewer, taskId: string, anchor: number, support: { start: number; end: number },
  { designProfile, interpretation, tspFeatures }: Inputs, previouslySelected?: number) {
  if (anchor !== tspCoverage.start) throw Error('当前围岩对照资料使用 YK2+244 展示基准')
  const range = { start: support.start, end: Math.max(anchor + bench.end, tspCoverage.end) }
  const faces = [
    { station: anchor + bench.lowerFront, label: '下台阶' },
    { station: anchor + bench.middleFront, label: '中台阶' },
    { station: anchor + bench.upperFront, label: '上台阶' },
  ]
  const design = getDesignRockGradeSegments()
  const gradeColors: Record<string, string> = designProfile.gradeColors
  const fusedColors: Record<string, string> = interpretation.colours
  const [legacyStart, legacyEnd] = interpretation.axialProfile.mileageRange
  if (!Number.isFinite(legacyStart) || !(legacyEnd > legacyStart)) throw Error('融合分级的源里程范围无效')
  const legacyToDisplay = (station: number) => fusedAtlasXToDisplayStation((station - legacyStart) / (legacyEnd - legacyStart))
  const fusedSpans: Span[] = interpretation.axialProfile.segments.flatMap(({ start, end, grade }) => {
    const first = Math.max(temCoverage.start, legacyToDisplay(start))
    const last = Math.min(temCoverage.end, legacyToDisplay(end))
    return grade && grades[grade] && first < last ? [{ start: first, end: last, label: grades[grade], color: fusedColors[grade] }] : []
  })
  const anomalySpans: Span[] = tspFeatures.anomalyZones.map(zone => ({
    start: chainageService.parse(zone.startMileage), end: chainageService.parse(zone.endMileage),
    label: `${zone.id} ${zone.type}`, color: '#c386e2',
  }))
  const designSpans: Span[] = (design.length ? design : designProfile.segments).flatMap(segment => {
    const start = Math.max(range.start, chainageService.parse(segment.startMileage))
    const end = Math.min(range.end, chainageService.parse(segment.endMileage))
    return start < end ? [{ start, end, label: segment.grade, color: gradeColors[segment.grade] ?? '#8897a2' }] : []
  })
  const rows = [
    { label: '设计分级', spans: designSpans },
    { label: '融合分级', spans: fusedSpans },
    { label: 'TSP 异常', spans: anomalySpans },
    { label: 'TEM 覆盖', spans: [{ ...temCoverage, label: 'TEM', color: '#3b8e96' }] },
    { label: '后方初支', spans: [{ ...support, label: '初支', color: '#b4823a' }] },
  ]
  const station = shallowRef(previouslySelected !== undefined && contains(range, previouslySelected) ? previouslySelected : faces[1].station)
  const windowM = shallowRef<number>()
  const renderedWindow = shallowRef<number>()
  const windowIssue = shallowRef('')
  let undoWindow: ReturnType<typeof applyTaskVolumeWindow> | undefined
  let linksEnabled = true
  const accent = C.Color.fromCssColorString('#70e2e4')
  const marker = viewer.entities.add({ id: 'review-geology-station',
    point: { pixelSize: 9, color: accent, outlineColor: C.Color.BLACK, outlineWidth: 1.5,
      disableDepthTestDistance: Number.POSITIVE_INFINITY },
    label: { font: '600 14px Microsoft YaHei', fillColor: accent, showBackground: true,
      backgroundColor: C.Color.fromCssColorString('#132c3b'), pixelOffset: new C.Cartesian2(0, -23),
      disableDepthTestDistance: Number.POSITIVE_INFINITY },
    polyline: { width: 2, arcType: C.ArcType.NONE, material: accent, depthFailMaterial: accent.withAlpha(.4) },
  })
  function checkedPosition(next: number) {
    if (!Number.isFinite(next) || !contains(range, next)) throw Error('观察断面超出当前分析区段')
    const position = chainageService.positionWithHeadingAt(next)
    if (!position) throw Error('观察断面超出真实 YK 中线')
    return position
  }
  function refreshWindow() {
    undoWindow?.restore()
    undoWindow = undefined
    renderedWindow.value = undefined
    windowIssue.value = ''
    if (windowM.value === undefined) return
    const layer = activeReviewRockLayer.value
    const coverage = layers.find(item => item.id === layer?.id)?.range
    if (!layer?.key || !coverage || !contains(coverage, station.value)) {
      windowIssue.value = '当前图层或站位没有可剖切的体数据'
      return
    }
    const origin = chainageService.worldPositionAt(station.value)!
    try {
      undoWindow = applyTaskVolumeWindow(origin, layer.key.startsWith('tsp') ? 'y' : 'x', windowM.value)
      renderedWindow.value = undoWindow.actualLengthM
    } catch (error) {
      windowIssue.value = error instanceof Error ? error.message : String(error)
    }
  }
  function select(next: number) {
    const position = checkedPosition(next)
    station.value = next
    if (!linksEnabled) return
    const origin = C.Cartesian3.fromDegrees(position.longitude, position.latitude, position.height)
    const frame = C.Transforms.eastNorthUpToFixedFrame(origin)
    const at = (lateral: number, height: number) => C.Matrix4.multiplyByPoint(frame,
      new C.Cartesian3(lateral * Math.cos(position.heading), -lateral * Math.sin(position.heading), height), new C.Cartesian3())
    const outline = [at(-6.5, -4), at(-6.5, 7), at(6.5, 7), at(6.5, -4), at(-6.5, -4)]
    marker.position = new C.ConstantPositionProperty(at(0, 7))
    marker.polyline!.positions = new C.ConstantProperty(outline)
    marker.label!.text = new C.ConstantProperty(chainageService.format(next) + ' 观察断面')
    refreshWindow()
    viewer.scene.requestRender()
  }
  const facePins = faces.map((face, index) => {
    const position = checkedPosition(face.station)
    return viewer.entities.add({ id: `review-geology-face-${index}`,
      position: C.Cartesian3.fromDegrees(position.longitude, position.latitude, position.height + bench.elevations[index + 1] + .3),
      point: { pixelSize: 9, color: C.Color.WHITE, outlineColor: C.Color.fromCssColorString('#162d40'), outlineWidth: 2,
        disableDepthTestDistance: Number.POSITIVE_INFINITY },
      label: { text: face.label, font: '600 12px Microsoft YaHei', fillColor: C.Color.WHITE,
        showBackground: true, backgroundColor: C.Color.fromCssColorString('#132c3b'),
        pixelOffset: new C.Cartesian2(0, 15), disableDepthTestDistance: Number.POSITIVE_INFINITY },
    })
  })
  const pick = createScreenSpaceEventHandler('task.geology-transect-pick', viewer.canvas)
  pick.setInputAction(({ position }: { position: C.Cartesian2 }) => {
    if (!linksEnabled) return
    const face = viewer.scene.drillPick(position, 8).map(target => facePins.indexOf(target.id)).find(index => index >= 0)
    if (face !== undefined) select(faces[face].station)
  }, C.ScreenSpaceEventType.LEFT_CLICK)
  function locate() {
    if (!linksEnabled) throw Error('当前实验条件已关闭里程联动')
    const point = chainageService.positionWithHeadingAt(station.value)!
    const center = C.Cartesian3.fromDegrees(point.longitude, point.latitude, point.height + 2)
    const sphere = new C.BoundingSphere(center, 12)
    viewer.camera.cancelFlight()
    viewer.camera.viewBoundingSphere(sphere, new C.HeadingPitchRange(point.heading + 1.1, -.3, 56))
    viewer.camera.lookAtTransform(C.Matrix4.IDENTITY)
    markTaskStationCamera(viewer)
    fitTaskCameraToViewport(viewer, sphere)
    viewer.scene.requestRender()
  }
  function inspect() {
    const at = station.value
    const anomalies = anomalySpans.filter(span => contains(span, at))
    const nextAnomaly = !anomalies.length && contains(tspCoverage, at)
      ? anomalySpans.filter(span => span.start > at).sort((a, b) => a.start - b.start)[0] : undefined
    const activeLayer = activeReviewRockLayer.value
    const layer = layers.find(layer => layer.id === activeLayer?.id)
    return { station: at, range, faces, support, designGrade: labelAt(designSpans, at), fusedGrade: labelAt(fusedSpans, at),
      tspCovered: contains(tspCoverage, at), temCovered: contains(temCoverage, at),
      anomalies, nextAnomaly, tspCoverage, temCoverage,
      layer: layer && { ...layer, covered: layer.range ? contains(layer.range, at) : undefined, asset: activeLayer?.asset },
      slice: { requestedLengthM: windowM.value, renderedLengthM: renderedWindow.value, issue: windowIssue.value || undefined },
      source: { design: designProfile.source.name, fused: fusedPath,
        tsp: '康定2号隧道2#斜井 X1DK2+937 源预报示意重定位', tem: '/data/geophysical_tem/metadata.json' },
    }
  }
  const transect = {
    taskId, station, rows, range, faces, layers, select, locate, inspect, checkedPosition,
    view(): GeologyReviewView {
      const reading = inspect()
      return { station: reading.station, layerId: reading.layer?.id,
        windowM: reading.slice.requestedLengthM, anomaly: reading.anomalies[0] ?? reading.nextAnomaly }
    },
    setLinks(enabled: boolean) {
      linksEnabled = enabled
      if (enabled) select(station.value)
    },
    async showLayer(id: string) {
      await selectReviewRockLayer(id)
      if (active === transect) refreshWindow()
    },
    setWindow(lengthM?: number) {
      if (lengthM !== undefined && (!Number.isFinite(lengthM) || lengthM < 2 || lengthM > 30)) throw Error('局部窗口长度须为 2–30 m')
      windowM.value = lengthM
      refreshWindow()
      viewer.scene.requestRender()
    },
    dispose() {
      if (active === transect) active = undefined
      undoWindow?.restore()
      pick.destroy()
      if (!viewer.isDestroyed()) {
        viewer.entities.remove(marker)
        for (const pin of facePins) viewer.entities.remove(pin)
        viewer.scene.requestRender()
      }
    },
  }
  select(station.value)
  active = transect
  return transect
}
