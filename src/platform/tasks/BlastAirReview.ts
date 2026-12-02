import * as C from 'cesium'
import { readonly, shallowRef } from 'vue'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { bindCoReviewChart, getVentilationCoData, openBlastThermalChart } from '@/modules/ventilation/resources'
import { CO_REVIEW_SOURCE, THERMAL_REVIEW_SOURCE, rightBoreCoReview, rightBoreThermalReview } from '@/modules/ventilation/air-review-data'
import { installCoolingStation } from '@/modules/ventilation/cooling-station'
import { thermalSnapshotCatalog } from '@/modules/ventilation/thermal-catalog'
import { createThermalPoints, type CfdData } from '@/views/ventilation-module/cesiumVentilation'
import { captureVentilationFrame, VENTILATION_COMBINATION_RANGE_YK } from '@/views/ventilation-module/spatialFrame'
import { getFocusedTunnelSegment, getTunnelGlbSegment } from '@/utils/Common/DrawLine'
import { markTaskStationCamera } from './TaskCameraView'
import { fitTaskCameraToViewport } from './TaskViewport'
import { createTaskReviewOrbit } from './TaskReviewOrbit'
import { COOLING_COMPARISON_SOURCE, installCoolingComparison } from '@/modules/ventilation/cooling-comparison'
import { RETURN_AIR_SOURCE, type ReturnAirPollutant, type ReturnAirCase } from '@/modules/ventilation/return-air-data'
import { installReturnAirComparison, type ReturnAirSelection } from '@/modules/ventilation/return-air-comparison'

export type AirMode = 'co' | 'temperature' | 'cooling' | 'return-air'
type ReturnState = ReturnType<ReturnType<typeof installReturnAirComparison>['apply']>
type CoolingState = ReturnType<ReturnType<typeof installCoolingComparison>['apply']>
type AirReviewState =
  | { mode: 'co'; seconds: number; peak: { distanceM: number; ppm: number }; displayPeak: { chainage: number; ppm: number }; readings: { name: string; ppm: number }[]; source: string }
  | { mode: 'temperature'; seconds: number; outletC: number; stationChainage: number; parts: readonly string[]; source: string; fieldSource: string }
  | { mode: 'cooling' } & CoolingState
  | { mode: 'return-air' } & ReturnState

export type AirObservations = {
  co?: { seconds: number; distanceM: number; ppm: number; outletPpm?: number; source: string }
  temperature?: { seconds: number; outletC: number; source: string }
  cooling?: CoolingState
  pollutants?: Partial<Record<ReturnAirPollutant, Pick<ReturnState, 'name' | 'seconds' | 'chainage' | 'flow' | 'at' | 'reference'>>>
}

const thermalSeconds = thermalSnapshotCatalog.map(snapshot => snapshot.time)
const nearest = (values: readonly number[], requested: number) =>
  values.reduce((best, time) => Math.abs(time - requested) < Math.abs(best - requested) ? time : best)
let active: ReturnType<typeof installBlastAirReview> | undefined

function readJson(url: string, signal: AbortSignal) {
  return fetch(url, { signal }).then(response => {
    if (!response.ok) throw Error(`通风分析数据加载失败（HTTP ${response.status}）`)
    return response.json()
  })
}

export function installBlastAirReview(viewer: C.Viewer, taskId: string, faceChainage: number) {
  const orbit = createTaskReviewOrbit(viewer)
  const frames = rightBoreCoReview(getVentilationCoData())
  const coSeconds = frames.map(frame => frame.seconds)
  // The source independent 1D distance is laid out behind the face for this demonstration.
  const displayAt = (distance: number) => faceChainage - distance
  const visibleIndices = frames[0].distances.map((_, i) => i).filter(i => {
    const chainage = displayAt(frames[0].distances[i])
    return chainage >= VENTILATION_COMBINATION_RANGE_YK.start && chainage <= VENTILATION_COMBINATION_RANGE_YK.end
  })
  if (!visibleIndices.length) throw Error('CO 沿程数据未覆盖当前展示区段')
  const positions = visibleIndices.map(i => {
    const station = chainageService.positionAt(displayAt(frames[0].distances[i]))!
    return C.Cartesian3.fromDegrees(station.longitude, station.latitude, station.height + 3)
  })
  const state = shallowRef<AirReviewState>()
  const observations: AirObservations = {}
  const issue = shallowRef('')
  const pending = shallowRef(false)
  const peakPin = new C.PointPrimitiveCollection()
  const profile = new C.PointPrimitiveCollection()
  const coolColor = C.Color.fromCssColorString('#2383b5')
  const warmColor = C.Color.fromCssColorString('#ff8849')
  const maxPpm = Math.max(...frames.map(frame => frame.peak.ppm))
  const markers = positions.map(position => profile.add({
    position, pixelSize: 11, outlineColor: C.Color.fromCssColorString('#173746'), outlineWidth: 1,
    disableDepthTestDistance: Number.POSITIVE_INFINITY,
  }))
  const peakMarker = peakPin.add({ position: positions[0], pixelSize: 15, color: C.Color.fromCssColorString('#ffd086'),
    outlineColor: C.Color.BLACK, outlineWidth: 2, disableDepthTestDistance: Number.POSITIVE_INFINITY })
  let linksEnabled = true
  const coChart = bindCoReviewChart(seconds => { if (linksEnabled) applyCo(nearest(coSeconds, seconds)) })
  viewer.scene.primitives.add(profile)
  viewer.scene.primitives.add(peakPin)
  const segment = getFocusedTunnelSegment()
  const shell = segment === null ? undefined : getTunnelGlbSegment(segment)
  const originalShellColor = shell && C.Color.clone(shell.color)
  const reviewShellColor = originalShellColor?.withAlpha(Math.min(.065, originalShellColor.alpha))
  if (shell && reviewShellColor) shell.color = reviewShellColor
  const stationChainage = faceChainage - 22
  let cooling: ReturnType<typeof installCoolingStation> | undefined
  let thermalChart: ReturnType<typeof openBlastThermalChart> | undefined
  let thermalPoints: C.PointPrimitiveCollection | undefined
  let temperatureSeries: ReturnType<typeof rightBoreThermalReview> | undefined
  let comparison: ReturnType<typeof installCoolingComparison> | undefined
  let coolingSource: unknown
  let returnAir: ReturnType<typeof installReturnAirComparison> | undefined
  let returnSource: unknown
  let returnSelection: ReturnAirSelection = { pollutant: 'co', caseId: 'baseline', seconds: 420, chainage: faceChainage - 257.5 }
  let currentRequest: AbortController | undefined
  let coTime = coSeconds[0]
  let coolingTime = 240
  let comparisonStation: number | undefined
  let closed = false

  const removeTemperature = () => {
    thermalChart?.dispose()
    thermalChart = undefined
    cooling?.dispose()
    cooling = undefined
    if (thermalPoints && !viewer.isDestroyed()) viewer.scene.primitives.remove(thermalPoints)
    thermalPoints = undefined
  }
  const removeComparison = () => {
    comparison?.dispose()
    comparison = undefined
  }
  const removeReturnAir = () => {
    returnAir?.dispose()
    returnAir = undefined
  }
  function applyCo(seconds: number) {
    orbit.reset()
    const frame = frames.find(sample => sample.seconds === seconds)
    if (!frame) throw Error('请选择现有的 CO 模拟时间片')
    currentRequest?.abort()
    currentRequest = undefined
    pending.value = false
    issue.value = ''
    coTime = seconds
    removeTemperature()
    removeComparison()
    removeReturnAir()
    profile.show = true
    peakPin.show = true
    for (const [i, marker] of markers.entries()) {
      const ratio = Math.log1p(frame.concentrations[visibleIndices[i]]) / Math.log1p(Math.max(1, maxPpm))
      marker.color = C.Color.lerp(coolColor, warmColor, ratio, new C.Color())
    }
    const slot = visibleIndices.reduce((best, sourceIndex, i) =>
      frame.concentrations[sourceIndex] > frame.concentrations[visibleIndices[best]] ? i : best, 0)
    const peakIndex = visibleIndices[slot]
    peakMarker.position = positions[slot]
    peakMarker.color = markers[slot].color
    coChart.setVisible(true)
    coChart.mark(seconds)
    state.value = { mode: 'co', seconds, source: CO_REVIEW_SOURCE, readings: frame.readings, peak: frame.peak,
      displayPeak: { chainage: displayAt(frame.distances[peakIndex]), ppm: frame.concentrations[peakIndex] } }
    observations.co = { seconds, ...frame.peak, outletPpm: frame.readings.find(row => row.name === '洞口')?.ppm, source: CO_REVIEW_SOURCE }
    viewer.scene.requestRender()
  }

  async function applyTemperature(seconds: number) {
    orbit.reset()
    const snapshot = thermalSnapshotCatalog.find(entry => entry.time === seconds)
    if (!snapshot) throw Error('请选择现有的热场时间片')
    currentRequest?.abort()
    const request = new AbortController()
    currentRequest = request
    issue.value = ''
    pending.value = true
    const fieldSource = `/data/ventilation/${snapshot.file}`
    try {
      const [series, field] = await Promise.all([
        temperatureSeries ?? readJson(THERMAL_REVIEW_SOURCE, request.signal).then(rightBoreThermalReview),
        readJson(fieldSource, request.signal) as Promise<CfdData>,
      ])
      if (closed || request.signal.aborted) return
      const index = series.seconds.indexOf(seconds)
      const length = field.x?.length
      if (index < 0 || !length || !Number.isFinite(field.meta?.x_gap) ||
          ![field.x, field.y, field.z, field.temp, field.vel].every(values => Array.isArray(values) && values.length === length && values.every(Number.isFinite))) {
        throw Error('温度曲线与热场时间片数据无效')
      }
      const nextPoints = createThermalPoints(field, 'right', captureVentilationFrame(true))
      try {
        cooling ??= installCoolingStation(viewer, stationChainage)
        thermalChart ??= openBlastThermalChart(series.seconds, series.celsius, time => {
          if (linksEnabled) void applyTemperature(nearest(thermalSeconds, time)).catch(error => { issue.value = String(error) })
        })
        thermalChart.mark(seconds)
        viewer.scene.primitives.add(nextPoints)
      } catch (error) {
        if (!nextPoints.isDestroyed()) nextPoints.destroy()
        if (state.value?.mode === 'co') removeTemperature()
        throw error
      }
      temperatureSeries = series
      removeComparison()
      removeReturnAir()
      if (thermalPoints) viewer.scene.primitives.remove(thermalPoints)
      thermalPoints = nextPoints
      profile.show = false
      peakPin.show = false
      coChart.setVisible(false)
      state.value = { mode: 'temperature', seconds, outletC: series.celsius[index],
        source: THERMAL_REVIEW_SOURCE, fieldSource, stationChainage, parts: cooling.parts }
      observations.temperature = { seconds, outletC: series.celsius[index], source: THERMAL_REVIEW_SOURCE }
      viewer.scene.requestRender()
    } catch (error) {
      if (!request.signal.aborted && !closed) throw error
    } finally {
      if (currentRequest === request) {
        currentRequest = undefined
        pending.value = false
      }
    }
  }

  async function applyComparison(seconds: number, chainage?: number) {
    orbit.reset()
    currentRequest?.abort()
    const request = new AbortController()
    currentRequest = request
    issue.value = ''
    pending.value = true
    try {
      coolingSource ??= await readJson(COOLING_COMPARISON_SOURCE, request.signal)
      if (closed || request.signal.aborted) return
      const next = comparison ?? installCoolingComparison(viewer, coolingSource, faceChainage, target => {
        if (linksEnabled && state.value?.mode === 'cooling') void applyComparison(state.value.seconds, target).catch(error => { issue.value = String(error) })
      })
      try {
        const result = next.apply(seconds, chainage ?? comparisonStation)
        removeTemperature()
        removeReturnAir()
        profile.show = false
        peakPin.show = false
        coChart.setVisible(false)
        comparison = next
        coolingTime = seconds
        comparisonStation = result.chainage
        observations.cooling = result
        state.value = { mode: 'cooling', ...result }
      } catch (error) {
        if (comparison !== next) next.dispose()
        throw error
      }
    } catch (error) {
      if (!request.signal.aborted && !closed) throw error
    } finally {
      if (currentRequest === request) {
        currentRequest = undefined
        pending.value = false
      }
    }
  }

  async function applyReturnAir(change: Partial<ReturnAirSelection>) {
    orbit.reset()
    currentRequest?.abort()
    const request = new AbortController()
    currentRequest = request
    issue.value = ''
    pending.value = true
    try {
      returnSource ??= await readJson(RETURN_AIR_SOURCE, request.signal)
      if (closed || request.signal.aborted) return
      const selection = { ...returnSelection, ...change }
      const next = returnAir ?? installReturnAirComparison(viewer, returnSource, faceChainage, update => {
        if (linksEnabled && state.value?.mode === 'return-air') void applyReturnAir(update).catch(error => { issue.value = String(error) })
      })
      try {
        const result = next.apply(selection)
        removeTemperature()
        removeComparison()
        profile.show = false
        peakPin.show = false
        coChart.setVisible(false)
        returnAir = next
        returnSelection = selection
        observations.pollutants = { ...observations.pollutants, [result.pollutant]: {
          name: result.name, seconds: result.seconds, chainage: result.chainage,
          flow: result.flow, at: result.at, reference: result.reference,
        } }
        state.value = { mode: 'return-air', ...result }
      } catch (error) {
        if (returnAir !== next) next.dispose()
        throw error
      }
    } catch (error) {
      if (!closed && !request.signal.aborted) throw error
    } finally {
      if (currentRequest === request) {
        currentRequest = undefined
        pending.value = false
      }
    }
  }

  function cameraTarget(target: 'reading' | 'device' | 'peak' | 'duct') {
    const current = state.value
    if (!current) throw Error('通风场景目标尚未就绪')
    const showingDevice = current.mode === 'temperature' || (current.mode === 'cooling' && target === 'device')
    const showingDuct = current.mode === 'cooling' && target === 'duct'
    const selectedReturnStation = current.mode === 'return-air' ? (target === 'peak' ? current.peak.chainage : current.chainage) : undefined
    const center = current.mode === 'temperature' ? cooling!.center
      : current.mode === 'cooling' ? showingDevice ? comparison!.deviceCenter
        : showingDuct ? comparison!.outletCenter : comparison!.centerAt(current.chainage)
      : current.mode === 'return-air' ? returnAir!.positionAt(selectedReturnStation!)! : peakMarker.position
    const chainage = showingDevice ? stationChainage : showingDuct ? current.duct.end
      : current.mode === 'co' ? current.displayPeak.chainage : selectedReturnStation ?? current.chainage
    const station = chainageService.positionWithHeadingAt(chainage)!
    const measured = new C.BoundingSphere(center, showingDevice ? 4 : 10)
    const sphere = current.mode === 'cooling' && !showingDevice && !showingDuct && Math.abs(current.chainage - stationChainage) <= 30
      ? C.BoundingSphere.union(measured, new C.BoundingSphere(comparison!.deviceCenter, 4), new C.BoundingSphere()) : measured
    return { sphere, heading: station.heading + 1.05 }
  }

  function locate(target: 'reading' | 'device' | 'peak' | 'duct' = 'reading') {
    orbit.reset()
    const { sphere, heading } = cameraTarget(target)
    viewer.camera.cancelFlight()
    viewer.camera.viewBoundingSphere(sphere, new C.HeadingPitchRange(heading, -.26, sphere.radius * 4))
    viewer.camera.lookAtTransform(C.Matrix4.IDENTITY)
    markTaskStationCamera(viewer)
    fitTaskCameraToViewport(viewer, sphere)
    viewer.scene.requestRender()
  }

  const review = {
    taskId, state: readonly(state), pending: readonly(pending), issue: readonly(issue), coSeconds, thermalSeconds,
    coolingOptions: () => comparison ? { sites: comparison.sites, seconds: comparison.seconds } : undefined,
    comparisonSites: () => comparison?.sites ?? [],
    setLinks(enabled: boolean) { linksEnabled = enabled },
    returnOptions: () => returnAir ? { sites: returnAir.sites, seconds: returnAir.seconds } : undefined,
    async show(mode: AirMode, seconds?: number, chainage?: number, pollutant?: ReturnAirPollutant, caseId?: ReturnAirCase) {
      if (closed) throw Error('排烟分析场景已释放')
      if (mode === 'co') applyCo(seconds ?? coTime)
      else if (mode === 'temperature') await applyTemperature(seconds ?? 200)
      else if (mode === 'cooling') await applyComparison(seconds ?? coolingTime, chainage)
      else if (mode === 'return-air') await applyReturnAir({
        seconds: seconds ?? returnSelection.seconds, chainage: chainage ?? returnSelection.chainage,
        pollutant: pollutant ?? returnSelection.pollutant, caseId: caseId ?? returnSelection.caseId,
      })
      else throw Error('不支持的排烟分析模式')
      if (closed) throw Error('排烟分析场景已释放')
      return state.value
    },
    locate, orbit, observations: () => ({ ...observations }),
    orbitAround(target: 'reading' | 'device' | 'peak' | 'duct' = 'reading') {
      const { sphere, heading } = cameraTarget(target)
      return orbit.start(sphere, heading, -.26, sphere.radius * 4)
    },
    dispose() {
      closed = true
      orbit.reset()
      currentRequest?.abort()
      if (active === review) active = undefined
      removeTemperature()
      removeComparison()
      removeReturnAir()
      coChart.dispose()
      if (viewer.isDestroyed()) return
      if (shell && originalShellColor && !shell.isDestroyed() && C.Color.equals(shell.color, reviewShellColor)) shell.color = originalShellColor
      viewer.scene.primitives.remove(profile)
      viewer.scene.primitives.remove(peakPin)
      viewer.scene.requestRender()
    },
  }
  try {
    applyCo(nearest(coSeconds, 1800))
    active = review
    return review
  } catch (error) {
    review.dispose()
    throw error
  }
}

export function currentBlastAirReview(taskId: string) {
  return active?.taskId === taskId ? active : undefined
}
