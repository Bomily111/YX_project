import * as C from 'cesium'
import { addVentilationStreamlines, createCfdMapper, velocityColor, type CfdData } from '@/views/ventilation-module/cesiumVentilation'
import { captureVentilationFrame, VENTILATION_COMBINATION_RANGE_YK } from '@/views/ventilation-module/spatialFrame'
import { chainageService } from '@/platform/coordinates/ChainageService'
import type { loadSteadyDataset } from './dataset-contract'
import { buildWindTrajectories } from './wind-trajectories'

export const windFocusModes = ['overview', 'samples', 'vectors', 'streamlines', 'particles'] as const
export type WindFocusMode = typeof windFocusModes[number]
const particlesPerLine = 3
const particlePlaybackRate = 3
const streamlineDisplayMps = 9

export type SteadyWindReading = {
  sourceKind: 'independent-steady-cfd'
  sources: readonly string[]
  sourceRange: { start: number; end: number }
  warnings: readonly string[]
  displayRange: { start: number; end: number }
  cellCount: number
  vectorCount: number
  streamlineCount: number
  particleCount: number
  particlePlaybackRate: number
  trajectoryBasis: 'midpoint-integration-of-local-cfd-samples'
  speedMps: { min: number; max: number }
}

export function installSteadyWindReview(viewer: C.Viewer, data: Awaited<ReturnType<typeof loadSteadyDataset>>, face: number) {
  const { cells, arrows, sources, summary } = data
  const frame = captureVentilationFrame(true)
  const inTask = (set: CfdData, index: number) => {
    const chainage = frame.displayChainage(set.z[index])
    return set.x[index] > (set.meta.x_gap ?? 20) && chainage >= VENTILATION_COMBINATION_RANGE_YK.start - .001 && chainage <= face
  }
  const cellIndices = cells.x.map((_, index) => index).filter(index => inTask(cells, index))
  const vectorIndices = arrows.x.map((_, index) => index).filter(index => inTask(arrows, index) &&
    Math.hypot(arrows.vx[index], arrows.vy[index], arrows.vz[index]) > 1e-6)
  if (!cellIndices.length || !vectorIndices.length) throw Error('既有稳态 CFD 在掌子面后方没有可用的右洞样本')

  const root = new C.PrimitiveCollection()
  const points = root.add(new C.PointPrimitiveCollection())
  const vectors = root.add(new C.PolylineCollection())
  const streamlines = root.add(new C.PolylineCollection())
  const particles = root.add(new C.PointPrimitiveCollection())
  const lineMarkers = root.add(new C.PointPrimitiveCollection({ show: false }))
  const cellMapper = createCfdMapper(cells, frame.toWorld)
  const arrowMapper = createCfdMapper(arrows, frame.toWorld)
  const speeds = cellIndices.map(index => cells.vel[index])
  const trajectories = buildWindTrajectories(cells, cellIndices).map(path => ({
    positions: path.points.map(({ x, y, z }) => cellMapper.position(x, y, z)),
    times: path.points.map(point => point.seconds),
    duration: path.duration,
  }))
  const linePaths = addVentilationStreamlines(streamlines, arrows, arrowMapper, vectorIndices, 'velocity').flatMap(lane => {
    const positions = lane.towardHigherChainage ? lane.positions : [...lane.positions].reverse()
    const times = [0]
    for (let i = 1; i < positions.length; i++) {
      times.push(times[i - 1] + C.Cartesian3.distance(positions[i - 1], positions[i]) / streamlineDisplayMps)
    }
    const duration = times.at(-1)!
    return duration > 0 ? [{ positions, times, duration }] : []
  })
  const minChainage = frame.displayChainage(Math.min(...cellIndices.map(index => cells.z[index])))
  const maxChainage = frame.displayChainage(Math.max(...cellIndices.map(index => cells.z[index])))
  const reading: SteadyWindReading = {
    sourceKind: 'independent-steady-cfd', sources, sourceRange: summary.sourceChainage, warnings: summary.warnings,
    displayRange: { start: minChainage, end: maxChainage }, cellCount: cellIndices.length,
    vectorCount: vectorIndices.length, speedMps: { min: Math.min(...speeds), max: Math.max(...speeds) },
    streamlineCount: streamlines.length, particleCount: trajectories.length * particlesPerLine,
    particlePlaybackRate, trajectoryBasis: 'midpoint-integration-of-local-cfd-samples',
  }
  const vectorColors: C.Color[] = []
  const referenceVectors = new Set([23, 75].map(offset => {
    const target = minChainage + offset
    return vectorIndices.reduce((best, current) =>
      Math.abs(frame.displayChainage(arrows.z[current]) - target) < Math.abs(frame.displayChainage(arrows.z[best]) - target) ? current : best)
  }))
  const moving: { marker: C.PointPrimitive; path: typeof trajectories[number]; offset: number }[] = []
  const lineMotionMarkers: typeof moving = []
  try {
    for (const index of cellIndices) {
      const velocity = cells.vel[index]
      const color = velocityColor(velocity, .72)
      points.add({ position: cellMapper.point(index), pixelSize: 4, color,
        id: { kind: 'blast-steady-wind-sample', sourceIndex: index, sourceChainage: cells.z[index], speedMps: velocity } })
    }
    for (const index of vectorIndices) {
      const start = arrowMapper.point(index)
      const velocity = arrows.vel[index]
      // Source Z follows increasing source chainage. Preserve signed components in the YK frame.
      const local = C.Cartesian3.normalize(new C.Cartesian3(arrows.vx[index], arrows.vy[index], arrows.vz[index]), new C.Cartesian3())
      const direction = frame.vectorToWorld(local)
      const limit = local.z > 0 ? (face - frame.displayChainage(arrows.z[index])) / local.z : Number.POSITIVE_INFINITY
      const length = Math.min(limit, C.Math.clamp(velocity * 2.6, .65, 3.4))
      const end = C.Cartesian3.add(start, C.Cartesian3.multiplyByScalar(direction, length, new C.Cartesian3()), new C.Cartesian3())
      const arrowBase = C.Cartesian3.lerp(start, end, .74, new C.Cartesian3())
      // Spread the wings in the local height direction so arrows read in the task's side view.
      const wings = frame.vectorToWorld(new C.Cartesian3(0, length * .16, 0))
      const vertices = [start, end, C.Cartesian3.add(arrowBase, wings, new C.Cartesian3()), end,
        C.Cartesian3.subtract(arrowBase, wings, new C.Cartesian3())]
      const color = velocityColor(velocity, .9)
      vectorColors.push(color)
      vectors.add({ positions: vertices, width: 2, material: C.Material.fromType('Color', { color }),
        id: { kind: 'blast-steady-wind-vector', sourceChainage: arrows.z[index], speedMps: velocity } })
    }
    for (const [index, path] of trajectories.entries()) {
      for (let i = 0; i < particlesPerLine; i++) {
        const offset = ((i + index / trajectories.length) / particlesPerLine) * path.duration
        const marker = particles.add({ position: path.positions[0], color: velocityColor(.5, .82), pixelSize: 5,
          id: { kind: 'blast-steady-wind-particle', line: index, index: i } })
        moving.push({ marker, path, offset })
      }
    }
    for (const [index, path] of linePaths.entries()) {
      const marker = lineMarkers.add({ position: path.positions[0], color: C.Color.fromCssColorString('#fffad9'),
        pixelSize: 6, outlineWidth: 1, outlineColor: C.Color.fromCssColorString('#375568'),
        id: { kind: 'blast-streamline-marker', line: index } })
      lineMotionMarkers.push({ marker, path, offset: index / linePaths.length * path.duration })
    }
    viewer.scene.primitives.add(root)
  } catch (error) {
    root.destroy()
    throw error
  }

  let focus: WindFocusMode | undefined
  let combinedPoints = false
  let selectedSamples: ReadonlySet<number> | undefined
  let movingEnabled = true
  let elapsed = 0
  let lineElapsed = 0
  let lineMotion: 'idle' | 'playing' | 'paused' = 'idle'
  let lastFrame: number | undefined
  function samplePath(path: typeof trajectories[number], time: number) {
    let upper = 1
    while (path.times[upper] < time) upper++
    const lower = upper - 1
    const fraction = (time - path.times[lower]) / (path.times[upper] - path.times[lower])
    return C.Cartesian3.lerp(path.positions[lower], path.positions[upper], fraction, new C.Cartesian3())
  }
  function positionParticles() {
    for (const { marker, path, offset } of moving) {
      const positionTime = (elapsed + offset) % path.duration
      marker.position = samplePath(path, positionTime)
    }
  }
  positionParticles()
  function styleSamples() {
    for (let i = 0; i < points.length; i++) {
      const point = points.get(i)
      const selected = selectedSamples?.has(cellIndices[i])
      point.pixelSize = selected ? 6 : combinedPoints ? 3 : 4
      point.color = point.color.withAlpha(selected ? .9 : selectedSamples ? .22 : combinedPoints ? .45 : .72)
      point.outlineWidth = selected ? 1 : 0
      point.outlineColor = C.Color.fromCssColorString('#ffe3a9')
    }
  }
  const stopAnimation = viewer.scene.preUpdate.addEventListener(() => {
    const moveParticles = movingEnabled && particles.show && moving.length > 0
    const moveLines = lineMotion === 'playing' && lineMarkers.show
    if (!root.show || (!moveParticles && !moveLines) || viewer.canvas.ownerDocument.hidden) {
      lastFrame = undefined
      return
    }
    const now = performance.now()
    lastFrame ??= now
    if (now - lastFrame < 50) return
    const delta = Math.min(.2, (now - lastFrame) / 1000)
    lastFrame = now
    if (moveParticles) {
      elapsed += delta * particlePlaybackRate
      positionParticles()
    }
    if (moveLines) {
      lineElapsed += delta
      for (const { marker, path, offset } of lineMotionMarkers) marker.position = samplePath(path, (lineElapsed + offset) % path.duration)
    }
    viewer.scene.requestRender()
  })
  return {
    reading,
    setSampleSelection(indices?: ReadonlySet<number>) {
      selectedSamples = indices
      styleSamples()
      viewer.scene.requestRender()
    },
    get presentation() { return { focus: focus ?? 'overview', animated: movingEnabled && moving.length > 0,
      streamlinePlayback: lineMotion } },
    setAnimation(enabled: boolean) {
      movingEnabled = enabled
      lastFrame = undefined
      viewer.scene.requestRender()
    },
    setStreamlineAnimation(enabled: boolean) {
      if (!lineMotionMarkers.length) throw Error('当前风场没有可播放的流线')
      if (enabled || lineMotion !== 'idle') lineMotion = enabled ? 'playing' : 'paused'
      lastFrame = undefined
      viewer.scene.requestRender()
    },
    setPresentation(visible: boolean, mode: WindFocusMode, showSourceField: boolean) {
      root.show = visible
      if (!visible) lastFrame = undefined
      viewer.scene.requestRender()
      focus = mode
      const combined = showSourceField && mode === 'overview'
      const canShowLineMarkers = visible && (combined || mode === 'streamlines')
      if (!canShowLineMarkers && lineMotion === 'playing') lineMotion = 'paused'
      lineMarkers.show = canShowLineMarkers && lineMotion !== 'idle'
      points.show = combined || mode === 'samples'
      streamlines.show = mode !== 'vectors' && mode !== 'samples'
      particles.show = mode === 'particles' || (mode === 'overview' && !lineMarkers.show)
      if (combinedPoints !== combined) {
        combinedPoints = combined
        styleSamples()
      }
      for (let i = 0; i < vectors.length; i++) {
        vectors.get(i).show = combined || mode === 'vectors' || (mode === 'overview' && referenceVectors.has(vectorIndices[i]))
        vectors.get(i).width = mode === 'vectors' ? 3 : combined ? 2.5 : 2
        vectors.get(i).material.uniforms.color = vectorColors[i].withAlpha(mode === 'vectors' || combined ? .9 : .54)
      }
    },
    dispose() {
      stopAnimation()
      if (!viewer.isDestroyed()) viewer.scene.primitives.remove(root)
    },
  }
}

export function describeSteadyWind(reading: SteadyWindReading) {
  const { displayRange, speedMps } = reading
  return `既有稳态 CFD 示意配准到 ${chainageService.format(Math.round(displayRange.start))}–${chainageService.format(Math.round(displayRange.end))}。右洞样本风速 ${speedMps.min.toFixed(2)}–${speedMps.max.toFixed(2)} m/s。流线沿用通风版块对源样点的分组连线，动态粒子按 CFD 插值轨迹播放。该风场与回风浓度和制冷算例各自独立。`
}
