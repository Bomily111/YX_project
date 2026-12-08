<template>
  <!-- 右下角悬浮对话气泡 -->
  <div class="agent-root" :class="{ expanded: isOpen, docked: placement === 'right' }">

    <!-- 收起状态：悬浮按钮 -->
    <button v-if="!isOpen" class="agent-fab" @click="isOpen = true" title="打开智能助手">
      <span class="fab-icon">🤖</span>
      <span class="fab-label">AI 助手</span>
      <span v-if="unread > 0" class="fab-badge">{{ unread }}</span>
    </button>

    <!-- 展开状态：对话窗口 -->
    <transition name="agent-pop">
      <div v-if="isOpen" class="agent-window">
        <!-- Header -->
        <div class="agent-header">
          <span class="ah-icon">🤖</span>
          <span class="ah-title">施工智能助手</span>
          <span v-if="currentScene" class="ah-scene">{{ currentScene }}</span>
          <span class="ah-model">{{ providerLabel }}</span>
          <button class="ah-task" @click="taskFormOpen = !taskFormOpen" title="在对话中通过表单建任务">表单</button>
          <button class="ah-task" @click="openTaskWorkflow" title="查看任务运行记录">记录</button>
          <button class="ah-min" @click="isOpen = false" title="最小化">─</button>
          <button class="ah-clear" :disabled="loading || streaming" @click="clearHistory" title="清空对话" aria-label="清空对话">✕</button>
        </div>

        <!-- 消息列表 -->
        <div class="agent-messages" ref="msgListEl">
          <!-- 欢迎语 -->
          <div v-if="messages.length === 0" class="welcome-msg">
            <div class="wm-icon">{{ welcomeIcon }}</div>
            <div class="wm-text">{{ welcomeText }}</div>
            <section v-if="currentScene !== 'blast'" class="review-presets" aria-label="施工任务示例">
              <button v-for="task in reviewPresets" :key="task.id" type="button" class="review-preset"
                :data-testid="`review-preset-${task.id}`" :aria-label="`发送${task.title}示例`" @click="sendQuick(task.request)">
                <span class="review-preset-heading"><strong>{{ task.title }}</strong><span>{{ task.station }}</span></span>
                <span class="review-preset-description">{{ task.description }}</span>
              </button>
            </section>
            <div class="quick-cmds">
              <button v-for="cmd in quickCommands" :key="cmd" class="quick-btn" @click="sendQuick(cmd)">{{ cmd }}</button>
            </div>
          </div>

          <form v-if="taskFormOpen" class="chat-task-form" @submit.prevent="createTaskFromForm">
            <strong>表单建任务</strong>
            <label>任务类型<select v-model="taskForm.kind">
              <option value="quality-check">初期支护质量检查</option>
              <option value="scene-exploration">场景构建与展示</option>
            </select></label>
            <label>任务目标<input v-model.trim="taskForm.description" required placeholder="例如检查 YK1+346 附近支护质量" /></label>
            <label>隧洞<select v-model="taskForm.tunnelId" required>
              <option value="" disabled>选择隧洞</option>
              <option v-for="tunnel in tunnelStore.tunnels" :key="tunnel.id" :value="tunnel.id">{{ tunnel.name }}</option>
            </select></label>
            <div v-if="taskForm.kind === 'quality-check'" class="chat-task-form-row">
              <label>起点 YK 绝对米数<input v-model.number="taskForm.start" type="number" required /></label>
              <label>终点 YK 绝对米数<input v-model.number="taskForm.end" type="number" required /></label>
            </div>
            <div v-else class="chat-scene-stages">
              <label>目标里程<input v-model.trim="taskForm.targetMileage" required placeholder="例如 YK2+244" /></label>
              <span>场景资源（按添加顺序加载，最多 8 个）</span>
              <label><input v-model="taskForm.combineResources" type="checkbox" />同屏组合展示（平台校验兼容性）</label>
              <div v-for="(id, index) in taskForm.resourceIds" :key="`${index}-${id}`" class="chat-scene-stage">
                <span>{{ index + 1 }}. {{ sceneResourceLabels[id] ?? id }}</span>
                <button type="button" @click="taskForm.resourceIds.splice(index, 1)">移除</button>
              </div>
              <div class="chat-task-form-row">
                <label>追加场景资源<select v-model="taskForm.nextResourceId"><option v-for="id in sceneResourceIds" :key="id" :value="id">{{ sceneResourceLabels[id] ?? id }}</option></select></label>
                <button type="button" :disabled="taskForm.resourceIds.length >= 8" @click="taskForm.resourceIds.push(taskForm.nextResourceId)">添加阶段</button>
              </div>
              <label v-if="taskForm.resourceIds.some(isTestSupportId)">支护长度（米）<input v-model.number="taskForm.supportLengthM" type="number" min="1" max="20" step="1" required /></label>
            </div>
            <label>加载预算 MB<input v-model.number="taskForm.maxLoadMb" type="number" min="1" required /></label>
            <button type="submit" :disabled="chatTaskBusy">校验并创建计划</button>
          </form>

          <!-- 对话消息 -->
          <div
            v-for="(msg, i) in messages"
            :key="i"
            class="msg-row"
            :class="[msg.role, { 'review-result': msg.role === 'assistant' && msg.content.startsWith('**复盘结论**') }]"
          >
            <div class="msg-avatar">{{ msg.role === 'user' ? '👷' : '🤖' }}</div>
            <div class="msg-block">
              <div class="msg-bubble" v-html="renderMarkdown(msg.content)"></div>
              <div v-if="msg.role === 'assistant'" class="feedback-row">
                <button
                  class="fb-btn"
                  :class="{ active: feedbackMap[i] === 'up' }"
                  title="有用"
                  @click="toggleFeedback(i, 'up')"
                >👍</button>
                <button
                  class="fb-btn"
                  :class="{ active: feedbackMap[i] === 'down' }"
                  title="没用"
                  @click="toggleFeedback(i, 'down')"
                >👎</button>
              </div>
            </div>
          </div>

          <div v-if="loading && (planningAssembly || assemblyActivity || sceneObservation)" class="assembly-progress" aria-label="正在处理施工任务"
            :data-review-node="assemblyActivity?.reviewTitle" :data-observing-scene="sceneObservation">
            <div class="assembly-status">
              <span class="assembly-indicator" aria-hidden="true"><i></i><i></i><i></i></span>
              <span class="assembly-phase">{{ assemblyStatus.title }}</span>
              <button v-if="assemblyActivity" type="button" class="assembly-details-toggle"
                :aria-expanded="assemblyDetailsOpen" @click="assemblyDetailsOpen = !assemblyDetailsOpen">
                {{ assemblyDetailsOpen ? '收起步骤' : '查看步骤' }}
                <span class="assembly-chevron" aria-hidden="true"></span>
              </button>
            </div>
            <div class="assembly-preview" role="status">
              <div :key="assemblyStatus.label" class="assembly-current">
                <span>{{ assemblyStatus.label }}</span>
                <p v-if="assemblyStatus.reason" class="assembly-detail">{{ assemblyStatus.reason }}</p>
              </div>
            </div>
            <div v-if="assemblyActivity" v-show="assemblyDetailsOpen" class="assembly-expanded">
              <p v-if="assemblyActivity.reviewDetail" class="assembly-detail">案例流程 · {{ assemblyActivity.reviewDetail }}</p>
              <p v-else-if="assemblyActivity.mileage" class="assembly-detail">
                {{ assemblyActivity.mileage }}<template v-if="assemblyActivity.objective"> · {{ assemblyActivity.objective }}</template>
              </p>
              <ol v-if="assemblyActivity.steps.length" class="assembly-steps">
                <li v-for="step in assemblyActivity.steps" :key="step.id" :data-state="step.state" :data-resource="step.resourceId">
                  <div><strong>{{ step.label }}</strong><span>{{ assemblyStateLabels[step.state] }}</span></div>
                  <p v-if="step.reason">{{ step.reason }}</p>
                </li>
              </ol>
            </div>
          </div>

          <div v-else-if="streaming" class="msg-row assistant">
            <div class="msg-avatar">🤖</div>
            <div class="msg-bubble streaming">
              <span v-html="renderMarkdown(streamBuffer)"></span>
              <span class="cursor-blink">▌</span>
            </div>
          </div>

          <!-- 加载中 -->
          <div v-else-if="loading" class="msg-row assistant">
            <div class="msg-avatar">🤖</div>
            <div class="msg-bubble loading">
              <span class="dot-pulse"></span><span class="dot-pulse"></span><span class="dot-pulse"></span>
            </div>
          </div>
          <div v-if="!loading && chatTaskStatus?.prepared && chatTaskStatus.status !== 'completed'" class="chat-task-action">
            <span>已校验任务 {{ chatTaskStatus.taskId }} · {{ chatTaskStatus.completed }}/{{ chatTaskStatus.total }}</span>
            <button :disabled="chatTaskBusy || loading" @click="executeFormTask">{{ chatTaskBusy ? '执行中…' : '自主执行剩余步骤' }}</button>
          </div>
        </div>

        <!-- 工具执行状态提示 -->
        <transition name="tool-fade">
          <div v-if="toolStatus" class="tool-status">
            <span class="ts-spinner">⟳</span> {{ toolStatus }}
          </div>
        </transition>
        <div v-if="auditWarning" class="tool-status" role="alert">审计记录未保存：{{ auditWarning }}</div>

        <!-- 输入框 -->
        <div class="agent-input-row">
          <textarea
            ref="inputEl"
            class="agent-input"
            v-model="inputText"
            placeholder="输入指令或问题（Enter发送，Shift+Enter换行）"
            rows="1"
            @keydown.enter.exact.prevent="send"
            @input="autoResize"
          ></textarea>
          <button class="send-btn" aria-label="发送消息" :disabled="!inputText.trim() || loading || streaming || chatTaskBusy" @click="send">
            <span>{{ loading ? '◌' : '↑' }}</span>
          </button>
        </div>
      </div>
    </transition>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, nextTick, onMounted, onBeforeUnmount, watch } from 'vue'
import { AgentEngine, createAgentEngine } from './AgentEngine'
import {formatSupportInspection} from './SupportInspectionReply'
import { buildSystemPrompt } from './knowledge/prompts/system'
import { registerTools, executeTool, unregisterModule } from './ToolRegistry'
import { commonTools } from './tools/common'
import { workflowTools } from './tools/workflow.tools'
import { getAgentConfig } from './config'
import { aiEvents } from './events'
import { recordTaskEvent, summarizeAuditValue } from '@/platform/telemetry/TaskAuditClient'
import { registerSceneCapabilityProvider } from './SceneCapabilities'
import { inspectPlatformSceneCapabilities } from './PlatformSceneCapabilities'
import { continuousSupportCatalog } from '@/modules/support/continuous-layout'
import { hasTaskWorkflowController, getTaskWorkflowController } from '@/platform/tasks/TaskWorkflowBridge'
import type { AgentTaskWorkflowStatus } from '@/platform/tasks/TaskWorkflowBridge'
import { dispatchValidatedWorkflow } from './TaskOrchestrator'
import { routeWorkflowToolCall } from './AgentDispatchIntent'
import { wantsAssemblyThenVisualReview } from './AgentDispatchIntent'
import { AGENT_SCENE_RESOURCES } from '@/platform/tasks/samples/SceneExplorationWorkflow'
import { blastHandoffReviewRequest, geologyReviewRequest } from '@/platform/tasks/ConstructionReview'
import { modelerSupportCatalog } from '@/modules/support/modeler-resources'
import { testSupportCatalog, isTestSupportId } from '@/modules/support/test-section-resource'
import { SUPPORT_STATIONED_LENGTH_M } from '@/modules/support/test-section-layout'
import { transientScenarioCatalog } from '@/modules/ventilation/transient-catalog'
import { thermalSnapshotCatalog } from '@/modules/ventilation/thermal-catalog'
import { isNativeRockModel, nativeRockCatalog, WORKFACE_SURFACE_ID, WORKFACE_BACKING_ID } from '@/modules/rock/native-model-resources'
import { faceSourceDescription, facePhotoCatalog, isFacePhotoResource } from '@/modules/face-sketch/resources'
import { useTunnelStore } from '@/stores/tunnelStore'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { viewerService } from '@/platform/viewer/ViewerService'
import type { Message, ToolUseBlock, AgentContext, AssemblyProgress } from './types'

// ── Props ─────────────────────────────────────────────────
const props = defineProps<{
  context?: AgentContext
  welcomeIcon?: string
  welcomeText?: string
  placement?: 'floating' | 'right'
}>()

// ── Emits ─────────────────────────────────────────────────
const emit = defineEmits<{
  sceneOpen: [scene: string]
  taskWorkflowOpen: []
  assemblyProgress: [active: boolean]
  assemblyChange: [result: { targetMileage: string; taskId: string; taskDescription?:string; resources: Array<{ id: string; label: string }>;
    supportRange?: { start: string; end: string; sections: number; zzVa: number; zPm: number } } | null]
}>()

// ── 引擎 ──────────────────────────────────────────────────
const engine = ref<AgentEngine | null>(null)

// ── UI 状态 ───────────────────────────────────────────────
const isOpen    = ref(false)
const loading   = ref(false)
const streaming = ref(false)
const streamBuffer = ref('')
const inputText = ref('')
const toolStatus = ref('')
const planningAssembly = ref(false)
const auditWarning = ref('')
const tunnelStore = useTunnelStore()
const taskFormOpen = ref(false)
const chatTaskBusy = ref(false)
const chatTaskStatus = ref<AgentTaskWorkflowStatus>()
const taskForm = reactive<{
  kind: 'quality-check' | 'scene-exploration'; description: string; tunnelId: string;
  start: number; end: number; maxLoadMb: number; resourceIds: string[]; nextResourceId: string
  targetMileage:string;supportLengthM:number;combineResources:boolean
}>({ kind: 'quality-check', description: '', tunnelId: '', start: 1346, end: 1356,
  maxLoadMb: 1400, resourceIds: [], nextResourceId: 'rock.design-grade',targetMileage:'',supportLengthM:SUPPORT_STATIONED_LENGTH_M,combineResources:true })
const sceneResourceIds: readonly string[] = AGENT_SCENE_RESOURCES
const sceneResourceLabels: Record<string, string> = {
  'rock.design-grade': '围岩设计分级',
  'rock.reveal-interpretation': '围岩解释图层 · 示意',
  'rock.geophysical-grade': '物探融合围岩等级 · 示意重定位',
  'rock.tsp-hardness': 'TSP 岩体坚硬度 · 示意锚定',
  'rock.tsp-integrity': 'TSP 岩体完整度 · 示意锚定',
  'rock.tsp-vp': 'TSP 纵波速度 Vp · 示意锚定',
  'rock.tsp-vs': 'TSP 横波速度 Vs · 示意锚定',
  'rock.tsp-ratio': 'TSP 波速比 Vp/Vs · 示意锚定',
  'rock.tsp-anomaly': 'TSP 异常解释 · 示意锚定',
  'rock.tem-resistivity': 'TEM 视电阻率 · 示意重定位',
  'rock.tem-water': 'TEM 富水解释 · 示意重定位',
  'blast.effect': '爆破炮孔与爆后点云（45 万点）',
  'blast.design-data': '炮孔设计 · 二维图与参数参考',
  ...Object.fromEntries(nativeRockCatalog.map(item => [item.id, item.name])),
  'rock.tem-resistivity-absolute': 'TEM 原始电阻率体素',
  ...Object.fromEntries(facePhotoCatalog.map(item => [item.id, '掌子面照片 · '+item.sourceMileage])),
  'rock.three-bench': '三台阶 · 论文测试工段',
  ...Object.fromEntries(testSupportCatalog.map(asset => [asset.id, `已有${asset.type}${asset.type === 'Z-PM' ? '二衬及配筋' : '支护'} · 后方支护示意段`])),
  'rock.gpr-line1': 'GPR测线1 · 剖面参考', 'rock.gpr-line2': 'GPR测线2 · 剖面参考',
  'rock.advance-drill': '超前水平钻 · 示例模型',
  ...Object.fromEntries(transientScenarioCatalog.map(scenario => [scenario.id, `瞬态风网 · ${scenario.label}`])),
  ...Object.fromEntries(thermalSnapshotCatalog.map(snapshot => [snapshot.id, snapshot.label])),
  'support.modeler-zz-va': '新支护模块 ZZ-Va · 1 m 断面',
  'support.alternating-zz-va-z-pm': 'ZZ-Va / Z-PM · 50 m 交替装配',
  ...Object.fromEntries(modelerSupportCatalog.map(asset => [asset.id, `新支护模块 ${asset.type} · 1 m ${asset.type === 'Z-PM' ? '二衬及配筋' : '断面'}`])),
  ...Object.fromEntries(continuousSupportCatalog.map(asset => [asset.id, `ZZ-Va · ${asset.length} m 连续支护示意段`])),
  'ventilation.steady-cfd': '稳态 CFD · 点云、矢量、流线、动态粒子', 'ventilation.transient-network': '瞬态风网',
  'ventilation.axial-fan': '施工轴流风机 · 示意设备',
  'ventilation.axial-fan-duct': '出风端柔性风筒 · 4 m 示意段',
  'ventilation.ceiling-jet-fan': '洞顶吊装射流风机 · 示意设备',
  'ventilation.thermal-field': '热场时间片', 'ventilation.co-analysis': 'CO 扩散分析',
}
const sceneSourceNotes = (plans: Array<{ resources: string[] }> = [], volumeCutApplied = false): string => {
  const ids = plans.flatMap(plan => plan.resources)
  return [
    ids.some(id => id.startsWith('support.modeler-continuous-')) ? '连续支护按任务指定长度复用1米ZZ-Va模板沿中线示意布置，保留原始单元几何与材质，曲线接缝和纵向连续性仍需校核。' : '',
    volumeCutApplied && ids.some(id => id === 'rock.tsp-hardness' || id === 'rock.tsp-integrity') && ids.some(id => id.startsWith('support.'))
      ? '当前为解释体剖切展示：隐藏部分横向区域及近端区域以显露支护；原始体数据未修改，不能把裁剪边界当作地质边界。' : '',
    ids.includes('rock.advance-drill') ? '水平钻模型沿目标中线示意装配，孔位和轨迹非目标实测，不含钻进日志或涌水记录。' : '',
    ids.some(id => id.startsWith('rock.gpr-line')) ? 'GPR为现有处理剖面参考，未建立与目标YK的测量对应，不将反射异常直接作为富水或破碎带结论。' : '',
    ids.filter(isFacePhotoResource).map(id => faceSourceDescription(id)).join(' '),
    ids.some(id => id === 'rock.three-bench' || id.startsWith('rock.three-bench-')) ? '论文测试工段：三台阶使用tunnel002源断面，台阶高度与错距为示意参数，不代表现场工法设计。' : '',
    ids.some(isTestSupportId) ? '后方支护直接装配支护版块原始1米GLB，保留源构件与材质；单元布置间隔不代表构件间距。' : '',
    ids.some(id => id === 'support.modeler-z-pm' || id === 'support.test-section-z-pm') ? 'Z-PM为已有部分构件模型，仅包含二衬及N1～N7钢筋，不代表完整初期支护体系。' : '',
    ids.some(id => id.startsWith('ventilation.thermal-t')) ? '热场时间片基于稳态解与指数松弛近似，仅示意显示右洞；完整瞬态CFD待重跑，不是目标工点实测温度。' : '',
    ids.some(id => id.startsWith('ventilation.transient-')) ? '瞬态风网为现有一维网络分析工况的流量—时间曲线，不是该工况的三维CFD，也不代表目标工点实时监测。' : '',
    ids.some(id => id.startsWith('support.modeler-') && !id.startsWith('support.modeler-continuous-')) ? '新支护模块使用已导出的 1 m 断面模型，按平台 YK 中线装配；尚未按本任务参数重新生成，不代表目标里程实测支护。' : '',
    ids.includes('support.alternating-zz-va-z-pm') ? '目标里程附近 50 m 内按 50 个 1 m 位置交替装配 ZZ-Va 和 Z-PM；Z-PM 当前仅有二衬及 N1–N7 钢筋，为示意模型。' : '',
    ids.includes(WORKFACE_BACKING_ID) ? '在原掌子面背后补入示意岩体，新增展示深度 3 米。'
      : ids.includes(WORKFACE_SURFACE_ID) ? '岩面为历史纹理网格，源工点和比例未标定，本次按统一展示比例沿中线示意布置。'
      : ids.some(isNativeRockModel) ? '直接加载原始 GLB，按目标中线示意布置。' : '',
    ids.some(id => /^rock\.(tsp-|tem-|geophysical-grade)/.test(id) && !isNativeRockModel(id))
      ? '物探围岩解释层以 YK2+244 为源锚点沿目标中线示意重定位，不代表目标工点实测。' : '',
    ids.some(id => id === 'rock.tsp-hardness' || id === 'rock.tsp-integrity')
      ? 'TSP 来源报告标记为 X1DK2+937，不能作为目标工点的实测结论。' : '',
  ].filter(Boolean).join('\n')
}
const publishAssembledScene = (status: AgentTaskWorkflowStatus): void => {
  const stage = status.lastCompletedStage
  if (!status.taskId || !stage) return
  emit('assemblyChange', {
    targetMileage: chainageService.format(stage.chainageRange.start),
    taskId: status.taskId,
    taskDescription: status.taskDescription,
    resources: stage.assembledResourceIds.map(id => ({ id, label: (sceneResourceLabels[id] ?? id) + (isTestSupportId(id) ? ` · ${stage.supportLengthM ?? SUPPORT_STATIONED_LENGTH_M}米` : '') })),
  })
}
const workflowToolNames = new Set([
  'run_construction_review',
  'inspect_current_support',
  'set_support_layers',
  'update_test_support',
  'retry_scene_load',
  'assemble_scene_at_mileage', 'orchestrate_platform_task', 'prepare_platform_task', 'advance_platform_task', 'revise_next_scene_assembly',
  'create_task', 'create_workflow', 'execute_task_step', 'continue_workflow',
  'get_task_status', 'retry_task_step', 'reset_task_scene',
])
const unread     = ref(0)
let releaseCapabilities: (() => void) | undefined
const assemblyStateLabels = { pending: '待装配', running: '执行中', done: '已完成', stopped: '已停止' }
type AssemblyActivity = {
  mileage?: string
  objective?: string
  reviewTitle?: string
  reviewDetail?: string
  summary?: { title: string; text: string }
  steps: { id: string; resourceId?: string; label: string; reason?: string; state: keyof typeof assemblyStateLabels }[]
}
const assemblyActivity = ref<AssemblyActivity>()
const assemblyDetailsOpen = ref(false)
const sceneObservation = ref<string>()
const sceneObservationMs = 2800
const assemblyStatus = computed(() => {
  if (sceneObservation.value) return { title: '观察当前画面', label: sceneObservation.value }
  const activity = assemblyActivity.value
  if (planningAssembly.value || !activity) {
    return { title: '正在思考', label: '正在理解施工任务并选择资源' }
  }
  const running = activity.steps.find(step => step.state === 'running')
  const completed = activity.steps.filter(step => step.state === 'done').at(-1)
  if (running) return { title: '正在执行', label: running.label, reason: running.reason }
  if (activity.summary) return { title: activity.summary.title, label: activity.summary.text }
  if (completed) return { title: '正在执行', label: `${completed.label}已完成`, reason: completed.reason }
  return { title: '正在复核', label: activity.reviewTitle ?? '正在准备场景', reason: activity.reviewDetail }
})

async function observeScene(label: string, signal: AbortSignal) {
  const viewer = viewerService.current
  if (!viewer || viewer.isDestroyed() || document.hidden || signal.aborted) return
  sceneObservation.value = label
  try {
    await nextTick()
    if (viewer.isDestroyed() || signal.aborted) return
    await new Promise<void>(resolve => {
      let hold: ReturnType<typeof setTimeout> | undefined
      const scene = viewer.scene
      const finish = () => {
        removeRenderListener()
        clearTimeout(frameTimeout)
        clearTimeout(hold)
        signal.removeEventListener('abort', finish)
        resolve()
      }
      const startHold = () => {
        removeRenderListener()
        clearTimeout(frameTimeout)
        hold = setTimeout(finish, sceneObservationMs)
      }
      const removeRenderListener = scene.postRender.addEventListener(startHold)
      const frameTimeout = setTimeout(startHold, 350)
      signal.addEventListener('abort', finish, { once: true })
      scene.requestRender()
    })
  } finally {
    sceneObservation.value = undefined
  }
}
const messages = ref<Message[]>([])
const msgListEl  = ref<HTMLDivElement | null>(null)
const inputEl    = ref<HTMLTextAreaElement | null>(null)

// ── 计算属性 ──────────────────────────────────────────────
const providerLabel = computed(() => {
  const cfg = getAgentConfig()
  const labels: Record<string, string> = {
    deepseek: 'DeepSeek', claude: 'Claude', qwen: '通义千问', ollama: 'Ollama',
  }
  return labels[cfg.provider] || cfg.provider || '后端配置'
})

const currentScene = computed(() => props.context?.scene || '')
const placement = computed(() => props.placement ?? 'floating')

const reviewPresets = [
  { id: 'blast-handoff', title: '爆后排烟与出渣交接', station: 'YK4+000', request: blastHandoffReviewRequest,
    description: '联看爆后断面、风筒、制冷站与车辆。比较不同工况的浓度和温度，环绕重点位置，再列交接待查项。' },
  { id: 'geology-change', title: '围岩揭示与初支调整', station: 'YK2+244', request: geologyReviewRequest,
    description: '对照物探、三台阶和两版初支，保留异常段参照。联看应力变化图与三维断面，再说明调整依据和待查项。' },
]

const defaultQuickCmds = [
  '班前要交底 YK2+244 三台阶开挖与后方初支。请以本次指定的 ZZ-Va 后方 5 米示意段为基础完成装配，先保留三台阶和后方支护的整体位置关系，再切到钢拱架细部，暂避遮住钢架的外壳。最后说明画面能核对哪些布置，哪些仍需对应设计或实测。请直接执行。',
  '准备 YK1+346 的初支交底。先用已有 TSP 坚硬度解释和 ZZ-Va 支护断面建立上下文。我的重点是支护及其邻近围岩，请保留邻近地质参照，让支护轮廓容易区分，并说明当前局部范围还有哪些信息看不到。请装配并完成视觉分析。',
]

const blastQuickCmds = [
  '查看爆破设计参数',
  '切换到正视掌子面视角',
  '分析当前爆破风险',
  '显示炮孔设计图',
  '对比不同爆破方案',
]

const quickCommands = computed(() => {
  if (props.context?.scene === 'blast') return blastQuickCmds
  return defaultQuickCmds
})

const welcomeIcon = computed(() => props.welcomeIcon || '🏔')
const welcomeText = computed(() =>
  props.welcomeText || (currentScene.value === 'blast' ? '描述要观察的问题或输入指令。' : '直接描述你的施工目标，也可以发送下方的任务示例。')
)

// ── 反馈机制 ──────────────────────────────────────────────
const FEEDBACK_KEY = 'ai-agent-feedback'
const feedbackMap = ref<Record<number, 'up' | 'down'>>({})

function loadFeedback() {
  try {
    const saved = localStorage.getItem(FEEDBACK_KEY)
    if (saved) feedbackMap.value = JSON.parse(saved)
  } catch { /* ignore */ }
}

function toggleFeedback(msgIndex: number, rating: 'up' | 'down') {
  if (feedbackMap.value[msgIndex] === rating) {
    delete feedbackMap.value[msgIndex]
  } else {
    feedbackMap.value[msgIndex] = rating
  }
  feedbackMap.value = { ...feedbackMap.value }
  localStorage.setItem(FEEDBACK_KEY, JSON.stringify(feedbackMap.value))
}

// ── 初始化 ────────────────────────────────────────────────
onMounted(() => {
  releaseCapabilities = registerSceneCapabilityProvider(inspectPlatformSceneCapabilities)
  loadFeedback()
  taskForm.tunnelId = tunnelStore.currentTunnelId ?? ''

  // 注册通用工具
  registerTools('common', [...commonTools, ...workflowTools])

  // 创建引擎实例
  const sysPrompt = buildSystemPrompt(props.context)
  const instance = createAgentEngine(sysPrompt)
  engine.value = instance

  // 监听场景打开事件
  aiEvents.on('scene:open', handleSceneOpen)
  aiEvents.on('task:open', handleTaskOpen)
  aiEvents.on('task:workflow-status', handleWorkflowStatus)
})

onBeforeUnmount(() => {
  releaseCapabilities?.()
  aiEvents.off('scene:open', handleSceneOpen)
  aiEvents.off('task:open', handleTaskOpen)
  aiEvents.off('task:workflow-status', handleWorkflowStatus)
  unregisterModule('common')
  if (engine.value) engine.value.abort()
})

// 当 context 变化时更新 system prompt
watch(() => props.context, (ctx) => {
  if (engine.value) {
    engine.value.setSystemPrompt(buildSystemPrompt(ctx))
  }
}, { deep: true })

// ── 发送消息 ──────────────────────────────────────────────
const send = async () => {
  const text = inputText.value.trim()
  if (!text || loading.value || streaming.value || chatTaskBusy.value || !engine.value) return

  inputText.value = ''
  autoResize()

  // 添加用户消息到本地显示
  messages.value.push({ role: 'user', content: text })
  await scrollToBottom()

  loading.value = true
  streaming.value = false
  streamBuffer.value = ''

  let firstChunk = true
  let canonicalDispatchShown = false
  let assemblyReply = ''
  let assemblySucceeded = false
  const closeAssemblyProgress = () => {
    planningAssembly.value = false
    assemblyActivity.value = undefined
    assemblyDetailsOpen.value = false
    emit('assemblyProgress', false)
  }
  const combinedTask = wantsAssemblyThenVisualReview(text)

  try {
    await engine.value.chat(
      text,
      props.context || {},
      {
        onAssemblyPlanning: () => { planningAssembly.value = true },
        onSceneObservation: observeScene,
        onText: (delta: string) => {
          if (canonicalDispatchShown) return
          if (firstChunk) {
            streaming.value = true
            firstChunk = false
          }
          streamBuffer.value += delta
          scrollToBottom()
        },
        onToolUse: async (tool: ToolUseBlock, signal?: AbortSignal) => {
          const routed = routeWorkflowToolCall(tool.name, tool.input, text)
          const tracksAssembly = ['assemble_scene_at_mileage', 'run_construction_review', 'update_test_support'].includes(routed.name)
          planningAssembly.value = false
          toolStatus.value = tracksAssembly ? '' : routed.input.orbit === 'start'
            ? '正在慢速环绕观察 · Esc 停止' : `执行操作：${routed.name}...`
          let activity: AssemblyActivity | undefined
          const onAssemblyProgress = (progress: AssemblyProgress) => {
            if (!activity) {
              activity = reactive<AssemblyActivity>({ steps: [] })
              assemblyActivity.value = activity
              emit('assemblyProgress', true)
            }
            if (progress.phase === 'review') {
              activity.reviewTitle = progress.title
              activity.reviewDetail = progress.detail
            } else if (progress.phase === 'plan') {
              activity.mileage = progress.mileage
              if (!activity.reviewTitle) activity.objective = progress.objective
              activity.summary = { title: '正在校验', text: '核对目标里程、资源组合和依赖' }
              activity.steps = progress.resources.map(({ resourceId, reason }, index) => ({
                id: `scene-${index + 1}`, resourceId, label: sceneResourceLabels[resourceId] ?? resourceId, reason, state: 'pending',
              }))
            } else {
              activity.summary = undefined
              const step = activity.steps.find(item => item.id === progress.stepId)
              if (step) step.state = progress.phase
              else activity.steps.push({ id: progress.stepId, label: '统一取景与初始增强', state: progress.phase })
            }
            void scrollToBottom()
          }
          const startedAt = performance.now()
          const result = await executeTool(routed.name, routed.name === 'assemble_scene_at_mileage'
            ? { ...routed.input, userRequest: routed.input.userRequest ?? text } : routed.name === 'check_scene_assembly' ? { ...routed.input, userRequest: text } : routed.input,
            { signal, onAssemblyProgress: tracksAssembly ? onAssemblyProgress : undefined })
          toolStatus.value = ''
          let parsed: Record<string, any> = {}
          try { parsed = JSON.parse(result) } catch { /* 文本型模块工具 */ }
          if (activity) {
            activity.summary = parsed.ok
              ? { title: '正在整理结果', text: routed.name === 'run_construction_review' ? '复盘节点已完成' : '场景装配已完成' }
              : { title: '执行中止', text: parsed.reason || parsed.notice?.message || '场景装配未完成' }
            for (const step of activity.steps) if (step.state === 'running') step.state = 'stopped'
            emit('assemblyProgress', false)
            void scrollToBottom()
          }
          if (routed.name === 'run_construction_review') {
            if (parsed.ok && parsed.sceneChanged) emit('assemblyChange', {
              targetMileage: parsed.targetMileage, taskId: parsed.taskId, taskDescription: parsed.taskDescription,
              resources: (parsed.assembledResourceIds as string[]).map(id => ({ id, label: sceneResourceLabels[id] ?? id })),
            })
            else if (parsed.status === 'failed') emit('assemblyChange', null)
          }
          if (routed.name === 'assemble_scene_at_mileage' && parsed.ok === false && parsed.status === 'failed') emit('assemblyChange', null)
          if (workflowToolNames.has(routed.name) && typeof parsed.prepared === 'boolean') {
            chatTaskStatus.value = parsed as AgentTaskWorkflowStatus
          }
          if (routed.name === 'prepare_platform_task') {
            canonicalDispatchShown = true
            streaming.value = false
            streamBuffer.value = ''
            messages.value.push({ role: 'assistant', content: parsed.ok
              ? `任务 ${parsed.taskId} 校验通过，${parsed.total} 个阶段。当前待执行：${parsed.currentStepId}。`
              : `任务校验未通过：${parsed.notice?.message || '请检查目标与资源参数。'}` })
            await scrollToBottom()
          }
          if (routed.name === 'check_scene_assembly') {
            canonicalDispatchShown = true
            streaming.value = false
            streamBuffer.value = ''
            const checked = Array.isArray(parsed.resourceIds) ? parsed.resourceIds.map((id: string) => sceneResourceLabels[id] ?? id).join('、') : ''
            const warnings = Array.isArray(parsed.warnings) ? parsed.warnings.map((warning: string) => `\n提示：${warning}`).join('') : ''
            messages.value.push({ role: 'assistant', content: parsed.ok
              ? `${parsed.compatible ? '装配兼容性预检通过' : '装配兼容性预检未通过'}：${parsed.targetMileage}，${checked}。${parsed.reason ? `原因：${parsed.reason}。` : ''}未加载模型或创建任务；尚未核验文件可读性和目标实测资料对应。${warnings}`
              : `预检未完成：${parsed.reason || result}。` })
            await scrollToBottom()
          }
          if (routed.name === 'set_task_volume_cut') {
            canonicalDispatchShown = true
            streaming.value = false
            streamBuffer.value = ''
            messages.value.push({ role: 'assistant', content: parsed.ok
              ? `${parsed.cut.enabled ? (parsed.cut.preset==='geology-section'?'已开启纵向地质参照剖切':'已开启近端支护观察窗口') : '已恢复解释体原始显示范围'}，装配位置保持不变。显示边界不是地质边界。`
              : `剖切未调整：${parsed.reason || result}。` })
            await scrollToBottom()
          }
          if (routed.name === 'set_task_view') {
            canonicalDispatchShown = true
            streaming.value = false
            streamBuffer.value = ''
            const labels: Record<string, string> = { geographic:'中线与地形', overview: '整体布置', face: '掌子面近景', support: '支护近景', excavation: '三台阶近景', 'excavation-interior': '洞内朝掌子面', drill: '水平钻布置', blast: '爆破断面', fan: '轴流风机近景' }
            const feedback = parsed.view === 'tunnel-side-section' ? '已开启隧道侧剖，保留对侧洞壁、三台阶和后方支护。'
              : parsed.view === 'restore-tunnel-section' ? '已关闭隧道侧剖，恢复剖切前视图。'
              : `已切换到${labels[parsed.view] || parsed.view}视角，当前装配保持不变。`
            messages.value.push({ role: 'assistant', content: parsed.ok ? feedback : `视角未调整：${parsed.reason || result}。` })
            await scrollToBottom()
          }
          if (routed.name === 'toggle_layer') {
            canonicalDispatchShown = true
            streaming.value = false
            streamBuffer.value = ''
            const labels: Record<string, string> = { tunnel: '隧道模型', imagery: '影像', rock: '背景围岩', centerline: '中线' }
            messages.value.push({ role: 'assistant', content: parsed.ok
              ? `已${parsed.visible ? '显示' : '隐藏'}${labels[parsed.layer] || parsed.layer}。`
              : `图层未修改：${parsed.reason || '操作失败'}。` })
            await scrollToBottom()
          }
          if(routed.name==='inspect_current_support'){
            canonicalDispatchShown=true;streaming.value=false;streamBuffer.value=''
            const detail=parsed.ok?formatSupportInspection(parsed.supports,text):`当前支护查询失败：${parsed.reason||result}`
            messages.value.push({role:'assistant',content:detail});await scrollToBottom()
          }
          if(routed.name==='set_support_layers'){
            canonicalDispatchShown=true;streaming.value=false;streamBuffer.value=''
            messages.value.push({role:'assistant',content:parsed.ok?'已按要求调整当前支护构件显隐，左侧任务信息栏已同步。':`支护构件未修改：${parsed.reason||result}。`})
            await scrollToBottom()
          }
          if (routed.name === 'set_blast_layers') {
            canonicalDispatchShown = true
            streaming.value = false
            streamBuffer.value = ''
            messages.value.push({ role: 'assistant', content: parsed.ok
              ? `已调整当前爆破图层：炮孔${parsed.layers.holes ? '显示' : '隐藏'}，爆后点云${parsed.layers.pointcloud ? '显示' : '隐藏'}。`
              : `图层未修改：${parsed.reason || (result.startsWith('❌') ? result : '操作未完成')}。` })
            await scrollToBottom()
          }
          if (routed.name === 'assemble_scene_at_mileage' || routed.name === 'retry_scene_load' || routed.name === 'update_test_support') {
            canonicalDispatchShown = true
            streaming.value = false
            streamBuffer.value = ''
            const ids: string[] = Array.isArray(parsed.assembledResourceIds) ? parsed.assembledResourceIds : []
            const supportLength = parsed.supportLengthM ?? parsed.lastCompletedStage?.supportLengthM ?? SUPPORT_STATIONED_LENGTH_M
            const resources = ids.map(id => (sceneResourceLabels[id] ?? id) + (isTestSupportId(id) ? ` · ${supportLength}米` : '')).join('、')
            const span = parsed.supportSpan
            const design = parsed.blastDesign
            const designText = design ? `\n炮孔设计参考：${design.holeCount} 个孔，循环进尺 ${design.advanceM} m；${Object.values(design.categories as Record<string, { label: string; count: number }>).map(category => `${category.label} ${category.count}`).join('、')}。\n来源：${design.source}。${design.limitation}。` : ''
            const supportRange = span && [span.start, span.end, span.sections, span.zzVa, span.zPm].every(Number.isFinite)
              ? { start: chainageService.format(span.start), end: chainageService.format(span.end),
                sections: span.sections, zzVa: span.zzVa, zPm: span.zPm } : undefined
            if (parsed.ok) emit('assemblyChange', {
              targetMileage: String(parsed.targetMileage), taskId: String(parsed.taskId),
              taskDescription: typeof parsed.taskDescription==='string'?parsed.taskDescription:undefined,
              resources: ids.map(id => ({ id, label: (sceneResourceLabels[id] ?? id) + (isTestSupportId(id) ? ` · ${supportLength}米` : '') })),
              ...(supportRange ? { supportRange } : {}),
            })
            assemblySucceeded = !!parsed.ok
            assemblyReply = parsed.ok
              ? `已定位 ${parsed.targetMileage}，主场景装配完成：${resources || '无'}。${supportRange
                ? `实际范围 ${supportRange.start}—${supportRange.end}，共 ${supportRange.sections} 个断面（ZZ-Va ${supportRange.zzVa}、Z-PM ${supportRange.zPm}）。` : ''}${designText}${sceneSourceNotes(parsed.scenePlans, parsed.lastCompletedStage?.phase === 'constructed-then-enhanced')}`
              : `场景装配未完成：${parsed.reason || parsed.notice?.message || (result.startsWith('❌') ? result : '请核对里程与资源。')}`
            if (parsed.ok && parsed.displayContinuity) {
              assemblyReply += parsed.displayContinuity.mode === 'missing-visible-components'
                ? '新型号缺少先前可见的构件，已采用新模型的默认显隐。'
                : parsed.displayContinuity.mode === 'preserved'
                  ? `已沿用 ${parsed.displayContinuity.preservedComponents.length} 类构件的显隐设置。`
                  : '构件采用源模型的默认显隐。'
            }
          }
          if ((routed.name === 'advance_platform_task' || routed.name === 'orchestrate_platform_task') && Array.isArray(parsed.dispatchTrace)) {
            if (parsed.ok && parsed.status === 'completed') publishAssembledScene(parsed as AgentTaskWorkflowStatus)
            canonicalDispatchShown = true
            streaming.value = false
            streamBuffer.value = ''
            const trace = parsed.dispatchTrace.map((step: { module: string; stepId: string; resources: string[]; after: string; completed: number }) =>
              `${step.module}/${step.stepId} · ${step.resources.join('、') || '无场景资源'} · ${step.after} · ${step.completed}/${parsed.total}`).join('\n')
            const sourceNotes = sceneSourceNotes(parsed.scenePlans)
            messages.value.push({ role: 'assistant', content: `${parsed.ok ? parsed.status === 'completed' ? '自主调度完成' : '步骤完成，等待智能体判断下一步' : '自主调度已停止'}：${parsed.reason}${trace ? `\n${trace}` : ''}${sourceNotes ? `\n${sourceNotes}` : ''}` })
            await scrollToBottom()
          }
          const taskId = parsed.taskId || (!['create_task', 'orchestrate_platform_task', 'prepare_platform_task'].includes(routed.name) && workflowToolNames.has(routed.name) && hasTaskWorkflowController()
            ? getTaskWorkflowController().getStatus().taskId : undefined)
          try {
            await recordTaskEvent({
              taskId, source: 'agent', action: routed.name, callId: tool.id,
              status: result.startsWith('❌') || parsed.ok === false ? 'failed' : 'completed',
              durationMs: performance.now() - startedAt,
              inputSummary: summarizeAuditValue({ ...routed.input, modelTool: tool.name, intentRouted: routed.routed }) as Record<string, unknown>,
              resultSummary: {
                preflight: parsed.action === 'check_scene_assembly' ? { compatible: parsed.compatible, filesVerified: parsed.filesVerified, targetDataVerified: parsed.targetDataVerified } : undefined,
                capabilityCount: parsed.action === 'inspect_scene_capabilities' ? parsed.resources?.length : undefined,
                targetDataVerified: parsed.action === 'inspect_scene_capabilities' ? parsed.targetDataVerified : undefined,
                cut: parsed.action === 'set_task_volume_cut' ? parsed.cut : undefined,
                view: parsed.action === 'set_task_view' ? parsed.view : undefined,
                flowReview:parsed.action==='set_task_flow_review'?{mode:parsed.mode,strategy:parsed.strategy,radiusM:parsed.radiusM,localSamples:parsed.localSamples,occlusion:parsed.occlusion}:undefined,
                flowFeedback:parsed.action==='inspect_task_flow_review'?parsed.feedback:undefined,
                volumeFeedback:parsed.action==='inspect_task_volume_review'?{resourceId:parsed.resourceId,scope:parsed.scope,dimensionsM:parsed.dimensionsM,ranges:parsed.ranges,engineeringAcceptance:parsed.engineeringAcceptance}:undefined,
                chartFeedback:parsed.action==='inspect_task_chart_review'?parsed.charts:undefined,
                chartReview:parsed.action==='set_task_chart_review'?{before:parsed.before,after:parsed.after}:undefined,
                flowEvaluation:['evaluate_task_flow_review','adjust_task_flow_review'].includes(parsed.action)?parsed.evaluation:undefined,
                flowAdjustment:parsed.action==='adjust_task_flow_review'?{changed:parsed.changed,before:parsed.before,after:parsed.after,framing:parsed.framing}:undefined,
                displayContinuity: parsed.displayContinuity,
                supportReport: parsed.action==='inspect_current_support'?parsed.supports:undefined,
                layers: ['set_blast_layers','set_support_layers'].includes(parsed.action) ? parsed.layers : undefined,
                taskStatus: parsed.status,
                completed: parsed.completed,
                total: parsed.total,
                dispatchTrace: ['assemble_scene_at_mileage', 'orchestrate_platform_task', 'advance_platform_task'].includes(routed.name) && Array.isArray(parsed.dispatchTrace)
                  ? summarizeAuditValue(parsed.dispatchTrace) : undefined,
                stopReason: ['assemble_scene_at_mileage', 'orchestrate_platform_task', 'advance_platform_task'].includes(routed.name) ? parsed.reason : undefined,
                error: result.startsWith('❌') ? result.slice(0, 300) : parsed.notice?.type === 'error' ? parsed.notice.message : undefined,
              },
            })
            auditWarning.value = ''
          } catch (error) {
            auditWarning.value = error instanceof Error ? error.message : String(error)
          }
          return result
        },
        onComplete: (fullText: string) => {
          closeAssemblyProgress()
          loading.value = false
          streaming.value = false
          streamBuffer.value = ''
          if (assemblyReply) {
            const reply = combinedTask && assemblySucceeded && fullText.trim() ? fullText : assemblyReply
            messages.value.push({ role: 'assistant', content: reply.replace(/\s*\n\s*/g, ' ') })
          } else if (!canonicalDispatchShown || combinedTask) {
            messages.value.push({ role: 'assistant', content: fullText })
          } else if (chatTaskStatus.value?.prepared && chatTaskStatus.value.status !== 'completed' && chatTaskStatus.value.status !== 'failed') {
            messages.value.push({ role: 'assistant', content: `智能体本轮已停止。任务 ${chatTaskStatus.value.taskId} 目前完成 ${chatTaskStatus.value.completed}/${chatTaskStatus.value.total} 步，可继续要求它观察并推进。` })
          }
          if (!isOpen.value) unread.value++
        },
        onError: (err: Error) => {
          streaming.value = false
          loading.value = false
          messages.value.push({ role: 'assistant', content: `❌ ${err.message}` })
        },
      },
    )
  } catch (e: any) {
    if (e.name !== 'AbortError') {
      streaming.value = false
      loading.value = false
      messages.value.push({ role: 'assistant', content: '❌ 请求失败，请检查网络连接。' })
    }
  } finally {
    loading.value = false
    closeAssemblyProgress()
    streaming.value = false
    toolStatus.value = ''
    await nextTick()
    const last = msgListEl.value?.querySelector('.msg-row:last-child')
    if (last?.classList.contains('review-result')) last.scrollIntoView({ block: 'start' })
    else await scrollToBottom()
  }
}

// ── 快捷命令 ──────────────────────────────────────────────
const sendQuick = (cmd: string) => {
  inputText.value = cmd
  send()
}

const handleSceneOpen = (scene: string) => emit('sceneOpen', scene)
const handleTaskOpen = () => emit('taskWorkflowOpen')
const handleWorkflowStatus = (status:AgentTaskWorkflowStatus) => {
  chatTaskStatus.value=status.prepared?status:undefined
  if(status.status==='completed'&&status.lastCompletedStage)publishAssembledScene(status)
  else if(status.completed===0)emit('assemblyChange',null)
}
const openTaskWorkflow = () => {
  isOpen.value = true
  emit('taskWorkflowOpen')
}

const createTaskFromForm = async () => {
  if (chatTaskBusy.value || loading.value) return
  chatTaskBusy.value = true
  chatTaskStatus.value = undefined
  messages.value.push({ role: 'user', content: `表单创建${taskForm.kind === 'scene-exploration' ? '场景' : '质量检查'}任务：${taskForm.description}` })
  try {
    const controller = getTaskWorkflowController()
    const status = taskForm.kind === 'scene-exploration'
      ? await controller.prepareScene({ description: taskForm.description, tunnelId: taskForm.tunnelId,
        resourceIds: [...taskForm.resourceIds], maxLoadMb: taskForm.maxLoadMb,targetMileage:taskForm.targetMileage,enhanceAfterAssembly:true,
        assemblyModes:taskForm.resourceIds.map((_,i)=>i&&taskForm.combineResources?'retain':'replace'),
        supportLengthM:taskForm.resourceIds.some(isTestSupportId)?taskForm.supportLengthM:undefined })
      : await controller.prepare({ description: taskForm.description, tunnelId: taskForm.tunnelId,
        start: taskForm.start, end: taskForm.end, maxLoadMb: taskForm.maxLoadMb })
    if (!status.prepared || status.notice?.type === 'error') {
      messages.value.push({ role: 'assistant', content: `任务校验未通过：${status.notice?.message || '请检查任务字段与平台规则。'}` })
      return
    }
    chatTaskStatus.value = status
    if (taskForm.kind === 'scene-exploration') emit('assemblyChange', null)
    taskFormOpen.value = false
    messages.value.push({ role: 'assistant', content: `结构与业务规则校验通过。任务 ${status.taskId} 已生成 ${status.total} 步：${status.steps.map(step => `${step.name}（${step.module}）`).join(' → ')}。可在对话中自主执行。` })
  } catch (error) {
    messages.value.push({ role: 'assistant', content: `任务创建失败：${error instanceof Error ? error.message : String(error)}` })
  } finally {
    chatTaskBusy.value = false
    await scrollToBottom()
  }
}

const executeFormTask = async () => {
  if (chatTaskBusy.value || loading.value || !chatTaskStatus.value) return
  chatTaskBusy.value = true
  try {
    const controller = getTaskWorkflowController()
    const current = controller.getStatus()
    if (current.taskId !== chatTaskStatus.value.taskId) throw new Error('当前任务已被替换，请重新创建或选择任务')
    const outcome = await dispatchValidatedWorkflow(controller, current)
    chatTaskStatus.value = outcome.status
    if (outcome.ok) publishAssembledScene(outcome.status)
    const trace = outcome.dispatchTrace.map(step => `${step.module}/${step.stepId} · ${step.resources.join('、') || '无场景资源'} · ${step.before} → ${step.after} · ${step.completed}/${outcome.status.total}`).join('\n')
    const sourceNotes = sceneSourceNotes(outcome.status.scenePlans)
    messages.value.push({ role: 'assistant', content: `${outcome.ok ? '自主调度完成' : '自主调度已停止'}：${outcome.reason}${trace ? `\n${trace}` : ''}${sourceNotes ? `\n${sourceNotes}` : ''}` })
  } catch (error) {
    messages.value.push({ role: 'assistant', content: `自主调度未启动：${error instanceof Error ? error.message : String(error)}` })
  } finally {
    chatTaskBusy.value = false
    await scrollToBottom()
  }
}

const clearHistory = () => {
  messages.value = []
  unread.value = 0
  auditWarning.value = ''
  if (engine.value) engine.value.clearHistory()
}

// ── 工具函数 ──────────────────────────────────────────────
const scrollToBottom = async () => {
  await nextTick()
  if (msgListEl.value) {
    msgListEl.value.scrollTop = msgListEl.value.scrollHeight
  }
}

const autoResize = () => {
  if (!inputEl.value) return
  inputEl.value.style.height = 'auto'
  inputEl.value.style.height = Math.min(inputEl.value.scrollHeight, 96) + 'px'
}

const renderMarkdown = (text: string): string => {
  return text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/\n/g, '<br>')
    .replace(/^- (.+)/gm, '• $1')
}
</script>

<style scoped lang="scss">
.agent-root {
  position: fixed;
  left: 20px;
  bottom: 20px;
  z-index: 60;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  pointer-events: none;
}
.agent-root.docked { left: auto; right: 18px; }
.agent-root.docked.expanded {
  top: 60px; right: 0; bottom: 0; width: min(380px, 100vw);
  align-items: stretch;
}
.agent-root.docked .agent-window {
  width: 100%; height: 100%; max-height: none;
  border-radius: 0; border-top: 0; border-bottom: 0;
}

// ── FAB 按钮 ──────────────────────────────────────────────
.agent-fab {
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 16px;
  background: linear-gradient(135deg, rgba(0, 60, 130, 0.9), rgba(0, 30, 80, 0.85));
  border: 1px solid rgba(0, 200, 255, 0.45);
  border-radius: 24px;
  color: #fff;
  font-size: 14px;
  font-family: "Microsoft YaHei", sans-serif;
  cursor: pointer;
  box-shadow: 0 4px 20px rgba(0, 100, 200, 0.4), 0 0 12px rgba(0, 200, 255, 0.2);
  transition: all 0.25s;
  position: relative;

  &:hover {
    background: linear-gradient(135deg, rgba(0, 80, 170, 0.95), rgba(0, 50, 120, 0.9));
    box-shadow: 0 4px 28px rgba(0, 150, 255, 0.5), 0 0 18px rgba(0, 200, 255, 0.35);
    transform: translateY(-2px);
  }
}

.fab-icon { font-size: 20px; }
.fab-label { font-weight: bold; letter-spacing: 1px; color: rgba(200, 240, 255, 0.95); }
.fab-badge {
  position: absolute;
  top: -4px; right: -4px;
  width: 18px; height: 18px;
  background: #ff4444;
  border-radius: 50%;
  font-size: 10px; font-weight: bold;
  display: flex; align-items: center; justify-content: center;
  border: 2px solid rgba(0, 10, 28, 0.9);
}

// ── 对话窗口 ──────────────────────────────────────────────
.agent-window {
  pointer-events: auto;
  width: 380px;
  max-height: 600px;
  display: flex;
  flex-direction: column;
  background: rgba(0, 8, 22, 0.94);
  border: 1px solid rgba(0, 150, 255, 0.3);
  border-radius: 8px;
  backdrop-filter: blur(20px);
  box-shadow: 0 8px 40px rgba(0, 0, 0, 0.6), 0 0 20px rgba(0, 100, 200, 0.2);
  overflow: hidden;
}

// ── Header ────────────────────────────────────────────────
.agent-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 12px;
  background: rgba(0, 30, 70, 0.8);
  border-bottom: 1px solid rgba(0, 150, 255, 0.2);
  flex-shrink: 0;
}
.ah-icon { font-size: 16px; }
.ah-title { font-size: 13px; font-weight: bold; color: rgba(200, 240, 255, 0.95); letter-spacing: 1px; }
.ah-scene {
  font-size: 10px;
  background: rgba(0, 150, 255, 0.2);
  color: rgba(0, 200, 255, 0.8);
  padding: 1px 6px; border-radius: 8px;
  flex: 1;
}
.ah-model { font-size: 10px; color: rgba(0, 200, 255, 0.5); font-family: 'Consolas', monospace; }
.ah-task, .ah-min, .ah-clear {
  width: 22px; height: 22px; background: transparent;
  border: 1px solid rgba(180, 220, 255, 0.2); color: rgba(180, 220, 255, 0.5);
  font-size: 12px; cursor: pointer; border-radius: 3px;
  display: flex; align-items: center; justify-content: center;
  transition: all 0.15s;
  &:hover { background: rgba(255, 255, 255, 0.08); color: rgba(200, 240, 255, 0.9); }
}
.ah-task { width: auto; padding: 0 7px; color: rgba(94, 229, 177, .82); border-color: rgba(94, 229, 177, .28); }

// ── 消息列表 ──────────────────────────────────────────────
.agent-messages {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  scrollbar-width: thin;
  scrollbar-color: rgba(0, 150, 255, 0.3) transparent;
}

.chat-task-form, .chat-task-action {
  display: flex; flex-direction: column; gap: 8px; padding: 10px;
  border: 1px solid rgba(80, 210, 255, .28); border-radius: 6px;
  background: rgba(0, 35, 70, .72); color: #c7e6f5; font-size: 11px;
}
.chat-task-form strong { font-size: 12px; color: #e2f8ff; }
.chat-task-form label { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.chat-task-form-row { display: flex; gap: 8px; }
.chat-task-form-row label { flex: 1; }
.chat-task-form-row select { flex: 1; }
.chat-scene-stages { display: flex; flex-direction: column; gap: 5px; }
.chat-scene-stage { display: flex; justify-content: space-between; align-items: center; gap: 5px; }
.chat-scene-stage span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chat-task-form input, .chat-task-form select {
  width: 100%; box-sizing: border-box; border: 1px solid rgba(95, 180, 215, .4); border-radius: 4px;
  padding: 6px; background: #061d35; color: #e2f8ff; font: inherit;
}
.chat-task-form button, .chat-task-action button {
  align-self: flex-start; border: 1px solid rgba(94, 229, 177, .5); border-radius: 4px;
  padding: 5px 9px; background: rgba(18, 96, 83, .5); color: #d7ffec; cursor: pointer;
}
.chat-task-form button:disabled, .chat-task-action button:disabled { opacity: .5; cursor: default; }

.welcome-msg {
  display: flex; flex-direction: column; align-items: center;
  gap: 10px; padding: 16px 8px; text-align: center;
}
.wm-icon { font-size: 28px; }
.wm-text { font-size: 12px; color: rgba(180, 220, 255, 0.65); line-height: 1.6; }

.review-presets { display: grid; gap: 8px; width: 100%; }
.review-preset {
  display: grid; gap: 5px; padding: 10px 12px; text-align: left;
  border: 1px solid rgba(113, 190, 235, .38); border-radius: 8px;
  background: rgba(16, 60, 84, .70); color: #edf8ff; font: inherit; cursor: pointer;
  &:hover, &:focus-visible { border-color: #8bdcf7; background: rgba(21, 80, 111, .80); }
}
.review-preset-heading {
  display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 10px;
  strong { font-size: 13px; }
  span { color: #9de5f6; font-size: 11px; font-variant-numeric: tabular-nums; }
}
.review-preset-description { color: #c6e0ef; font-size: 11px; line-height: 1.6; }

.quick-cmds { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; }
.quick-btn {
  padding: 4px 10px; background: rgba(0, 40, 90, 0.6);
  border: 1px solid rgba(0, 150, 255, 0.3); color: rgba(180, 220, 255, 0.75);
  font-size: 11px; cursor: pointer; border-radius: 12px; font-family: inherit;
  transition: all 0.15s;
  &:hover { background: rgba(0, 80, 180, 0.6); border-color: #00aaff; color: #00eaff; }
}

.msg-row { display: flex; gap: 8px; align-items: flex-start; }
.msg-row.user { flex-direction: row-reverse; }
.msg-avatar { font-size: 18px; flex-shrink: 0; padding-top: 2px; }

.msg-block { max-width: 82%; display: flex; flex-direction: column; }
.review-result .msg-block { max-width: calc(100% - 29px); }
.review-result .msg-bubble { max-width: 100%; }

.feedback-row {
  display: flex; gap: 4px; padding-top: 4px; padding-left: 2px;
}

.fb-btn {
  background: transparent; border: none; font-size: 13px; cursor: pointer;
  padding: 2px 4px; border-radius: 4px; opacity: 0.4; transition: all 0.15s;
  line-height: 1;
  &:hover { opacity: 0.8; background: rgba(255,255,255,0.06); }
  &.active { opacity: 1; }
}

.msg-bubble {
  max-width: 82%;
  padding: 8px 12px;
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.65;
  word-break: break-word;

  :deep(b) { color: #00eaff; }
  :deep(code) { background: rgba(0, 40, 80, 0.6); color: #44ff88; padding: 1px 4px; border-radius: 3px; font-family: 'Consolas', monospace; font-size: 11px; }

  .user & {
    background: rgba(0, 60, 140, 0.7);
    border: 1px solid rgba(0, 150, 255, 0.3);
    color: rgba(200, 240, 255, 0.92);
    border-radius: 8px 2px 8px 8px;
  }
  .assistant & {
    background: rgba(0, 20, 50, 0.65);
    border: 1px solid rgba(0, 100, 200, 0.2);
    color: rgba(200, 240, 255, 0.85);
    border-radius: 2px 8px 8px 8px;
  }
  &.streaming { border-color: rgba(0, 200, 255, 0.35); }
  &.loading { display: flex; gap: 4px; align-items: center; padding: 10px 14px; }
}

.cursor-blink { animation: blink 0.8s step-end infinite; color: #00eaff; }
.assembly-progress {
  margin: 4px 0 10px 31px;
  color: #b2c9df;
  font-size: 12px;
  line-height: 1.55;
  .assembly-status { display: flex; align-items: center; gap: 8px; min-height: 24px; color: #d2e7fb; }
  .assembly-phase { font-weight: 600; }
  .assembly-detail { margin: 2px 0 0; color: #a4b9cd; }
}
.assembly-indicator {
  display: inline-flex;
  gap: 3px;
  color: #8fcce8;
  i {
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: currentColor;
    animation: dot-bounce 1.25s ease-in-out infinite;
    &:nth-child(2) { animation-delay: .15s; }
    &:nth-child(3) { animation-delay: .3s; }
  }
}
.assembly-preview {
  margin: 3px 0 0 1px;
  padding: 1px 0 1px 10px;
  border-left: 2px solid rgba(143, 204, 232, .34);
}
.assembly-current {
  color: #d2e7fb;
  animation: assembly-status-in .17s ease-out;
}
.assembly-details-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  padding: 3px 5px;
  border: 0;
  background: transparent;
  color: #a4b9cd;
  font: inherit;
  cursor: pointer;
  &:hover, &:focus-visible { color: #e3f4ff; }
  &[aria-expanded="true"] .assembly-chevron { transform: rotate(225deg); }
}
.assembly-chevron {
  width: 5px;
  height: 5px;
  border-right: 1px solid currentColor;
  border-bottom: 1px solid currentColor;
  transform: rotate(45deg);
}
.assembly-expanded { margin: 9px 0 0 1px; }
@keyframes assembly-status-in {
  from { opacity: .45; transform: translateY(3px); }
  to { opacity: 1; transform: translateY(0); }
}
@media (prefers-reduced-motion: reduce) {
  .assembly-indicator i, .assembly-current { animation: none; }
}
.assembly-steps {
  margin: 8px 0 0;
  padding: 0 0 0 13px;
  list-style: none;
  border-left: 1px solid rgba(125, 176, 220, .34);
  li {
    position: relative;
    margin: 0 0 8px;
    &::before {
      position: absolute;
      left: -17px;
      top: 7px;
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #839bb3;
      content: '';
    }
    &[data-state="running"]::before { background: #65d7ff; box-shadow: 0 0 7px #65d7ff; }
    &[data-state="done"]::before { background: #79d8ae; }
    &[data-state="stopped"]::before { background: #ffae91; }
    > div { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; }
    span { color: #a8c8e5; font-size: 11px; }
    p { margin: 2px 0 0; color: #b2c9df; }
  }
}
@keyframes blink { 0%, 100% { opacity: 1; } 50% { opacity: 0; } }

.dot-pulse {
  width: 6px; height: 6px; border-radius: 50%; background: rgba(0, 200, 255, 0.6);
  animation: dot-bounce 1.2s ease-in-out infinite;
  &:nth-child(2) { animation-delay: 0.2s; }
  &:nth-child(3) { animation-delay: 0.4s; }
}
@keyframes dot-bounce { 0%, 80%, 100% { transform: scale(0.6); opacity: 0.4; } 40% { transform: scale(1.1); opacity: 1; } }

// ── 工具状态 ──────────────────────────────────────────────
.tool-status {
  padding: 5px 12px;
  background: rgba(0, 40, 80, 0.6);
  border-top: 1px solid rgba(0, 150, 255, 0.15);
  font-size: 11px; color: rgba(0, 200, 255, 0.7);
  display: flex; align-items: center; gap: 6px;
  flex-shrink: 0;
}
.ts-spinner { animation: spin 1s linear infinite; display: inline-block; }
@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }

// ── 输入区 ────────────────────────────────────────────────
.agent-input-row {
  display: flex; gap: 6px; padding: 10px;
  border-top: 1px solid rgba(0, 150, 255, 0.15);
  background: rgba(0, 10, 28, 0.7); flex-shrink: 0; align-items: flex-end;
}

.agent-input {
  flex: 1;
  background: rgba(0, 20, 50, 0.6);
  border: 1px solid rgba(0, 150, 255, 0.25);
  border-radius: 6px;
  color: rgba(200, 240, 255, 0.9);
  font-size: 12px; font-family: "Microsoft YaHei", sans-serif;
  padding: 7px 10px; resize: none; outline: none;
  line-height: 1.5; min-height: 34px; max-height: 96px;
  transition: border-color 0.2s;
  &:focus { border-color: rgba(0, 200, 255, 0.5); box-shadow: 0 0 8px rgba(0, 150, 255, 0.15); }
  &::placeholder { color: rgba(180, 220, 255, 0.3); }
}

.send-btn {
  width: 36px; height: 36px;
  background: linear-gradient(135deg, rgba(0, 80, 180, 0.8), rgba(0, 50, 130, 0.7));
  border: 1px solid rgba(0, 200, 255, 0.4);
  border-radius: 6px; color: #00eaff; font-size: 16px;
  cursor: pointer; display: flex; align-items: center; justify-content: center;
  transition: all 0.15s; flex-shrink: 0;
  &:hover:not(:disabled) { background: rgba(0, 100, 220, 0.8); box-shadow: 0 0 10px rgba(0, 150, 255, 0.3); }
  &:disabled { opacity: 0.4; cursor: default; }
}

// ── 过渡动画 ──────────────────────────────────────────────
.agent-pop-enter-active  { transition: opacity 0.25s ease, transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1); }
.agent-pop-enter-from    { opacity: 0; transform: scale(0.85) translateY(20px); }
.agent-pop-leave-active  { transition: opacity 0.2s ease, transform 0.2s ease; }
.agent-pop-leave-to      { opacity: 0; transform: scale(0.9) translateY(10px); }
.tool-fade-enter-active, .tool-fade-leave-active { transition: opacity 0.2s; }
.tool-fade-enter-from, .tool-fade-leave-to { opacity: 0; }
</style>
