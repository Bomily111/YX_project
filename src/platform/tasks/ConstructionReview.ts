import type { AirObservations } from './BlastAirReview'
import type { GeologyReviewView } from './GeologyTransect'
import { readonly, shallowRef } from 'vue'
import type { ReviewWorkfaceView, TaskView } from './TaskCameraView'
import { WORKFACE_SURFACE_ID } from '@/modules/rock/native-model-resources'
import { chainageService } from '@/platform/coordinates/ChainageService'

const blastReview = ['rock.design-grade', 'blast.effect', 'ventilation.ceiling-jet-fan', 'ventilation.co-analysis',
  'ventilation.axial-fan', 'ventilation.axial-fan-duct'] as const
const geologyReview = (support: string) => ['rock.three-bench', support, 'blast.design-data', 'rock.reveal-interpretation']
const scanResources = (support: string) => ['rock.design-grade', 'blast.effect', 'blast.design-data', support]
export const scanSpaceRequest = '分析 YK2+244 爆后开挖成型与初期支护施工空间。把扫描岩壁和钢拱架放在一起，找出径向差最小的部位，剖开给我看。'

export const geologyReviewRequest = '在 YK2+244 做地质揭示后的开挖与支护变更复核。对照掌子面、三台阶、爆后断面和两版初支。在同一观察窗口比较围岩等级、TSP 完整度、坚硬度和 TEM 视电阻率，定位 TSP 异常段并保留参照。看应力变化图和拱顶沉降，慢速环绕查看拱脚和分部初支，说清调整依据与待查资料。'
export const blastHandoffReviewRequest = '分析 YK4+000 爆后排烟降温与出渣全过程的环境变化。对照气体、粉尘和制冷效果，演示装渣二次扬尘与车辆外运，指出沿途受影响的位置。'

export const constructionReviews = {
  'excavation-space': {
    title: '爆后开挖成型与初期支护施工空间分析',
    mileage: 'YK2+244',
    source: '爆后扫描与支护模板',
    sourceUrl: '/data/blast/blast-design.json',
    limit: '异源模型在当前装配下的径向差，不能用于现场验收。',
    steps: [
      { key: 'scan-ivb', label: '岩壁与 ZZ-IVb 钢架', detail: '沿原始钢架位置提取可比岩壁，保留缺测范围。', ids: scanResources('support.test-section-zz-ivb'), view: 'blast' },
      { key: 'scan-va', label: '岩壁与 ZZ-Va 钢架', detail: '固定扫描和设计轮廓，按 ZZ-Va 原始榀位重新取样。', ids: scanResources('support.test-section'), view: 'blast' },
    ],
  },
  'geology-change': {
    title: '这轮挖完后，开挖和支护怎么调整？',
    mileage: 'YK2+244',
    source: '杉阳隧道案例',
    sourceUrl: 'https://www.tunnelling.cn/PLibrary/PLibraryTechnicalDetail.aspx?Tech=7058',
    limit: '岩面、点云、开挖及初支为示意参照。实际影响范围与方案版本以本循环现场记录及正式变更为据。',
    steps: [
      { key: 'workface', label: '观察掌子面岩面', detail: '先看挖到头的岩面和两侧岩壁。当前岩面是历史模型，实际露出了什么要对照这轮的现场照片和地质记录。', ids: [WORKFACE_SURFACE_ID], view: 'face' },
      { key: 'reveal', label: '揭示与影响范围', detail: '把前方岩体的预报范围和三台阶放在一起，看看变化线索离作业面有多远。实际影响到哪一段，要由现场记录确认。', ids: geologyReview('support.test-section-zz-ivb'), view: 'overview' },
      { key: 'opening-profile', label: '看爆后断面和开挖图', detail: '用 YK1+346 的三维点云示例看挖完后的轮廓，用二维图找本轮要核对的进尺和断面字段。YK2+244 的断面与开挖记录待补。', ids: ['blast.effect', 'blast.design-data'], view: 'blast' },
      { key: 'baseline', label: '复核原支护版本', detail: '先看原来准备采用的 ZZ-IVb。保留三台阶作为位置参照，记下钢架和锚杆在模型里的布置。', ids: geologyReview('support.test-section-zz-ivb'), view: 'support' },
      { key: 'candidate', label: '复核拟变更版本', detail: '在同一段换成拟采用的 ZZ-Va，对照钢架和锚杆。交接时补查本轮开挖记录、掌子面照片和编录、两版支护图，以及变更单和审批状态。', ids: geologyReview('support.test-section'), view: 'support' },
      { key: 'response', label: '查看分步响应', detail: '在有计算结果的代表断面比较两施工步的竖向应力和拱顶沉降。查看后方初支与近掌子面的拱部、侧墙跟进。', ids: ['rock.three-bench', 'support.test-section-zz-ivb'], view: 'overview' },
    ],
  },
  'blast-handoff': {
    title: '爆后排烟降温与出渣全过程环境分析',
    mileage: 'YK4+000',
    source: '四川凉山隧道现场研究',
    sourceUrl: 'https://www.tunnelling.cn/PLibrary/PLibraryTechnicalDetail.aspx?Tech=8095',
    limit: '点云、风机和 CO 曲线为独立来源的示意参照。',
    steps: [
      { key: 'blast', label: '爆后断面', detail: '定位爆后点云，以工段设计围岩分级作空间参照。起爆时刻及本循环断面编号待施工记录确认。', ids: blastReview, view: 'blast' },
      { key: 'ventilation', label: '排烟与监测', detail: '定位风机，按模拟时刻观察 CO 沿程浓度。可切换独立的近似热场和制冷站示意。现场启风时间、实测点位和时钟配准待补。', ids: blastReview, view: 'fan' },
      { key: 'handoff', label: '出渣交接', detail: '回看断面与排烟布置，交接前待关联同循环通风记录、现场检测和班组签认。出渣安排和交接状态均待确认。', ids: blastReview, view: 'overview' },
    ],
  },
} as const satisfies Record<string, {
  title: string; mileage: string; source: string; sourceUrl: string; limit: string
  steps: readonly { key: string; label: string; detail: string; ids: readonly string[]; view: TaskView }[]
}>

export type ConstructionReviewKind = keyof typeof constructionReviews
export type ReviewReferenceRole = 'workface' | 'excavation' | 'support-span' | 'blast-cloud' | 'jet-fan'
export type ConstructionReviewReference = {
  role: ReviewReferenceRole
  label: string
  start: number
  end?: number
}
type ConstructionReviewNode = { kind: ConstructionReviewKind; stepIndex: number; taskId: string }
export type ReviewSupportDisplay = 'outline' | 'assembled'
export const reviewSupportComponents = [
  { key: 'steel_arch', label: '钢架' },
  { key: 'system_anchor', label: '系统锚杆' },
  { key: 'lock_foot_anchor', label: '锁脚锚杆' },
] as const
export type ReviewSupportComponent = typeof reviewSupportComponents[number]['key']
export type ReviewSupportVersion = 'baseline' | 'candidate'
export type ReviewSupportEvidence = Partial<Record<ReviewSupportVersion, readonly string[]>>
export type ConstructionReviewSelection = ConstructionReviewNode & {
  airObservations?: AirObservations
  geologyView?: GeologyReviewView
  references: readonly ConstructionReviewReference[]
  assemblyOnly?: boolean
  restoreAssemblyView?: () => void
  sceneAnnotations?: boolean
  fixedLabelLayout?: boolean
  referenceLinks?: boolean
  simulation?: { range: readonly [number, number]; unit: string }
  supportDisplay?: ReviewSupportDisplay
  supportEvidence?: ReviewSupportEvidence
  supportComponent?: ReviewSupportComponent
  supportDetailView?: boolean
  restoreSupportOverview?: () => void
  keepComparisonCamera?: boolean
  workfaceView?: ReviewWorkfaceView
}

export function reviewStationGap(references: readonly ConstructionReviewReference[]) {
  const cloud = references.find(reference => reference.role === 'blast-cloud')
  const fan = references.find(reference => reference.role === 'jet-fan')
  return cloud && fan ? Math.abs(cloud.start - fan.start) : undefined
}

export function geologySupportRelation(selection: ConstructionReviewSelection | undefined) {
  const anomaly = selection?.geologyView?.anomaly
  const support = selection?.references.find(reference => reference.role === 'support-span')
  if (!anomaly || support?.end === undefined) return
  const anomalySpan = `${chainageService.format(anomaly.start)}–${chainageService.format(anomaly.end)}`
  const ahead = anomaly.start - support.end
  const behind = support.start - anomaly.end
  const relation = ahead > 0 ? `距初支展示段末端向前 ${+ahead.toFixed(2)} m`
    : behind > 0 ? `距初支展示段起点向后 ${+behind.toFixed(2)} m` : '与初支展示段里程相交'
  return `围岩参照 ${anomaly.label} ${anomalySpan}，${relation}。`
}

export const blastHandoffEvents = [
  { kind: 'blast', label: '起爆', required: '起爆时刻、断面编号', reference: 'blast-cloud' },
  { kind: 'fan-start', label: '启风', required: '启风时刻、设备编号', reference: 'jet-fan' },
  { kind: 'sampling', label: '现场采样', required: '采样时刻、测点里程与读数', reference: undefined },
  { kind: 'handoff', label: '出渣交接', required: '签认时刻、接班记录', reference: undefined },
] as const

const selection = shallowRef<ConstructionReviewSelection>()
export const constructionReview = readonly(selection)
export function publishConstructionReview(value: ConstructionReviewSelection) { selection.value = value }

export function selectReviewSupportComponent(current: ConstructionReviewSelection, component?: ReviewSupportComponent) {
  const active = selection.value
  if (active?.taskId !== current.taskId || active.stepIndex !== current.stepIndex) return
  publishConstructionReview({ ...active, supportComponent: component, supportDetailView: component ? active.supportDetailView : undefined,
    restoreSupportOverview: component ? active.restoreSupportOverview : undefined })
}

export function toggleReviewSupportDetailView(current: ConstructionReviewSelection, captureOverview: () => () => void) {
  const active = selection.value
  if (active?.taskId !== current.taskId || active.stepIndex !== current.stepIndex || !active.supportComponent) return
  publishConstructionReview({ ...active, supportDetailView: !active.supportDetailView,
    restoreSupportOverview: active.supportDetailView ? undefined : captureOverview() })
}

type ConstructionReviewIntent = Pick<ConstructionReviewNode, 'kind' | 'stepIndex'> & {
  start: boolean
  experiment?: 'assemble' | 'enhance' | 'restore' | 'annotations' | 'reference-links' | 'label-layout'
  sceneAnnotations?: boolean
  fixedLabelLayout?: boolean
  referenceLinks?: boolean
  supportDisplay?: ReviewSupportDisplay
  workfaceView?: ReviewWorkfaceView
}

const nodeCommands = {
  'excavation-space': [
    ['scan-ivb', /^(?:切换到|换成|改用|查看|换回)(?:原)?\s*ZZ-IVb\s*(?:钢架|初支|方案)?$/i],
    ['scan-va', /^(?:切换到|换成|改用|查看|换回)\s*ZZ-Va\s*(?:钢架|初支|方案)?$/i],
  ],
  'geology-change': [
    ['workface', /^(回看|查看|观察|切回|切到|复核)掌子面(岩面|近景)?$/],
    ['reveal', /^(回看|查看|切回|切到|复核)揭示(与影响范围)?$/],
    ['opening-profile', /^(回看|查看|切回|切到|复核)爆后断面(和开挖图)?$/],
    ['baseline', /^(回看|查看|切回|切到|复核)原支护(版本)?$/],
    ['candidate', /^(回看|查看|切到|复核)拟变更(支护)?(版本)?$/],
    ['response', /^(回看|查看|切到|比较)(分步响应|施工步响应|断面应力)$/],
  ],
  'blast-handoff': [
    ['blast', /^(回看|查看|切回|切到|复核)爆后断面$/],
    ['ventilation', /^(回看|查看|切到|复核)排烟(与监测)?$/],
    ['handoff', /^(回看|查看|切到|复核)出渣交接$/],
  ],
} as const

export function resolveConstructionReviewRequest(request: string, current: ConstructionReviewNode | null | undefined = selection.value): ConstructionReviewIntent | undefined {
  const text = request.trim().replace(/^(请|帮我)\s*/, '')
  if (/^(什么|为什么|如何|怎么|有没有|能不能|解释|介绍|只给.{0,12}计划)/.test(text) || /(?:不|不要|暂不)执行[。！]?$/.test(text)) return
  const kinds = (Object.keys(constructionReviews) as ConstructionReviewKind[]).filter(kind => {
    const review = constructionReviews[kind]
    if (kind === 'excavation-space') return text.includes(review.title) ||
      /开挖成型|爆后扫描|扫描岩壁|爆后点云/.test(text) && /初支|支护|钢拱架|钢架/.test(text) &&
        /安装空间|施工空间|径向差|空间紧张|间隙|装不下|影响.{0,6}钢拱?架安装/.test(text)
    return text.includes(review.title) || (kind === 'geology-change'
      ? (/地质揭示|掌子面揭示/.test(text) && /开挖/.test(text) && /支护/.test(text) && /变更|复核/.test(text))
        || (/岩面.{0,12}(?:不一样|有变化)/.test(text) && /开挖|爆后断面|爆后点云/.test(text) &&
          /支护|初支/.test(text) && /交底|复核|对照/.test(text))
      : /爆后|起爆后|爆破后/.test(text) && /排烟|通风|空气/.test(text) && /出渣/.test(text) && /交接|复盘|全过程|出渣过程|装渣|二次扬尘/.test(text))
  })
  if (kinds.length === 1) {
    const kind = kinds[0]!
    if (kind === 'excavation-space') return { kind, stepIndex: /ZZ-Va\b/i.test(text) ? 1 : 0, start: true }
    if (/^仅装配整段复盘[。！\s]/.test(text)) return { kind, stepIndex: 0, start: true, experiment: 'assemble' }
    if (/^仅装配复盘场景[。！\s]/.test(text)) {
      const target = kind === 'geology-change' ? 'baseline' : 'handoff'
      return { kind, stepIndex: constructionReviews[kind].steps.findIndex(step => step.key === target), start: true, experiment: 'assemble' }
    }
    return { kind, stepIndex: 0, start: true }
  }
  if (kinds.length || !current) return
  const phrase = text.replace(/[。！]$/, '')
  if (phrase === '增强当前复盘') return { kind: current.kind, stepIndex: current.stepIndex, start: false, experiment: 'enhance' }
  if (phrase === '恢复复盘装配表达') return { kind: current.kind, stepIndex: current.stepIndex, start: false, experiment: 'restore' }
  if (/^(隐藏|显示)复盘三维标注$/.test(phrase)) {
    return { kind: current.kind, stepIndex: current.stepIndex, start: false, experiment: 'annotations',
      sceneAnnotations: phrase.startsWith('显示') }
  }
  if (phrase === '固定复盘标注布局' || phrase === '启用复盘标注避让') {
    return { kind: current.kind, stepIndex: current.stepIndex, start: false, experiment: 'label-layout',
      fixedLabelLayout: phrase === '固定复盘标注布局' }
  }
  if (/^(关闭|开启)复盘里程联动$/.test(phrase)) {
    return { kind: current.kind, stepIndex: current.stepIndex, start: false, experiment: 'reference-links',
      referenceLinks: phrase.startsWith('开启') }
  }
  const steps = constructionReviews[current.kind].steps
  if (current.kind === 'blast-handoff' && steps[current.stepIndex]?.key === 'handoff' &&
      /^回看(?:爆后断面|排烟(?:与监测)?)$/.test(phrase)) return
  if (current.kind === 'geology-change') {
    if (/^(正视|斜视)掌子面$/.test(phrase)) {
      const stepIndex = steps.findIndex(step => step.key === 'workface')
      return { kind: current.kind, stepIndex, start: false, workfaceView: phrase.startsWith('正视') ? 'front' : 'oblique' }
    }
    if (/^(恢复初支锚杆显示|查看初支锚杆|显示初支锚杆)$/.test(phrase)) {
      return { kind: current.kind, stepIndex: current.stepIndex, start: false, supportDisplay: 'assembled' }
    }
    if (/^(突出初支轮廓|查看初支轮廓)$/.test(phrase)) {
      return { kind: current.kind, stepIndex: current.stepIndex, start: false, supportDisplay: 'outline' }
    }
  }
  if (/^(继续复核|下一步复核|下一步|上一项|下一项)$/.test(phrase)) {
    const stepIndex = current.stepIndex + (phrase.startsWith('上一') ? -1 : 1)
    return { kind: current.kind, stepIndex: !phrase.startsWith('上一') && steps[stepIndex]?.key === 'response' ? steps.length : stepIndex, start: false }
  }
  const key = nodeCommands[current.kind].find(([, rule]) => rule.test(phrase))?.[0]
  const stepIndex = steps.findIndex(step => step.key === key)
  if (stepIndex >= 0) return { kind: current.kind, stepIndex, start: false }
}
