import * as Cesium from 'cesium'
import { VENTILATION_MODEL_MATRIX, ventilationPositionToWorld, captureVentilationFrame } from './spatialFrame'

export type ColorMode = 'velocity' | 'temperature'

export interface CfdData {
  meta: { n: number; x_gap?: number }
  x: number[]; y: number[]; z: number[]
  vx: number[]; vy: number[]; vz: number[]
  temp: number[]; vel: number[]
}

export interface VentilationLayers {
  model?: any
  tunnelLabels?: Cesium.LabelCollection
  points?: Cesium.PointPrimitiveCollection
  arrows?: Cesium.PolylineCollection
  arrowHeads?: Cesium.PointPrimitiveCollection
  streamlines?: Cesium.PolylineCollection
  particles?: Cesium.PointPrimitiveCollection
  particleState: Array<{ point: any; tube: 'left' | 'right'; speed: number; localX: number; localY: number }>
  removeAnimation?: () => void
}

export const layers: VentilationLayers = { particleState: [] }
/** Bounds of the currently drawn CFD/thermal samples, not the full tunnel asset. */
export function getFlowBoundingSphere():Cesium.BoundingSphere|undefined {
  const points=layers.points
  if(!points?.show||!points.length)return undefined
  const positions:Cesium.Cartesian3[]=[]
  for(let i=0;i<points.length;i++){const point=points.get(i);if(point.show)positions.push(point.position)}
  return positions.length?Cesium.BoundingSphere.fromPoints(positions):undefined
}

// Fixed across the current CFD views so the same speed keeps its color when changing scope.
export const velocityScale = { min: 0, midpoint: .7, max: 1.4 } as const
const velocityStops = [
  new Cesium.Color(.1, .2, .5),
  Cesium.Color.CYAN, Cesium.Color.LIME, Cesium.Color.YELLOW, Cesium.Color.RED,
]

export function velocityColor(value: number, alpha = 1): Cesium.Color {
  const position = Cesium.Math.clamp(value / velocityScale.max, 0, 1) * (velocityStops.length - 1)
  const index = Math.min(Math.floor(position), velocityStops.length - 2)
  const color = Cesium.Color.lerp(velocityStops[index], velocityStops[index + 1], position - index, new Cesium.Color())
  color.alpha = alpha
  return color
}

export const velocityGradient = `linear-gradient(90deg, ${velocityStops.map(stop => stop.toCssColorString()).join(', ')})`

export function temperatureColor(value: number, alpha = 1): Cesium.Color {
  const t = Math.min(1, Math.max(0, (value - 293.15) / 25))
  let r = 0; let g = 0; let b = 0
  if (t < 0.3) { const s = t / 0.3; r = 0.1; g = 0.2 + s * 0.8; b = 0.6 + s * 0.4 }
  else if (t < 0.6) { const s = (t - 0.3) / 0.3; r = s; g = 1; b = 1 - s }
  else if (t < 0.85) { const s = (t - 0.6) / 0.25; r = 1; g = 1 - s * 0.6; b = 0 }
  else { const s = (t - 0.85) / 0.15; r = 1; g = 0.4 - s * 0.4; b = 0 }
  return new Cesium.Color(r, g, b, alpha)
}

function valueColor(mode: ColorMode, velocity: number, temperature: number, alpha = 1) {
  return mode === 'temperature'
    ? temperatureColor(temperature, alpha)
    : velocityColor(velocity, alpha)
}

interface Mapper {
  point(i: number): Cesium.Cartesian3
  position(x: number, y: number, z: number): Cesium.Cartesian3
}

/** Use the same source-arrow lanes in the module and in the assembled review. */
export function addVentilationStreamlines(streamlines: Cesium.PolylineCollection, arrows: CfdData,
  mapper: Mapper, indices: readonly number[], mode: ColorMode) {
  const sampled = indices.filter(i => arrows.vel[i] > 0.01).sort((a, b) => arrows.z[a] - arrows.z[b])
  const lanes: { positions: Cesium.Cartesian3[]; towardHigherChainage: boolean }[] = []
  for (let lane = 0; lane < 6; lane++) {
    const laneIds = sampled.filter((_, index) => index % 6 === lane)
    if (laneIds.length < 2) continue
    const positions = laneIds.map(i => mapper.point(i))
    const avgV = laneIds.reduce((sum, i) => sum + arrows.vel[i], 0) / laneIds.length
    const avgT = laneIds.reduce((sum, i) => sum + arrows.temp[i], 0) / laneIds.length
    streamlines.add({ positions, width: 1.5, id: { kind: 'cfd-streamline', speedMps: avgV, temperatureK: avgT },
      material: Cesium.Material.fromType('Color', { color: valueColor(mode, avgV, avgT, 0.75) }) })
    lanes.push({ positions, towardHigherChainage: laneIds.reduce((sum, i) => sum + arrows.vz[i], 0) >= 0 })
  }
  return lanes
}

export function createCfdMapper(data: CfdData, toWorld: typeof ventilationPositionToWorld): Mapper {
  const gap = data.meta.x_gap ?? 20
  const left = data.x.filter(x => x <= gap)
  const right = data.x.filter(x => x > gap)
  const yMin = Math.min(...data.y); const yMax = Math.max(...data.y)
  const range = (values: number[]) => [Math.min(...values), Math.max(...values)] as const
  const [lx0, lx1] = range(left); const [rx0, rx1] = range(right)
  const remap = (value: number, a: number, b: number, c: number, d: number) =>
    c + Math.min(1, Math.max(0, (value - a) / Math.max(0.0001, b - a))) * (d - c)
  const position = (x: number, y: number, z: number) => {
    const mappedX = x <= gap ? remap(x, lx0, lx1, 26.5, 37.5) : remap(x, rx0, rx1, -5.5, 5.5)
    return toWorld(new Cesium.Cartesian3(mappedX, remap(y, yMin, yMax, 0.2, 6.8), z))
  }
  return { position, point: i => position(data.x[i], data.y[i], data.z[i]) }
}

export async function loadTunnelModel(viewer: Cesium.Viewer) {
  layers.model = await Cesium.Model.fromGltfAsync({
    url: '/data/ventilation/tunnel-assembled.glb',
    modelMatrix: VENTILATION_MODEL_MATRIX,
    // The migrated model uses project-local coordinates (Y is elevation and Z
    // is tunnel chainage). Prevent Cesium's normal geospatial Y-up conversion
    // so the GLB, CFD samples and local camera stay in the same frame.
    upAxis: Cesium.Axis.Z,
    forwardAxis: Cesium.Axis.X,
  })
  viewer.scene.primitives.add(layers.model)
  viewer.scene.requestRender()
  layers.model.color = Cesium.Color.WHITE.withAlpha(0.82)
  // Preserve the Blender materials; only add a slight cool tint so TBM,
  // drill-and-blast and auxiliary linings remain visually distinguishable.
  layers.model.colorBlendMode = Cesium.ColorBlendMode.MIX
  layers.model.colorBlendAmount = 0.08
  // Cesium 1.140 的 Model.readyEvent 只能在模型加入场景并完成首帧后触发。
  // 这里不阻塞资源加载；调用方可订阅 readyEvent 获取首帧后的包围球。
  const labels = viewer.scene.primitives.add(new Cesium.LabelCollection())
  const labelStyle = {
    font: '600 13px Microsoft YaHei',
    showBackground: true,
    backgroundColor: Cesium.Color.fromCssColorString('#07131f').withAlpha(0.68),
    fillColor: Cesium.Color.fromCssColorString('#d9f7ff'),
    outlineColor: Cesium.Color.fromCssColorString('#001018'),
    outlineWidth: 2,
    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
    verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
    pixelOffset: new Cesium.Cartesian2(0, -8),
    disableDepthTestDistance: Number.POSITIVE_INFINITY,
    scaleByDistance: new Cesium.NearFarScalar(100, 1, 9000, 0.55),
  }
  // 标签放到双洞外侧并抬高，避免压住 CFD 点云和洞身轮廓。
  labels.add({ ...labelStyle, position: ventilationPositionToWorld(new Cesium.Cartesian3(43, 18, 3825)), text: '左主洞 · TBM' })
  labels.add({
    ...labelStyle,
    position: ventilationPositionToWorld(new Cesium.Cartesian3(-11, 28, 3985)),
    pixelOffset: new Cesium.Cartesian2(0, -16),
    text: '右主洞 · 钻爆',
  })
  layers.tunnelLabels = labels
  viewer.scene.requestRender()
  return layers.model
}

export function setTunnelSectionView(viewer: Cesium.Viewer) {
  const model = layers.model
  if (!model) return
  const previous = model.clippingPlanes as Cesium.ClippingPlaneCollection | undefined
  model.clippingPlanes = undefined
  if (previous && !previous.isDestroyed()) previous.destroy()
  model.show = true
  viewer.scene.requestRender()
}

export function setModelOpacity(viewer: Cesium.Viewer, opacity: number) {
  if (!layers.model) return
  layers.model.color = Cesium.Color.WHITE.withAlpha(opacity)
  viewer.scene.requestRender()
}

export function buildSteadyLayers(
  viewer: Cesium.Viewer,
  cells: CfdData,
  arrows: CfdData,
  mode: ColorMode,
  tunnel: 'both' | 'right' = 'both',
) {
  removeFlowLayers(viewer)
  const frame = captureVentilationFrame()
  const ventilationPositionToWorld = frame.toWorld
  const ventilationVectorToWorld = frame.vectorToWorld
  const cellMapper = createCfdMapper(cells, frame.toWorld)
  const arrowMapper = createCfdMapper(arrows, frame.toWorld)

  const points = viewer.scene.primitives.add(new Cesium.PointPrimitiveCollection())
  for (let i = 0; i < cells.x.length; i++) {
    if (tunnel === 'right' && cells.x[i] <= (cells.meta.x_gap ?? 20)) continue
    points.add({
      position: cellMapper.point(i),
      color: valueColor(mode, cells.vel[i], cells.temp[i], 0.72),
      pixelSize: 4,
      id: { kind: 'cfd', index: i, velocity: cells.vel[i], temperature: cells.temp[i], chainage: cells.z[i], tunnel: cells.x[i] <= (cells.meta.x_gap ?? 20) ? 'left' : 'right' },
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    })
  }
  layers.points = points

  const lines = viewer.scene.primitives.add(new Cesium.PolylineCollection())
  const heads = viewer.scene.primitives.add(new Cesium.PointPrimitiveCollection())
  for (let i = 0; i < arrows.x.length; i++) {
    if (tunnel === 'right' && arrows.x[i] <= (arrows.meta.x_gap ?? 20)) continue
    const start = arrowMapper.point(i)
    const velocity = Math.max(arrows.vel[i], 0.001)
    const direction = Cesium.Cartesian3.normalize(
      ventilationVectorToWorld(new Cesium.Cartesian3(-arrows.vx[i], -arrows.vy[i], -arrows.vz[i])),
      new Cesium.Cartesian3(),
    )
    const end = Cesium.Cartesian3.add(
      start,
      Cesium.Cartesian3.multiplyByScalar(direction, Math.min(14, Math.max(3, velocity * 11)), new Cesium.Cartesian3()),
      new Cesium.Cartesian3(),
    )
    const id = { kind: 'cfd-vector', speedMps: arrows.vel[i], temperatureK: arrows.temp[i] }
    const color = valueColor(mode, id.speedMps, id.temperatureK, 0.9)
    lines.add({ positions: [start, end], width: 2, id, material: Cesium.Material.fromType('Color', { color }) })
    heads.add({ position: end, color, pixelSize: 6, disableDepthTestDistance: Number.POSITIVE_INFINITY })
  }
  layers.arrows = lines
  layers.arrowHeads = heads

  const streamlines = viewer.scene.primitives.add(new Cesium.PolylineCollection())
  const sampled = arrows.x.map((_, i) => i)
  for (const side of (tunnel === 'right' ? ['right'] : ['left', 'right']) as Array<'left' | 'right'>) {
    const gap = arrows.meta.x_gap ?? 20
    const ids = sampled.filter(i => side === 'left' ? arrows.x[i] <= gap : arrows.x[i] > gap)
    addVentilationStreamlines(streamlines, arrows, arrowMapper, ids, mode)
  }
  layers.streamlines = streamlines

  const particles = viewer.scene.primitives.add(new Cesium.PointPrimitiveCollection())
  layers.particleState = []
  for (let i = 0; i < 180; i++) {
    const tube = tunnel === 'right' || Math.random() >= 0.5 ? 'right' : 'left'
    const x = tube === 'left' ? 32 + (Math.random() - 0.5) * 10 : (Math.random() - 0.5) * 10
    const y = 0.5 + Math.random() * 5.8
    const point = particles.add({
      position: ventilationPositionToWorld(new Cesium.Cartesian3(x, y, 3805 + Math.random() * 200)),
      color: velocityColor(0.5, 0.82), pixelSize: 5,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    })
    layers.particleState.push({ point, tube, speed: 10 + Math.random() * 22, localX: x, localY: y })
  }
  layers.particles = particles
  const animate = (_scene: any, time: Cesium.JulianDate) => {
    const seconds = Cesium.JulianDate.toDate(time).getTime() / 1000
    for (let i = 0; i < layers.particleState.length; i++) {
      const state = layers.particleState[i]
      const span = 200
      const z = 4005 - ((seconds * state.speed + i * 7.3) % span)
      state.point.position = ventilationPositionToWorld(new Cesium.Cartesian3(state.localX, state.localY, z))
    }
  }
  viewer.scene.preRender.addEventListener(animate)
  layers.removeAnimation = () => viewer.scene.preRender.removeEventListener(animate)
  viewer.scene.requestRender()
}

export function recolorSteady(mode: ColorMode) {
  const { points, arrows, arrowHeads, streamlines } = layers
  for (let i = 0; points && i < points.length; i++) {
    const point = points.get(i)
    point.color = valueColor(mode, point.id.velocity, point.id.temperature, .72)
  }
  for (let i = 0; arrows && arrowHeads && i < arrows.length; i++) {
    const vector = arrows.get(i)
    const color = valueColor(mode, vector.id.speedMps, vector.id.temperatureK, .9)
    vector.material.uniforms.color = color
    arrowHeads.get(i).color = color
  }
  for (let i = 0; streamlines && i < streamlines.length; i++) {
    const line = streamlines.get(i)
    line.material.uniforms.color = valueColor(mode, line.id.speedMps, line.id.temperatureK, .75)
  }
}

export function updateThermalPoints(viewer: Cesium.Viewer, data: CfdData, tunnel: 'both' | 'right' = 'both') {
  if (layers.points) viewer.scene.primitives.remove(layers.points)
  const points = viewer.scene.primitives.add(createThermalPoints(data, tunnel))
  layers.points = points
  viewer.scene.requestRender()
  return points
}

export function createThermalPoints(data: CfdData, tunnel: 'both' | 'right', frame = captureVentilationFrame()) {
  const mapper = createCfdMapper(data, frame.toWorld)
  const points = new Cesium.PointPrimitiveCollection()
  for (let i = 0; i < data.x.length; i++) {
    if (tunnel === 'right' && data.x[i] <= (data.meta.x_gap ?? 20)) continue
    points.add({
      position: mapper.point(i),
      color: temperatureColor(data.temp[i], 0.78),
      pixelSize: 4,
      id: { kind: 'thermal', index: i, velocity: data.vel[i], temperature: data.temp[i], chainage: data.z[i], tunnel: data.x[i] <= (data.meta.x_gap ?? 20) ? 'left' : 'right' },
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    })
  }
  return points
}

export function setLayerVisible(name: 'points' | 'arrows' | 'streamlines' | 'particles', show: boolean) {
  if (name === 'arrows') {
    if (layers.arrows) layers.arrows.show = show
    if (layers.arrowHeads) layers.arrowHeads.show = show
  } else if (layers[name]) {
    ;(layers[name] as any).show = show
  }
}

export function removeFlowLayers(viewer: Cesium.Viewer) {
  layers.removeAnimation?.()
  for (const key of ['points', 'arrows', 'arrowHeads', 'streamlines', 'particles'] as const) {
    const primitive = layers[key]
    if (primitive) viewer.scene.primitives.remove(primitive as any)
    ;(layers as any)[key] = undefined
  }
  layers.particleState = []
  layers.removeAnimation = undefined
}

export function getTunnelModel() {
  return layers.model
}

export function removeTunnelModel(viewer: Cesium.Viewer) {
  if (layers.tunnelLabels) viewer.scene.primitives.remove(layers.tunnelLabels)
  layers.tunnelLabels = undefined
  if (layers.model) viewer.scene.primitives.remove(layers.model)
  layers.model = undefined
}

export function destroyVentilation(viewer: Cesium.Viewer) {
  removeFlowLayers(viewer)
  removeTunnelModel(viewer)
}
