import * as C from 'cesium'
import { shallowRef } from 'vue'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { getDesignRockGradeSegments } from '@/utils/Common/DrawLine'
import { getTestSectionSupportModels, revealTaskSupportComponent, testSupportCatalog } from '@/modules/support/test-section-resource'
import { getBlastDesignData } from '@/modules/blast/design-resource'
import { designRadii, scanRing, sourcePositions, steelSection, sectors } from '@/modules/blast/scan-sections'
import { blastLayerVisibility, getBlastModel, setBlastLayerVisible } from '@/views/tunnel-module/blast'
import { fitTaskCameraToViewport } from './TaskViewport'
import { markTaskStationCamera } from './TaskCameraView'
import { suspendReviewGradeLabels } from './ConstructionReviewScene'
import { installScanRockCutaway } from './ExcavationRockCutaway'

type Ring = ReturnType<typeof scanRing> & { matrix: C.Matrix4; station: number }
type Ray = Ring['rays'][number]
type Selection = { ring: Ring; ray: Ray }
const world = (matrix: C.Matrix4, x: number, y: number, z: number) =>
  C.Matrix4.multiplyByPoint(matrix, new C.Cartesian3(x, y, z), new C.Cartesian3())
const signed = (m: number) => `${m > 0 ? '+' : ''}${m.toFixed(2)} m`

let active: ReturnType<typeof installScanSpaceReview> | undefined
export const currentScanSpaceReview = (id: string) => active?.taskId === id ? active : undefined

export function installScanSpaceReview(viewer: C.Viewer, taskId: string, ids: readonly string[], anchor: number) {
  const asset = testSupportCatalog.find(item => ids.includes(item.id))
  const cloud = getBlastModel() as C.Model | undefined
  const models = getTestSectionSupportModels(ids)
  const station = chainageService.positionWithHeadingAt(anchor)
  const grade = getDesignRockGradeSegments().find(item =>
    (chainageService.tryParse(item.startMileage) ?? Infinity) <= anchor && (chainageService.tryParse(item.endMileage) ?? -Infinity) >= anchor)
  const rings = shallowRef<Ring[]>([])
  const references = { frame: [] as Ring[], design: [] as Ring[] }
  const mode = shallowRef<'design' | 'frame'>('frame')
  const chosen = shallowRef<Selection>()
  const issue = shallowRef('')
  const controller = new AbortController()
  const entities: C.Entity[] = []
  const restores: Array<() => void> = []
  const markers: C.Entity[] = []
  let cut: C.CustomShader | undefined
  let selectedPlane: Ring | undefined
  function clear(list: C.Entity[]) {
    for (const item of list.splice(0)) if (!viewer.isDestroyed()) viewer.entities.remove(item)
  }
  function cleanup() {
    clear(entities)
    clear(markers)
    for (const undo of restores.splice(0).reverse()) undo()
  }
  function radial(ring: Ring, ray: Ray, radius: number) {
    const theta = C.Math.toRadians(ray.angle)
    return world(ring.matrix, -radius * Math.sin(theta), radius * Math.cos(theta), ring.z)
  }
  function line(list: C.Entity[], positions: C.Cartesian3[], color: string, width: number, name: string) {
    if (positions.length < 2) return
    const material = C.Color.fromCssColorString(color)
    list.push(viewer.entities.add({ name, polyline: { positions, width, arcType: C.ArcType.NONE,
      material, depthFailMaterial: material.withAlpha(.78) } }))
  }
  function select(ring: Ring, ray: Ray) {
    if (!rings.value.includes(ring) || !ring.rays.includes(ray) || ray.wall === null || ray.target === null || controller.signal.aborted) return
    if (selectedPlane !== ring) {
      clear(entities)
      selectedPlane = ring
      const comparingSteel = mode.value === 'frame'
      const target = ring.rays.flatMap(s => s.target === null ? [] : [radial(ring, s, s.target)])
      line(entities, target, comparingSteel ? '#ffbb5e' : '#afc9ff', 3, comparingSteel ? '原钢架外缘采样' : '示意设计轮廓')
      let wall: C.Cartesian3[] = []
      for (const sample of ring.rays) {
        if (sample.wall !== null) wall.push(radial(ring, sample, sample.wall))
        else { line(entities, wall, '#55f2eb', 4, '扫描岩壁采样'); wall = [] }
      }
      line(entities, wall, '#55f2eb', 4, '扫描岩壁采样')
      if (cut && cloud) {
        const toRing = C.Matrix4.multiply(C.Matrix4.inverseTransformation(ring.matrix, new C.Matrix4()), cloudFrame(), new C.Matrix4())
        cut.setUniform('u_slice', new C.Cartesian4(toRing[2], toRing[6], toRing[10], toRing[14] - ring.z))
      }
    }
    clear(markers)
    const rock = radial(ring, ray, ray.wall), refPoint = radial(ring, ray, ray.target)
    line(markers, [rock, refPoint], '#ff7455', 6, '装配径向差')
    for (const [point, color] of [[rock, '#55f2eb'], [refPoint, mode.value === 'frame' ? '#ffbb5e' : '#afc9ff']] as const) {
      markers.push(viewer.entities.add({ position: point,
        point: { pixelSize: 9, color: C.Color.fromCssColorString(color), outlineColor: C.Color.BLACK,
          outlineWidth: 2, disableDepthTestDistance: Infinity } }))
    }
    markers.push(viewer.entities.add({ position: refPoint, label: {
      text: `${ray.sector} · ${mode.value === 'frame' ? '与钢架' : '与设计'} ${signed(ray.offset!)}`, font: '600 14px Microsoft YaHei',
      fillColor: C.Color.fromCssColorString('#ffe1ae'), showBackground: true,
      backgroundColor: C.Color.fromCssColorString('#102235'), pixelOffset: new C.Cartesian2(0, -28),
      disableDepthTestDistance: Infinity,
    } }))
    chosen.value = { ring, ray }
    viewer.scene.requestRender()
  }
  function cloudFrame() {
    const axes = C.Matrix3.multiply(C.Matrix3.fromRotationX(Math.PI / 2), C.Matrix3.fromRotationY(Math.PI / 2), new C.Matrix3())
    return C.Matrix4.multiply(cloud!.modelMatrix, C.Matrix4.fromRotationTranslation(axes), new C.Matrix4())
  }
  function focus(section: boolean) {
    const ring = chosen.value?.ring
    if (!ring || !station) return
    const center = world(ring.matrix, 0, 1.5, ring.z)
    const sphere = new C.BoundingSphere(center, 7.5)
    const outline = [...models.map(model => ({matrix: model.modelMatrix, z: .5})), ring]
      .flatMap(item => [-6.5, 6.5].flatMap(x => [-3, 7.6].map(y => world(item.matrix, x, y, item.z))))
    viewer.camera.cancelFlight()
    viewer.camera.viewBoundingSphere(sphere, new C.HeadingPitchRange(station.heading + (section ? 0 : .83),
      section ? -.015 : -.26, section ? 19 : 24))
    viewer.camera.lookAtTransform(C.Matrix4.IDENTITY)
    markTaskStationCamera(viewer)
    fitTaskCameraToViewport(viewer, sphere, outline)
    viewer.scene.requestRender()
  }
  async function load() {
    const design = getBlastDesignData()
    if (!asset || !station || !cloud?.ready || !design || models.length !== 5 || !models.every(m => m.ready))
      throw Error('需先完成点云、设计断面和五个原始支护单元的同屏装配')
    const read = async (path: string) => {
      const response = await fetch(path, { signal: controller.signal, cache: 'force-cache' })
      if (!response.ok) throw Error('无法读取原几何')
      return response.arrayBuffer()
    }
    const [scan, unit] = await Promise.all([read('/data/blast/blast_effect.glb'), read(asset.path)])
    controller.signal.throwIfAborted()
    if (cloud.isDestroyed() || models.some(model => model.isDestroyed())) throw Error('装配对象已释放')
    const points = sourcePositions(scan, /^pointcloud$/)[0]!
    const frames = sourcePositions(unit, /^steelArch_\d+$/).map(steelSection)
    const contour = designRadii(design.contour, asset.designElevationY)
    restores.push(suspendReviewGradeLabels(viewer, false))
    restores.push(installScanRockCutaway(viewer, models[0]!.modelMatrix, design.contour, asset.designElevationY))
    const origin = chainageService.worldPositionAt(anchor)!
    const forward = C.Matrix4.multiplyByPointAsVector(C.Transforms.eastNorthUpToFixedFrame(origin),
      new C.Cartesian3(Math.sin(station.heading), Math.cos(station.heading), 0), new C.Cartesian3())
    const base = cloudFrame()
    const atPlane = (matrix: C.Matrix4, frame: { z: number; radii?: number[] }) => {
      const toUnit = C.Matrix4.multiply(C.Matrix4.inverseTransformation(matrix, new C.Matrix4()), base, new C.Matrix4())
      const delta = C.Cartesian3.subtract(world(matrix, 0, 0, frame.z), origin, new C.Cartesian3())
      return { ...scanRing(points, toUnit, frame, contour), matrix, station: anchor + C.Cartesian3.dot(delta, forward) }
    }
    references.frame = models.flatMap(model => {
      const matrix = C.Matrix4.clone(model.modelMatrix)
      return frames.map(frame => atPlane(matrix, frame))
    }).sort((a, b) => a.station - b.station)
    const { first, last, matrix } = references.frame[0]!
    if (!Number.isFinite(last - first) || last - first > 10) throw Error('扫描段与示例范围不匹配，需检查坐标')
    for (let z = Math.ceil(first * 2) / 2; z <= last; z += .5) references.design.push(atPlane(matrix, { z }))
    if (!references.design.some(r => r.count)) throw Error('没有可分辨的岩壁采样')
    const before = blastLayerVisibility.holes
    setBlastLayerVisible('holes', false)
    restores.push(() => { if (cloud === getBlastModel()) setBlastLayerVisible('holes', before) })
    const resetNodes = revealTaskSupportComponent(asset.id, 'steel_arch', true)
    restores.push(() => { if (models.every(m => !m.isDestroyed()) && resetNodes.isCurrent()) resetNodes() })
    for (const model of models) {
      const color = model.color, mode = model.colorBlendMode, amount = model.colorBlendAmount
      restores.push(() => {
        if (!model.isDestroyed()) { model.color = color; model.colorBlendMode = mode; model.colorBlendAmount = amount }
      })
      model.colorBlendMode = C.ColorBlendMode.MIX
      model.colorBlendAmount = .8
      model.color = C.Color.fromCssColorString('#f4aa52')
    }
    const previous = cloud.customShader
    cut = new C.CustomShader({
      lightingModel: C.LightingModel.UNLIT,
      uniforms: { u_slice: { type: C.UniformType.VEC4, value: new C.Cartesian4() } },
      fragmentShaderText: `void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
        float depth = dot(u_slice, vec4(fsInput.attributes.positionMC, 1.0));
        if (depth < -0.15) discard;
        material.diffuse = depth < 0.15 ? vec3(0.1, 0.84, 0.82) : mix(vec3(0.11, 0.18, 0.22), material.diffuse, 0.62);
      }`,
    })
    cloud.customShader = cut
    restores.push(() => {
      if (!cloud.isDestroyed() && cloud.customShader === cut) cloud.customShader = previous
      if (cut && !cut.isDestroyed()) cut.destroy()
    })
    display({ reference: references.frame.some(r => r.count) ? 'frame' : 'design' })
    focus(false)
  }
  const ready = load().catch(error => {
    if (!controller.signal.aborted) {
      cleanup()
      issue.value = error instanceof Error ? error.message : String(error)
    }
  })
  function inspect() {
    const at = chosen.value
    const covered = rings.value.filter(r => r.count > 0).length
    if (!at || issue.value) return { ok: false, reason: issue.value || '扫描数据尚未就绪' }
    const { ray, ring } = at
    const stationLabel = chainageService.format(+ring.station.toFixed(2))
    const frame = mode.value === 'frame'
    const scope = frame ? `${asset!.type} 共 ${rings.value.length} 榀，${covered} 榀有可比岩壁采样`
      : `沿轴向每 0.5 m 取样，${rings.value.length} 个断面中 ${covered} 个有可比岩壁采样`
    return { ok: true, template: asset!.type, reference: mode.value, covered, total: rings.value.length, station: stationLabel, ray,
      summary: `${scope}。当前展示位置约 ${stationLabel}，${ray.sector}的点云半径减${frame ? '钢架外缘' : '设计轮廓'}半径为 ${signed(ray.offset!)}。\n点云来自 YK1+346，异源装配差只用于定位，无法据此判定现场超欠挖或钢架能否安装。` }
  }
  function display(input: { reference?: 'frame' | 'design'; sector?: string; index?: number; view?: 'section' | 'overview' }) {
    const reference = input.reference ?? mode.value
    const choices = references[reference]
    if (!Array.isArray(choices) || input.sector !== undefined && !sectors.some(s => s === input.sector) ||
      input.view !== undefined && !['section', 'overview'].includes(input.view)) throw Error('请选择钢架或设计轮廓及有效部位')
    const index = input.index
    if (index !== undefined && (!Number.isInteger(index) || index < 1 || index > choices.length)) throw Error('所选位置不在当前范围内')
    if (input.reference || input.sector || index !== undefined) {
      const scope = index === undefined ? choices : [choices[index - 1]!]
      const target = scope.flatMap(ring => ring.rays.filter(ray => ray.offset !== null && (!input.sector || ray.sector === input.sector))
        .map(ray => ({ ring, ray }))).sort((a, b) => a.ray.offset! - b.ray.offset!)[0]
      if (!target) throw Error(`${scope[0]?.reason ?? '该区域缺少可比岩壁点'}，保留原画面。`)
      rings.value = choices
      mode.value = reference
      select(target.ring, target.ray)
    }
    if (input.view) focus(input.view === 'section')
    return inspect()
  }
  const review = { taskId, rings, mode, chosen, ready, issue, select, display, inspect, grade: grade?.grade, template: asset?.type,
    dispose() {
      controller.abort()
      if (active === review) active = undefined
      cleanup()
    } }
  active = review
  return review
}
