<template>
  <section class="review" :data-stage="step.key" data-testid="construction-review">
    <h3>{{ selection.kind === 'excavation-space' ? '开挖成型与初支施工空间' : review.title }}</h3>
    <ScanSpaceReview v-if="scan" :review="scan" />
    <template v-if="selection.kind !== 'excavation-space'">
    <dl v-if="!compactBlast" class="references" aria-label="展示里程">
      <div v-for="reference in selection.references" :key="reference.role" data-testid="construction-reference">
        <dt>{{ reference.label }}</dt>
        <dd>
          <button v-if="selectableRoles.has(reference.role)" :disabled="!referenceLinksActive"
            type="button" :aria-pressed="selectedRole === reference.role"
            :aria-label="`定位${reference.label} ${formatReviewReference(reference)}`" @click="selectReferenceInPanel(reference.role)">
            {{ formatReviewReference(reference) }}
          </button>
          <template v-else>{{ formatReviewReference(reference) }}</template>
        </dd>
      </div>
    </dl>
    <p v-if="locateIssue" class="locate-issue" role="status">{{ locateIssue }}</p>
    <p v-if="!compactBlast && step.key === 'handoff' && stationGap !== undefined" class="station-gap" data-testid="review-station-gap">
      展示里程相差 {{ stationGap }} m
    </p>
    <div v-if="selection.kind === 'geology-change'" class="evidence">
      <p v-if="step.key === 'reveal'">二维循环设计图为异源参照。</p>
      <p v-else-if="step.key === 'opening-profile'">点云源工点 YK1+346 · 展示位置 YK2+244</p>
      <template v-else-if="step.key === 'workface'">
        <p>历史岩面网格 · YK 里程为展示站位</p>
        <p data-testid="review-workface-view" :data-view="selection.workfaceView">
          {{ selection.workfaceView === 'front' ? '正视纹理 · 可输入“斜视掌子面”' : '斜视起伏 · 可输入“正视掌子面”' }}
        </p>
      </template>
      <template v-else-if="selection.supportDisplay">
        <p class="focus-key"><span></span>暖色标记当前初支</p>
        <p data-testid="review-support-display" :data-display="selection.supportDisplay">
          {{ selection.supportDisplay === 'outline' ? '轮廓对照 · 锚杆暂收起。输入“查看初支锚杆”复原。' : '锚杆沿用原显示。输入“突出初支轮廓”切回。' }}
        </p>
        <p v-if="supportGeology" data-testid="review-geology-support-link">{{ supportGeology }}</p>
      </template>
      <p>现场循环、影响区间及两版方案编号待登记。</p>
      <GeologyTransect v-if="step.key === 'reveal'" :selection="selection" />
      <BenchResponse v-if="step.key === 'response' && selection.references[0]" :task-id="selection.taskId"
        :chainage="selection.references[0].start" :previous-geology="selection.geologyView" :label-layout="labelLayout" />
    </div>
    <div v-else-if="!compactBlast" class="evidence">
      <section v-if="step.key === 'handoff' && dispatch" class="mucking" data-testid="mucking-review">
        <h4>出渣调度演练</h4>
        <template v-if="dispatch.state.value && demoCycle">
          <label>循环事件
            <select aria-label="出渣演练事件" :value="dispatch.state.value.kind"
              @change="dispatch.select(($event.target as HTMLSelectElement).value as HandoffEventKind)">
              <option v-for="event in demoEvents" :key="event.kind" :value="event.kind">+{{ event.minute }} min · {{ event.label }}</option>
            </select>
          </label>
          <p data-testid="mucking-phase">{{ dispatch.state.value.fan }} · {{ dispatch.state.value.vehicles }}</p>
          <p>装载机 {{ chainageService.format(dispatch.state.value.stations.loader) }} · 自卸车 {{ chainageService.format(dispatch.state.value.stations.truck) }}</p>
          <button type="button" @click="dispatch.locate()">定位两车</button>
          <button v-if="dispatch.routeAir.value" type="button" @click="dispatch.locate('route')">查看整段路线</button>
        </template>
        <p v-else>{{ demoMessage }}</p>
        <p v-if="dispatch.routeAir.value" :class="{ 'route-overlap': dispatch.routeAir.value.overlap.length }" data-testid="mucking-route-air">
          {{ dispatch.routeAir.value.summary }}
        </p>
        <p>现场出渣待确认 · 待补气体、粉尘、温度实测及爆后检查和签认</p>
        <details v-if="airText" class="handoff-demo" data-testid="mucking-air-history">
          <summary>回看通风数值</summary>
          <p>按各算例自身的时间和站位列出。</p>
          <p class="air-history-text">{{ airText }}</p>
        </details>
      </section>
      <p>现场循环编号待登记</p>
      <dl v-if="step.key === 'handoff'" class="events" aria-label="同循环现场事件">
        <div v-for="event in blastHandoffEvents" :key="event.label" :class="{ 'related-event': event.reference === selectedRole }">
          <dt>{{ event.label }}</dt><dd>待补{{ event.required }}</dd>
        </div>
      </dl>
      <details v-if="step.key === 'handoff'" class="handoff-demo" data-testid="handoff-demo">
        <summary>同循环演练示例</summary>
        <template v-if="demoCycle">
          <p>{{ demoCycle.sourceLabel }} · {{ demoCycle.cycleCode }}</p>
          <p>时间以示例起爆为零点。现场读数和签认待补。</p>
          <dl>
            <div v-for="event in demoEvents" :key="event.kind" :data-selected="event.selected">
              <dt>
                <button v-if="event.role" type="button" :disabled="!referenceLinksActive"
                  :aria-label="`定位${event.label}对应模型`" :aria-pressed="event.selected"
                  @click="selectReferenceInPanel(event.role, true)">{{ event.label }}</button>
                <template v-else>{{ event.label }}</template>
              </dt>
              <dd>+{{ event.minute }} min · {{ chainageService.format(event.station) }}<br>{{ event.referenceId }}</dd>
            </div>
          </dl>
        </template>
        <p v-else>{{ demoMessage }}</p>
      </details>
      <p v-if="selection.simulation && step.key !== 'blast'" data-testid="construction-simulation">CO 模拟相对时间 · {{ selection.simulation.range.join('–') }} {{ selection.simulation.unit.replace(/^时间\s*\/\s*/, '') }}</p>
    </div>
    <div v-else class="blast-brief" data-testid="blast-review-brief">
      <p>{{ step.label }}</p>
      <template v-if="step.key === 'handoff' && dispatch">
        <p v-if="dispatch.state.value" data-testid="mucking-phase">{{ dispatch.state.value.vehicles }} · {{ dispatch.state.value.fan }}</p>
        <p v-else>{{ demoMessage }}</p>
        <p class="pending">现场出渣待确认</p>
      </template>
    </div>
    <BlastAirReview v-if="airTaskId === selection.taskId && selection.references[0]" :key="selection.taskId"
      :task-id="selection.taskId" :chainage="selection.references[0].start" :label-layout="labelLayout"
      :links-enabled="selection.referenceLinks !== false" :stage="airStage" :manual="manualControls && step.key === 'ventilation'"
      @observed="dispatch?.updateAir($event)" />
    <ol v-if="!compactBlast" aria-label="复核流程">
      <li v-for="(item, index) in review.steps" :key="item.key" :aria-current="index === selection.stepIndex ? 'step' : undefined">
        <span>{{ item.label }}</span>
        <p v-if="index === selection.stepIndex" data-testid="construction-review-finding">{{ item.detail }}</p>
      </li>
    </ol>
    <table v-if="selection.supportDisplay && selection.supportEvidence" class="support-compare" data-testid="review-support-evidence">
      <caption>原始模型构件分组</caption>
      <thead><tr><th scope="col">构件</th><th scope="col">ZZ-IVb</th><th scope="col">ZZ-Va</th></tr></thead>
      <tbody>
        <tr v-for="component in reviewSupportComponents" :key="component.key">
          <th scope="row">{{ component.label }}</th>
          <td v-for="version in versions" :key="version" :data-version="version" :class="{ current: step.key === version }">
            <button v-if="step.key === version && selection.supportEvidence[version]?.includes(component.key)"
              type="button" :aria-pressed="selection.supportComponent === component.key && !componentIssue"
              :aria-label="`显露${component.label}`" @click="toggleSupportComponent(component.key)">有分组</button>
            <template v-else>{{ componentEvidence(version, component.key) }}</template>
          </td>
        </tr>
      </tbody>
    </table>
    <p v-if="componentStatus" class="component-status" role="status" data-testid="review-component-status">
      {{ componentStatus }}
      <button type="button" :aria-pressed="!!selection.supportDetailView" @click="toggleSupportDetail">
        {{ selection.supportDetailView ? '返回整体' : '布置侧视' }}
      </button>
      <button v-if="selection.supportDetailView" type="button" :aria-pressed="componentFocus" @click="toggleComponentFocus">
        {{ componentFocus ? '恢复外壳' : '局部剖切与描边' }}
      </button>
      <button v-if="componentUnavailable" type="button" @click="selectReviewSupportComponent(selection)">清除对照</button>
    </p>
    <p v-if="!compactBlast" class="boundary"><a :href="review.sourceUrl" target="_blank" rel="noopener noreferrer">工序参考 · {{ review.source }}</a><br>{{ review.limit }}</p>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import BlastAirReview from './BlastAirReview.vue'
import BenchResponse from './BenchResponse.vue'
import GeologyTransect from './GeologyTransect.vue'
import ScanSpaceReview from './ScanSpaceReview.vue'
import { installScanSpaceReview } from '@/platform/tasks/ScanSpaceReview'
import { blastHandoffEvents, constructionReviews, geologySupportRelation, reviewStationGap, reviewSupportComponents, selectReviewSupportComponent, toggleReviewSupportDetailView, type ConstructionReviewSelection, type ReviewReferenceRole, type ReviewSupportComponent, type ReviewSupportVersion } from '@/platform/tasks/ConstructionReview'
import { captureReviewCamera, formatReviewReference, installConstructionReviewPresentation } from '@/platform/tasks/ConstructionReviewScene'
import { viewerService } from '@/platform/viewer/ViewerService'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { taskManualControlsEnabled } from '@/platform/tasks/taskManualControls'
import type { HandoffEventKind } from '@/services/api/client'
import { airObservationText, installMuckingReview } from '@/platform/tasks/MuckingReview'
import { useTunnelStore } from '@/stores/tunnelStore'

const props = defineProps<{ selection: ConstructionReviewSelection }>()
const review = computed(() => constructionReviews[props.selection.kind])
const manualControls = taskManualControlsEnabled()
const compactBlast = computed(() => props.selection.kind === 'blast-handoff' && !manualControls)
const step = computed(() => review.value.steps[props.selection.stepIndex]!)
const airTaskId = shallowRef<string>()
const airStage = computed(() => step.value.key === 'handoff' ? 'handoff' : step.value.key === 'blast' ? 'blast' : 'monitoring')
watch([() => props.selection.taskId, step], ([taskId, current]) => {
  if (props.selection.kind !== 'blast-handoff') airTaskId.value = undefined
  else if (current.key !== 'blast') airTaskId.value = taskId
  else if (airTaskId.value !== taskId) airTaskId.value = undefined
}, { immediate: true })
const versions = ['baseline', 'candidate'] as const
const stationGap = computed(() => reviewStationGap(props.selection.references))
const supportGeology = computed(() => geologySupportRelation(props.selection))
function componentEvidence(version: ReviewSupportVersion, component: string) {
  const components = props.selection.supportEvidence?.[version]
  return !components ? '待复核' : components.includes(component) ? '有分组' : '未见分组'
}
let presentation: ReturnType<typeof installConstructionReviewPresentation> | undefined
const labelLayout = shallowRef<NonNullable<typeof presentation>['labelLayout']>()
const selectableRoles = shallowRef<ReadonlySet<ReviewReferenceRole>>(new Set())
const selectedRole = ref<ReviewReferenceRole | null>(null)
const tunnelStore = useTunnelStore()
const dispatch = shallowRef<ReturnType<typeof installMuckingReview>>()
const scan = shallowRef<ReturnType<typeof installScanSpaceReview>>()
const demoCycle = computed(() => dispatch.value?.cycle.value)
const demoMessage = computed(() => dispatch.value?.message.value)
const airText = computed(() => airObservationText(dispatch.value?.air.value ?? props.selection.airObservations))
const demoStation = computed(() => step.value.key === 'handoff'
  ? props.selection.references.find(reference => reference.role === 'blast-cloud')?.start : undefined)
const demoEvents = computed(() => demoCycle.value?.events.flatMap(event => {
  const definition = blastHandoffEvents.find(item => item.kind === event.kind)
  if (!definition) return []
  const reference = props.selection.references.find(item => item.role === definition.reference && item.start === event.station)
  const role = reference && selectableRoles.value.has(reference.role) ? reference.role : undefined
  return [{ ...event, label: definition.label, role, selected: !!role && role === selectedRole.value }]
}) ?? [])
watch([() => props.selection.taskId, () => tunnelStore.currentTunnelId, demoStation], ([task, tunnel, station], _, onCleanup) => {
  const viewer = viewerService.current
  if (!viewer || station === undefined) return
  const installed = installMuckingReview(viewer, task, tunnel, station, props.selection.airObservations,
    manualControls ? undefined : labelLayout.value)
  dispatch.value = installed
  onCleanup(() => { installed.dispose(); dispatch.value = undefined })
}, { immediate: true, flush: 'post' })
const locateIssue = ref('')
const componentIssue = ref('')
const componentFocus = ref(false)
const referenceLinksActive = computed(() => props.selection.sceneAnnotations !== false && props.selection.referenceLinks !== false)
const componentLabel = computed(() => reviewSupportComponents.find(component => component.key === props.selection.supportComponent)?.label)
const componentUnavailable = computed(() => {
  const version = step.value.key
  const component = props.selection.supportComponent
  return !!component && (version === 'baseline' || version === 'candidate') &&
    props.selection.supportEvidence?.[version]?.includes(component) === false
})
const componentStatus = computed(() => componentIssue.value || (componentLabel.value && (componentUnavailable.value
  ? `当前示例模型未见${componentLabel.value}分组，显示整体初支。`
  : `正在查看${componentLabel.value}。再次点击该分组可恢复。`)))
function toggleSupportComponent(key: ReviewSupportComponent) {
  if (presentation) selectReviewSupportComponent(props.selection, props.selection.supportComponent === key ? undefined : key)
}
function toggleSupportDetail() {
  toggleReviewSupportDetailView(props.selection, () => captureReviewCamera(viewerService.require()))
}
function applySupportComponent() {
  componentIssue.value = ''
  componentFocus.value = false
  try {
    presentation?.showSupportComponent(componentUnavailable.value ? null : props.selection.supportComponent ?? null)
  } catch {
    componentIssue.value = '当前初支构件无法显露。'
  }
}
function toggleComponentFocus() {
  const enabled = !componentFocus.value
  try {
    presentation?.setSupportComponentFocus(enabled)
    componentFocus.value = enabled
    componentIssue.value = ''
  } catch {
    componentFocus.value = false
    componentIssue.value = '当前装配无法应用局部剖切。'
  }
}
watch(() => props.selection.supportDetailView, detail => {
  if (!detail && componentFocus.value) {
    presentation?.setSupportComponentFocus(false)
    componentFocus.value = false
  }
})
function toggleReference(role: ReviewReferenceRole) {
  locateIssue.value = ''
  selectedRole.value = selectedRole.value === role ? null : role
  presentation?.setReferenceFocus(selectedRole.value)
}
function selectReferenceInPanel(role: ReviewReferenceRole, keepSelection = false) {
  const keepCurrent = selectedRole.value === role && (keepSelection || !!locateIssue.value)
  if (!keepCurrent) toggleReference(role)
  else locateIssue.value = ''
  if (selectedRole.value) {
    try {
      const result = presentation?.ensureReferenceInView(role, props.selection)
      if (result === 'no-space') locateIssue.value = '当前视窗空间不足，展开视窗后可重新定位。'
      else if (result === 'obscured') locateIssue.value = '无法完整显示标注，已保留原视角。可调整后重试。'
    }
    catch { locateIssue.value = '未能恢复当前复盘视角。' }
  }
}
watch([() => props.selection.taskId, () => props.selection.stepIndex, () => props.selection.supportDisplay], ([task, step], [previousTask, previousStep], onCleanup) => {
  if (task !== previousTask || step !== previousStep) {
    selectedRole.value = null
    locateIssue.value = ''
  }
  const viewer = viewerService.current
  if (!viewer || viewer.isDestroyed()) return
  if (props.selection.kind === 'excavation-space') {
    const current = installScanSpaceReview(viewer, task, review.value.steps[step]!.ids, props.selection.references[0]!.start)
    scan.value = current
    onCleanup(() => { current.dispose(); scan.value = undefined })
    return
  }
  const installed = installConstructionReviewPresentation(viewer, props.selection, toggleReference)
  presentation = installed
  labelLayout.value = installed.labelLayout
  selectableRoles.value = installed.selectableRoles
  installed.setReferenceFocus(selectedRole.value)
  applySupportComponent()
  onCleanup(() => {
    presentation = undefined
    labelLayout.value = undefined
    selectableRoles.value = new Set()
    installed.dispose()
  })
}, { immediate: true })
watch(() => props.selection.supportComponent, applySupportComponent)
watch(() => props.selection.sceneAnnotations, visible => presentation?.setAnnotations(visible !== false))
watch(() => props.selection.fixedLabelLayout, fixed => presentation?.setLabelAvoidance(!fixed))
watch(referenceLinksActive, active => {
  if (!active) {
    selectedRole.value = null
    locateIssue.value = ''
  }
  presentation?.setReferenceLinksActive(active)
})
</script>

<style scoped>
.review { color: #e1edf4; }
.review p { font-size: 12px; line-height: 1.5; }
.blast-brief p { margin: 5px 0 0; }
.blast-brief .pending { color: #ffcf91; }
h3 { margin: 0 0 6px; font-size: 15px; line-height: 1.45; }
.references, .events { margin: 8px 0; font-size: 12px; line-height: 1.5; }
.references div, .events div { display: flex; justify-content: space-between; gap: 8px; padding: 2px 0; }
.references div { flex-wrap: wrap; align-items: center; row-gap: 2px; }
.references dt { color: #8de6ec; white-space: nowrap; }
.references dd { margin-left: auto; font-variant-numeric: tabular-nums; }
.references button { color: #c8efff; background: #173447; border: 1px solid #33596d; padding: 2px 6px; border-radius: 4px; font: inherit; white-space: nowrap; cursor: pointer; }
.references button:disabled { cursor: default; }
.references button:enabled:hover, .references button:focus-visible { border-color: #8de6ec; }
.references button[aria-pressed="true"] { color: #f2fcff; background: #105574; border-color: #9be2ff; }
.events .related-event { background: #105574; color: #f2fcff; }
.handoff-demo { margin: 8px 0; padding: 6px 8px; border: 1px solid #36536a; border-radius: 4px; font-size: 12px; }
.handoff-demo summary { cursor: pointer; color: #b6e4f5; }
.air-history-text { white-space: pre-line; }
.mucking { border-block: 1px solid #36536a; padding: 6px 0; margin: 6px 0; }
.mucking h4 { margin: 0 0 5px; color: #d9f4ff; }
.mucking .route-overlap { color: #ffcd8c; }
.mucking button + button { margin-left: 5px; }
.mucking label { display: flex; justify-content: space-between; align-items: center; }
.mucking select, .mucking button { font: inherit; color: #d2f0fc; background: #143147; border: 1px solid #426579; border-radius: 4px; padding: 3px 6px; }
.handoff-demo dl { margin: 6px 0 0; }
.handoff-demo dl div { display: flex; justify-content: space-between; gap: 8px; padding: 3px 4px; }
.handoff-demo dd { margin: 0; text-align: right; overflow-wrap: anywhere; }
.handoff-demo [data-selected="true"] { background: #105574; color: #f2fcff; }
.handoff-demo button { font: inherit; color: #b6e4f5; background: transparent; border: 0; padding: 0; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
.handoff-demo button:disabled { opacity: .6; cursor: default; }
.review .locate-issue { color: #f0ca9d; margin: 4px 0; }
.events dt { flex-shrink: 0; }
dd { margin: 0; text-align: right; }
.evidence { margin: 8px 0; color: #f0ca9d; font-size: 12px; }
.evidence p { margin: 4px 0; }
.focus-key span { display: inline-block; width: 8px; height: 8px; margin-right: 5px; border-radius: 2px; background: #ffdc9a; }
.review .station-gap { color: #8de6ec; margin: 4px 0; }
.support-compare { width: 100%; border-collapse: collapse; font-size: 11px; text-align: left; }
.support-compare caption { color: #8de6ec; text-align: left; padding: 0 0 6px; }
.support-compare th, .support-compare td { padding: 4px 5px; border-bottom: 1px solid #254055; font-weight: 400; }
.support-compare thead th { font-weight: 600; color: #b7d7e8; background: #112a3d; }
.support-compare .current { background: #1a3040; color: #ffdc9a; }
.support-compare button, .component-status button { color: inherit; background: #173447; border: 1px solid #33596d; border-radius: 4px; padding: 1px 4px; font: inherit; white-space: nowrap; cursor: pointer; }
.support-compare button[aria-pressed="true"] { background: #105574; border-color: #9be2ff; }
.review .component-status { color: #f0ca9d; }
ol { list-style: none; margin: 10px 0; padding: 0 0 0 11px; border-left: 1px solid #31516b; }
li { position: relative; margin: 0 0 8px; color: #9ab3c4; font-size: 13px; }
li:last-child { margin-bottom: 0; }
li::before { content: ''; position: absolute; left: -15px; top: 6px; width: 7px; height: 7px; border-radius: 50%; background: #668298; }
li[aria-current] { color: #e0faff; font-weight: 600; }
li[aria-current]::before { background: #54d6f2; box-shadow: 0 0 9px #54d6f277; }
li p { margin: 5px 0 0; font-weight: 400; }
.review .boundary { border-top: 1px solid #31516b; padding-top: 10px; color: #f0ca9d; }
a { color: #8dddff; font-size: 12px; }
</style>
