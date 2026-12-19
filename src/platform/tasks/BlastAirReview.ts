import * as C from 'cesium'
import { readonly, shallowReadonly, shallowRef } from 'vue'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { bindCoReviewChart, getVentilationCoData, openBlastThermalChart, openAirSpatialProfileChart, openMuckingDustChart } from '@/modules/ventilation/resources'
import { muckingDustProfile, dustValue, type MuckingDustProfile } from '@/modules/dispatch/mucking-dust'
import { CO_REVIEW_SOURCE, THERMAL_REVIEW_SOURCE, rightBoreCoReview, rightBoreThermalReview } from '@/modules/ventilation/air-review-data'
import { installCoolingStation } from '@/modules/ventilation/cooling-station'
import { thermalSnapshotCatalog } from '@/modules/ventilation/thermal-catalog'
import { createThermalPoints, temperatureColor, type CfdData } from '@/views/ventilation-module/cesiumVentilation'
import { captureVentilationFrame, VENTILATION_COMBINATION_RANGE_YK } from '@/views/ventilation-module/spatialFrame'
import { getDesignRockGradeSegments, getFocusedTunnelSegment, getTunnelGlbSegment } from '@/utils/Common/DrawLine'
import { markTaskStationCamera } from './TaskCameraView'
import { fitTaskCameraToViewport, readTaskViewport } from './TaskViewport'
import { captureReviewCamera } from './ConstructionReviewScene'
import { createTaskReviewOrbit } from './TaskReviewOrbit'
import type { AirReviewLabels, ReviewLabelLayout } from './ConstructionReviewLabelLayout'
import { COOLING_COMPARISON_SOURCE, installCoolingComparison } from '@/modules/ventilation/cooling-comparison'
import { RETURN_AIR_SOURCE, type ReturnAirPollutant, type ReturnAirCase, type ReturnAirChartView } from '@/modules/ventilation/return-air-data'
import { installReturnAirComparison, type ReturnAirSelection } from '@/modules/ventilation/return-air-comparison'
import { getActiveAxialFan, getActiveAxialFanDuct, getActiveJetFan, getAxialFanAnnotation, getAxialFanPlacement, getJetFanPlacement } from '@/modules/ventilation/axial-fan-resource'
import { getBlastModel } from '@/views/tunnel-module/blast'
import { loadSteadyDataset } from '@/modules/ventilation/dataset-contract'
import { installSteadyWindReview, type SteadyWindReading, type WindFocusMode } from '@/modules/ventilation/steady-wind-review'
import { blastRockExtent, installBlastRockCutaway } from './ExcavationRockCutaway'
import { hasTaskTunnelSection, showHandoffTunnelSection } from './TaskTunnelSection'
import { selectLocalAirWindow, type LocalAirWindow } from '@/modules/ventilation/local-air-window'
import { installLocalAirPresentation } from '@/modules/ventilation/local-air-presentation'
import { buildAirSpatialProfile, preferredAirBand, airBandAt, summarizeAirBand, type AirProfileBand, type AirSpatialProfile } from '@/modules/ventilation/air-spatial-profile'
import { createScreenSpaceEventHandler } from '@/platform/input/ScreenSpaceEventRegistry'
import { currentMuckingReview } from './MuckingReview'
import { blastAirVisualGoals, selectConcentrationScope, selectCoolingScope, selectDispatchScope, type ActiveAirVisualGoal, type BlastAirVisualGoal, type AirRange } from './BlastAirVisualGoals'

export type AirMode = 'co' | 'temperature' | 'cooling' | 'return-air'
export const airCameraTargets = ['reading', 'device', 'peak', 'duct', 'high-zone', 'overview', 'supply-route', 'supply-fan', 'jet-fan', 'blast-cloud', 'wind-field', 'thermal-field', 'tunnel-section', 'local-air-window'] as const
export type AirCameraTarget = typeof airCameraTargets[number]
export { blastAirVisualGoals, type BlastAirVisualGoal } from './BlastAirVisualGoals'
type ReturnState = ReturnType<ReturnType<typeof installReturnAirComparison>['apply']>
type CoolingState = ReturnType<ReturnType<typeof installCoolingComparison>['apply']>
type AirReviewState =
  | { mode: 'co'; seconds: number; peak: { distanceM: number; ppm: number }; displayPeak: { chainage: number; ppm: number }; readings: { name: string; ppm: number }[]; source: string }
  | { mode: 'temperature'; seconds: number; outletC: number; stationChainage: number; parts: readonly string[]; source: string; fieldSource: string }
  | { mode: 'cooling' } & CoolingState
  | { mode: 'return-air' } & ReturnState

export type AirObservations = {
  wind?: SteadyWindReading
  co?: { seconds: number; distanceM: number; ppm: number; outletPpm?: number; source: string }
  temperature?: { seconds: number; outletC: number; source: string }
  cooling?: CoolingState
  pollutants?: Partial<Record<ReturnAirPollutant, Pick<ReturnState,
    'name' | 'seconds' | 'chainage' | 'flow' | 'caseId' | 'at' | 'reference' | 'aboveReferenceM' | 'chartView'>>>
}

const thermalSeconds = thermalSnapshotCatalog.map(snapshot => snapshot.time)
const thermalFrameHoldMs = 1800
const nearest = (values: readonly number[], requested: number) =>
  values.reduce((best, time) => Math.abs(time - requested) < Math.abs(best - requested) ? time : best)
let active: ReturnType<typeof installBlastAirReview> | undefined

function readJson(url: string, signal: AbortSignal) {
  return fetch(url, { signal }).then(response => {
    if (!response.ok) throw Error(`通风分析数据加载失败（HTTP ${response.status}）`)
    return response.json()
  })
}

export function installBlastAirReview(viewer: C.Viewer, taskId: string, faceChainage: number, layout?: ReviewLabelLayout) {
  const tracked = new Map<C.Entity, { optional?: boolean; target?: C.Cartesian3 }>()
  const labelLayout: AirReviewLabels = {
    track(entity, optional, target) { tracked.set(entity, { optional, target }); layout?.track(entity, optional, target) },
    untrack(entity) { tracked.delete(entity); layout?.untrack(entity) },
    schedule() { layout?.schedule() },
  }
  const orbit = createTaskReviewOrbit(viewer, labelLayout.schedule)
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
  const observationState = shallowRef<AirObservations>({})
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
  const sectionRange = { start: faceChainage - 200, end: faceChainage + 83 }
  // tunnel005's outer shell is centred about 0.55 m to the right of the YK line in this window.
  const shellLateralOffset = .55
  const tunnelSection = shallowRef<{ start: number; end: number; grade?: string; rockVisible?: false }>()
  let section: ReturnType<typeof showHandoffTunnelSection> | undefined
  let surroundingRock: ReturnType<typeof installBlastRockCutaway> | undefined
  let focusedRock: ReturnType<typeof installBlastRockCutaway> | undefined
  let sectionView: 'combined' | 'tunnel-only' | 'closed' = 'combined'
  let cooling: ReturnType<typeof installCoolingStation> | undefined
  let thermalChart: ReturnType<typeof openBlastThermalChart> | undefined
  let thermalPoints: C.PointPrimitiveCollection | undefined
  let thermalField: CfdData | undefined
  let temperatureSeries: ReturnType<typeof rightBoreThermalReview> | undefined
  let comparison: ReturnType<typeof installCoolingComparison> | undefined
  let coolingSource: unknown
  let returnAir: ReturnType<typeof installReturnAirComparison> | undefined
  let returnSource: unknown
  let windField: ReturnType<typeof installSteadyWindReview> | undefined
  let steadyCells: CfdData | undefined
  let localAir: ReturnType<typeof installLocalAirPresentation> | undefined
  let windRequest: AbortController | undefined
  let windLoading: Promise<void> | undefined
  let windFocus: WindFocusMode = 'overview'
  const fieldFocus = shallowRef<'context' | 'wind' | 'thermal' | 'section' | ActiveAirVisualGoal>('context')
  let restoreVisualPresentation: ((restorePosition: boolean) => void) | undefined
  let restoreVisualReadings: (() => void) | undefined
  let restoreVisualCamera: (() => void) | undefined
  let visualReturnApplied = false
  let visualCoolingApplied = false
  let visualTunnelShader: C.CustomShader | undefined
  const visualMarkers: C.Entity[] = []
  let spatialPresentation: {
    profile: AirSpatialProfile; selected: AirProfileBand; seconds?: number; chart: ReturnType<typeof openAirSpatialProfileChart>
    pick: ReturnType<typeof createScreenSpaceEventHandler>; marker: C.Entity
  } | undefined
  let restoreRouteEmphasis: (() => void) | undefined
  const dustReading = shallowRef<MuckingDustProfile>()
  const profileReading = shallowRef<{ kind: AirSpatialProfile['kind']; band: ReturnType<typeof summarizeAirBand>; seconds?: number; count: number }>()
  let cloudStyle: { model: C.Model; original: C.CustomShader | undefined; applied: C.CustomShader } | undefined
  let fanAnnotation: C.Entity | undefined
  let returnSelection: ReturnAirSelection = { pollutant: 'co', caseId: 'baseline', seconds: 420, chainage: faceChainage - 257.5, chartView: 'time' }
  let currentRequest: AbortController | undefined
  const thermalPlaying = shallowRef(false)
  let thermalRun: AbortController | undefined
  let thermalTimer: ReturnType<typeof setTimeout> | undefined
  let coTime = coSeconds[0]
  let coolingTime = 240
  let comparisonStation: number | undefined
  let stage: 'blast' | 'monitoring' | 'handoff' = 'monitoring'
  let concentrationPlot: 'co' | 'return-air' = 'co'
  let temperaturePlot: 'temperature' | 'cooling' | 'local-air-window' = 'cooling'
  let closed = false

  function closeTunnelSection() {
    section?.dispose()
  }

  function clearTunnelSectionPresentation() {
    section = undefined
    surroundingRock?.setVisible(false)
    focusedRock?.dispose()
    focusedRock = undefined
    tunnelSection.value = undefined
    restoreSectionFieldContext()
  }

  function openTunnelSection(showRock = true, range = sectionRange) {
    if (closed || stage !== 'handoff') throw Error('请先进入出渣交接，查看围岩与隧道侧剖')
    if (tunnelSection.value && (tunnelSection.value.start !== range.start || tunnelSection.value.end !== range.end)) {
      closeTunnelSection()
    }
    const current = hasTaskTunnelSection(viewer) ? section : undefined
    const next = current ?? showHandoffTunnelSection(viewer, range, shellLateralOffset, clearTunnelSectionPresentation)
    try {
      if (range.start === sectionRange.start && range.end === sectionRange.end) {
        if (showRock) surroundingRock ??= installBlastRockCutaway(viewer, sectionRange, next.frame, shellLateralOffset)
        surroundingRock?.setVisible(showRock)
      } else {
        surroundingRock?.setVisible(false)
        if (showRock) focusedRock ??= installBlastRockCutaway(viewer, range, next.frame, shellLateralOffset)
        focusedRock?.setVisible(showRock)
      }
      section = next
      tunnelSection.value = { ...range, grade: getDesignRockGradeSegments().find(item => item.modelIndex === segment)?.grade,
        ...(showRock ? {} : { rockVisible: false }) }
      return tunnelSection.value
    } catch (error) {
      if (!current) next.dispose()
      throw error
    }
  }

  const removeTemperature = () => {
    thermalChart?.dispose()
    thermalChart = undefined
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

  function ensureCoolingStation() {
    if (!cooling) {
      cooling = installCoolingStation(viewer, stationChainage)
      labelLayout.track(cooling.label, false, cooling.center)
    }
    return cooling
  }

  function publishPresentation() {
    const focus = stage === 'blast' ? undefined : state.value?.mode
    const final = stage === 'handoff'
    const coVisible = final ? concentrationPlot === 'co' || !returnAir : focus === 'co'
    const visualFocus = blastAirVisualGoals.some(goal => fieldFocus.value === goal)
    const spatialPlot = final && (!!spatialPresentation || !!dustReading.value)
    const localAirVisible = final && !spatialPlot && temperaturePlot === 'local-air-window' && !!localAir
    const tempVisible = final ? !spatialPlot && !localAirVisible && (temperaturePlot === 'temperature' || !comparison) : focus === 'temperature'
    const windGoal = fieldFocus.value === 'wind-coverage'
    const thermalGoal = fieldFocus.value === 'thermal-distribution'
    const coolingGoal = fieldFocus.value === 'cooling-effect'
    const returnGoal = fieldFocus.value === 'concentration-impact' || fieldFocus.value === 'dispatch-route'
    profile.show = !visualFocus && (focus === 'co' || (final && coVisible && !!observations.co))
    peakPin.show = !visualFocus && focus === 'co'
    for (const marker of markers) {
      marker.pixelSize = final && focus !== 'co' ? 5 : 11
      marker.color = marker.color.withAlpha(final && focus !== 'co' ? .48 : 1)
    }
    coChart.setVisible(coVisible)
    coChart.setReviewSlot(final ? 'concentration' : undefined)
    cooling?.setVisible(final || focus === 'temperature' || focus === 'cooling')
    thermalChart?.setVisible(tempVisible)
    thermalChart?.setReviewSlot(final ? 'temperature' : undefined)
    const thermalVisible = thermalGoal || (final || focus === 'temperature') && !localAirVisible &&
      fieldFocus.value !== 'wind' && fieldFocus.value !== 'section' && !visualFocus
    if (thermalPoints) thermalPoints.show = thermalVisible
    comparison?.setVisible(final || focus === 'cooling', final ? !spatialPlot && !tempVisible && !localAirVisible : focus === 'cooling', final,
      { samples: !visualFocus || coolingGoal, emphasize: coolingGoal })
    returnAir?.setVisible((!visualFocus || returnGoal) && (final || focus === 'return-air'), final ? !coVisible : focus === 'return-air', final)
    windField?.setPresentation(windGoal || !visualFocus && stage !== 'blast' && fieldFocus.value !== 'thermal' && fieldFocus.value !== 'section', windFocus, fieldFocus.value === 'wind' || windGoal)
    localAir?.setVisible(localAirVisible)
    observationState.value = { ...observations }
    labelLayout.schedule()
    viewer.scene.requestRender()
  }

  async function ensureWindField() {
    if (windField || closed) return
    if (windLoading) return windLoading
    const request = new AbortController()
    windRequest = request
    windLoading = loadSteadyDataset(request.signal).then(data => {
      if (closed || request.signal.aborted) return
      windField = installSteadyWindReview(viewer, data, faceChainage)
      steadyCells = data.cells
      observations.wind = windField.reading
      publishPresentation()
    }).catch(error => {
      if (!request.signal.aborted && !closed) throw error
    }).finally(() => { windLoading = undefined; windRequest = undefined })
    return windLoading
  }
  function applyCo(seconds: number) {
    clearVisualGoal(false)
    orbit.reset()
    const frame = frames.find(sample => sample.seconds === seconds)
    if (!frame) throw Error('请选择现有的 CO 模拟时间片')
    currentRequest?.abort()
    currentRequest = undefined
    pending.value = false
    issue.value = ''
    coTime = seconds
    for (const [i, marker] of markers.entries()) {
      const ratio = Math.log1p(frame.concentrations[visibleIndices[i]]) / Math.log1p(Math.max(1, maxPpm))
      marker.color = C.Color.lerp(coolColor, warmColor, ratio, new C.Color())
    }
    const slot = visibleIndices.reduce((best, sourceIndex, i) =>
      frame.concentrations[sourceIndex] > frame.concentrations[visibleIndices[best]] ? i : best, 0)
    const peakIndex = visibleIndices[slot]
    peakMarker.position = positions[slot]
    peakMarker.color = markers[slot].color
    coChart.mark(seconds)
    coChart.setReadingCaption(`t=${seconds / 60} min · 右洞沿程峰值 ${frame.peak.ppm.toFixed(2)} ppm`)
    state.value = { mode: 'co', seconds, source: CO_REVIEW_SOURCE, readings: frame.readings, peak: frame.peak,
      displayPeak: { chainage: displayAt(frame.distances[peakIndex]), ppm: frame.concentrations[peakIndex] } }
    observations.co = { seconds, ...frame.peak, outletPpm: frame.readings.find(row => row.name === '洞口')?.ppm, source: CO_REVIEW_SOURCE }
    concentrationPlot = 'co'
    publishPresentation()
  }

  async function applyTemperature(seconds: number, verifyField?: (field: CfdData) => void, playbackSignal?: AbortSignal) {
    if (playbackSignal?.aborted) return
    if (!playbackSignal) orbit.reset()
    const snapshot = thermalSnapshotCatalog.find(entry => entry.time === seconds)
    if (!snapshot) throw Error('请选择现有的热场时间片')
    if (thermalPoints && thermalField && observations.temperature?.seconds === seconds) {
      verifyField?.(thermalField)
      currentRequest?.abort()
      currentRequest = undefined
      pending.value = false
      issue.value = ''
      if (!verifyField) {
        state.value = { mode: 'temperature', seconds, outletC: observations.temperature.outletC,
          source: THERMAL_REVIEW_SOURCE, fieldSource: `/data/ventilation/${snapshot.file}`, stationChainage, parts: ensureCoolingStation().parts }
        temperaturePlot = 'temperature'
      }
      publishPresentation()
      return
    }
    currentRequest?.abort()
    const request = new AbortController()
    const abortFrame = () => request.abort()
    playbackSignal?.addEventListener('abort', abortFrame, { once: true })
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
      verifyField?.(field)
      const nextPoints = createThermalPoints(field, 'right', captureVentilationFrame(true))
      try {
        ensureCoolingStation()
        thermalChart ??= openBlastThermalChart(series.seconds, series.celsius, time => {
          if (!linksEnabled) return
          clearVisualGoal(false)
          stopThermalPlayback()
          void applyTemperature(nearest(thermalSeconds, time)).catch(error => { issue.value = String(error) })
        })
        thermalChart.mark(seconds)
        thermalChart.setReadingCaption(`t=${seconds} s · 右洞出口 ${series.celsius[index].toFixed(2)} °C`)
        viewer.scene.primitives.add(nextPoints)
      } catch (error) {
        if (!viewer.scene.primitives.remove(nextPoints) && !nextPoints.isDestroyed()) nextPoints.destroy()
        if (!thermalPoints) removeTemperature()
        throw error
      }
      temperatureSeries = series
      if (thermalPoints) viewer.scene.primitives.remove(thermalPoints)
      thermalPoints = nextPoints
      thermalField = field
      if (!verifyField || state.value?.mode === 'temperature') {
        state.value = { mode: 'temperature', seconds, outletC: series.celsius[index],
          source: THERMAL_REVIEW_SOURCE, fieldSource, stationChainage, parts: ensureCoolingStation().parts }
      }
      if (!verifyField) temperaturePlot = 'temperature'
      observations.temperature = { seconds, outletC: series.celsius[index], source: THERMAL_REVIEW_SOURCE }
      publishPresentation()
    } catch (error) {
      if (!request.signal.aborted && !closed) throw error
    } finally {
      playbackSignal?.removeEventListener('abort', abortFrame)
      if (currentRequest === request) {
        currentRequest = undefined
        pending.value = false
      }
    }
  }

  function stopThermalPlayback() {
    clearTimeout(thermalTimer)
    thermalTimer = undefined
    thermalRun?.abort()
    thermalRun = undefined
    thermalPlaying.value = false
  }

  async function playThermal(start: number) {
    clearVisualGoal(false)
    const first = thermalSeconds.indexOf(start)
    if (first < 0) throw Error('请选择现有的热场时间片')
    if (closed || stage === 'blast') throw Error('请先进入排烟与监测或出渣交接')
    stopThermalPlayback()
    orbit.reset()
    const run = new AbortController()
    thermalRun = run
    const schedule = (index: number) => {
      if (thermalRun !== run) return
      if (index >= thermalSeconds.length) { stopThermalPlayback(); return }
      thermalTimer = setTimeout(async () => {
        try {
          await applyTemperature(thermalSeconds[index], undefined, run.signal)
          schedule(index + 1)
        } catch (error) {
          if (thermalRun !== run) return
          stopThermalPlayback()
          issue.value = `热场播放已停在第 ${observations.temperature?.seconds ?? start} 秒。下一时间片读取失败。${String(error)}`
        }
      }, thermalFrameHoldMs)
    }
    try {
      await applyTemperature(start, undefined, run.signal)
      if (thermalRun !== run) throw Error('热场播放已中止')
      thermalPlaying.value = first < thermalSeconds.length - 1
      schedule(first + 1)
    } catch (error) {
      if (thermalRun === run) stopThermalPlayback()
      throw error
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
      const source = coolingSource ?? await readJson(COOLING_COMPARISON_SOURCE, request.signal)
      if (closed || request.signal.aborted) return
      const next = comparison ?? installCoolingComparison(viewer, source, faceChainage, target => {
        if (!linksEnabled || (stage !== 'handoff' && state.value?.mode !== 'cooling')) return
        if (fieldFocus.value === 'cooling-effect') {
          try { applyVisualGoal('cooling-effect', target) } catch (error) { issue.value = String(error) }
        } else {
          clearVisualGoal(false)
          void applyComparison(coolingTime, target).catch(error => { issue.value = String(error) })
        }
      }, labelLayout)
      try {
        const result = next.apply(seconds, chainage ?? comparisonStation)
        ensureCoolingStation()
        comparison = next
        coolingSource = source
        coolingTime = seconds
        comparisonStation = result.chainage
        observations.cooling = result
        state.value = { mode: 'cooling', ...result }
        temperaturePlot = 'cooling'
        publishPresentation()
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

  async function applyReturnAir(change: Partial<ReturnAirSelection>, focusStation = false, retainGoal = true) {
    const activeGoal = fieldFocus.value
    const goal = retainGoal && stage === 'handoff' && change.chartView !== 'time' && (
      activeGoal === 'concentration-impact' || activeGoal === 'dispatch-route' && (!change.pollutant || change.pollutant === 'co'))
      ? activeGoal : undefined
    const displayed = goal === 'dispatch-route' && state.value?.mode === 'return-air'
      ? { pollutant: state.value.pollutant, caseId: state.value.caseId, seconds: state.value.seconds, chainage: state.value.chainage } : undefined
    const previousCamera = goal ? restoreVisualCamera : undefined
    clearVisualGoal(false)
    orbit.reset()
    currentRequest?.abort()
    const request = new AbortController()
    currentRequest = request
    issue.value = ''
    pending.value = true
    try {
      const source = returnSource ?? await readJson(RETURN_AIR_SOURCE, request.signal)
      if (closed || request.signal.aborted) return
      const selection = { ...returnSelection, ...displayed, ...change }
      const next = returnAir ?? installReturnAirComparison(viewer, source, faceChainage, (update, focus) => {
        if (linksEnabled && (stage === 'handoff' || state.value?.mode === 'return-air')) void applyReturnAir(update, focus).catch(error => { issue.value = String(error) })
      }, labelLayout)
      try {
        const result = next.apply(selection)
        returnAir = next
        returnSource = source
        returnSelection = selection
        observations.pollutants = { ...observations.pollutants, [result.pollutant]: {
          name: result.name, seconds: result.seconds, chainage: result.chainage,
          flow: result.flow, caseId: result.caseId, at: result.at, reference: result.reference, aboveReferenceM: result.aboveReferenceM, chartView: result.chartView,
        } }
        state.value = { mode: 'return-air', ...result }
        concentrationPlot = 'return-air'
        publishPresentation()
      } catch (error) {
        if (returnAir !== next) next.dispose()
        throw error
      }
      if (focusStation && !goal) locate('reading')
    } catch (error) {
      if (!closed && !request.signal.aborted) throw error
    } finally {
      if (currentRequest === request) {
        currentRequest = undefined
        pending.value = false
      }
    }
    if (goal && !closed && !request.signal.aborted && !pending.value) applyVisualGoal(goal, undefined, previousCamera)
  }

  function cameraTarget(target: AirCameraTarget): { sphere: C.BoundingSphere; heading: number; outline?: readonly C.Cartesian3[] } {
    const current = state.value
    if (!current) throw Error('通风场景目标尚未就绪')
    if (!airCameraTargets.includes(target)) throw Error('通风场景取景目标不可用')
    if (target === 'local-air-window') {
      if (!localAir) throw Error('局部风温窗口尚未就绪')
      return { sphere: new C.BoundingSphere(localAir.sphere.center, Math.max(8, localAir.sphere.radius + 2)),
        heading: chainageService.positionWithHeadingAt(localAir.reading.center)!.heading + 1.18 }
    }
    if (target === 'supply-fan') {
      const fan = getActiveAxialFan(), hose = getActiveAxialFanDuct(), placement = getAxialFanPlacement()
      if (!fan?.ready || !hose?.ready || !placement) throw Error('轴流风机与近机风筒尚未就绪')
      return { sphere: C.BoundingSphere.union(fan.boundingSphere, hose.boundingSphere, new C.BoundingSphere()), heading: placement.heading - .65 }
    }
    if (target === 'jet-fan' || target === 'blast-cloud') {
      const model = target === 'jet-fan' ? getActiveJetFan() : getBlastModel()
      const at = target === 'jet-fan' ? getJetFanPlacement()?.chainage : faceChainage
      if (!model?.ready || !model.show || at === undefined) throw Error('当前交接场景的目标模型尚未就绪')
      return { sphere: C.BoundingSphere.clone(model.boundingSphere), heading: chainageService.positionWithHeadingAt(at)!.heading + .85 }
    }
    if (target === 'overview' || target === 'supply-route' || target === 'wind-field' || target === 'thermal-field' || target === 'tunnel-section') {
      if (target === 'wind-field' && !windField) throw Error('稳态 CFD 风场尚未就绪')
      const sectionTarget = target === 'tunnel-section'
      const tunnelOnly = sectionTarget && tunnelSection.value?.rockVisible === false
      const wholeSection = sectionTarget && !tunnelOnly
      const heat = target === 'thermal-field'
      const start = wholeSection ? tunnelSection.value?.start ?? sectionRange.start : target === 'wind-field' ? windField!.reading.displayRange.start
        : faceChainage - (target === 'supply-route' || heat ? 108 : tunnelOnly ? 96 : 46)
      const end = wholeSection ? tunnelSection.value?.end ?? sectionRange.end : faceChainage + (tunnelOnly ? 13 : 1)
      const middle = (start + end) / 2
      const sides = wholeSection ? [-blastRockExtent.halfWidth, blastRockExtent.halfWidth] : [-6, 6]
      const heights = wholeSection ? [1.5 - blastRockExtent.below, 1.5 + blastRockExtent.above]
        : [-2.4, target === 'overview' ? 19 : 9.5]
      const outline = [start, middle, end].flatMap(at => {
        const station = chainageService.positionWithHeadingAt(at)!
        const frame = C.Transforms.eastNorthUpToFixedFrame(C.Cartesian3.fromDegrees(station.longitude, station.latitude, station.height))
        return sides.flatMap(side => heights.map(height => C.Matrix4.multiplyByPoint(frame,
          new C.Cartesian3(side * Math.cos(station.heading), -side * Math.sin(station.heading), height), new C.Cartesian3())))
      })
      const sphere = C.BoundingSphere.fromPoints(outline)
      const headingOffset = heat ? .72 : target === 'overview' || tunnelOnly ? 1.27 : target === 'wind-field' ? 1.4 : 1.51
      return { sphere, outline, heading: chainageService.positionWithHeadingAt(middle)!.heading + headingOffset }
    }
    if (stage === 'handoff' && target === 'duct' && comparison && observations.cooling) return {
      sphere: new C.BoundingSphere(comparison.outletCenter, 9),
      heading: chainageService.positionWithHeadingAt(observations.cooling.duct.end)!.heading + 1.05,
    }
    if (stage === 'handoff' && target === 'device' && cooling) return {
      sphere: new C.BoundingSphere(cooling.center, 4), heading: chainageService.positionWithHeadingAt(stationChainage)!.heading + 1.21,
    }
    if (target === 'duct' && current.mode !== 'cooling') throw Error('请先进入制冷对照，加载送风筒示意')
    if (target === 'device' && current.mode !== 'temperature' && current.mode !== 'cooling') throw Error('当前画面没有制冷站')
    if (target === 'peak' && current.mode !== 'co' && current.mode !== 'return-air') throw Error('当前画面没有浓度峰值')
    if (target === 'high-zone') {
      const zone = current.mode === 'return-air' && current.aboveReferenceM?.find(zone =>
        current.peak.chainage >= zone.start && current.peak.chainage <= zone.end)
      if (!zone) throw Error('当前工况没有可定位的超参考线采样区段')
      const middle = (zone.start + zone.end) / 2
      const heading = chainageService.positionWithHeadingAt(middle)!.heading + 1.05
      const coverage = [zone.start, middle, zone.end].map(chainage => chainageService.worldPositionAt(chainage)!)
      const sphere = C.BoundingSphere.fromPoints(coverage)
      sphere.radius = Math.max(10, sphere.radius + 5)
      return { sphere, heading }
    }
    const showingDevice = current.mode === 'temperature' || (current.mode === 'cooling' && target === 'device')
    const showingDuct = current.mode === 'cooling' && target === 'duct'
    const selectedReturnStation = current.mode === 'return-air' ? (target === 'peak' ? current.peak.chainage : current.chainage) : undefined
    const center = current.mode === 'temperature' ? cooling!.center
      : current.mode === 'cooling' ? showingDevice ? cooling!.center
        : showingDuct ? comparison!.outletCenter : comparison!.centerAt(current.chainage)
      : current.mode === 'return-air' ? returnAir!.positionAt(selectedReturnStation!)! : peakMarker.position
    const chainage = showingDevice ? stationChainage : showingDuct ? current.duct.end
      : current.mode === 'co' ? current.displayPeak.chainage : selectedReturnStation ?? current.chainage
    const station = chainageService.positionWithHeadingAt(chainage)!
    const measured = new C.BoundingSphere(center, showingDevice ? 4 : 10)
    const sphere = current.mode === 'cooling' && !showingDevice && !showingDuct && Math.abs(current.chainage - stationChainage) <= 30
      ? C.BoundingSphere.union(measured, new C.BoundingSphere(cooling!.center, 4), new C.BoundingSphere()) : measured
    return { sphere, heading: station.heading + 1.05 }
  }

  function applyFieldContext() {
    const focus = fieldFocus.value
    const currentFanAnnotation = closed ? undefined : getAxialFanAnnotation()
    if (currentFanAnnotation !== fanAnnotation) {
      if (fanAnnotation) labelLayout.untrack(fanAnnotation)
      fanAnnotation = currentFanAnnotation
      if (fanAnnotation) labelLayout.track(fanAnnotation, true)
    }
    const labels = focus === 'supply-layout' ? /风筒|轴流风机|掌子面|爆后点云/
      : focus === 'concentration-impact' ? /回风|CO|NO₂|粉尘/
      : focus === 'dispatch-route' ? /出渣车辆|回风|CO|掌子面/
      : focus === 'mucking-dust' ? /风筒出口/
      : focus === 'cooling-effect' ? /制冷站|冷却|风筒出口|仅通风|通风加制冷/
      : focus === 'thermal-distribution' ? /风筒出口|制冷站|掌子面/
      : focus === 'section' ? /风筒出口|出渣车辆/ : focus === 'wind' || focus === 'wind-coverage' ? /风筒出口|轴流风机|射流风机|掌子面/ : /风筒出口|制冷站/
    layout?.setContextFilter(focus === 'context' ? undefined :
      entity => visualMarkers.includes(entity) || labels.test(entity.label?.text?.getValue(viewer.clock.currentTime) ?? ''))
    const model: C.Model | undefined = getBlastModel() ?? undefined
    if (cloudStyle && (focus === 'context' || model !== cloudStyle.model || model.customShader !== cloudStyle.applied)) {
      const { model: styled, original, applied } = cloudStyle
      if (!styled.isDestroyed() && styled.customShader === applied) styled.customShader = original
      applied.destroy()
      cloudStyle = undefined
    }
    if (!cloudStyle && focus !== 'context' && model?.ready && !model.isDestroyed()) {
      const original = model.customShader
      const applied = new C.CustomShader({
        lightingModel: C.LightingModel.UNLIT,
        translucencyMode: C.CustomShaderTranslucencyMode.TRANSLUCENT,
        fragmentShaderText: `void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
          material.diffuse = mix(vec3(0.12, 0.18, 0.21), material.diffuse, 0.34);
          material.alpha *= 0.45;
        }`,
      })
      model.customShader = applied
      cloudStyle = { model, original, applied }
    }
  }

  function presentAirAtCameraTarget(target: AirCameraTarget) {
    clearVisualGoal(false)
    if (target !== 'thermal-field') stopThermalPlayback()
    if (target !== 'wind-field') windFocus = 'overview'
    const tunnelOnly = target === 'tunnel-section' && tunnelSection.value?.rockVisible === false
    fieldFocus.value = tunnelOnly ? 'section' : target === 'wind-field' ? 'wind'
      : target === 'thermal-field' || target === 'local-air-window' ? 'thermal' : 'context'
    if ((fieldFocus.value === 'wind' || tunnelOnly) && stage === 'handoff' && temperaturePlot === 'local-air-window') {
      temperaturePlot = comparison ? 'cooling' : 'temperature'
    }
    applyFieldContext()
    publishPresentation()
  }

  function restoreSectionFieldContext() {
    if (fieldFocus.value === 'section' && !closed) presentAirAtCameraTarget('overview')
  }

  function locate(target: AirCameraTarget = 'reading') {
    clearVisualGoal(false)
    orbit.reset()
    const { sphere, heading, outline } = cameraTarget(target)
    if (target === 'overview' && stage === 'handoff') {
      temperaturePlot = comparison ? 'cooling' : 'temperature'
    }
    presentAirAtCameraTarget(target)
    viewer.camera.cancelFlight()
    viewer.camera.viewBoundingSphere(sphere, new C.HeadingPitchRange(heading, target === 'thermal-field' ? -.21 : outline ? -.38 : -.26,
      sphere.radius * (outline ? 2.25 : 4)))
    viewer.camera.lookAtTransform(C.Matrix4.IDENTITY)
    markTaskStationCamera(viewer)
    fitTaskCameraToViewport(viewer, sphere, outline)
    labelLayout?.schedule()
    viewer.scene.requestRender()
  }

  function clearVisualGoal(restorePosition: boolean) {
    const restore = restoreVisualPresentation
    restoreVisualPresentation = undefined
    clearGoalEmphasis()
    restore?.(restorePosition)
    restoreVisualReadings = undefined
    restoreVisualCamera = undefined
    return Boolean(restore)
  }

  function clearVisualMarkers() {
    for (const marker of visualMarkers.splice(0)) {
      labelLayout.untrack(marker)
      if (!viewer.isDestroyed()) viewer.entities.remove(marker)
    }
  }

  function clearGoalEmphasis() {
    if (spatialPresentation) {
      spatialPresentation.chart.dispose()
      spatialPresentation.pick.destroy()
      if (spatialPresentation.profile.kind === 'wind') windField?.setSampleSelection()
      else if (thermalPoints && !thermalPoints.isDestroyed()) {
        for (let i = 0; i < thermalPoints.length; i++) {
          const point = thermalPoints.get(i)
          point.show = true
          point.color = temperatureColor(point.id.temperature, .78)
          point.pixelSize = 4
          point.outlineWidth = 0
        }
      }
      spatialPresentation = undefined
      profileReading.value = undefined
    }
    restoreRouteEmphasis?.()
    restoreRouteEmphasis = undefined
    clearVisualMarkers()
  }

  function atChainage(chainage: number, height = 2) {
    const station = chainageService.positionWithHeadingAt(chainage)
    if (!station) throw Error('判读范围超出当前中线')
    return C.Cartesian3.fromDegrees(station.longitude, station.latitude, station.height + height)
  }

  const referenceColor = C.Color.fromCssColorString('#a5d9e9')
  const targetColor = C.Color.fromCssColorString('#ffd086')
  function visualMarker(name: string, text: string, position: C.Cartesian3, color = referenceColor, point = true) {
    const marker = viewer.entities.add({ name, position,
      point: point ? { pixelSize: 8, color, outlineColor: C.Color.BLACK, outlineWidth: 1.5, disableDepthTestDistance: Infinity } : undefined,
      label: { text, font: '600 12px Microsoft YaHei', fillColor: color, showBackground: true,
        backgroundColor: C.Color.fromCssColorString('#102433').withAlpha(.9), pixelOffset: new C.Cartesian2(0, -17), disableDepthTestDistance: Infinity },
    })
    visualMarkers.push(marker)
    labelLayout.track(marker, false, position)
    return marker
  }

  function markRange(name: string, range: AirRange, color = referenceColor, prefix = '') {
    for (const [index, chainage] of [range.start, range.end].entries()) {
      visualMarker(name, `${prefix}${chainageService.format(chainage)} · ${index === 0 ? '起点' : '终点'}`, atChainage(chainage), color)
    }
  }

  function selectProfileBand(band: AirProfileBand) {
    const current = spatialPresentation
    if (!current) return
    current.selected = band
    current.chart.mark(band, current.seconds)
    const indices = new Set(band.indices)
    if (current.profile.kind === 'wind') windField?.setSampleSelection(indices)
    else if (thermalPoints) {
      const covered = new Set(current.profile.bands.flatMap(item => item.indices))
      for (let i = 0; i < thermalPoints.length; i++) {
        const point = thermalPoints.get(i)
        const selected = indices.has(point.id.index)
        point.show = covered.has(point.id.index)
        point.color = temperatureColor(point.id.temperature, selected ? .95 : .22)
        point.pixelSize = selected ? 6 : 3
        point.outlineWidth = selected ? 1 : 0
        point.outlineColor = targetColor
      }
    }
    const position = atChainage(band.center, 3.5)
    current.marker.position = new C.ConstantPositionProperty(position)
    current.marker.label!.text = new C.ConstantProperty(`${chainageService.format(band.start)}–${chainageService.format(band.end)} · ${band.mean.toFixed(2)} ${current.profile.kind === 'wind' ? 'm/s' : '°C'}`)
    labelLayout.untrack(current.marker)
    labelLayout.track(current.marker, false, position)
    profileReading.value = { kind: current.profile.kind, band: summarizeAirBand(band), seconds: current.seconds, count: current.profile.count }
    labelLayout.schedule()
    viewer.scene.requestRender()
  }

  function installSpatialPresentation(profile: AirSpatialProfile, band: AirProfileBand, seconds?: number) {
    const chart = openAirSpatialProfileChart(profile, coordinate => {
      if (linksEnabled && spatialPresentation?.profile === profile) selectProfileBand(airBandAt(profile, coordinate))
    })
    try {
      const marker = visualMarker('风温判读采样段', '', atChainage(band.center, 3.5), targetColor)
      const pick = createScreenSpaceEventHandler('task.air-spatial-profile-pick', viewer.canvas)
      pick.setInputAction(({ position }: { position: C.Cartesian2 }) => {
        if (!linksEnabled || spatialPresentation?.profile !== profile) return
        const sample = viewer.scene.drillPick(position, 8).find(hit => profile.kind === 'wind'
          ? hit.id?.kind === 'blast-steady-wind-sample' : hit.id?.kind === 'thermal')?.id
        const sourceIndex = profile.kind === 'wind' ? sample?.sourceIndex : sample?.index
        const selected = profile.bands.find(item => item.indices.includes(sourceIndex))
        if (selected) selectProfileBand(selected)
      }, C.ScreenSpaceEventType.LEFT_CLICK)
      spatialPresentation = { profile, selected: band, seconds, chart, pick, marker }
      selectProfileBand(band)
    } catch (error) {
      if (!spatialPresentation) chart.dispose()
      throw error
    }
  }

  function showDust(profile: MuckingDustProfile, preview: (value?: MuckingDustProfile) => void) {
    const { samples, caseId, atTruck, flow, seconds, truck, loader, peak } = profile
    let chart: ReturnType<typeof openMuckingDustChart> | undefined
    restoreRouteEmphasis = () => {
      chart?.dispose()
      dustReading.value = undefined
      preview()
    }
    preview(profile)
    dustReading.value = profile
    const palette = ['#527080', '#66bcce', '#72e1d4', '#ffd186', '#ff9262']
    for (const [i, s] of samples.entries()) {
      const prev = samples[i - 1]
      if (!prev) continue
      const color = C.Color.fromCssColorString(palette[Math.min(4, Math.ceil((prev[caseId] + s[caseId]) * .98))]!)
      visualMarkers.push(viewer.entities.add({ name: '演练路线扬尘增量', polyline: {
        positions: [atChainage(prev.station, -1.35), atChainage(s.station, -1.35)],
        width: 6, arcType: C.ArcType.NONE, material: color,
      } }))
    }
    visualMarker('装渣演练源', seconds < 60 ? '装渣点 · 发尘中' : '装渣点 · 已停装', atChainage(loader, 1.4))
    visualMarker('自卸车当前位置', `运渣车 · ${chainageService.format(truck)}`, atChainage(truck, 1.55))
    const marker = visualMarker('扬尘增量读数', '', atChainage(peak.station, 3.5), targetColor)
    function select(station: number) {
      if (dustReading.value !== profile || !chart) return
      const sample = samples.reduce((best, s) => Math.abs(s.station - station) < Math.abs(best.station - station) ? s : best)
      const position = atChainage(sample.station, 3.5)
      const caption = `${chainageService.format(sample.station)} · +${dustValue(sample[caseId])} mg/m³`
      marker.position = new C.ConstantPositionProperty(position)
      marker.label!.text = new C.ConstantProperty(caption)
      labelLayout.untrack(marker)
      labelLayout.track(marker, false, position)
      chart.mark(sample.station, undefined, [{ start: atTruck.station - 1, end: atTruck.station + 1 }])
      chart.setReadingCaption(`装渣起 ${seconds} s · ${flow[caseId]} m³/s · ${caption}`)
      labelLayout.schedule()
      viewer.scene.requestRender()
    }
    chart = openMuckingDustChart(profile, station => { if (linksEnabled) select(station) })
    select(peak.station)
  }

  function planVisualGoal(goal: ActiveAirVisualGoal, requestedCoolingSite?: number, dust?: Partial<ReturnAirSelection>) {
    const anchor = (label: string, role: 'target' | 'reference', position: C.Cartesian3) => ({ label, role, position })
    if (goal === 'supply-layout') {
      const fan = getActiveAxialFan(), hose = getActiveAxialFanDuct(), placement = getAxialFanPlacement()
      const duct = observations.cooling?.duct
      if (!fan?.ready || !fan.show || !hose?.ready || !hose.show || !comparison || !duct || !placement) {
        throw Error('当前场景缺少已显示的送风机、风筒或出口参照')
      }
      return { goal, strategy: 'equipment-and-outlet' as const, range: { start: placement.chainage, end: faceChainage }, outlet: duct.end,
        anchors: [anchor('送风机', 'target', fan.boundingSphere.center), anchor('风筒出口', 'target', comparison.outletCenter),
          anchor('掌子面', 'reference', atChainage(faceChainage))] }
    }
    if (goal === 'concentration-impact') {
      const reading = observations.pollutants?.[returnSelection.pollutant]
      if (!reading || !returnAir) throw Error('请先查看该污染物的回风工况，再判读沿程分布')
      const scope = selectConcentrationScope(reading.chainage, returnAir.sites, reading.aboveReferenceM ?? [])
      return { goal, ...scope, reading, anchors: [
        anchor(scope.zone ? '超参考线采样区起点' : '回风采样起点', 'reference', atChainage(scope.range.start)),
        anchor(scope.zone ? '超参考线采样区终点' : '回风采样终点', 'reference', atChainage(scope.range.end)),
      ] }
    }
    if (goal === 'wind-coverage' || goal === 'thermal-distribution') {
      const wind = goal === 'wind-coverage'
      const data = wind ? steadyCells : thermalField
      const seconds = wind ? undefined : observations.temperature?.seconds
      if (!data || (wind ? !windField : !thermalPoints || seconds === undefined)) throw Error('当前判读所需的风温源样点尚未就绪')
      const profile = buildAirSpatialProfile(data, wind ? 'wind' : 'thermal', captureVentilationFrame(true).displayChainage,
        { start: VENTILATION_COMBINATION_RANGE_YK.start, end: faceChainage })
      const band = fieldFocus.value === goal && spatialPresentation
        ? airBandAt(profile, spatialPresentation.selected.center) : preferredAirBand(profile)
      return { goal, strategy: wind ? 'lowest-sample-mean-band' as const : 'highest-sample-mean-band' as const,
        range: profile.range, profile, band, seconds, anchors: [
          anchor('采样覆盖起点', 'reference', atChainage(profile.range.start)),
          anchor(wind ? '低均值风速分组' : '高均值温度分组', 'target', atChainage(band.center, 3.5)),
          ...(comparison ? [anchor('风筒出口', 'reference', comparison.outletCenter)] : []),
          anchor('掌子面', 'reference', atChainage(faceChainage)),
        ] }
    }
    if (goal === 'cooling-effect') {
      const current = observations.cooling
      if (!comparison || !cooling || !current) throw Error('请先加载同条件制冷对照及制冷站')
      const selected = selectCoolingScope(comparison.profileAt(current.seconds), current.chainage, requestedCoolingSite)
      const [coilStart, coilEnd] = current.inputs.coilRange
      const range = { start: Math.min(current.station, coilStart, selected.selected), end: Math.max(coilEnd, current.duct.end, selected.selected) }
      return { goal, ...selected, range, seconds: current.seconds, anchors: [
        anchor('制冷站', 'target', cooling.center), anchor('对照采样站', 'target', comparison.centerAt(selected.selected)),
        anchor('风筒出口', 'reference', comparison.outletCenter),
      ] }
    }
    const co = observations.pollutants?.co
    const dispatch = currentMuckingReview(taskId)
    if (goal === 'mucking-dust') {
      const ctx = dispatch?.visualContext()
      // The two volume-flow inputs are shared across all pollutants in the return-air dataset.
      const source = observations.pollutants?.dust ?? observations.pollutants?.co
      if (!ctx || ctx.event !== 'handoff' || !source) throw Error('请先进入装运位置预演并加载粉尘风量对照')
      const profile = muckingDustProfile(ctx.route, ctx.stations.truck, dust?.seconds ?? dustReading.value?.seconds ?? 45,
        source.flow, dust?.caseId ?? dustReading.value?.caseId ?? source.caseId)
      return { goal, strategy: 'loading-plume' as const, profile, preview: ctx.previewDust,
        range: { start: ctx.route.start, end: faceChainage }, anchors: [
          anchor('装渣点', 'target', ctx.positionAt(profile.loader)),
          anchor('运渣车', 'target', ctx.positionAt(profile.truck)),
          anchor('扬尘峰值', 'target', atChainage(profile.peak.station, 3.5)),
          anchor('运输路线起点', 'reference', ctx.positionAt(ctx.route.start)),
        ] }
    }
    if (!dispatch || !co || !returnAir || !co.aboveReferenceM) throw Error('请先加载出渣演练路线及当前 CO 参考线算例')
    dispatch.updateAir(observations)
    const context = dispatch.visualContext()
    if (!context) throw Error('当前出渣演练路线未就绪')
    const scope = selectDispatchScope(context.route, co.aboveReferenceM)
    return { goal, ...scope, context, co, anchors: [
      anchor('演练路线起点', 'reference', context.positionAt(context.route.start)),
      anchor('演练路线终点', 'reference', context.positionAt(context.route.end)),
      anchor('装载机', 'target', context.positionAt(context.stations.loader)),
      anchor('自卸车', 'target', context.positionAt(context.stations.truck)),
      ...(scope.gap ? [anchor('最近超参考线区边界', 'reference', atChainage(scope.gap.start === context.route.end ? scope.gap.end : scope.gap.start))] : []),
    ] }
  }

  function applyVisualGoal(goal: BlastAirVisualGoal, requestedCoolingSite?: number, previousCamera?: () => void, dust?: Partial<ReturnAirSelection>) {
    if (closed || stage !== 'handoff') throw Error('请在出渣交接的已装配场景中执行视觉判读')
    if (pending.value) throw Error('通风数据正在切换，请待当前画面就绪')
    if (goal === 'restore') return { goal, restored: clearVisualGoal(true) }
    if (segment === null || !shell?.ready || shell.isDestroyed()) throw Error('当前隧道模型尚未就绪')
    const plan = planVisualGoal(goal, requestedCoolingSite, dust)
    const { range, anchors } = plan
    // Extend the side opening beyond the readings so that its edges cannot screen the end points.
    const contextRange = { start: Math.max(1116 + segment * 500, range.start - 12),
      end: Math.min(9400, 1116 + (segment + 1) * 500, range.end + 12) }
    const projectedAnchors = () => {
      const safe = readTaskViewport(viewer)?.safe
      return anchors.map(({ label, role, position }) => {
        const pixel = C.SceneTransforms.worldToWindowCoordinates(viewer.scene, position)
        const offset = C.Cartesian3.subtract(position, viewer.camera.positionWC, new C.Cartesian3())
        const ahead = C.Cartesian3.dot(offset, viewer.camera.directionWC) > 0
        return { label, role, inView: Boolean(ahead && safe && pixel && pixel.x >= safe.left && pixel.x <= safe.right &&
          pixel.y >= safe.top && pixel.y <= safe.bottom) }
      })
    }
    const savedFocus = fieldFocus.value
    if (!restoreVisualPresentation) {
      const restoreCamera = previousCamera ?? captureReviewCamera(viewer)
      restoreVisualCamera = restoreCamera
      const savedChart = concentrationPlot, savedTemperaturePlot = temperaturePlot, savedState = state.value, savedWind = windFocus
      const savedSelection = returnSelection, savedCoolingTime = coolingTime, savedComparisonStation = comparisonStation
      const savedSection = tunnelSection.value, savedWindPresentation = windField?.presentation
      const savedShellShow = shell.show, savedShellColor = C.Color.clone(shell.color), savedShellShader = shell.customShader
      restoreVisualReadings = () => {
        if (visualReturnApplied) returnAir?.apply(savedSelection)
        if (visualCoolingApplied) comparison?.apply(savedCoolingTime, savedComparisonStation)
        visualReturnApplied = visualCoolingApplied = false
        state.value = savedState
        concentrationPlot = savedChart
        temperaturePlot = savedTemperaturePlot
        windFocus = savedWind
      }
      restoreVisualPresentation = restorePosition => {
        if (!shell.isDestroyed()) {
          shell.show = savedShellShow
          if (shell.customShader === visualTunnelShader) shell.customShader = savedShellShader
        }
        visualTunnelShader?.destroy()
        visualTunnelShader = undefined
        if (closed || viewer.isDestroyed()) return
        closeTunnelSection()
        if (savedSection) openTunnelSection(savedSection.rockVisible !== false, savedSection)
        shell.color = savedShellColor
        restoreVisualReadings?.()
        fieldFocus.value = savedFocus
        applyFieldContext()
        publishPresentation()
        if (savedWindPresentation && windField) {
          windField.setAnimation(savedWindPresentation.animated)
          if (savedWindPresentation.streamlinePlayback !== 'idle') {
            windField.setStreamlineAnimation(savedWindPresentation.streamlinePlayback === 'playing')
            publishPresentation()
          }
        }
        if (restorePosition) restoreCamera()
      }
    }

    try {
      stopThermalPlayback()
      orbit.reset()
      clearGoalEmphasis()
      restoreVisualReadings?.()
      fieldFocus.value = goal
      // The rock and original tunnel wall share the side opening and longitudinal range.
      const visibleSection = openTunnelSection(true, contextRange)
      shell.show = true
      shell.color = shell.color.withAlpha(1)
      if (!visualTunnelShader) {
        visualTunnelShader = new C.CustomShader({
          translucencyMode: C.CustomShaderTranslucencyMode.OPAQUE,
          fragmentShaderText: `void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
            material.diffuse = mix(material.diffuse, vec3(0.42, 0.45, 0.47), 0.30);
            material.emissive += material.diffuse * 0.35;
          }`,
        })
        shell.customShader = visualTunnelShader
      }
      if (plan.goal === 'concentration-impact') {
        visualReturnApplied = true
        state.value = { mode: 'return-air', ...returnAir!.apply({ ...returnSelection, chartView: 'profile' }) }
        concentrationPlot = 'return-air'
        markRange('回风判读区段边界', range, plan.zone ? targetColor : referenceColor)
      } else if (plan.goal === 'wind-coverage' || plan.goal === 'thermal-distribution') {
        if (plan.goal === 'wind-coverage') windFocus = 'overview'
        installSpatialPresentation(plan.profile, plan.band, plan.seconds)
      } else if (plan.goal === 'cooling-effect') {
        visualCoolingApplied = true
        const reading = comparison!.apply(plan.seconds, plan.selected)
        state.value = { mode: 'cooling', ...reading }
        temperaturePlot = 'cooling'
        visualMarker('制冷对照目标站', `${chainageService.format(plan.selected)} · ${reading.ventilationC.toFixed(2)} → ${reading.cooledC.toFixed(2)} °C`,
          comparison!.centerAt(plan.selected), targetColor)
      } else if (plan.goal === 'mucking-dust') {
        showDust(plan.profile, plan.preview)
      } else if (plan.goal === 'dispatch-route') {
        visualReturnApplied = true
        const { co, context, gap } = plan
        state.value = { mode: 'return-air', ...returnAir!.apply({ pollutant: 'co', caseId: co.caseId, seconds: co.seconds, chainage: co.chainage, chartView: 'profile' }) }
        concentrationPlot = 'return-air'
        restoreRouteEmphasis = () => {
          context.setRouteEmphasis(false)
          returnAir?.setRouteReference()
        }
        context.setRouteEmphasis(true)
        returnAir!.setRouteReference(context.route)
        const routeEnds = [context.route.start, context.route.end]
        const overlapEnds = plan.intersections.flatMap(overlap => [overlap.start, overlap.end])
        for (const [index, end] of routeEnds.entries()) {
          if (!overlapEnds.includes(end)) visualMarker('出渣演练路线边界', `路线 ${index === 0 ? '起点' : '终点'} · ${chainageService.format(end)}`, atChainage(end), referenceColor)
        }
        for (const overlap of plan.intersections) {
          for (const [index, end] of [overlap.start, overlap.end].entries()) {
            visualMarker('出渣与 CO 重叠边界', `${routeEnds.includes(end) ? '路线重叠' : '重叠'} ${index === 0 ? '起点' : '终点'} · ${chainageService.format(end)}`, atChainage(end), targetColor)
          }
        }
        if (gap && plan.distanceM! > 0) {
          const positions = [gap.start, gap.end].map(chainage => atChainage(chainage, 2.3))
          visualMarkers.push(viewer.entities.add({ name: '出渣路线与 CO 区段间距', polyline: { positions, width: 3, arcType: C.ArcType.NONE,
            material: new C.PolylineDashMaterialProperty({ color: referenceColor, dashLength: 14 }) } }))
          visualMarker('路线间距标注', `间距 ${plan.distanceM!.toFixed(1)} m`, atChainage((gap.start + gap.end) / 2, 3.5), referenceColor, false)
          const boundary = gap.start === context.route.end ? gap.end : gap.start
          visualMarker('最近超参考线区边界', `CO 区边界 · ${chainageService.format(boundary)}`, atChainage(boundary), targetColor)
        }
      }
      if (temperaturePlot === 'local-air-window') temperaturePlot = comparison ? 'cooling' : 'temperature'
      applyFieldContext()
      publishPresentation()
      const before = projectedAnchors()
      const reframe = savedFocus !== goal || before.some(anchor => !anchor.inView)
      if (reframe) {
        const contextOutline = plan.goal === 'supply-layout' || plan.goal === 'concentration-impact'
          ? cameraTarget('tunnel-section').outline!
          : [range.start, range.end].flatMap(chainage => [atChainage(chainage, -2), atChainage(chainage, 13)])
        const outline = [...contextOutline, ...anchors.map(item => item.position)]
        const sphere = C.BoundingSphere.fromPoints(outline)
        sphere.radius = Math.max(12, sphere.radius + 6)
        const middle = chainageService.positionWithHeadingAt((range.start + range.end) / 2)!
        viewer.camera.cancelFlight()
        viewer.camera.viewBoundingSphere(sphere, new C.HeadingPitchRange(middle.heading + 1.12, -.38, sphere.radius * 3.5))
        viewer.camera.lookAtTransform(C.Matrix4.IDENTITY)
        markTaskStationCamera(viewer)
        const fit = fitTaskCameraToViewport(viewer, sphere, outline)
        if (fit.status !== 'fitted') throw Error('当前可用视口不足，无法完成判读取景')
      }
      labelLayout.schedule()
      const result = { strategy: plan.strategy, range, section: visibleSection, reframed: reframe, before, after: projectedAnchors(), check: 'screen-projection' as const }
      if (plan.goal === 'supply-layout') return { ...result, goal: plan.goal, outlet: plan.outlet }
      if (plan.goal === 'concentration-impact') return { ...result, goal: plan.goal, reading: { ...plan.reading, chartView: 'profile' as const } }
      if (plan.goal === 'wind-coverage' || plan.goal === 'thermal-distribution') return { ...result, goal: plan.goal,
        profile: { kind: plan.profile.kind, count: plan.profile.count, bands: plan.profile.bands.map(summarizeAirBand), selected: summarizeAirBand(plan.band), seconds: plan.seconds } }
      if (plan.goal === 'cooling-effect') return { ...result, goal: plan.goal, reading: state.value as { mode: 'cooling' } & CoolingState, strongest: plan.strongest, maxDeltaC: plan.maxDeltaC }
      if (plan.goal === 'mucking-dust') return { ...result, goal: plan.goal, dust: plan.profile }
      if (plan.goal === 'dispatch-route') return { ...result, goal: plan.goal, route: plan.context.routeAir, event: plan.context.event, nearest: plan.nearest, gap: plan.gap }
      throw Error('未知的通风判读目标')
    } catch (error) {
      clearVisualGoal(true)
      throw error
    }
  }

  const review = {
    taskId, state: readonly(state), pending: readonly(pending), issue: readonly(issue), coSeconds, thermalSeconds,
    air: shallowReadonly(observationState),
    thermalPlaying: readonly(thermalPlaying),
    playThermal, stopThermalPlayback,
    fieldFocus: readonly(fieldFocus),
    profileReading: readonly(profileReading),
    dustReading: shallowReadonly(dustReading),
    applyVisualGoal,
    async selectVisualGoal(goal: BlastAirVisualGoal, selection: Partial<ReturnAirSelection>): Promise<ReturnType<typeof applyVisualGoal>> {
      const previousCamera = restoreVisualCamera
      const { seconds, chainage, pollutant, caseId } = selection
      if (goal === 'concentration-impact' || goal === 'dispatch-route') {
        await review.show('return-air', seconds, chainage, goal === 'dispatch-route' ? 'co' : pollutant, caseId, undefined, false)
      } else if (goal === 'thermal-distribution') {
        await review.show('temperature', seconds, undefined, undefined, undefined, undefined, false)
      } else if (goal === 'cooling-effect') {
        await review.show('cooling', seconds, chainage, undefined, undefined, undefined, false)
      }
      return applyVisualGoal(goal, goal === 'cooling-effect' ? chainage : undefined, previousCamera, selection)
    },
    endVisualGoal: () => clearVisualGoal(false),
    tunnelSection: shallowReadonly(tunnelSection),
    setTunnelSection(enabled: boolean, showRock = true) {
      clearVisualGoal(false)
      if (closed || stage !== 'handoff') throw Error('请先进入出渣交接，查看围岩与隧道侧剖')
      if (enabled) {
        const visibleSection = openTunnelSection(showRock)
        sectionView = showRock ? 'combined' : 'tunnel-only'
        if (showRock) restoreSectionFieldContext()
        return visibleSection
      }
      closeTunnelSection()
      sectionView = 'closed'
    },
    setLabelLayout(next?: ReviewLabelLayout) {
      if (layout === next) return
      layout?.setContextFilter()
      for (const entity of tracked.keys()) layout?.untrack(entity)
      layout = next
      for (const [entity, marker] of tracked) layout?.track(entity, marker.optional, marker.target)
      applyFieldContext()
    },
    setStage(next: typeof stage) {
      if (stage === next) return
      clearVisualGoal(false)
      stopThermalPlayback()
      orbit.reset()
      stage = next
      if (stage !== 'handoff') closeTunnelSection()
      windFocus = 'overview'
      fieldFocus.value = 'context'
      applyFieldContext()
      publishPresentation()
    },
    ensureWindField,
    localAirWindow: () => localAir && { reading: localAir.reading, selected: localAir.selected,
      visible: stage === 'handoff' && temperaturePlot === 'local-air-window' },
    async showLocalAirWindow(seconds?: number, center?: number, ductOutlet = false) {
      if (closed || stage !== 'handoff') throw Error('请先进入出渣交接，再展开局部风温窗口')
      const station = center ?? (ductOutlet ? undefined : localAir?.reading.center) ?? observations.cooling?.duct.end
      if (station === undefined) throw Error('当前风筒出口尚未定位，请提供 YK3+900–YK4+000 内的查看里程')
      const snapshot = seconds ?? observations.temperature?.seconds ?? 600
      if (!Number.isFinite(station) || station < VENTILATION_COMBINATION_RANGE_YK.start || station > faceChainage) {
        throw Error('局部风温窗口超出当前右洞风场展示范围')
      }
      clearVisualGoal(false)
      stopThermalPlayback()
      if (localAir?.reading.center === station && localAir.reading.seconds === snapshot && observations.temperature?.seconds === snapshot) {
        temperaturePlot = 'local-air-window'
        publishPresentation()
        return
      }
      await ensureWindField()
      const cells = steadyCells
      if (!cells || closed || stage !== 'handoff') throw Error('当前风场或交接场景尚未就绪')
      const { displayChainage } = captureVentilationFrame(true)
      let selected: LocalAirWindow | undefined
      await applyTemperature(snapshot, field => {
        selected = selectLocalAirWindow(cells, field, displayChainage, station, faceChainage, snapshot)
      })
      if (!selected || !thermalField || closed || stage !== 'handoff' || observations.temperature?.seconds !== snapshot) {
        throw Error('当前热场数据或交接场景尚未就绪')
      }
      const next = installLocalAirPresentation(viewer, cells, selected, () => linksEnabled)
      const previousSource = localAir?.selected?.index
      localAir?.dispose()
      localAir = next
      temperaturePlot = 'local-air-window'
      publishPresentation()
      if (previousSource !== undefined) next.selectSourceIndex(previousSource)
    },
    windPresentation: () => windField?.presentation,
    setWindPresentation(focus?: WindFocusMode, motion?: 'play' | 'pause') {
      if (!windField || stage === 'blast') throw Error('当前稳态 CFD 风场尚未就绪')
      clearVisualGoal(false)
      if (focus) windFocus = focus
      if (motion && (focus === 'streamlines' || focus === 'overview')) windField.setStreamlineAnimation(motion === 'play')
      else if (motion) windField.setAnimation(motion === 'play')
      if (focus) presentAirAtCameraTarget('wind-field')
    },
    async prepareHandoff(signal?: AbortSignal) {
      const warnings: string[] = []
      const use = async (label: string, action: () => Promise<void>) => {
        if (closed || stage !== 'handoff' || signal?.aborted) return
        try { await action() }
        catch (error) { warnings.push(`${label}未就绪（${error instanceof Error ? error.message : String(error)}）`) }
      }
      const wind = use('稳态 CFD 风场', ensureWindField)
      await use('围岩与隧道侧剖', async () => { if (sectionView !== 'closed') openTunnelSection(sectionView === 'combined') })
      await use('出口热场', async () => { if (!observations.temperature) await applyTemperature(600) })
      await use('制冷对照', async () => { if (!observations.cooling) await applyComparison(240) })
      await use('回风 CO', async () => {
        const saved = observations.pollutants?.co
        await applyReturnAir({ pollutant: 'co', chartView: saved?.chartView ?? 'profile',
          ...(saved ? { seconds: saved.seconds, chainage: saved.chainage, caseId: saved.caseId } : {}) })
      })
      await wind
      if (!closed && stage === 'handoff' && !signal?.aborted) {
        if (comparison) temperaturePlot = 'cooling'
        publishPresentation()
      }
      return warnings
    },
    coolingOptions: () => comparison ? { sites: comparison.sites, seconds: comparison.seconds } : undefined,
    comparisonSites: () => comparison?.sites ?? [],
    setLinks(enabled: boolean) { linksEnabled = enabled },
    returnOptions: () => returnAir ? { sites: returnAir.sites, seconds: returnAir.seconds } : undefined,
    async show(mode: AirMode, seconds?: number, chainage?: number, pollutant?: ReturnAirPollutant, caseId?: ReturnAirCase, chartView?: ReturnAirChartView, retainGoal = true) {
      if (closed) throw Error('排烟分析场景已释放')
      if (chartView !== undefined && (mode !== 'return-air' || !['time', 'profile'].includes(chartView))) throw Error('该图表视图仅用于回风浓度对照')
      const currentGoal = fieldFocus.value
      const goal = retainGoal && stage === 'handoff' && (
        mode === 'temperature' && currentGoal === 'thermal-distribution' || mode === 'cooling' && currentGoal === 'cooling-effect' ||
        mode === 'return-air' && chartView !== 'time' && (currentGoal === 'concentration-impact' || currentGoal === 'dispatch-route' && (!pollutant || pollutant === 'co')))
        ? currentGoal as ActiveAirVisualGoal : undefined
      const displayedReturn = goal === 'dispatch-route' && state.value?.mode === 'return-air' ? state.value : undefined
      const previousCamera = goal ? restoreVisualCamera : undefined
      clearVisualGoal(false)
      stopThermalPlayback()
      windFocus = 'overview'
      if (mode !== 'temperature' && fieldFocus.value !== 'context') {
        fieldFocus.value = 'context'
        applyFieldContext()
      }
      if (mode === 'co') applyCo(seconds ?? coTime)
      else if (mode === 'temperature') await applyTemperature(seconds ?? observations.temperature?.seconds ?? 200)
      else if (mode === 'cooling') await applyComparison(seconds ?? coolingTime, chainage)
      else if (mode === 'return-air') {
        const selectedPollutant = pollutant ?? displayedReturn?.pollutant ?? returnSelection.pollutant
        const saved = stage === 'handoff' && (pollutant || displayedReturn) ? observations.pollutants?.[selectedPollutant] : undefined
        await applyReturnAir({
          seconds: seconds ?? saved?.seconds ?? returnSelection.seconds, chainage: chainage ?? saved?.chainage ?? returnSelection.chainage,
          pollutant: selectedPollutant, caseId: caseId ?? saved?.caseId ?? returnSelection.caseId,
          chartView: chartView ?? saved?.chartView ?? returnSelection.chartView,
        }, false, false)
      }
      else throw Error('不支持的排烟分析模式')
      if (closed) throw Error('排烟分析场景已释放')
      if (goal && !pending.value) applyVisualGoal(goal, goal === 'cooling-effect' ? chainage : undefined, previousCamera)
      return state.value
    },
    locate, orbit, observations: () => ({ ...observations }),
    orbitAround(target: AirCameraTarget = 'reading', signal?: AbortSignal) {
      if (pending.value) throw Error('请等待当前通风分析数据就绪')
      stopThermalPlayback()
      const { sphere, heading } = cameraTarget(target)
      presentAirAtCameraTarget(target)
      return orbit.start(sphere, heading, -.26, sphere.radius * 4, signal)
    },
    dispose() {
      closed = true
      clearVisualGoal(false)
      stopThermalPlayback()
      fieldFocus.value = 'context'
      applyFieldContext()
      orbit.reset()
      currentRequest?.abort()
      windRequest?.abort()
      windField?.dispose()
      closeTunnelSection()
      surroundingRock?.dispose()
      localAir?.dispose()
      if (active === review) active = undefined
      removeTemperature()
      removeComparison()
      removeReturnAir()
      if (cooling) { labelLayout.untrack(cooling.label); cooling.dispose() }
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
