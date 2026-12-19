import {planTaskVisualReview,applyTaskVisualReview,restoreTaskVisualReview} from '@/platform/tasks/TaskVisualReview'
import {visualObjectives} from '@/platform/tasks/TaskVisualGoal'
import { inspectTaskScene } from '@/platform/tasks/TaskSceneInspection'
import { resourceRegistry } from '@/platform/resources/ResourceRegistry'
import type { ToolRegistration } from '../types'
import {resolveSupportLayers} from '../SupportLayerIntent'
import {planSupportDisplayContinuity} from '../SupportDisplayContinuity'
import {getTaskSupportLayers,setTaskSupportLayer,getCurrentSupportReport} from '@/modules/support/test-section-resource'
import { continuousSupportCatalog } from '@/modules/support/continuous-layout'
import { readSceneCapabilities } from '../SceneCapabilities'
import { setTaskVolumeCut } from '@/platform/tasks/TaskVolumeCut'
import {getTaskVolumeDomain,getTaskVolumeKey} from '@/platform/tasks/TaskVolumeCut'
import {COOLING_COMPARISON_CHART,RETURN_AIR_CHART,inspectVentilationCharts,setVentilationChartReview} from '@/modules/ventilation/resources'
import {setTaskFlowReview,inspectTaskFlowReview,evaluateTaskFlowReview,adjustTaskFlowReview} from '@/platform/tasks/TaskFlowReview'
import { focusTaskCamera, taskViews, type TaskView } from '@/platform/tasks/TaskCameraView'
import { constructionReview, constructionReviews, publishConstructionReview, resolveConstructionReviewRequest, type ConstructionReviewReference } from '@/platform/tasks/ConstructionReview'
import { captureReviewAssemblyView, captureReviewCamera, focusConstructionReview } from '@/platform/tasks/ConstructionReviewScene'
import { airCameraTargets, blastAirVisualGoals, currentBlastAirReview } from '@/platform/tasks/BlastAirReview'
import { currentMuckingReview } from '@/platform/tasks/MuckingReview'
import { currentScanSpaceReview } from '@/platform/tasks/ScanSpaceReview'
import { sectors } from '@/modules/blast/scan-sections'
import { dustValue, loadingDemo } from '@/modules/dispatch/mucking-dust'
import { describeSteadyWind, windFocusModes } from '@/modules/ventilation/steady-wind-review'
import { describeLocalAir } from '@/modules/ventilation/local-air-presentation'
import { currentGeologyTransect, supportsGeologySideSection } from '@/platform/tasks/GeologyTransect'
import { currentBenchResponse } from '@/platform/tasks/BenchResponse'
import { formatStressChange } from '@/modules/rock/bench-response-data'
import { nextTick } from 'vue'
import { taskManualControlsEnabled } from '@/platform/tasks/taskManualControls'
import { holdTaskCamera, isTaskCameraHeld } from '@/platform/tasks/TaskViewport'
import { getJetFanPlacement } from '@/modules/ventilation/axial-fan-resource'
import { clearTaskTunnelSection, showTaskTunnelSection } from '@/platform/tasks/TaskTunnelSection'
import { advancePlatformTask, dispatchValidatedWorkflow, orchestratePlatformTask } from '../TaskOrchestrator'
import { AGENT_SCENE_RESOURCES, SCENE_ENHANCEMENT_MODES, SCENE_ASSEMBLY_MODES } from '@/platform/tasks/samples/SceneExplorationWorkflow'
import { getBlastDesignSummary } from '@/modules/blast/design-resource'
import { facePhotoCatalog, getActiveFaceSlices, isFacePhotoResource } from '@/modules/face-sketch/resources'
import { getActiveDrillModels } from '@/modules/rock/drill-resource'
import { canRetrySceneLoad } from '../SceneRecovery'
import { resourceManager } from '@/platform/resources/ResourceManager'
import { requestedThermalTimes, thermalRequestIssue, thermalSnapshotCatalog } from '@/modules/ventilation/thermal-catalog'
import { chainageService, findMainCenterlineMileageLabels } from '@/platform/coordinates/ChainageService'
import { viewerService } from '@/platform/viewer/ViewerService'
import { getActiveModelerSupportModel } from '@/modules/support/modeler-resources'
import { validateTestSupportRequest, isTestSupportId, MissingTestSupportType } from '@/modules/support/test-section-resource'
import { resolveTestSupportLength } from '@/modules/support/test-section-layout'
import { resolveTestSupportUpdate } from '../TestSupportUpdate'
import { getTestSectionSupportModels, getTestSectionSupportSummaries } from '@/modules/support/test-section-resource'
import { ALTERNATING_SUPPORT_ID, getActiveAlternatingSupportModel, getActiveAlternatingSupportSpan } from '@/modules/support/alternating-resource'
import { clearFocusedTunnelSegment, focusTunnelSegmentAt, setTunnelTranslucent } from '@/utils/Common/DrawLine'
import { blastViewOffset, getBlastModel, setBlastLayerVisible } from '@/views/tunnel-module/blast'
import * as Cesium from 'cesium'
import {
  getTaskWorkflowController,
  hasTaskWorkflowController,
  type AgentTaskWorkflowInput,
  type AgentTaskWorkflowStatus,
} from '@/platform/tasks/TaskWorkflowBridge'

const supportLayerTool:ToolRegistration={module:'common',tool:{name:'set_support_layers',description:'按用户原话调整当前已完成任务的支护构件显隐，不重装、不新建任务；可恢复默认。',input_schema:{type:'object',properties:{}}},executor:async input=>{
 const status=getTaskWorkflowController().getStatus(),ids=status.lastCompletedStage?.assembledResourceIds??[]
 if(status.status!=='completed')throw Error('请先完成支护任务装配')
 const layers=getTaskSupportLayers(ids),changes=resolveSupportLayers(String(input.userRequest??''),layers.map(l=>l.component))
 for(const layer of layers)if(changes.has(layer.component))setTaskSupportLayer(layer.resourceId,layer.component,changes.get(layer.component)!)
 return JSON.stringify({ok:true,action:'set_support_layers',taskId:status.taskId,layers:getTaskSupportLayers(ids)})
}}
const result = (action: string, status: AgentTaskWorkflowStatus): string => JSON.stringify({
  ok: status.notice?.type !== 'error',
  action,
  ...status,
})
function reviewOrbitSummary(action: string | undefined, previous: string, completed: boolean | undefined, target: string) {
  if (action === 'start') return completed ? `已慢速环绕查看${target}。` : '本次环绕已停止。'
  if (action === 'restore' && previous !== 'idle') return '已恢复环绕前的视角。'
  if (action === 'stop' && previous === 'running') return '已停止环绕。'
  return action ? '当前没有可调整的环绕视角。' : ''
}
const agentResourceIds = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.some(id => typeof id !== 'string')) throw new Error('场景资源必须是字符串数组')
  // The tunnel and ventilation base scene are dependencies, not user-selected
  // business layers. Tolerate a model naming either explicitly.
  const ids = (value as string[]).filter(id => id !== 'common.tunnel' && id !== 'ventilation.scene')
  const forbidden = ids.find(id => !AGENT_SCENE_RESOURCES.includes(id as typeof AGENT_SCENE_RESOURCES[number]))
  if (forbidden) throw new Error(`智能体当前不可调度资源：${forbidden}`)
  return ids
}

const enhancementModesSchema = {
  type: 'array', minItems: 1, maxItems: 8,
  items: { type: 'string', enum: [...SCENE_ENHANCEMENT_MODES] },
  description: '与 resourceIds 逐一对应。auto 使用资源推荐增强；emphasis 强调当前资源并弱化参照；context 保留场景背景并避免焦点描边。由平台校验后执行。',
}
const assemblyModesSchema = {
  type: 'array', minItems: 1, maxItems: 8,
  items: { type: 'string', enum: [...SCENE_ASSEMBLY_MODES] },
  description: '与 resourceIds 逐一对应。retain 保留上一阶段资源并加入当前资源；replace 切换到当前资源；auto 使用平台默认装配。仅同址且兼容的资源可保留，平台会校验。首阶段不可 retain。',
}
const readAssemblyModes = (input: Record<string, any>): string[] | undefined => {
  if (input.assemblyModes === undefined) return undefined
  if (!Array.isArray(input.assemblyModes) || input.assemblyModes.some((mode: unknown) => typeof mode !== 'string')) {
    throw new Error('装配方式必须是字符串数组')
  }
  return input.assemblyModes
}
const readEnhancementModes = (input: Record<string, any>): string[] | undefined => {
  if (input.enhancementModes === undefined) return undefined
  if (!Array.isArray(input.enhancementModes) || input.enhancementModes.some((mode: unknown) => typeof mode !== 'string')) {
    throw new Error('增强方式必须是字符串数组')
  }
  return input.enhancementModes
}

const parseDescriptionChainages = (description: string): number[] => {
  const values: number[] = []
  const pattern = /(?:DK|YK)\s*\d+\s*\+\s*\d+(?:\.\d+)?/gi
  for (const match of description.matchAll(pattern)) {
    values.push(chainageService.toCanonicalChainage(match[0]))
  }
  return values
}

const normalizeNumericTaskChainage = (value: number): number => value >= chainageService.legacyDkReference.origin
  ? chainageService.legacyDkToCanonical(value) : value

class MissingAssemblyMileage extends Error {}

export function resolveAssemblyMileage(modelValue: unknown, userRequest?: string): string {
  if (userRequest !== undefined) {
    const explicit = findMainCenterlineMileageLabels(userRequest)
    if (explicit.length === 0) {
      const testStation = /测试工段|论文测试/.test(userRequest)
      const threeBenchWithoutSupport = /(?:展示|查看|加载|装配|看看).{0,8}三台阶/.test(userRequest) && !/初支|支护/.test(userRequest)
      if (testStation || threeBenchWithoutSupport) return 'YK2+244'
    }
    if (explicit.length === 0) throw new MissingAssemblyMileage('用户未明确给出目标里程，请补充本次目标里程')
    const stations = new Set(explicit.map(value => chainageService.format(chainageService.toCanonicalChainage(value))))
    if (stations.size > 1) {
      throw new Error('用户给出了多个里程，请先明确本次装配目标')
    }
    return explicit[0]
  }
  const candidate = String(modelValue ?? '').trim().replace(/\s+/g, '').toUpperCase()
  if (!/^(?:DK|YK)\d+\+\d+(?:\.\d+)?$/.test(candidate)) {
    throw new Error('请明确提供 DK 或 YK 格式的目标里程，不能猜测位置')
  }
  return candidate
}

function validateSelectedPhoto(resourceIds: readonly string[], request: string) {
  const requestedPhotos = [...new Set(request.match(/X1DK\s*2\s*\+\s*\d+(?:\.\d+)?/gi)?.map(value => Number(value.split('+')[1])) ?? [])]
  const photoId = resourceIds.find(isFacePhotoResource)
  if (photoId && requestedPhotos.length && (requestedPhotos.length !== 1 || !facePhotoCatalog.some(item => item.id === photoId && Number(item.sourceMileage.split('+')[1]) === requestedPhotos[0]))) {
    throw new Error('当前只装配一张照片，所选照片与指定的来源里程不符')
  }
}

export function normalizeAgentTaskInput(input: Record<string, any>): AgentTaskWorkflowInput {
  const description = String(input.description ?? '').trim()
  const parsed = parseDescriptionChainages(description)
  const start = parsed[0] ?? normalizeNumericTaskChainage(Number(input.start))
  const end = parsed[1] ?? normalizeNumericTaskChainage(Number(input.end))
  return {
    description,
    tunnelId: input.tunnelId === undefined ? undefined : String(input.tunnelId),
    start,
    end,
    maxLoadMb: input.maxLoadMb === undefined ? undefined : Number(input.maxLoadMb),
  }
}

export const workflowTools: ToolRegistration[] = [
  {
    module: 'common',
    tool: {
      name: 'run_construction_review',
      description: '按用户原话启动爆后排烟降温与出渣、开挖成型与初支施工空间分析，或回看原围岩揭示任务及当前节点。只能演练。不能判定施工审批或准入。',
      input_schema: { type: 'object', properties: {} },
    },
    executor: async (input, execution) => {
      const request = String(input.userRequest ?? '')
      const action = 'run_construction_review'
      const controller = getTaskWorkflowController()
      const current = controller.getStatus()
      const selection = constructionReview.value?.taskId === current.taskId && current.status === 'completed'
        ? constructionReview.value : null
      const intent = resolveConstructionReviewRequest(request, selection)
      if (!intent) return JSON.stringify({ action, ok: false, reason: '请明确指定一项施工复盘及其节点。' })
      const assemblyOnly = intent.experiment === 'assemble' ||
        (!intent.start && intent.experiment !== 'enhance' && selection?.assemblyOnly === true)
      if ((intent.experiment || assemblyOnly) && !taskManualControlsEnabled()) {
        return JSON.stringify({ action, ok: false, reason: '此入口仅用于开发环境的复盘对照。' })
      }
      if (assemblyOnly && (intent.supportDisplay || intent.workfaceView)) {
        return JSON.stringify({ action, ok: false, reason: '当前为仅装配条件，请先增强当前复盘再调整表达。' })
      }
      if (intent.experiment === 'enhance' && !selection?.assemblyOnly) {
        return JSON.stringify({ action, ok: false, reason: '请先完成仅装配条件。' })
      }
      if (intent.experiment === 'restore' && !selection?.restoreAssemblyView) {
        return JSON.stringify({ action, ok: false, reason: '当前节点没有可恢复的装配表达。' })
      }
      if (intent.experiment === 'annotations' && !selection?.restoreAssemblyView) {
        return JSON.stringify({ action, ok: false, reason: '请先增强当前复盘，再切换三维标注。' })
      }
      if (intent.experiment === 'reference-links' && !selection?.restoreAssemblyView) {
        return JSON.stringify({ action, ok: false, reason: '请先增强当前复盘，再切换里程联动。' })
      }
      if (intent.experiment === 'label-layout' && !selection?.restoreAssemblyView) {
        return JSON.stringify({ action, ok: false, reason: '请先增强当前复盘，再切换标注布局。' })
      }
      const review = constructionReviews[intent.kind]
      const step = review.steps[intent.stepIndex]
      if (!step) return JSON.stringify({ action, ok: false, reason: '已到复盘流程边界，场景保持在当前节点。' })
      const geologyView = intent.kind === 'geology-change' && !intent.start && selection?.kind === 'geology-change'
        ? currentGeologyTransect(selection.taskId)?.view() ?? selection.geologyView : undefined
      if (intent.supportDisplay && step.view !== 'support') {
        return JSON.stringify({ action, ok: false, reason: '请先复核原支护版本或拟变更版本，再切换初支展示。' })
      }
      const reviewStation = chainageService.toCanonicalChainage(review.mileage)
      if (findMainCenterlineMileageLabels(request).some(label => chainageService.toCanonicalChainage(label) !== reviewStation)) {
        return JSON.stringify({ action, ok: false, reason: `当前示例资料固定在 ${review.mileage}，请指定该展示位置或补充目标工段资料。` })
      }
      const loadedIds = current.lastCompletedStage?.assembledResourceIds ?? []
      const keepSupportComparison = !intent.start && !intent.supportDisplay && step.view === 'support' &&
        selection?.kind === intent.kind && review.steps[selection.stepIndex]?.view === 'support'
      const comparisonViewer = keepSupportComparison && selection?.stepIndex !== intent.stepIndex ? viewerService.current : undefined
      const restoreComparisonCamera = comparisonViewer ? captureReviewCamera(comparisonViewer) : undefined
      const needsAssembly = intent.start || loadedIds.length !== step.ids.length ||
        step.ids.some(id => !loadedIds.includes(id) || resourceManager.getState(id).status !== 'loaded')
      if ((intent.supportDisplay || (intent.experiment && intent.experiment !== 'assemble')) && needsAssembly) {
        return JSON.stringify({ action, ok: false, reason: '当前复盘资源已变化，请重新进入该节点。' })
      }
      execution?.onAssemblyProgress?.({ phase: 'review', title: step.label, detail: step.detail })
      let assembly
      if (needsAssembly) {
        const assemble = workflowTools.find(item => item.tool.name === 'assemble_scene_at_mileage')!
        const assemblyRequest = intent.kind === 'excavation-space'
          ? `${review.mileage} 爆后开挖成型，隐藏炮孔，后方5米 ${step.key === 'scan-ivb' ? 'ZZ-IVb' : 'ZZ-Va'} 初支`
          : intent.kind === 'geology-change'
          ? step.key === 'workface' ? `${review.title} ${review.mileage} 掌子面岩面近景`
            : step.key === 'opening-profile' ? `${review.mileage} 开挖复核示意，调用异源爆后点云和二维开挖图`
              : `${review.title} ${review.mileage} 三台阶后方5米${step.key === 'candidate' ? 'ZZ-Va' : 'ZZ-IVb'}支护`
          : `${review.title} ${review.mileage}，洞顶射流风机布置在开挖基准后方12米，出风朝里程增大方向。`
        const assembleStep = () => assemble.executor({
          targetMileage: review.mileage, resourceIds: [...step.ids], userRequest: assemblyRequest,
        }, execution)
        assembly = JSON.parse(await (comparisonViewer ? holdTaskCamera(comparisonViewer, assembleStep) : assembleStep()))
        if (!assembly.ok) return JSON.stringify({ ...assembly, action })
      }
      const status = controller.getStatus()
      const stage = status.lastCompletedStage
      if (status.status !== 'completed' || !status.taskId || !stage || (assembly && assembly.taskId !== status.taskId)) {
        return JSON.stringify({ action, ok: false, reason: '任务已切换，未应用旧节点。' })
      }
      if (intent.experiment === 'annotations') {
        publishConstructionReview({ ...selection!, sceneAnnotations: intent.sceneAnnotations })
        return JSON.stringify({ action, ok: true, taskId: status.taskId, sceneChanged: false,
          summary: `已${intent.sceneAnnotations ? '显示' : '隐藏'}复盘三维标注，保留当前机位与二维资料。` })
      }
      if (intent.experiment === 'reference-links') {
        publishConstructionReview({ ...selection!, referenceLinks: intent.referenceLinks })
        return JSON.stringify({ action, ok: true, taskId: status.taskId, sceneChanged: false,
          summary: `已${intent.referenceLinks ? '开启' : '关闭'}复盘里程联动，保留当前机位、静态标注和二维资料。` })
      }
      if (intent.experiment === 'label-layout') {
        publishConstructionReview({ ...selection!, fixedLabelLayout: intent.fixedLabelLayout })
        return JSON.stringify({ action, ok: true, taskId: status.taskId, sceneChanged: false,
          summary: intent.fixedLabelLayout ? '已固定复盘标注布局。' : '已启用复盘标注避让。' })
      }
      if (assemblyOnly || intent.experiment === 'restore') {
        publishConstructionReview({ kind: intent.kind, stepIndex: intent.stepIndex, taskId: status.taskId, references: [], assemblyOnly: true })
        if (intent.experiment === 'restore') {
          // Dispose the enhanced scene presentation before restoring the captured camera and layers.
          await nextTick()
          const restored = constructionReview.value
          if (controller.getStatus().taskId !== status.taskId || !restored?.assemblyOnly ||
              restored.taskId !== status.taskId || restored.stepIndex !== intent.stepIndex) {
            return JSON.stringify({ action, ok: false, reason: '任务已切换，未恢复旧节点表达。' })
          }
          selection!.restoreAssemblyView!()
        }
        return JSON.stringify({ ...assembly, action, ok: true, sceneChanged: needsAssembly, taskId: status.taskId,
          targetMileage: review.mileage, taskDescription: review.title, step: step.key, assembledResourceIds: stage.assembledResourceIds,
          summary: intent.experiment === 'restore' ? `${step.label}｜已恢复增强前的装配表达，可再次增强。`
            : `${step.label}｜${review.mileage} 使用平台默认场景表达。可继续查看下一节点，或输入“增强当前复盘”进行同场景对照。` })
      }
      const chainage = stage.chainageRange.start
      const geology = intent.kind === 'geology-change'
      const references: ConstructionReviewReference[] = [step.key === 'workface'
        ? { role: 'workface', label: '掌子面岩面', start: chainage }
        : step.key === 'opening-profile' ? { role: 'blast-cloud', label: '异源爆后点云', start: chainage }
        : geology ? { role: 'excavation', label: '开挖基准', start: chainage }
          : { role: 'blast-cloud', label: '爆后点云', start: chainage }]
      const support = geology ? getTestSectionSupportSummaries(stage.assembledResourceIds)[0] : undefined
      const offsets: number[] | undefined = support?.unitOffsetsM
      const supportRange = offsets?.length ? {
        start: chainage + offsets[0]! - .5, end: chainage + offsets.at(-1)! + .5,
      } : undefined
      if (supportRange) references.push({ role: 'support-span', label: `${support.supportType} 初支`, ...supportRange })
      const fan = intent.kind === 'blast-handoff' ? getJetFanPlacement() : undefined
      if (fan) references.push({ role: 'jet-fan', label: '洞顶射流风机', start: fan.chainage })
      const supportEvidence = geology ? {
        ...(!intent.start && selection?.kind === intent.kind ? selection.supportEvidence : undefined),
        ...(support ? { [step.key === 'candidate' ? 'candidate' : 'baseline']: getTaskSupportLayers([support.id]).map(layer => layer.component) } : undefined),
      } : undefined
      const chart = intent.kind === 'blast-handoff'
        ? inspectVentilationCharts().find(item => item.owner === 'ventilation.co-analysis')
        : undefined
      const previousSupportRange = selection?.references.find(item => item.role === 'support-span')
      const sameSpan = supportRange && previousSupportRange && supportRange.start === previousSupportRange.start && supportRange.end === previousSupportRange.end
      const keepComparisonCamera = !!restoreComparisonCamera && !!sameSpan
      const nextReview = {
        kind: intent.kind, stepIndex: intent.stepIndex, taskId: status.taskId, references,
        airObservations: !geology && !intent.start && selection?.taskId === status.taskId
          ? { ...selection.airObservations, ...currentBlastAirReview(status.taskId)?.observations() } : undefined,
        geologyView,
        restoreAssemblyView: intent.experiment === 'enhance'
          ? captureReviewAssemblyView(viewerService.require(), stage.assembledResourceIds)
          : !intent.start && selection?.stepIndex === intent.stepIndex ? selection.restoreAssemblyView : undefined,
        sceneAnnotations: !intent.start && selection?.stepIndex === intent.stepIndex ? selection.sceneAnnotations : undefined,
        fixedLabelLayout: !intent.start && selection?.stepIndex === intent.stepIndex ? selection.fixedLabelLayout : undefined,
        referenceLinks: !intent.start && selection?.stepIndex === intent.stepIndex ? selection.referenceLinks : undefined,
        simulation: chart ? { range: [chart.timeRange[0]!, chart.timeRange[1]!] as const, unit: chart.timeUnit } : undefined,
        supportDisplay: step.view === 'support' ? intent.supportDisplay ?? 'outline' as const : undefined,
        supportEvidence,
        supportComponent: keepSupportComparison ? selection?.supportComponent : undefined,
        supportDetailView: keepSupportComparison ? selection?.supportDetailView : undefined,
        restoreSupportOverview: keepComparisonCamera ? selection?.restoreSupportOverview : undefined,
        keepComparisonCamera,
        workfaceView: step.key === 'workface' ? intent.workfaceView ?? 'oblique' as const : undefined,
      }
      let focusIssue
      try {
        if (keepComparisonCamera) restoreComparisonCamera()
        else if (!intent.supportDisplay) focusConstructionReview(viewerService.require(), nextReview)
      }
      catch (error) { focusIssue = error instanceof Error ? error.message : String(error) }
      publishConstructionReview(nextReview)
      if (intent.kind === 'excavation-space') {
        await nextTick()
        const scan = currentScanSpaceReview(status.taskId)
        await scan?.ready
        if (!scan || currentScanSpaceReview(status.taskId) !== scan) throw Error('开挖与初支空间场景未就绪或已切换')
        return JSON.stringify({ action, taskId: status.taskId, targetMileage: review.mileage, taskDescription: review.title,
          step: step.key, assembledResourceIds: stage.assembledResourceIds,
          sceneChanged: needsAssembly, ...scan.inspect() })
      }
      let handoff
      let airWarnings: string[] | undefined
      let responseReady = false
      if (step.key === 'handoff' || step.key === 'response' || step.key === 'ventilation') {
        await nextTick()
        if (step.key === 'ventilation') {
          const airReview = currentBlastAirReview(status.taskId)
          try { await airReview?.ensureWindField() }
          catch (error) { airWarnings = [`稳态 CFD 风场未就绪（${error instanceof Error ? error.message : String(error)}）`] }
        } else if (step.key === 'handoff') {
          const dispatch = currentMuckingReview(status.taskId)
          const airReview = currentBlastAirReview(status.taskId)
          airReview?.setStage('handoff')
          const [warnings] = await Promise.all([airReview?.prepareHandoff(execution?.signal), dispatch?.ready])
          airWarnings = warnings ?? ['通风分析场景未就绪']
          if (dispatch && currentMuckingReview(status.taskId) === dispatch) {
            if (airReview) dispatch.updateAir(airReview.observations())
            handoff = dispatch.inspect()
          }
        } else {
          const response = currentBenchResponse(status.taskId)
          await response?.ready
          if (response && currentBenchResponse(status.taskId) === response && response.data.value) {
            responseReady = true
            response.locate('section')
          } else focusIssue = response?.issue.value || '断面计算结果未就绪'
        }
        if (controller.getStatus().taskId !== status.taskId || constructionReview.value?.stepIndex !== intent.stepIndex) {
          return JSON.stringify({ action, ok: false, reason: '任务已切换，已结束此前的工序分析。' })
        }
      }
      const supportDisplayNote = nextReview.supportDisplay === 'outline' ? '轮廓对照暂收起已有锚杆组。'
        : nextReview.supportDisplay === 'assembled' ? '已恢复本次对照前的锚杆显示。' : ''
      const detail = intent.supportDisplay ? supportDisplayNote : intent.workfaceView
        ? intent.workfaceView === 'front' ? '已切到岩面正视，便于看纹理。' : '已切到岩面斜视，便于看侧缘和起伏。'
        : `${step.detail}${supportDisplayNote}`
      return JSON.stringify({
        ...assembly, action, ok: true, taskId: status.taskId, targetMileage: review.mileage,
        taskDescription: review.title, step: step.key, sceneChanged: needsAssembly,
        assembledResourceIds: stage.assembledResourceIds,
        summary: `${step.label}｜${handoff?.summary ?? detail}${focusIssue ? ` 显示提示：${focusIssue}` : ''}${intent.kind === 'blast-handoff' && !chart ? ' CO 图表未就绪。' : ''}`,
        ...(handoff ? { handoff } : {}),
        ...(airWarnings?.length ? { airWarnings } : {}),
        ...(step.key === 'response' ? { responseReady } : {}),
        ...(chart ? { chartTimeRange: chart.timeRange, chartTimeUnit: chart.timeUnit } : {}),
      })
    },
  },
 {module:'common',tool:{name:'plan_task_visual_review',description:'为当前已完成场景规划视觉分析目标：依据本轮用户原话指定分析目的、实际重点资源和1至3个待回答问题。平台读取本轮场景快照并生成有限候选及完成条件。只更新分析计划显示，不改相机、模型、源数据，不新建任务。source-review没有相机动作。',input_schema:{type:'object',properties:{objective:{type:'string',enum:[...visualObjectives]},supportGhostShell:{type:'boolean',description:'整体看清钢架或其他支护内部构件、同时保留混凝土外轮廓时选择。需提供已读取的非外壳 focusComponent，与 supportLens 互斥。执行后核对 displayStyles.ghostShell。'},supportLens:{type:'boolean',description:'支护局部细节与沿程布置同时观察时可自主选焦点透镜，需提供已观察的focusComponent。中心暖色实体、周边淡化轮廓。中心和半径由平台计算。执行后读取displayStyles.focusLens，支持恢复。'},focusComponent:{type:'string',description:'可选构件显露，仅component-detail或spatial-relation且重点为一种当前support.test-section资源；先从inspect_task_scene的componentDisplay读取真实component，再原样传入。整体关系时暂避混凝土外壳并保留其他构件，细部时单独显露此组并暂避其他已识别组，恢复精确还原。不猜测未返回的构件。'},emphasis:{type:'string',enum:['source','material-focus'],description:'可选支护重点着色，默认source；暖色仅表示当前重点，不是风险分级。不改地质语义色标。'},referenceScope:{type:'string',enum:['full','near-support'],description:'未指定时保留当前裁剪范围。full在TSP任务恢复原显示范围再整体取景；仅TSP解释体与支护空间关系可选near-support，组合近端剖切和局部取景；不表示全体范围入镜。'},focusResourceIds:{type:'array',minItems:1,items:{type:'string'},description:'仅列本任务重点对象；near-support与material-focus组合只列已装配支护ID，围岩自动保留为参照，不加入重点。'},questions:{type:'array',minItems:1,maxItems:3,items:{type:'string'}}},required:['objective','focusResourceIds','questions']}},executor:async input=>JSON.stringify({ok:true,action:'plan_task_visual_review',taskId:getTaskWorkflowController().getStatus().taskId,review:planTaskVisualReview(input as any)})},
 {module:'common',tool:{name:'apply_task_visual_review',description:'执行当前已校验视觉计划的受控策略；先规划，校验任务未变和对象就绪。每场景最多2次，重新规划/恢复不重置预算。可包含取景、TSP显式full恢复原显示范围、near-support近端剖切及局部取景、material-focus支护暖色显示；不改源几何、体素或色标；仅focusComponent候选调整已声明构件节点显隐并可精确恢复。返回前后实际反馈，不宣称工程验收。',input_schema:{type:'object',properties:{taskId:{type:'string'}},required:['taskId']}},executor:async input=>JSON.stringify({ok:true,action:'apply_task_visual_review',taskId:input.taskId,review:await applyTaskVisualReview(String(input.taskId))})},
 {module:'common',tool:{name:'restore_task_visual_review',description:'恢复当前任务第一次视觉分析前的相机、取景目标及已保存的裁剪/支护表达，保留装配对象和无关显示；构件显露候选还原分析前节点显隐。成功后restoredFeedback为恢复时快照，feedback.before/after仅历史；失败不能宣称已恢复，可在故障解除后重试，预算不重置。任务变化拒绝旧计划。',input_schema:{type:'object',properties:{taskId:{type:'string'}},required:['taskId']}},executor:async input=>JSON.stringify({ok:true,action:'restore_task_visual_review',taskId:input.taskId,review:restoreTaskVisualReview(String(input.taskId))})},

  { module:'common', tool:{name:'inspect_task_scene',description:'只读自检当前任务实际场景：任务根资源及依赖的运行状态、当前资产路径、已声明Cesium模型就绪/显隐及26点包围球屏幕取景、观察覆盖不足、任务外加载资源及待核查项。不加载、不复位、不改相机/显隐；非模型对象不猜测就绪。无已完成场景时不使用旧阶段。不能证明深度遮挡、几何贴合或工程验收，不读取设计正文。',input_schema:{type:'object',properties:{}}},executor:async()=>{const status=getTaskWorkflowController().getStatus();return JSON.stringify({ok:true,action:'inspect_task_scene',taskId:status.taskId,scene:inspectTaskScene(status,resourceRegistry,resourceManager.listStates(),viewerService.current)})}},

  {module:'common',tool:{name:'inspect_task_chart_review',description:'只读读取当前任务实际图表的源支路/测点、显示选择、时间单位、显示时间窗口，以及窗口内离散源采样的首末值、极值和差值。没有插值；无源采样时摘要为null，不造零值或阈值穿越时刻。不把一维风网或模拟曲线当作三维CFD、现场实测或安全验收。',input_schema:{type:'object',properties:{}}},executor:async()=>{
    const status=getTaskWorkflowController().getStatus(),ids=status.lastCompletedStage?.assembledResourceIds??[]
    if(status.status!=='completed')throw Error('当前任务尚未完成')
    const airReview = status.taskId ? currentBlastAirReview(status.taskId)?.state.value : undefined
    return JSON.stringify({ok:true,action:'inspect_task_chart_review',taskId:status.taskId,airReview,
      charts:inspectVentilationCharts().filter(c=>ids.includes(c.owner) ||
        (airReview?.mode === 'temperature' && c.owner === 'ventilation.blast-thermal-review') ||
        (airReview?.mode === 'cooling' && c.owner === COOLING_COMPARISON_CHART) ||
        (airReview?.mode === 'return-air' && c.owner === RETURN_AIR_CHART))})
  }},
  {
    module: 'common',
    tool: { name: 'review_scan_space',
      description: '在已装配的开挖成型与初支任务中，比较扫描岩壁与设计轮廓或原钢架。按所选范围突出径向差最小处。缺测时保持画面。空参数读取当前断面。',
      input_schema: { type: 'object', properties: { reference: { type: 'string', enum: ['design', 'frame'] },
        sector: { type: 'string', enum: [...sectors] }, index: { type: 'integer', minimum: 1 },
        view: { type: 'string', enum: ['section', 'overview'] } } },
    },
    executor: async input => {
      const status = getTaskWorkflowController().getStatus()
      const scan = status.status === 'completed' && status.taskId ? currentScanSpaceReview(status.taskId) : undefined
      if (!scan) throw Error('请先装配爆后开挖成型与初支施工空间场景')
      await scan.ready
      if (currentScanSpaceReview(scan.taskId) !== scan || scan.issue.value) throw Error(scan.issue.value || '断面场景已切换')
      try { return JSON.stringify({ taskId: scan.taskId, ...scan.display(input) }) }
      catch (error) {
        return JSON.stringify({ taskId: scan.taskId, ok: false, reason: error instanceof Error ? error.message : '未能定位该断面' })
      }
    },
  },
  {
    module: 'common',
    tool: { name: 'review_bench_response',
      description: '在分步响应节点读取 YK2+250 平面应变示例，含当前点选单元的两步原始读数。stressView 可查看单步应力或同单元竖向应力变化。可定位断面、标出右拱脚、清除单元选择或环绕。',
      input_schema: { type: 'object', properties: {
        phase: { type: 'string', enum: ['upper-support', 'middle-excavated'] },
        stressView: { type: 'string', enum: ['phase', 'change'] },
        clearCell: { type: 'boolean' },
        scheme: { type: 'string', enum: ['ivb-arch', 'va-arch'] },
        point: { type: 'string', enum: ['crown', 'springline'] },
        locate: { type: 'string', enum: ['section', 'longitudinal'] },
        orbit: { type: 'string', enum: ['start', 'stop', 'restore'] },
        stressVisible: { type: 'boolean' },
      } },
    },
    executor: async (input, execution) => {
      const task = getTaskWorkflowController().getStatus()
      const review = task.status === 'completed' && task.taskId ? currentBenchResponse(task.taskId) : undefined
      if (!review) throw Error('请先进入“查看分步响应”节点')
      await review.ready
      if (currentBenchResponse(review.taskId) !== review || !review.data.value) throw Error(review.issue.value || '施工步场景未就绪')
      if (input.orbit !== undefined && !['start', 'stop', 'restore'].includes(input.orbit)) throw Error('环绕动作不可用')
      if (input.stressView !== undefined && !['phase', 'change'].includes(input.stressView)) throw Error('应力视图不可用')
      if (input.clearCell !== undefined && typeof input.clearCell !== 'boolean') throw Error('清除选点须为布尔值')
      if (input.scheme !== undefined) review.selectScheme(input.scheme)
      if (input.phase !== undefined) review.select(input.phase)
      if (input.stressView !== undefined) review.selectStressView(input.stressView)
      if (input.clearCell === true) review.clearCell()
      if (typeof input.stressVisible === 'boolean') review.showStress(input.stressVisible)
      if (input.point !== undefined) review.focusPoint(input.point)
      if (input.locate !== undefined) review.locate(input.locate)
      const orbitBefore = review.orbit.state.value
      const orbitCompleted = input.orbit === 'start' ? await review.orbitAround(execution?.signal) : undefined
      if (input.orbit === 'stop') review.orbit.stop()
      if (input.orbit === 'restore') review.restoreOrbit()
      if (currentBenchResponse(review.taskId) !== review) throw Error('分步响应节点已切换')
      const state = review.inspect()
      const previous = constructionReview.value?.geologyView
      const priorStation = previous?.station
      const before = review.data.value.schemes.find(item => item.id === state.scheme?.id)!.stages[0]
      const after = state.observation!
      const cases = state.caseComparison!
      const mesh = state.meshSensitivity!
      const settlementDiff = Math.abs(cases[0].crownSettlementMm - cases[1].crownSettlementMm)
      const stressDiff = Math.abs(cases[0].rightSpringlineRockSigmaZMPa - cases[1].rightSpringlineRockSigmaZMPa)
      const closeCases = settlementDiff < Math.max(...mesh.map(item => item.crownSettlementAbsoluteDiffMm)) &&
        stressDiff < Math.max(...mesh.map(item => item.rightSpringlineSigmaZAbsoluteDiffMPa))
      const summary = state.phase === 'middle-excavated'
        ? `YK2+250 平面应变示例采用 ${state.scheme!.thicknessMm} mm 拱部喷层。中台阶开挖后拱顶沉降由 ${before.crownSettlementMm.toFixed(2)} 增至 ${after.crownSettlementMm.toFixed(2)} mm，右拱脚邻近围岩的平均竖向应力由 ${before.rightSpringlineRockSigmaZMPa.toFixed(2)} 变为 ${after.rightSpringlineRockSigmaZMPa.toFixed(2)} MPa（受压为负）。${closeCases ? '两种喷层厚度的读数差小于本次粗细网格读数差。' : ''}现场要对照拱顶沉降和拱脚附近监测。`
        : `YK2+250 平面应变示例处在上台阶初支后。所选喷层厚度 ${state.scheme!.thicknessMm} mm，拱顶沉降 ${after.crownSettlementMm.toFixed(2)} mm，右拱脚围岩平均竖向应力 ${after.rightSpringlineRockSigmaZMPa.toFixed(2)} MPa。`
      const orbitNote = reviewOrbitSummary(input.orbit, orbitBefore, orbitCompleted, '断面和分部初支')
      const difference = state.difference
      const changeNote = difference ? `应力变化图按中台阶开挖后减去上台阶初支后的同单元竖向应力着色，灰色标出新挖除区。右拱脚邻近围岩平均 Δσz 为 ${formatStressChange(difference.springlineMPa)} MPa。` : ''
      const stressText = (value: number | null) => value === null ? '已挖除' : `${value.toFixed(4)} MPa`
      const cell = state.cell
      const cellNote = cell ? `选中单元 ${cell.index}。上台阶初支后 ${stressText(cell.upperMPa)}，中台阶开挖后 ${stressText(cell.middleMPa)}。${cell.deltaMPa === null
        ? '该单元已挖除，缺开挖后的配对值。' : `竖向应力变化 ${formatStressChange(cell.deltaMPa, 4)} MPa。`}`
        : input.clearCell ? '已清除断面单元选点。' : ''
      const anomaly = previous?.anomaly
      const priorNote = anomaly ? `前一步围岩参照为 ${anomaly.label} ${chainageService.format(anomaly.start)}–${chainageService.format(anomaly.end)}。` : ''
      return JSON.stringify({ ok: true, taskId: task.taskId, ...state, priorStation, priorAnomaly: anomaly, summary: `${orbitNote}${cellNote}${changeNote}${summary}${priorNote}` })
    },
  },
  {
    module: 'common',
    tool: { name: 'review_geology_transect',
      description: '在围岩揭示与影响范围步骤读取分析区段、三台阶和初支位置及设计、融合分级、TSP 异常和 TEM 覆盖。station 为 YK 米数；layer 可选，限 availableLayers 返回的 id；locate 可定位当前观察断面。',
      input_schema: { type: 'object', properties: { station: { type: 'number' }, layer: { type: 'string' }, locate: { type: 'boolean' },
        sideSection: { type: 'string', enum: ['open', 'restore'], description: '对 TSP 完整度或坚硬度沿轴线剖去近侧，并从斜上方取景。restore 恢复完整解释体并保留机位。' },
        orbit: { type: 'string', enum: ['start', 'stop', 'restore'], description: '从切开的一侧缓慢观察纵向侧剖，可停止或恢复环绕前机位。' },
        windowM: { type: 'number', description: '断面附近的纵向显示宽度，2 至 30 m，0 恢复全段。' } } },
    },
    executor: async (input, execution) => {
      const status = getTaskWorkflowController().getStatus()
      const review = status.status === 'completed' && status.taskId ? currentGeologyTransect(status.taskId) : undefined
      if (!review) throw Error('请先进入揭示与影响范围节点')
      if (input.station !== undefined) review.checkedPosition(input.station)
      if (input.windowM !== undefined && input.windowM !== 0 && (!Number.isFinite(input.windowM) || input.windowM < 2 || input.windowM > 30)) {
        throw Error('局部窗口长度须为 2–30 m，0 恢复全段')
      }
      if (input.sideSection !== undefined && (!['open', 'restore'].includes(input.sideSection) || input.windowM !== undefined)) {
        throw Error('纵向侧剖和断面窗口请分别调整')
      }
      if (input.sideSection === 'open' && !supportsGeologySideSection(input.layer ?? review.inspect().layer?.id)) {
        throw Error('纵向侧剖适用于 TSP 完整度和坚硬度')
      }
      if (input.orbit !== undefined && (!['start', 'stop', 'restore'].includes(input.orbit) ||
        input.windowM !== undefined || input.sideSection === 'restore')) throw Error('环绕动作仅适用于纵向侧剖')
      if (input.layer !== undefined) await review.showLayer(input.layer)
      if (currentGeologyTransect(review.taskId) !== review) throw Error('围岩观察步骤已切换')
      if (input.station !== undefined) review.select(input.station)
      if (input.windowM !== undefined) review.setWindow(input.windowM || undefined)
      if (input.sideSection === 'open' && (input.orbit !== 'start' || !review.inspect().sideSection)) review.openSideSection()
      else if (input.sideSection === 'restore') review.closeSideSection()
      else if (input.locate === true) review.locate()
      const orbitBefore = review.orbit.state.value
      const orbitCompleted = input.orbit === 'start' ? await review.orbitSideSection(execution?.signal) : undefined
      if (input.orbit === 'stop') review.orbit.stop()
      if (input.orbit === 'restore') review.orbit.restore()
      if (currentGeologyTransect(review.taskId) !== review) throw Error('围岩观察步骤已切换')
      const reading = review.inspect()
      const face = reading.faces.find(face => face.station === reading.station)
      const slice = reading.sideSection ? `已沿隧道轴向侧剖，解释体横向范围由 ${reading.sideSection.fullWidthM.toFixed(1)} m 减至 ${reading.sideSection.widthM.toFixed(1)} m。`
        : input.sideSection === 'restore' ? '已关闭纵向侧剖，保留当前机位。'
        : reading.slice.renderedLengthM !== undefined ? `三维沿当前断面保留 ${reading.slice.renderedLengthM.toFixed(1)} m 的解释体。`
        : reading.slice.issue ? `${reading.slice.issue}。` : input.windowM === 0 ? '已恢复当前解释体的全段显示。' : ''
      const anomaly = reading.anomalies[0] ?? reading.nextAnomaly
      const anomalyNote = anomaly ? `TSP 示例的 ${anomaly.label} 位于 ${chainageService.format(anomaly.start)}–${chainageService.format(anomaly.end)}。${reading.nextAnomaly
        ? `距所选断面前方 ${+(anomaly.start - reading.station).toFixed(2)} m。` : '所选断面落在该示意区内。'}` : ''
      const summary = `${chainageService.format(reading.station)}${face ? ` 对应${face.label}` : ' 为当前观察断面'}。设计围岩 ${reading.designGrade ?? '缺资料'}，物探融合示例 ${reading.fusedGrade ?? '缺对应分级'}。${reading.layer ? `三维正显示${reading.layer.label}。` : ''}${reading.temCovered ? 'TEM 展示范围覆盖此站。' : '此站在 TEM 展示范围外。'}${anomalyNote}${slice}`
      const orbitNote = reviewOrbitSummary(input.orbit, orbitBefore, orbitCompleted, '围岩纵向侧剖')
      const sideAction = input.sideSection !== undefined || input.orbit !== undefined
      return JSON.stringify({ ok: true, taskId: status.taskId, ...reading, orbit: review.orbit.state.value, summary,
        reply: sideAction ? `${orbitNote}${reading.layer?.label ?? ''}。${slice}` : undefined, availableLayers: review.layers })
    },
  },
  {
    module: 'common',
    tool: { name: 'review_mucking_dispatch',
      description: '在出渣交接节点读取演练工序、车辆站位和此前观察的独立模拟读数，核对路线与 CO 超线采样区的里程关系。event 只切换演练事件。locate 为 true 时可定位两车或整段路线。',
      input_schema: { type: 'object', properties: { event: { type: 'string', enum: ['blast', 'fan-start', 'sampling', 'handoff'] },
        locate: { type: 'boolean' }, target: { type: 'string', enum: ['vehicles', 'route'] }, detail: { type: 'boolean' } } },
    },
    executor: async input => {
      const status = getTaskWorkflowController().getStatus()
      const review = status.status === 'completed' && status.taskId ? currentMuckingReview(status.taskId) : undefined
      if (!review) throw Error('请先进入出渣交接节点')
      await review.ready
      if (currentMuckingReview(review.taskId) !== review) throw Error('出渣交接节点已切换')
      if (input.target !== undefined && !['vehicles', 'route'].includes(input.target)) throw Error('可定位车辆或演练路线')
      if (input.event !== undefined || input.locate) currentBlastAirReview(review.taskId)?.endVisualGoal()
      if (input.event !== undefined) review.select(input.event)
      if (input.locate && review.state.value) review.locate(input.target)
      const reading = review.inspect()
      return JSON.stringify({ ok: true, taskId: review.taskId, ...reading,
        reply: input.detail === true ? reading.summary : reading.brief })
    },
  },
  {
    module: 'common',
    tool: { name: 'review_blast_air',
      description: '在排烟或最终交接中查看稳态 CFD、CO 扩散、独立热场、制冷对照和回风浓度。wind-field 的 overview 可同屏查看 CFD 样点、风向矢量和流线，并通过 windMotion 播放或暂停。交接时用 local-air-window 在风筒出口或指定里程核对同位置风速和近似温度，热场时间片由 seconds 选择。用 section 打开或恢复隧道侧剖。',
      input_schema: { type: 'object', properties: {
        mode: { type: 'string', enum: ['inspect', 'co', 'temperature', 'cooling', 'return-air', 'wind-field', 'local-air-window'] },
        seconds: { type: 'number' }, chainage: { type: 'number' },
        thermalMotion: { type: 'string', enum: ['play', 'pause', 'resume'], description: '温度场按原时刻播放、暂停或继续' },
        pollutant: { type: 'string', enum: ['co', 'no2', 'dust'] }, caseId: { type: 'string', enum: ['baseline', 'increased'] },
        chartView: { type: 'string', enum: ['time', 'profile'] },
        locate: { type: 'boolean' }, target: { type: 'string', enum: [...airCameraTargets] },
        orbit: { type: 'string', enum: ['start', 'stop', 'restore'] },
        section: { type: 'string', enum: ['open', 'tunnel-only', 'restore'], description: '联合侧剖、隐藏围岩仅保留洞壁侧剖、恢复完整洞壁。' },
        windFocus: { type: 'string', enum: [...windFocusModes] }, windMotion: { type: 'string', enum: ['play', 'pause'] },
        ductOutlet: { type: 'boolean', description: '局部风温窗口回到已配准的风筒出口' },
        visualGoal: { type: 'string', enum: [...blastAirVisualGoals], description: '交接场景 mode=inspect。supply-layout 送风布置，concentration-impact 回风算例范围，wind-coverage 稳态风场覆盖，thermal-distribution 独立近似热场，cooling-effect 制冷差异，dispatch-route 车辆路线与 CO 区段，mucking-dust 装渣二次扬尘增量（装渣起 seconds 为 0–120 整秒，可选 caseId），restore 恢复。回风和路线允许 seconds、chainage、caseId（回风可指定 pollutant，路线固定 CO），热场允许 seconds，制冷允许 seconds、chainage。' },
      }, required: ['mode'] },
    },
    executor: async (input, execution) => {
      const status = getTaskWorkflowController().getStatus()
      const review = status.status === 'completed' && status.taskId ? currentBlastAirReview(status.taskId) : undefined
      const activeReview = constructionReview.value
      const step = activeReview?.kind === 'blast-handoff' ? constructionReviews['blast-handoff'].steps[activeReview.stepIndex]?.key : undefined
      if (!review || activeReview?.taskId !== review.taskId || (step !== 'ventilation' && step !== 'handoff')) {
        throw Error('请先进入爆后复盘的排烟与监测或出渣交接节点')
      }
      if (input.visualGoal !== undefined) {
        const goal = input.visualGoal
        const returnGoal = goal === 'concentration-impact' || goal === 'dispatch-route'
        const allowedSelection = returnGoal ? ['seconds', 'chainage', 'caseId', 'pollutant']
          : goal === 'mucking-dust' ? ['seconds', 'caseId']
          : goal === 'thermal-distribution' ? ['seconds'] : goal === 'cooling-effect' ? ['seconds', 'chainage'] : []
        if (step !== 'handoff' || input.mode !== 'inspect' || !blastAirVisualGoals.includes(goal) ||
          Object.keys(input).some(key => !['mode', 'visualGoal', ...allowedSelection].includes(key) && input[key] !== undefined) ||
          goal === 'dispatch-route' && input.pollutant !== undefined && input.pollutant !== 'co') {
          throw Error('请在出渣交接中选择通风判读目标及对应数据参数')
        }
        const options = returnGoal ? review.returnOptions() : goal === 'cooling-effect' ? review.coolingOptions()
          : goal === 'thermal-distribution' ? { seconds: review.thermalSeconds, sites: [] } : undefined
        if (input.seconds !== undefined && goal !== 'mucking-dust' && !options?.seconds.includes(input.seconds) ||
          input.chainage !== undefined && !options?.sites.includes(input.chainage) ||
          input.caseId !== undefined && !['baseline', 'increased'].includes(input.caseId) ||
          input.pollutant !== undefined && !['co', 'no2', 'dust'].includes(input.pollutant)) {
          throw Error('请选择判读目标对应的已有时刻、工况、污染物和采样站')
        }
        const visual = allowedSelection.some(key => input[key] !== undefined)
          ? await review.selectVisualGoal(goal, { seconds: input.seconds, chainage: input.chainage, caseId: input.caseId, pollutant: input.pollutant })
          : review.applyVisualGoal(goal)
        if (currentBlastAirReview(review.taskId) !== review) throw Error('通风分析画面已切换')
        let reply: string
        if (visual.goal === 'restore') {
          reply = visual.restored ? '已恢复通风判读前的机位与图层。' : '当前没有待恢复的通风判读画面。'
        } else {
          const reference = `${chainageService.format(visual.range.start)}–${chainageService.format(visual.range.end)}`
          const note = visual.after.every(anchor => anchor.inView) ? '' : '部分参照点未进入可用视口。'
          if (visual.goal === 'supply-layout') {
            reply = `已聚焦 ${reference} 的送风布置，保留风机、风筒出口和掌子面参照，显示围岩与隧道侧剖。${note}`
          } else if (visual.goal === 'concentration-impact') {
            const { name, seconds, flow, caseId } = visual.reading
            const scope = visual.strategy === 'above-reference-segment' ? '超参考线采样区' : '采样全段'
            reply = `已显示 ${name} 回风算例第 ${seconds} 秒、${flow[caseId]} m³/s 的${scope} ${reference} 及对应围岩与隧道侧剖。${note}`
          } else if (visual.goal === 'wind-coverage' || visual.goal === 'thermal-distribution') {
            const { selected, count, seconds } = visual.profile
            const wind = visual.goal === 'wind-coverage'
            const band = `${chainageService.format(selected.start)}–${chainageService.format(selected.end)}`
            reply = `${wind ? '稳态 CFD' : `独立近似热场第 ${seconds} 秒`}共 ${count} 个沿程源样点。已突出${wind ? '最低' : '最高'}样点均值分组 ${band}，均值 ${selected.mean.toFixed(2)} ${wind ? 'm/s' : '°C'}，二维沿程图已联动。${note}`
          } else if (visual.goal === 'cooling-effect') {
            const { seconds, chainage, ventilationC, cooledC, deltaC } = visual.reading
            reply = `制冷对照第 ${seconds} 秒，${chainageService.format(chainage)} 为 ${ventilationC.toFixed(2)} → ${cooledC.toFixed(2)} °C，差值 ${deltaC.toFixed(2)} °C。${visual.maxDeltaC > 0 ? '已同时突出制冷站、出口与对照采样站。' : '当前时刻两工况尚无正降温差值。'}${note}`
          } else if (visual.goal === 'dispatch-route') {
            reply = `${visual.route.summary}已联动路线与 CO 沿程图，现场出渣待确认。${note}`
          } else if (visual.goal === 'mucking-dust') {
            const { seconds, phase, flow, caseId, peak, atTruck, truck } = visual.dust
            const peakNote = peak[caseId] === 0 ? '沿程尚无新增粉尘' :
              `沿程增量峰值 ${dustValue(peak[caseId])} mg/m³，位于 ${chainageService.format(peak.station)}`
            reply = `装渣起第 ${seconds} 秒（${phase}），${flow[caseId]} m³/s 下${peakNote}。运渣车在 ${chainageService.format(truck)}，邻近采样点增量 ${dustValue(atTruck[caseId])} mg/m³。演练假设前 ${loadingDemo.loadingSeconds} 秒发尘 ${loadingDemo.sourceMgPerS} mg/s，未计爆后背景。${note}`
          } else throw Error('未知的通风判读目标')
        }
        return JSON.stringify({ ok: true, taskId: review.taskId, visual, reply, summary: reply })
      }
      if (input.orbit !== undefined && !['start', 'stop', 'restore'].includes(input.orbit)) throw Error('环绕动作不可用')
      if (input.chartView !== undefined && input.mode !== 'return-air') throw Error('图表视图仅用于回风浓度对照')
      if ((input.windFocus !== undefined || input.windMotion !== undefined) && (input.mode !== 'wind-field' ||
          (input.windFocus !== undefined && !windFocusModes.includes(input.windFocus)) ||
          (input.windMotion !== undefined && !['play', 'pause'].includes(input.windMotion)))) throw Error('风场显示动作不可用')
      if (input.thermalMotion !== undefined) {
        const motion = input.thermalMotion
        if (input.mode !== 'temperature' || !['play', 'pause', 'resume'].includes(motion) ||
            input.chainage !== undefined || input.orbit !== undefined || input.section !== undefined) {
          throw Error('热场播放适用于当前三维温度场')
        }
        if (motion === 'pause') review.stopThermalPlayback()
        else {
          const current = review.air.value.temperature?.seconds
          const first = review.thermalSeconds[0]
          const resumeAt = current === review.thermalSeconds.at(-1) ? first : current
          await review.playThermal(input.seconds ?? (motion === 'resume' ? resumeAt ?? first : first))
          if (currentBlastAirReview(review.taskId) !== review) throw Error('通风分析画面已切换')
          if (input.locate !== false) review.locate('thermal-field')
        }
        const seconds = review.air.value.temperature?.seconds
        const playing = review.thermalPlaying.value
        const reply = seconds === undefined ? '当前还未打开三维温度场。'
          : playing ? `从第 ${seconds} 秒按已有时间片播放温度场。` : `温度场停在第 ${seconds} 秒。`
        return JSON.stringify({ ok: seconds !== undefined, taskId: review.taskId, thermalPlayback: { playing, seconds }, reply, summary: reply })
      }
      if (input.mode === 'local-air-window' || input.target === 'local-air-window') {
        if (step !== 'handoff' || !['local-air-window', 'inspect'].includes(input.mode)) throw Error('请先进入出渣交接')
        if (input.mode === 'local-air-window') await review.showLocalAirWindow(input.seconds, input.chainage, input.ductOutlet === true)
        if (currentBlastAirReview(review.taskId) !== review) throw Error('通风分析画面已切换')
        const local = review.localAirWindow()
        if (!local) return JSON.stringify({ ok: false, action: 'review_blast_air', reason: '当前交接还未展开局部风温窗口。' })
        const { samples, ...statistics } = local.reading
        if (input.locate) review.locate('local-air-window')
        const selected = local.selected
        const reply = input.mode === 'inspect' && selected
          ? `选中样点 ${chainageService.format(selected.chainage)}，风速 ${selected.speedMps.toFixed(2)} m/s，近似热场第 ${local.reading.seconds} 秒为 ${selected.temperatureC.toFixed(1)} °C。`
          : `${input.mode === 'local-air-window' ? `已显示 ${chainageService.format(local.reading.center)} 的风温样点。` : ''}${describeLocalAir(local.reading)}`
        return JSON.stringify({ ok: true, action: 'review_blast_air', taskId: review.taskId,
          localAir: { ...statistics, visible: local.visible, selected: local.selected }, reply, summary: reply })
      }
      if (input.target === 'tunnel-section' || input.section !== undefined) {
        if (step !== 'handoff' || input.mode !== 'inspect' || (input.section !== undefined && !['open', 'tunnel-only', 'restore'].includes(input.section))) {
          throw Error('请在出渣交接节点开启或恢复隧道侧剖')
        }
        if (input.section !== undefined) review.setTunnelSection(input.section !== 'restore', input.section !== 'tunnel-only')
        const section = review.tunnelSection.value
        if (section && input.orbit === undefined && input.locate === true) review.locate('tunnel-section')
        const orbitBefore = review.orbit.state.value
        const orbitCompleted = section && input.orbit === 'start' ? await review.orbitAround('tunnel-section', execution?.signal) : undefined
        if (input.orbit === 'stop') review.orbit.stop()
        if (input.orbit === 'restore') review.orbit.restore()
        if (currentBlastAirReview(review.taskId) !== review) throw Error('通风分析画面已切换')
        const tunnelOnly = section?.rockVisible === false
        const sectionLabel = tunnelOnly ? '隧道洞壁侧剖' : '围岩模型与隧道侧剖'
        const details = tunnelOnly ? '已隐藏围岩模型。' : `${section?.grade ? `本段设计围岩为 ${section.grade} 级。` : ''}围岩外包为示意。`
        const note = input.orbit && section ? reviewOrbitSummary(input.orbit, orbitBefore, orbitCompleted, sectionLabel) : ''
        const reply = section
          ? `${note}已显示 ${chainageService.format(section.start)}–${chainageService.format(section.end)} ${sectionLabel}。${details}`
          : input.section === 'restore' ? '已恢复完整洞壁。' : '当前显示完整洞壁。'
        return JSON.stringify({ ok: true, taskId: review.taskId, section, reply, summary: reply })
      }
      const target = input.target ?? (input.mode === 'wind-field' ? 'wind-field' : undefined)
      if (input.mode === 'wind-field') {
        if ([input.seconds, input.chainage, input.caseId, input.pollutant].some(value => value !== undefined)) throw Error('风场为已有稳态 CFD 算例，当前支持展示段全段查询')
        await review.ensureWindField()
        if (input.windFocus !== undefined || input.windMotion !== undefined) review.setWindPresentation(input.windFocus, input.windMotion)
      } else if (input.mode !== 'inspect') await review.show(input.mode, input.seconds, input.chainage, input.pollutant, input.caseId, input.chartView,
        input.orbit === undefined && (!input.locate || input.target === 'thermal-field' && input.seconds !== undefined))
      const observations = review.observations()
      currentMuckingReview(review.taskId)?.updateAir(observations)
      const state = review.state.value
      if (input.orbit === undefined && input.locate === true && !(review.fieldFocus.value === 'thermal-distribution' && input.mode === 'temperature' && input.seconds !== undefined)) review.locate(target)
      const orbitBefore = review.orbit.state.value
      const orbitCompleted = input.orbit === 'start' ? await review.orbitAround(target, execution?.signal) : undefined
      if (input.orbit === 'stop') review.orbit.stop()
      if (input.orbit === 'restore') review.orbit.restore()
      if (currentBlastAirReview(review.taskId) !== review || state !== review.state.value) throw Error('通风分析画面已切换')
      if (target === 'wind-field') {
        const wind = observations.wind
        const windView = review.windPresentation()
        const note = reviewOrbitSummary(input.orbit, orbitBefore, orbitCompleted, '稳态 CFD 风场')
        const emphasis = !wind ? '' : input.windFocus === 'streamlines'
          ? `已突出通风版块流线。按源风向样点分组，共 ${wind.streamlineCount} 条。`
          : input.windFocus === 'particles' ? `已突出动态粒子。场景有 ${wind.particleCount} 个粒子，当前${windView?.animated ? '正在按 CFD 插值轨迹播放' : '已暂停'}。`
            : input.windFocus === 'vectors' ? `已突出风向矢量。当前有 ${wind.vectorCount} 条源数据矢量。`
              : input.windFocus === 'samples' ? `已显示 ${wind.cellCount} 个 CFD 风速采样点。` : ''
        const motion = input.windMotion && input.windFocus === 'overview' && wind
          ? (windView?.streamlinePlayback === 'playing'
            ? `已播放风场。当前同屏显示 ${wind.cellCount} 个 CFD 采样点、${wind.vectorCount} 支风向矢量和 ${wind.streamlineCount} 条流线。`
            : '已暂停风场。采样点、风向矢量和流线保留在当前画面。')
          : input.windMotion && input.windFocus === 'streamlines'
            ? (windView?.streamlinePlayback === 'playing' ? '已播放风场流线。沿线标记示意风向。' : '已暂停风场流线。')
          : input.windMotion ? wind?.particleCount ? (windView?.animated ? '已继续播放动态粒子。' : '已暂停动态粒子。')
          : '当前风场未生成动态粒子。' : ''
        const location = !note && !emphasis && input.locate ? '已定位稳态 CFD 风场。' : ''
        const finding = wind ? describeSteadyWind(wind) : '当前稳态 CFD 风场尚未就绪。'
        const reply = motion || `${note}${location}${emphasis || finding}`
        return JSON.stringify({ ok: !!wind, action: 'review_blast_air', taskId: status.taskId, wind, windView, reply, summary: reply })
      }
      const concentration = (value: number) => value > 0 && value < .01 ? '小于 0.01' : value.toFixed(2)
      const highZones = state?.mode === 'return-air' && state.aboveReferenceM
        ? (state.aboveReferenceM.length ? `当前 ${state.flow[state.caseId]} m³/s 工况超参考线采样区段为 ${state.aboveReferenceM.map(zone =>
          `${chainageService.format(zone.start)}–${chainageService.format(zone.end)}`).join('、')}。`
          : `当前 ${state.flow[state.caseId]} m³/s 工况在此时刻的全段样本均未超过示例参考线。`) : ''
      const summary = state?.mode === 'return-air'
        ? `${input.chartView ? (state.chartView === 'profile' ? '已显示同一时刻的沿程浓度。' : '已显示所选测点的浓度时程。') : ''}回风示例第 ${state.seconds} 秒，${chainageService.format(state.chainage)} 的 ${state.name} 在 ${state.flow.baseline} 与 ${state.flow.increased} m³/s 下分别为 ${concentration(state.at.baseline)} 和 ${concentration(state.at.increased)} mg/m³。当前工况峰值位于 ${chainageService.format(state.peak.chainage)}。${highZones}`
        : state?.mode === 'cooling'
          ? `制冷对照示例第 ${state.seconds} 秒，在 ${chainageService.format(state.chainage)} 仅通风为 ${state.ventilationC.toFixed(2)} °C，加制冷为 ${state.cooledC.toFixed(2)} °C。`
          : state?.mode === 'temperature'
            ? `独立近似热场第 ${state.seconds} 秒，右洞出口 ${state.outletC.toFixed(2)} °C，制冷站示意位于 ${chainageService.format(state.stationChainage)}。`
            : state?.mode === 'co'
              ? `CO 模拟第 ${state.seconds / 60} 分钟，全沿程峰值 ${concentration(state.peak.ppm)} ppm，距源掌子面 ${state.peak.distanceM} m。`
              : '当前分析数据尚未就绪。'
      const targetName = input.target === 'overview' ? '交接总览' : input.target === 'supply-route' ? '送风全段'
        : input.target === 'supply-fan' ? '轴流风机与近机风筒'
        : input.target === 'jet-fan' ? '洞顶射流风机' : input.target === 'blast-cloud' ? '爆后断面'
        : input.target === 'high-zone' ? '超参考线采样区段' : input.target === 'duct' ? '风筒出口' : input.target === 'thermal-field' ? '三维温度场' : input.target === 'device' || state?.mode === 'temperature' ? '制冷站'
        : input.target === 'peak' || state?.mode === 'co' ? '浓度峰值参照' : '当前采样站'
      const orbitNote = reviewOrbitSummary(input.orbit, orbitBefore, orbitCompleted, targetName)
      const locationNote = input.orbit === undefined && input.locate === true ? `已定位${targetName}。` : ''
      return JSON.stringify({ ok: true, action: 'review_blast_air', taskId: status.taskId, state, visualGoal: review.fieldFocus.value, profileBand: review.profileReading.value, orbitSummary: orbitNote || undefined,
        ...(step === 'handoff' && input.mode === 'inspect' && (locationNote || orbitNote) ? { reply: locationNote || orbitNote } : {}),
        availableSeconds: { co: review.coSeconds, temperature: review.thermalSeconds, cooling: review.coolingOptions()?.seconds,
          'return-air': review.returnOptions()?.seconds },
        availableSites: { cooling: review.comparisonSites(), 'return-air': review.returnOptions()?.sites }, summary: `${orbitNote}${locationNote}${summary}`, engineeringAcceptance: 'not-verified' })
    },
  },
  {module:'common',tool:{name:'set_task_chart_review',description:'按当前已完成任务图表的实际支路名称和图表时间单位，选择显示序列、缩放时间区间；先读取图表状态，不能猜测支路或秒/分钟。不改源数组、三维模型或相机。',input_schema:{type:'object',properties:{owner:{type:'string'},visibleSeries:{type:'array',items:{type:'string'}},timeRange:{type:'array',items:{type:'number'},minItems:2,maxItems:2}},required:['owner']}},executor:async input=>{
    const status=getTaskWorkflowController().getStatus(),ids=status.lastCompletedStage?.assembledResourceIds??[]
    if(status.status!=='completed'||!ids.includes(input.owner))throw Error('图表不属于当前已完成任务')
    return JSON.stringify({ok:true,action:'set_task_chart_review',taskId:status.taskId,...setVentilationChartReview(input.owner,input)})
  }},
  {module:'common',tool:{name:'inspect_task_volume_review',description:'只读读取当前围岩解释任务的实际渲染采样盒、局部轴长和裁剪范围。采样盒可能含无数据区，不是地质界面、有效体素范围、实测边界或工程验收。不会改相机、体素或色标。',input_schema:{type:'object',properties:{}}},executor:async()=>{
    const status=getTaskWorkflowController().getStatus(),ids=status.lastCompletedStage?.assembledResourceIds??[]
    const id=ids.find(id=>/^rock\.(tsp-|tem-|geophysical-grade)/.test(id))
    const key=id?.replace('rock.','').replaceAll('-','_').replace('tem_resistivity','tem')
    if(status.status!=='completed'||!id||key!==getTaskVolumeKey())throw Error('当前没有对应已完成任务的围岩解释体')
    const domain=getTaskVolumeDomain();if(!domain)throw Error('当前解释体采样范围尚不可读取')
    return JSON.stringify({ok:true,action:'inspect_task_volume_review',taskId:status.taskId,resourceId:id,scope:domain.scope,dimensionsM:domain.dimensionsM,ranges:domain.ranges,corners:domain.corners.map(p=>[p.x,p.y,p.z]),engineeringAcceptance:domain.engineeringAcceptance,depthOcclusion:'not-measured'})
  }},
  {module:'common',tool:{name:'evaluate_task_flow_review',description:'只读评价当前爆破通风任务的屏幕采样、面板覆盖与近似尺度，返回固定阈值、有限候选及停止原因。不测深度遮挡，不作工程验收。',input_schema:{type:'object',properties:{}}},executor:async()=>{
    const status=getTaskWorkflowController().getStatus()
    if(status.status!=='completed')throw Error('当前任务尚未完成')
    return JSON.stringify({ok:true,action:'evaluate_task_flow_review',taskId:status.taskId,evaluation:evaluateTaskFlowReview()})
  }},
  {module:'common',tool:{name:'adjust_task_flow_review',description:'依据真实屏幕反馈执行一次受控取景调整，每个装配任务最多2次。保留当前局部或全段范围，不改变模型/数据/显隐；若条件已满足或无法解决则不修改。返回调整前后反馈与停止原因。',input_schema:{type:'object',properties:{}}},executor:async()=>{
    const status=getTaskWorkflowController().getStatus()
    if(status.status!=='completed')throw Error('当前任务尚未完成')
    return JSON.stringify({ok:true,action:'adjust_task_flow_review',taskId:status.taskId,...adjustTaskFlowReview()})
  }},
  {module:'common',tool:{name:'inspect_task_flow_review',description:'只读获取当前爆破与稳态风场复核的实际表达、局部关联样本数、最多256个CFD样本的屏幕投影入镜及面板覆盖、爆破目标近似像素直径。不会切换、装配或改数据；不测深度遮挡，不代表通风达标。',input_schema:{type:'object',properties:{}}},executor:async()=>{
    const status=getTaskWorkflowController().getStatus()
    if(status.status!=='completed')throw Error('当前任务尚未完成，不能读取最终复核反馈')
    return JSON.stringify({ok:true,action:'inspect_task_flow_review',taskId:status.taskId,feedback:inspectTaskFlowReview()})
  }},
  {module:'common',tool:{name:'set_task_flow_review',description:'切换当前已完成的爆破与稳态风场组合复核表达。focus突出爆后轮廓与附近风向、降低CFD点层干扰并暂停显示流线/粒子；context恢复原风场显示并查看全段。仅显示和相机变化，不重装、不改数据，不代表真实无遮挡或安全验收。',input_schema:{type:'object',properties:{mode:{type:'string',enum:['focus','context']}},required:['mode']}},executor:async input=>{
    const status=getTaskWorkflowController().getStatus(),ids=status.lastCompletedStage?.assembledResourceIds??[]
    if(status.status!=='completed'||!['blast.effect','ventilation.steady-cfd'].every(id=>ids.includes(id)&&resourceManager.getState(id).status==='loaded'))throw Error('当前没有已完成的爆破与稳态风场组合任务')
    return JSON.stringify({ok:true,action:'set_task_flow_review',taskId:status.taskId,...setTaskFlowReview(input.mode)})
  }},
  {module:'common',tool:{name:'inspect_current_support',description:'只读查询当前已完成任务的实际支护类型、长度、构件间距与站位、显隐和来源；不新建任务，不装配或改变模型。',input_schema:{type:'object',properties:{}}},executor:async()=>{
    const status=getTaskWorkflowController().getStatus()
    if(status.status!=='completed'||!status.lastCompletedStage)throw Error('当前没有已完成的支护任务，请先完成装配')
    return JSON.stringify({ok:true,action:'inspect_current_support',taskId:status.taskId,supports:getCurrentSupportReport(status.lastCompletedStage.assembledResourceIds)})
  }},
  supportLayerTool,
  {
    module: 'common',
    tool: { name: 'check_scene_assembly', description: '只读预检明确里程和资源组合的装配兼容性及依赖，不创建任务、不加载或释放资源。通过不代表文件可读或目标实测资料齐全。用于先检查能否同屏，不执行装配的请求。',
      input_schema: { type: 'object', properties: { targetMileage: { type: 'string' }, resourceIds: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'string', enum: [...AGENT_SCENE_RESOURCES] } } }, required: ['targetMileage', 'resourceIds'] } },
    executor: async input => {
      const mileage = resolveAssemblyMileage(input.targetMileage, input.userRequest)
      const resourceIds = agentResourceIds(input.resourceIds)
      validateSelectedPhoto(resourceIds, String(input.userRequest ?? ''))
      if (!resourceIds.length || resourceIds.length > 4) throw new Error('预检需要1–4个资源')
      const controller = getTaskWorkflowController()
      if (!controller.inspectScene) throw new Error('当前页面尚未接入装配预检')
      const preflight = controller.inspectScene({ description: '只读装配预检', targetMileage: mileage, resourceIds,
        supportLengthM: resourceIds.some(isTestSupportId) ? resolveTestSupportLength(String(input.userRequest ?? '')) : undefined,
        assemblyModes: resourceIds.map((_, index) => index ? 'retain' : 'replace'), enhancementModes: resourceIds.map(() => 'auto') })
      return JSON.stringify({ ok: true, action: 'check_scene_assembly', targetMileage: mileage, ...preflight })
    },
  },
  {
    module: 'common',
    tool: { name: 'inspect_scene_capabilities', description: '只读核查当前平台实际注册的资源能力、模块声明范围和加载状态。不装配、不查实测对应、不证明文件可读。用于回答目前支持哪些资料或模型。', input_schema: { type: 'object', properties: {} } },
    executor: async () => {
      const report = readSceneCapabilities()
      if (!report) throw new Error('当前页面尚未接入资源能力核查')
      return JSON.stringify({ ok: true, action: 'inspect_scene_capabilities', ...report })
    },
  },
  {
    module: 'common',
    tool: { name: 'set_task_volume_cut', description: '开启或关闭当前任务TSP坚硬度/完整度解释体的展示剖切。enabled=false恢复该体原始显示范围，true时preset选择structure-window显露近端支护，或geology-section保留原纵向范围并剖开横向一侧供地质参照；不改原始数据、位置或相机，不创建任务。',
      input_schema: { type: 'object', properties: { enabled: { type: 'boolean' },preset:{type:'string',enum:['structure-window','geology-section']} }, required: ['enabled'] } },
    executor: async input => {
      const status = getTaskWorkflowController().getStatus()
      const ids = status.lastCompletedStage?.assembledResourceIds ?? []
      if (status.status !== 'completed' || !ids.some(id => ['rock.tsp-hardness', 'rock.tsp-integrity'].includes(id) && resourceManager.getState(id).status === 'loaded')) throw new Error('当前任务没有可剖切的TSP坚硬度或完整度解释体')
      return JSON.stringify({ ok: true, action: 'set_task_volume_cut', taskId: status.taskId, cut: {...setTaskVolumeCut(input.enabled,input.preset),preset:input.enabled?(input.preset??'structure-window'):'full'} })
    },
  },
  {
    module: 'common',
    tool: { name: 'set_task_view', description: '调整已完成装配任务的取景。中线与地形geographic，整体overview，岩面近景face，支护support，三台阶excavation，三台阶洞内朝掌子面excavation-interior，水平钻drill，爆破断面blast，轴流风机fan。tunnel-side-section开启公共洞壁侧剖，restore-tunnel-section关闭侧剖并还原相机。不加载资源、不改变里程。',
      input_schema: { type: 'object', properties: { view: { type: 'string', enum: [...taskViews, 'tunnel-side-section', 'restore-tunnel-section'] } }, required: ['view'] } },
    executor: async input => {
      const status = getTaskWorkflowController().getStatus()
      const stage = status.lastCompletedStage
      if (status.status !== 'completed' || !stage || !stage.assembledResourceIds.length ||
          stage.assembledResourceIds.some(id => resourceManager.getState(id).status !== 'loaded')) throw new Error('请先完成当前任务场景装配')
      const viewer = viewerService.require()
      let sectionRange
      if (input.view === 'tunnel-side-section') sectionRange = showTaskTunnelSection(viewer, stage.assembledResourceIds, stage.chainageRange.start)
      else if (input.view === 'restore-tunnel-section') {
        if (!clearTaskTunnelSection(viewer, true)) throw Error('当前任务未开启隧道侧剖')
      } else {
        if (!taskViews.includes(input.view)) throw Error('不支持的任务视角')
        focusTaskCamera(viewer, stage.assembledResourceIds, stage.chainageRange.start, input.view as TaskView)
        clearTaskTunnelSection(viewer)
      }
      return JSON.stringify({ ok: true, action: 'set_task_view', taskId: status.taskId, view: input.view, resourceIds: stage.assembledResourceIds, sectionRange })
    },
  },
  {
    module: 'common',
    tool: { name: 'set_blast_layers', description: '调整当前已显示爆破模型的炮孔和爆后点云开关；不创建任务、不加载资源、不改变里程。只保留某层时同时明确另一层为false，未指定的层保持当前状态。没有活动爆破模型时失败。',
      input_schema: { type: 'object', properties: { holes: { type: 'boolean', description: '炮孔是否显示' }, pointcloud: { type: 'boolean', description: '爆后点云是否显示' } } } },
    executor: async input => {
      const action = 'set_blast_layers'
      if ((input.holes === undefined && input.pointcloud === undefined) ||
          ['holes', 'pointcloud'].some(key => input[key] !== undefined && typeof input[key] !== 'boolean')) {
        return JSON.stringify({ ok: false, action, reason: '请明确至少一个图层的显示或隐藏状态，参数必须为布尔值' })
      }
      const model = getBlastModel()
      if (!model?.ready || !model.show) return JSON.stringify({ ok: false, action, reason: '当前没有可操作的爆破模型，请先装配爆破场景或打开爆破专题页' })
      const nodes = { holes: model.getNode('holes'), pointcloud: model.getNode('pointcloud') }
      if (!nodes.holes || !nodes.pointcloud) return JSON.stringify({ ok: false, action, reason: '当前模型缺少独立炮孔或爆后点云节点，未修改图层' })
      for (const key of ['holes', 'pointcloud'] as const) if (input[key] !== undefined) setBlastLayerVisible(key, input[key])
      const status = hasTaskWorkflowController() ? getTaskWorkflowController().getStatus() : undefined
      return JSON.stringify({ ok: true, action,
        taskId: status?.lastCompletedStage?.assembledResourceIds.includes('blast.effect') ? status.taskId : undefined,
        layers: { holes: nodes.holes.show, pointcloud: nodes.pointcloud.show } })
    },
  },
  {
    module: 'common',
    tool: { name: 'retry_scene_load', description: '仅在装配返回recovery提示时，对同一失败任务重试一次临时网络加载；不修改里程、资源或组合。',
      input_schema: { type: 'object', properties: { taskId: { type: 'string' } }, required: ['taskId'] } },
    executor: async input => {
      const controller = getTaskWorkflowController()
      const before = controller.getStatus()
      const ids = before.scenePlans.flatMap(plan => plan.resources)
      if (before.taskId !== input.taskId || !canRetrySceneLoad(before) || ids.some(id => {
        const state = resourceManager.getState(id)
        return state.references > 0 || !['idle', 'failed'].includes(state.status)
      })) throw new Error('当前任务不满足受控加载重试条件')
      let status = await controller.retryFailed()
      if (status.status !== 'failed' && status.status !== 'completed') status = (await dispatchValidatedWorkflow(controller, status)).status
      const chainage = status.lastCompletedStage?.chainageRange.start
      return JSON.stringify({ action: 'retry_scene_load', ok: status.status === 'completed', ...status,
        targetMileage: chainage === undefined ? undefined : chainageService.format(chainage, 'YK'),
        assembledResourceIds: status.lastCompletedStage?.assembledResourceIds ?? [],
        ...(ids.includes('blast.design-data') ? { blastDesign: getBlastDesignSummary() } : {}),
        reason: status.notice?.message })
    },
  },
  {
    module: 'common',
    tool: { name: 'update_test_support', description: '承接当前已完成的测试支护任务，修改用户明确要求的已有支护类型或1～20米整数长度；其余长度、类型及三台阶组合从平台当前任务保留。只在用户明确要求改成/改为等变更时调用，不用于新建任意场景或修改构件几何。', input_schema: { type: 'object', properties: {}, required: [] } },
    executor: async (input, execution) => {
      const status = getTaskWorkflowController().getStatus()
      const update = resolveTestSupportUpdate(String(input.userRequest ?? ''), status)
      const current = getTestSectionSupportModels(status.lastCompletedStage?.assembledResourceIds)
      const previousLayers=getTaskSupportLayers(status.lastCompletedStage?.assembledResourceIds??[])
      const layout=getTestSectionSupportSummaries(status.lastCompletedStage?.assembledResourceIds)[0]
      if (!layout || layout.lengthM !== update.previousLengthM || !current.length || current.some(model => !model.ready)) throw new Error('当前支护模型不完整或已释放，请重新装配后再调整')
      const assemble = workflowTools.find(item => item.tool.name === 'assemble_scene_at_mileage')!
      const result = JSON.parse(await assemble.executor({ description: `测试支护调整：${update.previousType}→${update.supportType}，${update.previousLengthM}→${update.supportLengthM}米；承接${update.parentTaskId}`, targetMileage: update.targetMileage, resourceIds: update.resourceIds, userRequest: update.request,
        resourceReasons: update.resourceIds.map(resourceId=>({resourceId,reason:'承接当前测试任务，保留未修改的类型/长度及资源组合'})) }, execution))
      let displayContinuity
      if(result.ok){
        if(getTaskWorkflowController().getStatus().taskId!==result.taskId)throw Error('任务已变化，未应用旧显示状态')
        const nextLayers=getTaskSupportLayers(update.resourceIds),plan=planSupportDisplayContinuity(previousLayers,nextLayers)
        for(const change of plan.changes)for(const layer of nextLayers.filter(layer=>layer.component===change.component))setTaskSupportLayer(layer.resourceId,layer.component,change.visible)
        displayContinuity={mode:plan.mode,preservedComponents:plan.changes.map(change=>change.component),layers:getTaskSupportLayers(update.resourceIds)}
      }
      return JSON.stringify({ ...result, action: 'update_test_support', parentTaskId: update.parentTaskId,displayContinuity })
    },
  },
  {
    module: 'common',
    tool: {
      name: 'assemble_scene_at_mileage',
      description: '主界面自主装配的单一入口：给出明确目标里程和要同屏装配的现有模型。平台校验 YK 中线目标与同屏规则，必要时将示例资产沿目标中线示意重定位，再按依赖顺序装配到主 Cesium 场景；返回实际资源与失败原因。无需再调用准备、推进或修订工具。',
      input_schema: {
        type: 'object',
        properties: {
          description: { type: 'string', description: '用户要构建的场景目标' },
          resourceReasons: { type: 'array', description: '逐项说明资源服务于什么任务需求；不得编造目标工段资料', items: { type: 'object', properties: { resourceId: { type: 'string' }, reason: { type: 'string' } }, required: ['resourceId', 'reason'] } },
          targetMileage: { type: 'string', description: '明确的目标里程，优先使用工地真实中线 YK，例如 YK1+346 或 YK2+244；旧 DK 可作为兼容输入，平台统一转换为 YK' },
          resourceIds: { type: 'array', minItems: 1, maxItems: 4,
            items: { type: 'string', enum: [...AGENT_SCENE_RESOURCES] },
            description: '按入场顺序排列的同屏资源。公共隧道由平台自动加载，无需列入。稳态通风与支护组合仅在 YK3+900～YK4+100 示意配准工段；支护单断面选 support.modeler-zz-va 等。围岩解释四层互斥。' },
          tunnelId: { type: 'string', description: '当前隧洞 ID，可省略' },
        },
        required: ['description', 'targetMileage', 'resourceIds'],
      },
    },
    executor: async (input, execution) => {
      let requestedMileage: string
      try {
        requestedMileage = resolveAssemblyMileage(input.targetMileage, input.userRequest === undefined
          ? undefined : String(input.userRequest))
      } catch (error) {
        if (!(error instanceof MissingAssemblyMileage)) throw error
        return JSON.stringify({ action: 'assemble_scene_at_mileage', ok: false, clarification: 'target-mileage', reason: error.message })
      }
      const targetChainage = chainageService.toCanonicalChainage(requestedMileage)
      const targetMileage = chainageService.format(targetChainage, 'YK')
      const position = chainageService.positionWithHeadingAt(targetChainage)
      if (!position) throw new Error(`目标里程 ${targetMileage} 不在现有 YK 中线数据范围内`)
      const resourceIds = agentResourceIds(input.resourceIds)
      const resourceReasons = resourceIds.map(resourceId => ({ resourceId, reason: Array.isArray(input.resourceReasons)
        ? String(input.resourceReasons.find((item: any) => item?.resourceId === resourceId)?.reason ?? '').trim().slice(0, 300) : '' }))
      validateSelectedPhoto(resourceIds, String(input.userRequest ?? ''))
      try {
        validateTestSupportRequest(resourceIds, String(input.userRequest ?? ''))
      } catch (error) {
        if (!(error instanceof MissingTestSupportType)) throw error
        return JSON.stringify({ action: 'assemble_scene_at_mileage', ok: false, clarification: 'test-support-type', reason: error.message })
      }
      const supportLengthM = resourceIds.some(isTestSupportId) ? resolveTestSupportLength(String(input.userRequest ?? '')) : undefined
      for (const item of continuousSupportCatalog.filter(item => resourceIds.includes(item.id))) {
        if (input.userRequest === undefined || !new RegExp(`(?:^|[^0-9.])${item.length}\\s*(?:米|m\\b)`, 'i').test(String(input.userRequest))) throw new Error('连续支护必须由用户明确给出长度，不能默认选用或改成最近长度')
      }
      const timeIssue = thermalRequestIssue(String(input.userRequest ?? ''))
      if (timeIssue) throw new Error(timeIssue)
      const requestedTimes = requestedThermalTimes(String(input.userRequest ?? ''))
      const selectedSlices = thermalSnapshotCatalog.filter(snapshot => resourceIds.includes(snapshot.id))
      if (input.userRequest !== undefined && selectedSlices.length &&
          (!requestedTimes.length || selectedSlices.some(snapshot => !requestedTimes.includes(snapshot.time)))) {
        throw new Error('所选热场时间片与用户指定时间不一致，请明确时间，不能自动取最近值')
      }
      const handoff = constructionReviews['blast-handoff']
      const handoffIds = handoff.steps[0].ids
      const isHandoffEquipment = targetMileage === handoff.mileage && String(input.userRequest ?? '').startsWith(handoff.title) &&
        resourceIds.length === handoffIds.length && handoffIds.every(id => resourceIds.includes(id))
      if (resourceIds.length < 1 || (resourceIds.length > 4 && !isHandoffEquipment)) throw new Error('单次场景装配需要 1–4 个模型资源')
      const controller = getTaskWorkflowController()
      const report = execution?.onAssemblyProgress
      report?.({ phase: 'plan', objective: String(input.description ?? '').trim(), mileage: targetMileage, resources: resourceReasons })
      const prepared = await controller.prepareScene({
        description: String(input.userRequest ?? input.description ?? '').trim(), targetMileage, resourceIds,
        supportLengthM,
        enhanceAfterAssembly: true,
        assemblyModes: resourceIds.map((_, index) => index === 0 ? 'replace' : 'retain'),
        enhancementModes: resourceIds.map(() => 'auto'),
        tunnelId: input.tunnelId === undefined ? undefined : String(input.tunnelId),
      })
      if (!prepared.prepared || prepared.notice?.type === 'error') {
        return JSON.stringify({ action: 'assemble_scene_at_mileage', ok: false, targetMileage, requestedMileage,
          reason: prepared.notice?.message ?? '场景装配未通过校验', ...prepared })
      }
      const viewer = viewerService.require()
      focusTunnelSegmentAt(targetChainage, viewer)
      const focusTarget = (assembled = false) => {
        const drills = assembled && resourceIds.includes('rock.advance-drill') ? getActiveDrillModels() : []
        if (drills.length && drills.every(model => model.ready)) {
          setTunnelTranslucent(true, viewer)
          viewer.camera.viewBoundingSphere(Cesium.BoundingSphere.fromBoundingSpheres(drills.map(model => model.boundingSphere)),
            new Cesium.HeadingPitchRange(position.heading + 1.8, -0.3, 65))
          viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY)
          viewer.scene.requestRender()
          return
        }
        const face = assembled && resourceIds.some(isFacePhotoResource) ? getActiveFaceSlices().find(slice => slice.show) : undefined
        const faceCenter = face?.position?.getValue(Cesium.JulianDate.now())
        if (faceCenter) {
          viewer.camera.viewBoundingSphere(new Cesium.BoundingSphere(faceCenter, 5), new Cesium.HeadingPitchRange(position.heading + Math.PI, -0.1, 24))
          viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY)
          viewer.scene.requestRender()
          return
        }
        const blast = assembled && resourceIds.includes('blast.effect') ? getBlastModel() as Cesium.Model | undefined : undefined
        const blastOffset = blast?.ready ? blastViewOffset('persp') : undefined
        if (blast && blastOffset) {
          setTunnelTranslucent(true, viewer)
          viewer.camera.viewBoundingSphere(blast.boundingSphere, blastOffset)
          viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY)
          viewer.scene.requestRender()
          return
        }
        const support = assembled && resourceIds
          .map(id => id === ALTERNATING_SUPPORT_ID ? getActiveAlternatingSupportModel() : getActiveModelerSupportModel(id))
          .find((model): model is Cesium.Model => !!model?.ready)
        if (support) {
          viewer.camera.viewBoundingSphere(support.boundingSphere,
            new Cesium.HeadingPitchRange(position.heading + 0.4, -0.28,
              resourceIds.includes(ALTERNATING_SUPPORT_ID) ? 85 : 42))
          viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY)
          viewer.camera.moveRight(10)
          viewer.scene.requestRender()
          return
        }
        const target = Cesium.Cartesian3.fromDegrees(position.longitude, position.latitude, position.height)
        viewer.camera.lookAt(target, new Cesium.HeadingPitchRange(position.heading, -0.7, 270))
        viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY)
        // The chat occupies the right rail, so center the target in the visible 3D area.
        viewer.camera.moveRight(75)
        viewer.scene.requestRender()
      }
      if (!isTaskCameraHeld(viewer)) focusTarget()
      const outcome = await dispatchValidatedWorkflow(controller, prepared, report ? async (phase, step, status) => {
        const stepIndex = status.steps.findIndex(item => item.stepId === step.stepId)
        const resourceId = resourceIds[stepIndex]
        if (phase === 'done' && resourceId && !viewer.isDestroyed() && !isTaskCameraHeld(viewer)) {
          const visibleIds = status.lastCompletedStage?.assembledResourceIds ?? []
          const camera = viewer.camera
          const currentView = () => ({
            destination: Cesium.Cartesian3.clone(camera.positionWC),
            orientation: { direction: Cesium.Cartesian3.clone(camera.directionWC), up: Cesium.Cartesian3.clone(camera.upWC) },
          })
          const before = currentView()
          focusTaskCamera(viewer, visibleIds, targetChainage, 'overview')
          const destination = currentView()
          if (document.visibilityState === 'visible' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches &&
              Cesium.Cartesian3.distance(before.destination, destination.destination) > 0.1) {
            camera.setView(before)
            camera.flyTo({ ...destination, duration: 0.35, easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT })
          }
        }
        report({ phase, stepId: step.stepId })
        if (phase === 'done' && resourceId && document.visibilityState === 'visible' && !isTaskCameraHeld(viewer)) {
          // Leave the committed stage in view briefly before loading the next one.
          viewer.scene.requestRender()
          await new Promise<void>(resolve => setTimeout(resolve, 500))
        }
      } : undefined)
      if (outcome.ok) {
        focusTunnelSegmentAt(targetChainage, viewer)
      }
      else if (controller.getStatus().taskId === prepared.taskId) clearFocusedTunnelSegment(viewer)
      const support = outcome.ok && getTestSectionSupportSummaries(resourceIds)[0]
      return JSON.stringify({ action: 'assemble_scene_at_mileage', targetMileage, requestedMileage,
        resourceReasons,
        ...(!outcome.ok && canRetrySceneLoad(outcome.status) && resourceIds.every(id => {
          const state = resourceManager.getState(id)
          return state.references === 0 && ['idle', 'failed'].includes(state.status)
        }) ? { recovery: { kind: 'retry-scene-load', taskId: outcome.status.taskId } } : {}),
        assembledResourceIds: outcome.status.lastCompletedStage?.assembledResourceIds ?? [],
        supportLengthM: outcome.status.lastCompletedStage?.supportLengthM,
        ...(support ? { supportSection: { type:support.supportType, lengthM:support.lengthM,
          layout:support.layout, sourceSegment:support.sourceSegment??null, sourceStatus:support.sourceStatus??null,
          missingComponents:support.missingComponents??[], note:support.note } } : {}),
        ...(outcome.ok && resourceIds.includes('blast.design-data') ? { blastDesign: getBlastDesignSummary() } : {}),
        ...outcome, ...outcome.status,
        ...(outcome.ok && resourceIds.includes(ALTERNATING_SUPPORT_ID)
          ? { supportSpan: getActiveAlternatingSupportSpan() } : {}) })
    },
  },
  {
    module: 'common',
    tool: {
      name: 'prepare_platform_task',
      description: '自主调度第一步：根据任务目标选择质量检查或场景资产序列，交给平台做结构与业务规则校验。返回 taskId/currentStepId；不执行。校验成功后由你根据每次执行反馈逐步调用 advance_platform_task。',
      input_schema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['quality-check', 'scene-exploration'] },
          description: { type: 'string' },
          start: { type: 'number' }, end: { type: 'number' },
          resourceIds: { type: 'array', minItems: 1, maxItems: 8,
            items: { type: 'string', enum: [...AGENT_SCENE_RESOURCES] },
            description: '按目标顺序选择阶段资源。支护组合默认 support.modeler-zz-va；指定其他 ZZ 类型选对应 support.modeler-zz-*。' },
          enhancementModes: enhancementModesSchema,
          assemblyModes: assemblyModesSchema,
          tunnelId: { type: 'string' }, maxLoadMb: { type: 'number' },
        },
        required: ['kind', 'description'],
      },
    },
    executor: async (input) => {
      const controller = getTaskWorkflowController()
      const status = input.kind === 'quality-check'
        ? await controller.prepare(normalizeAgentTaskInput(input))
        : input.kind === 'scene-exploration'
          ? await controller.prepareScene({
            description: String(input.description ?? '').trim(),
            resourceIds: agentResourceIds(input.resourceIds),
            enhancementModes: readEnhancementModes(input),
            assemblyModes: readAssemblyModes(input),
            tunnelId: input.tunnelId === undefined ? undefined : String(input.tunnelId),
            maxLoadMb: input.maxLoadMb === undefined ? undefined : Number(input.maxLoadMb),
          })
          : (() => { throw new Error('不支持的任务类型') })()
      return JSON.stringify({ action: 'prepare_platform_task', ok: status.prepared && status.notice?.type !== 'error', ...status })
    },
  },
  {
    module: 'common',
    tool: {
      name: 'advance_platform_task',
      description: '自主调度下一步：在观察上次状态后，只执行当前已校验计划中的一个步骤。必须传回平台刚返回的 taskId 和 currentStepId；失败或任务被替换则停止，不得盲目重试。',
      input_schema: {
        type: 'object',
        properties: { taskId: { type: 'string' }, currentStepId: { type: 'string' } },
        required: ['taskId', 'currentStepId'],
      },
    },
    executor: async (input) => {
      const outcome = await advancePlatformTask(getTaskWorkflowController(), String(input.taskId ?? ''), String(input.currentStepId ?? input.stepId ?? ''))
      return JSON.stringify({ action: 'advance_platform_task', ...outcome, ...outcome.status })
    },
  },
  {
    module: 'common',
    tool: {
      name: 'revise_next_scene_assembly',
      description: '观察已完成阶段的实际装配结果后，可在执行当前待处理步骤前重新选择保留上一场景还是切换资源。平台重新校验当前及后续场景计划，不执行步骤；失败时原计划不变。只用于 scene-exploration 任务。',
      input_schema: {
        type: 'object',
        properties: {
          taskId: { type: 'string' }, currentStepId: { type: 'string' },
          mode: { type: 'string', enum: [...SCENE_ASSEMBLY_MODES] },
        },
        required: ['taskId', 'currentStepId', 'mode'],
      },
    },
    executor: async (input) => {
      const status = await getTaskWorkflowController().reviseSceneAssembly({
        taskId: String(input.taskId ?? ''),
        stepId: String(input.currentStepId ?? ''),
        mode: String(input.mode ?? ''),
      })
      return result('revise_next_scene_assembly', status)
    },
  },
  {
    module: 'common',
    tool: {
      name: 'orchestrate_platform_task',
      description: '目标驱动自主调度：选择质量检查或现有资产场景展示，生成受控计划，逐步执行并观察每步状态；失败立即停止，返回调度轨迹。仅用于用户要求完成任务的情况，查询或只要计划时不要调用。当前不包含装备调度。',
      input_schema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['quality-check', 'scene-exploration'], description: '质量检查或按阶段展示现有场景资产' },
          description: { type: 'string', description: '用户完整任务目标' },
          start: { type: 'number', description: '质量检查起点 YK 绝对米数；YK1+346 应填 1346' },
          end: { type: 'number', description: '质量检查终点 YK 绝对米数；YK1+356 应填 1356' },
          resourceIds: { type: 'array', minItems: 1, maxItems: 8,
            items: { type: 'string', enum: [...AGENT_SCENE_RESOURCES] },
            description: '场景任务按目标选择资源顺序。支护组合默认 support.modeler-zz-va；指定其他 ZZ 类型选对应 support.modeler-zz-*。' },
          enhancementModes: enhancementModesSchema,
          assemblyModes: assemblyModesSchema,
          tunnelId: { type: 'string', description: '当前隧洞 ID，可省略' },
          maxLoadMb: { type: 'number', description: '每阶段加载预算，默认 1400MB' },
        },
        required: ['kind', 'description'],
      },
    },
    executor: async (input) => {
      const description = String(input.description ?? '').trim()
      const controller = getTaskWorkflowController()
      const outcome = input.kind === 'quality-check'
        ? await orchestratePlatformTask(controller, { kind: 'quality-check', input: normalizeAgentTaskInput(input) })
        : input.kind === 'scene-exploration'
          ? await orchestratePlatformTask(controller, { kind: 'scene-exploration', input: {
            description,
            resourceIds: agentResourceIds(input.resourceIds),
            enhancementModes: readEnhancementModes(input),
            assemblyModes: readAssemblyModes(input),
            tunnelId: input.tunnelId === undefined ? undefined : String(input.tunnelId),
            maxLoadMb: input.maxLoadMb === undefined ? undefined : Number(input.maxLoadMb),
          } })
          : (() => { throw new Error('不支持的任务类型') })()
      return JSON.stringify({ action: 'orchestrate_platform_task', ...outcome, ...outcome.status })
    },
  },
  {
    module: 'common',
    tool: {
      name: 'compose_scene_workflow',
      description: '利用现有资产按 YK 里程编排场景。围岩可选设计分级、物探融合等级、TSP 坚硬度/完整度、TEM 视电阻率；物探层源锚点 YK2+244，可沿目标中线示意重定位。支护组合默认用新模块已导出的 support.modeler-zz-va。仅生成计划，不执行，不作工程结论。',
      input_schema: {
        type: 'object',
        properties: {
          description: { type: 'string', description: '用户要探索或展示的目标' },
          resourceIds: {
            type: 'array', minItems: 1, maxItems: 8,
            items: { type: 'string', enum: [...AGENT_SCENE_RESOURCES] },
            description: '按执行顺序列出阶段资源；允许重复资源以便返回场景。隧道模型由依赖自动加载',
          },
          enhancementModes: enhancementModesSchema,
          assemblyModes: assemblyModesSchema,
          tunnelId: { type: 'string', description: '当前隧洞 ID，可省略' },
          maxLoadMb: { type: 'number', description: '单阶段加载预算，默认 1400MB' },
        },
        required: ['description', 'resourceIds'],
      },
    },
    executor: async (input) => {
      const status = await getTaskWorkflowController().prepareScene({
        description: String(input.description ?? '').trim(),
        resourceIds: agentResourceIds(input.resourceIds),
        enhancementModes: readEnhancementModes(input),
        assemblyModes: readAssemblyModes(input),
        tunnelId: input.tunnelId === undefined ? undefined : String(input.tunnelId),
        maxLoadMb: input.maxLoadMb === undefined ? undefined : Number(input.maxLoadMb),
      })
      return result('compose_scene_workflow', status)
    },
  },
  {
    module: 'common',
    tool: {
      name: 'create_task',
      description: '根据自然语言任务创建并校验平台 TaskContext；第一版会同时生成确定性的初始 WorkflowPlan 和 ScenePlan，并打开任务确认面板。当前支持初期支护质量检查任务。',
      input_schema: {
        type: 'object',
        properties: {
          description: { type: 'string', description: '完整施工任务描述' },
          tunnelId: { type: 'string', description: '隧洞 ID；不确定时可省略并使用当前隧洞' },
          start: { type: 'number', description: '起点 YK 绝对米数；YK1+346 填 1346' },
          end: { type: 'number', description: '终点 YK 绝对米数；YK1+356 填 1356' },
          maxLoadMb: { type: 'number', description: '场景资源加载预算，默认 1400MB' },
        },
        required: ['description', 'start', 'end'],
      },
    },
    executor: async (input) => {
      const status = await getTaskWorkflowController().prepare(normalizeAgentTaskInput(input))
      return result('create_task', status)
    },
  },
  {
    module: 'common',
    tool: {
      name: 'create_workflow',
      description: '读取 create_task 已生成并通过校验的 WorkflowPlan 与 ScenePlan，返回步骤、依赖和资源计划；不执行步骤。',
      input_schema: { type: 'object', properties: {}, required: [] },
    },
    executor: async () => {
      const status = getTaskWorkflowController().getStatus()
      if (!status.prepared) throw new Error('请先调用 create_task 创建任务')
      return result('create_workflow', status)
    },
  },
  {
    module: 'common',
    tool: {
      name: 'execute_task_step',
      description: '执行当前任务工作流的下一步；场景资源、增强策略和业务动作按事务执行，失败时自动回滚。',
      input_schema: { type: 'object', properties: {}, required: [] },
    },
    executor: async () => {
      return result('execute_task_step', await getTaskWorkflowController().executeNext())
    },
  },
  {
    module: 'common',
    tool: {
      name: 'continue_workflow',
      description: '从当前步骤继续执行任务工作流，直至完成或首个失败步骤。',
      input_schema: { type: 'object', properties: {}, required: [] },
    },
    executor: async () => {
      return result('continue_workflow', await getTaskWorkflowController().runAll())
    },
  },
  {
    module: 'common',
    tool: {
      name: 'get_task_status',
      description: '读取当前任务的步骤状态、进度、场景资源计划和共享上下文字段，不改变场景。',
      input_schema: { type: 'object', properties: {}, required: [] },
    },
    executor: async () => result('get_task_status', getTaskWorkflowController().getStatus()),
  },
  {
    module: 'common',
    tool: {
      name: 'retry_task_step',
      description: '清理并重试当前失败步骤；仅在任务状态为失败时调用。',
      input_schema: { type: 'object', properties: {}, required: [] },
    },
    executor: async () => {
      return result('retry_task_step', await getTaskWorkflowController().retryFailed())
    },
  },
  {
    module: 'common',
    tool: {
      name: 'reset_task_scene',
      description: '复位当前任务，逆序撤销增强和业务副作用，释放任务资源并保留应用级公共场景。',
      input_schema: { type: 'object', properties: {}, required: [] },
    },
    executor: async () => {
      return result('reset_task_scene', await getTaskWorkflowController().reset())
    },
  },
]
