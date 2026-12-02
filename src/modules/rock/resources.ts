import * as Cesium from 'cesium'
import { shallowRef } from 'vue'
import {sourceInterpretationLegend} from './interpretation-legend'
import { facePhotoResources } from '@/modules/face-sketch/resources'
import { threeBenchResource } from './three-bench-resource'
import { createNativeRockResource, nativeRockCatalog, nativeRockResources } from './native-model-resources'
import { gprResources } from './gpr-resources'
import { advanceDrillResource } from './drill-resource'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { demoReanchorTransform } from '@/platform/coordinates/DemoReanchor'
import type { TaskContext } from '@/platform/context/TaskContext'
import type { SceneModuleManifest } from '@/platform/modules/types'
import { moduleRegistry } from '@/platform/modules/ModuleRegistry'
import { registerCommonResources } from '@/platform/resources/common'
import type { ChainageRange, ResourceLoadContext, SceneResource } from '@/platform/resources/types'
import {
  getDesignRockGradeSegments,
  getDesignRockGradeLabel,
  getTunnelGlbSegment,
  isDesignRockGradeModelEnabled,
  setDesignRockGradeModelEnabled,
  waitForTunnelGlbSegment,
} from '@/utils/Common/DrawLine'
import { activateGeoModel, deactivateGeoModel, getActiveGeoModelKey, getActiveGeoVolumeLoad, waitForGeoModelReady } from '@/utils/Common/GeoModelController'

let rockViewer: Cesium.Viewer | undefined
let selectedSegmentIndex: number | undefined
let previousDesignGradeEnabled = false

const overlaps = (left: ChainageRange, right: ChainageRange): boolean => (
  left.start <= right.end && right.start <= left.end
)

const toDesignRange = (range: ChainageRange): ChainageRange => {
  if (range.start < chainageService.legacyDkReference.origin) return range
  return {
    start: chainageService.fromOffset(
      chainageService.toOffset(range.start, chainageService.legacyDkReference),
      chainageService.datasetReference,
    ),
    end: chainageService.fromOffset(
      chainageService.toOffset(range.end, chainageService.legacyDkReference),
      chainageService.datasetReference,
    ),
  }
}

const selectSegment = async (task: TaskContext): Promise<void> => {
  const viewer = rockViewer
  if (!viewer || viewer.isDestroyed()) throw new Error('[RockResource] Cesium Viewer 尚未初始化')
  const range = toDesignRange(task.chainageRange)
  const matched = getDesignRockGradeSegments().find((segment) => {
    const start = chainageService.tryParse(segment.startMileage)
    const end = chainageService.tryParse(segment.endMileage)
    return start !== undefined && end !== undefined && overlaps(range, { start, end })
  })
  selectedSegmentIndex = matched?.modelIndex
  if (selectedSegmentIndex !== undefined) {
    await waitForTunnelGlbSegment(selectedSegmentIndex, viewer)
  }
  viewer.scene.requestRender()
}

export const rockDesignGradeResource: SceneResource = {
  id: 'rock.design-grade',
  module: 'rock',
  type: 'design-rock-grade',
  chainageRange: { start: 1116, end: 9400 },
  processes: ['rock-assessment', 'support-design'],
  states: ['baseline', 'preview'],
  dependencies: ['common.tunnel'],
  estimatedMemoryMb: 1,
  lifetime: 'task',
  async load(context) {
    rockViewer = context.viewer
    previousDesignGradeEnabled = isDesignRockGradeModelEnabled()
    context.reportProgress?.(0.2, '读取设计围岩分级')
    await setDesignRockGradeModelEnabled(true, context.viewer)
    context.reportProgress?.(1, '设计围岩分级已就绪')
  },
  async activate(task) {
    await selectSegment(task)
  },
  async update(task) {
    await selectSegment(task)
  },
  async unload() {
    const viewer = rockViewer
    selectedSegmentIndex = undefined
    if (viewer && !viewer.isDestroyed() && !previousDesignGradeEnabled) {
      await setDesignRockGradeModelEnabled(false, viewer)
    }
    viewer?.scene.requestRender()
    rockViewer = undefined
    previousDesignGradeEnabled = false
  },
  getEnhanceTargets() {
    const model = selectedSegmentIndex === undefined
      ? undefined
      : getTunnelGlbSegment(selectedSegmentIndex)
    return model && rockViewer
      ? [{
          id: `rock.design-segment-${selectedSegmentIndex}`,
          type: 'design-rock-grade-segment',
          object: model,
          metadata: { segmentIndex: selectedSegmentIndex },
          recommendedEnhancements: ['standard-view', 'label'],
          enhancementParameters: {
            'standard-view': { headingDegrees: 32, pitchDegrees: -18, rangeFactor: 2.8 },
            label: { visible: true },
          },
          adapters: {
            label: (parameters) => {
              const label = getDesignRockGradeLabel(selectedSegmentIndex!)
              if (!label) throw new Error(`[RockResource] 围岩分段标签不存在：${selectedSegmentIndex}`)
              const previous = label.show
              label.show = parameters.visible !== false
              rockViewer?.scene.requestRender()
              return () => {
                label.show = previous
                rockViewer?.scene.requestRender()
              }
            },
            'standard-view': (parameters) => {
              const viewer = rockViewer
              if (!viewer || viewer.isDestroyed()) throw new Error('[RockResource] Cesium Viewer 尚未初始化')
              const camera = viewer.camera
              const previous = {
                position: Cesium.Cartesian3.clone(camera.positionWC),
                direction: Cesium.Cartesian3.clone(camera.directionWC),
                up: Cesium.Cartesian3.clone(camera.upWC),
              }
              const numberOr = (value: unknown, fallback: number): number => (
                typeof value === 'number' && Number.isFinite(value) ? value : fallback
              )
              const heading = Cesium.Math.toRadians(numberOr(parameters.headingDegrees, 32))
              const pitch = Cesium.Math.toRadians(numberOr(parameters.pitchDegrees, -18))
              const range = Math.max(1, numberOr(parameters.rangeFactor, 2.8))
                * Math.max(model.boundingSphere.radius, 1)
              camera.cancelFlight()
              camera.flyToBoundingSphere(model.boundingSphere, {
                duration: 0,
                offset: new Cesium.HeadingPitchRange(heading, pitch, range),
              })
              return () => {
                camera.cancelFlight()
                camera.lookAtTransform(Cesium.Matrix4.IDENTITY)
                camera.setView({
                  destination: previous.position,
                  orientation: { direction: previous.direction, up: previous.up },
                })
                viewer.scene.requestRender()
              }
            },
          },
        }]
      : []
  },
}

const interpretedRockLayers = [
  { id: 'rock.geophysical-grade', key: 'geophysical_grade', type: 'fused-geophysical-grade',
    range: { start: 2244, end: 2344 }, asset: '/data/geophysical_grade/fused_rock_grade_2345.json', texture: '/data/geophysical_grade/fused_rock_grade_2345_volume.png' },
  { id: 'rock.tsp-hardness', key: 'tsp_hardness', type: 'tsp-interpreted-hardness',
    range: { start: 2244, end: 2344 }, asset: '/data/tsp_actual/hardness.json', texture: '/data/tsp_actual/hardness_volume.png' },
  { id: 'rock.tsp-integrity', key: 'tsp_integrity', type: 'tsp-interpreted-integrity',
    range: { start: 2244, end: 2344 }, asset: '/data/tsp_actual/integrity.json', texture: '/data/tsp_actual/integrity_volume.png' },
  { id: 'rock.tsp-vp', key: 'tsp_vp', type: 'tsp-p-wave-velocity',
    range: { start: 2244, end: 2344 }, asset: '/data/tsp_actual/vp.json', texture: '/data/tsp_actual/vp_volume.png' },
  { id: 'rock.tsp-vs', key: 'tsp_vs', type: 'tsp-s-wave-velocity',
    range: { start: 2244, end: 2344 }, asset: '/data/tsp_actual/vs.json', texture: '/data/tsp_actual/vs_volume.png' },
  { id: 'rock.tsp-ratio', key: 'tsp_ratio', type: 'tsp-vp-vs-ratio',
    range: { start: 2244, end: 2344 }, asset: '/data/tsp_actual/vp_vs_ratio.json', texture: '/data/tsp_actual/vp_vs_ratio_volume.png' },
  { id: 'rock.tsp-anomaly', key: 'tsp_anomaly', type: 'tsp-anomaly',
    range: { start: 2244, end: 2344 }, asset: '/data/tsp_actual/tsp_anomaly.json', texture: '/data/tsp_actual/tsp_anomaly_volume.png' },
  { id: 'rock.tem-resistivity', key: 'tem', type: 'tem-apparent-resistivity',
    range: { start: 2244, end: 2303 }, asset: '/data/geophysical_tem/resistivity_contrast.json', texture: '/data/geophysical_tem/resistivity_contrast_volume.png' },
  { id: 'rock.tem-water', key: 'tem_water', type: 'tem-water-interpretation',
    range: { start: 2244, end: 2303 }, asset: '/data/geophysical_tem/water.json', texture: '/data/geophysical_tem/water_volume.png' },
  { id: 'rock.tem-resistivity-absolute', key: 'tem_absolute', type: 'tem-absolute-resistivity',
    range: { start: 2244, end: 2303 }, asset: '/data/geophysical_tem/resistivity.json', texture: '/data/geophysical_tem/resistivity_volume.png' },
] as const
let activeTemLegend:{range:number[];unit:string;stretch:string}|undefined
export const getActiveTemLegend=()=>activeTemLegend
const activeTspLegends=new Map<string,ReturnType<typeof sourceInterpretationLegend>>()
export const getActiveTspLegend=(key:string)=>activeTspLegends.get(key)

/** These legacy ShareVolume layers are mutually exclusive and anchored to the YK2+244 demo scene. */
function rockInterpretation(layer: typeof interpretedRockLayers[number], ownsPrevious?: () => boolean): SceneResource {
  let load: ReturnType<typeof getActiveGeoVolumeLoad>
  const ownsVolume = () => !!load && getActiveGeoVolumeLoad() === load
  return {
  id: layer.id, module: 'rock', type: layer.type,
  chainageRange: layer.range, processes: ['scene-exploration'], states: ['preview'],
  estimatedMemoryMb: 80, lifetime: 'task',
  async load(context) {
    if (context.viewer.isDestroyed()) throw new Error('Cesium Viewer 已销毁')
    const response = await fetch(layer.asset, { method: 'HEAD', signal: context.signal })
    if (!response.ok) throw new Error(`围岩解释层数据不可用：${layer.asset} (${response.status})`)
    if(['rock.tsp-vp','rock.tsp-vs','rock.tsp-ratio','rock.tsp-anomaly'].includes(layer.id)){
      const responses=await Promise.all([fetch('/data/tsp_actual/metadata.json',{signal:context.signal}),fetch(layer.asset,{signal:context.signal})])
      if(responses.some(r=>!r.ok))throw Error('TSP属性图例源资料不可用')
      const [metadata,config]=await Promise.all(responses.map(r=>r.json()))
      activeTspLegends.set(layer.key,sourceInterpretationLegend(layer.id.replace('rock.tsp-',''),metadata,config))
    }
    if(layer.id==='rock.tem-resistivity' || layer.id==='rock.tem-resistivity-absolute'){
      const metadata=await fetch('/data/geophysical_tem/metadata.json',{signal:context.signal})
      if(!metadata.ok)throw Error('TEM色标元数据不可用')
      const resistivity=(await metadata.json()).resistivity,range=resistivity?.displayRange
      if(!Array.isArray(range)||range.length!==2||!range.every(Number.isFinite)||range[0]>=range[1]||resistivity.unit!=='Ω·m')throw Error('TEM色标范围或单位缺失')
      activeTemLegend={range:[...(layer.id==='rock.tem-resistivity-absolute' ? resistivity.valueRange : range)],
        unit:resistivity.unit,stretch:layer.id==='rock.tem-resistivity-absolute' ? '原值范围' : String(resistivity.displayStretch??'显示范围')}
    }
    if (context.signal?.aborted || (ownsPrevious && !ownsPrevious())) throw new DOMException('围岩图层已切换或退出', 'AbortError')
    const previousKey = getActiveGeoModelKey()
    try {
      const target = context.task?.chainageRange.start
      const demoTransform = target !== undefined && (target < layer.range.start || target > layer.range.end)
        ? demoReanchorTransform(2244, target) : undefined
      activateGeoModel(layer.key, context.viewer, undefined, demoTransform, !context.deferPresentation,layer.asset)
      load = getActiveGeoVolumeLoad()
      await waitForGeoModelReady(layer.key)
      if (!ownsVolume() || context.signal?.aborted) throw new DOMException('围岩图层已切换或退出', 'AbortError')
    } catch (error) {
      activeTspLegends.delete(layer.key)
      if(layer.id==='rock.tem-resistivity')activeTemLegend=undefined
      if (ownsVolume()) {
        if (!ownsPrevious && previousKey && previousKey !== layer.key) activateGeoModel(previousKey, context.viewer)
        else deactivateGeoModel(context.viewer)
      }
      throw error
    }
    context.reportProgress?.(1, `${layer.type} 已显示`)
  },
  async unload() {
    if (ownsVolume()) {
      activeTspLegends.delete(layer.key)
      if(layer.id==='rock.tem-resistivity' || layer.id==='rock.tem-resistivity-absolute')activeTemLegend=undefined
      deactivateGeoModel()
    }
    load = undefined
  },
  getActiveAssetPaths() { return ownsVolume() ? [layer.asset, layer.texture,...(layer.key.startsWith('tem')?['/data/geophysical_tem/metadata.json']:[]),...(activeTspLegends.has(layer.key)?['/data/tsp_actual/metadata.json']:[])] : [] },
  }
}

export const rockInterpretationResources = interpretedRockLayers.map(layer => rockInterpretation(layer))
const REVIEW_ROCK_LAYERS = 'rock.reveal-interpretation'
const temModel = nativeRockCatalog.find(item => item.id === 'rock.tem-anomaly-model')!
export const reviewRockLayers = [...interpretedRockLayers, { id: temModel.id, key: null, range: undefined, asset: temModel.path }] as const
type ReviewRockLayerId = typeof interpretedRockLayers[number]['id']
export const activeReviewRockLayer = shallowRef<typeof reviewRockLayers[number]>()
let reviewSession: { context: ResourceLoadContext; stop: AbortController; layer?: SceneResource; pending?: Promise<void> } | undefined

export async function selectReviewRockLayer(id: string) {
  const session = reviewSession
  const next = reviewRockLayers.find(layer => layer.id === id)
  if (!session || !next) throw Error('请选择当前围岩对照提供的解释图层')
  if (session.pending) throw Error('正在切换围岩解释图层')
  if (activeReviewRockLayer.value?.id === next.id) return
  const previous = activeReviewRockLayer.value
  const expected = getActiveGeoVolumeLoad()
  const signal = session.stop.signal
  const resource = next.id === temModel.id ? createNativeRockResource(temModel)
    : rockInterpretation(next, () => getActiveGeoVolumeLoad() === expected)
  session.pending = (async () => {
    try {
      await resource.load({ ...session.context, signal, deferPresentation: true })
    } catch (error) {
      if (!signal.aborted && previous && previous.id !== temModel.id && !getActiveGeoVolumeLoad()) {
        activeReviewRockLayer.value = undefined
        await selectInitialReviewLayer(session, previous.id)
      }
      throw error
    }
    await session.layer?.unload()
    if (signal.aborted) { await resource.unload(); return }
    session.layer = resource
    activeReviewRockLayer.value = next
  })()
  try { await session.pending } finally { session.pending = undefined }
}

async function selectInitialReviewLayer(session: NonNullable<typeof reviewSession>, id: ReviewRockLayerId) {
  const definition = interpretedRockLayers.find(layer => layer.id === id)!
  const resource = rockInterpretation(definition)
  await resource.load({ ...session.context, deferPresentation: true })
  session.layer = resource
  activeReviewRockLayer.value = definition
}

const reviewRockResource: SceneResource = {
  id: REVIEW_ROCK_LAYERS, module: 'rock', type: 'reveal-interpretation',
  chainageRange: { start: 2244, end: 2344 }, processes: ['scene-exploration'], states: ['preview'],
  estimatedMemoryMb: 80, lifetime: 'task',
  async load(context) {
    const session = { context, stop: new AbortController() }
    await selectInitialReviewLayer(session, 'rock.tsp-integrity')
    reviewSession = session
  },
  async unload() {
    const session = reviewSession
    reviewSession = undefined
    if (!session) return
    session.stop.abort()
    await session.pending?.catch(() => {})
    activeReviewRockLayer.value = undefined
    await session.layer?.unload()
  },
  getActiveAssetPaths: () => reviewSession?.layer?.getActiveAssetPaths?.() ?? [],
  getEnhanceTargets: () => reviewSession?.layer?.getEnhanceTargets?.() ?? [],
}

export const rockResources = [rockDesignGradeResource, ...rockInterpretationResources, reviewRockResource, ...facePhotoResources, threeBenchResource, ...gprResources, ...nativeRockResources, advanceDrillResource] as const

export const rockModuleManifest: SceneModuleManifest = {
  id: 'rock',
  displayName: '隧洞围岩',
  version: 'legacy-adapter-1.0.0',
  capabilities: ['query', 'locate', 'visibility', 'highlight', 'standard-view'],
  coordinateFrame: { kind: 'platform-chainage', prefix: 'YK', origin: 1116, unit: 'm' },
  resources: rockResources,
}

export function registerRockModule(): void {
  registerCommonResources()
  if (!moduleRegistry.get('rock')) moduleRegistry.register(rockModuleManifest)
}
