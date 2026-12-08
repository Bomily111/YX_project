<template>
  <section v-if="review" class="response" data-testid="bench-response">
    <h4>{{ chainageService.format(review.station) }} · 分步响应</h4>
    <p class="basis">平面应变计算示例 · 示意岩体参数</p>
    <p v-if="previousGeology && previousGeology.station !== review.station">
      围岩观察站 {{ chainageService.format(previousGeology.station) }} · 计算结果位于本页标题所示断面
    </p>
    <p v-if="previousGeology?.anomaly" class="basis">围岩参照 {{ previousGeology.anomaly.label }} {{ span(previousGeology.anomaly) }}</p>
    <p v-if="review.issue.value" role="alert">{{ review.issue.value }}</p>
    <p v-else-if="!data" role="status">正在读取施工步计算结果…</p>
    <template v-else>
      <label class="scheme">拱部喷层厚度
        <select aria-label="拱部喷层厚度" :value="reading.scheme.id" @change="selectScheme">
          <option v-for="scheme in data.schemes" :key="scheme.id" :value="scheme.id">{{ scheme.template }} · {{ scheme.thicknessMm }} mm</option>
        </select>
      </label>
      <canvas ref="trend" width="320" height="84" role="img" aria-label="两施工步的拱顶沉降" @click="selectTrendStage" />
      <div class="actions stage-actions" aria-label="选择施工步">
        <button v-for="stage in chosen?.stages" :key="stage.id" type="button" :aria-pressed="!reading.difference && reading.phase === stage.id"
          @click="review.select(stage.id)">{{ review.stageLabels[stage.id] }}</button>
      </div>
      <div class="actions" role="group" aria-label="应力显示">
        <button type="button" :aria-pressed="reading.stressView === 'phase'" @click="review.selectStressView('phase')">施工步应力</button>
        <button type="button" :aria-pressed="reading.stressView === 'change'" @click="review.selectStressView('change')">应力变化</button>
      </div>
      <canvas ref="plot" width="320" height="235" role="img" :aria-label="reading.difference ? '中台阶开挖前后竖向应力变化' : `${reading.label}断面竖向应力`" @click="selectSectionPoint" />
      <template v-if="reading.difference">
        <div class="scale" aria-label="固定应力变化色标，零点对称分档">
          <span>{{ formatStressChange(reading.difference.rangeMPa[0], 0) }}</span>
          <div><i v-for="band in stressChangeBands(reading.difference.rangeMPa[1])" :key="band.color"
            :title="`${formatStressChange(band.min, 2)}～${formatStressChange(band.max, 2)} MPa`" :style="{ backgroundColor: band.color }"></i></div>
          <span>{{ formatStressChange(reading.difference.rangeMPa[1], 0) }} MPa</span>
        </div>
        <div class="change-labels"><span>向压侧</span><span>0</span><span>向拉侧</span></div>
        <p class="change-key"><i :style="{ backgroundColor: newlyExcavatedColor }"></i>中台阶挖除 · 中台阶开挖后减上台阶初支后</p>
        <p v-if="reading.pointFocus === 'springline'" data-testid="bench-springline-change">右拱脚邻近围岩平均 Δσz {{ formatStressChange(reading.difference.springlineMPa) }} MPa</p>
      </template>
      <div v-else class="scale" aria-label="固定竖向应力色标">
        <span>{{ data.stressRangeMPa[0] }}</span>
        <div><i v-for="color in stressPalette" :key="color" :style="{ backgroundColor: color }"></i></div>
        <span>{{ data.stressRangeMPa[1] }} MPa</span>
      </div>
      <div class="actions" aria-label="断面读数位置">
        <button type="button" :aria-pressed="reading.pointFocus === 'crown'" @click="review.focusPoint('crown')">标出拱顶</button>
        <button type="button" :aria-pressed="reading.pointFocus === 'springline'" @click="review.focusPoint('springline')">标出右拱脚</button>
      </div>
      <section v-if="reading.cell" class="cell-readout" data-testid="bench-cell-reading" aria-live="polite">
        <div class="cell-heading"><strong>单元 {{ reading.cell.index }}</strong><button type="button" @click="review.clearCell()">清除选点</button></div>
        <p class="basis">断面局部 x {{ reading.cell.center[0].toFixed(2) }} m · z {{ reading.cell.center[1].toFixed(2) }} m</p>
        <dl>
          <dt>上台阶初支后</dt><dd>{{ sectionStress(reading.cell.upperMPa) }}</dd>
          <dt>中台阶开挖后</dt><dd>{{ sectionStress(reading.cell.middleMPa) }}</dd>
          <dt>Δσz</dt><dd>{{ reading.cell.deltaMPa === null ? '无配对值' : `${formatStressChange(reading.cell.deltaMPa, 4)} MPa` }}</dd>
        </dl>
      </section>
      <p v-else class="basis">点选二维断面或三维应力面，查看同一单元的两步读数。</p>
      <table>
        <caption>同断面读数 · 受压为负</caption>
        <thead><tr><th scope="col">施工步</th><th scope="col">拱顶沉降</th><th scope="col">右拱脚围岩 σz</th></tr></thead>
        <tbody>
          <tr v-for="stage in chosen?.stages" :key="stage.id" :class="{ current: stage.id === reading.phase }">
            <th scope="row">{{ stage.id === 'upper-support' ? '上台阶初支后' : '中台阶挖后' }}</th>
            <td>{{ stage.crownSettlementMm.toFixed(2) }} mm</td>
            <td>{{ stage.rightSpringlineRockSigmaZMPa.toFixed(2) }} MPa</td>
          </tr>
        </tbody>
      </table>
      <details class="cases">
        <summary>同一步的喷层厚度对照</summary>
        <p v-for="item in reading.caseComparison" :key="item.id">
          {{ item.thicknessMm }} mm · 拱顶 {{ item.crownSettlementMm.toFixed(3) }} mm · 右拱脚 σz {{ item.rightSpringlineRockSigmaZMPa.toFixed(3) }} MPa
        </p>
        <p>计算只切换拱部喷层厚度，后方钢架仍作布置参照。</p>
      </details>
      <p>拱部喷层示意 {{ span(reading.schematicSupport.upper) }}</p>
      <p v-if="reading.schematicSupport.middle">后方中台阶侧墙示意 {{ span(reading.schematicSupport.middle) }}</p>
      <div class="actions">
        <button type="button" @click="review.locate('section')">看断面</button>
        <button type="button" @click="review.locate('longitudinal')">看纵向</button>
        <button type="button" :aria-pressed="reading.stressVisible" @click="review.showStress(!reading.stressVisible)">三维应力面</button>
        <button type="button" @click="toggleOrbit">{{ orbitLabel }}</button>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
    </template>
  </section>
  <p v-else-if="error" role="alert">{{ error }}</p>
</template>

<script setup lang="ts">
import { computed, shallowRef, watch, watchPostEffect } from 'vue'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { formatStressChange, newlyExcavatedColor, stressChangeBands, stressChangeColorIndex, stressChangePalette, stressColorIndex,
  stressPalette, type BenchResponseData, type BenchResponseScheme } from '@/modules/rock/bench-response-data'
import { installBenchResponse, type BenchResponseFinalPoint } from '@/platform/tasks/BenchResponse'
import { viewerService } from '@/platform/viewer/ViewerService'
import type { ReviewLabelLayout } from '@/platform/tasks/ConstructionReviewLabelLayout'
import type { GeologyReviewView } from '@/platform/tasks/GeologyTransect'

const props = defineProps<{ taskId: string; chainage: number; previousGeology?: GeologyReviewView; labelLayout?: ReviewLabelLayout }>()
const review = shallowRef<ReturnType<typeof installBenchResponse>>()
const plot = shallowRef<HTMLCanvasElement>()
const trend = shallowRef<HTMLCanvasElement>()
const sectionHits: Array<{ point: BenchResponseFinalPoint; x: number; y: number }> = []
const error = shallowRef('')
const data = computed(() => review.value?.data.value)
const reading = computed(() => review.value?.inspect())
const chosen = computed(() => data.value?.schemes.find(scheme => scheme.id === reading.value?.scheme?.id))
const orbitLabel = computed(() => review.value?.orbit.state.value === 'running' ? '停止环绕'
  : review.value?.orbit.state.value === 'finished' ? '恢复环绕前视角' : '环绕断面')
const span = (interval: { start: number; end: number }) => `${chainageService.format(interval.start)}–${chainageService.format(interval.end)}`
const sectionStress = (value: number | null) => value === null ? '已挖除' : `${value.toFixed(4)} MPa`
function selectScheme(event: Event) {
  review.value?.selectScheme((event.target as HTMLSelectElement).value as BenchResponseScheme)
}
function toggleOrbit() {
  const current = review.value
  if (!current) return
  error.value = ''
  try {
    if (current.orbit.state.value === 'running') current.orbit.stop()
    else if (current.orbit.state.value === 'finished') current.restoreOrbit()
    else void current.orbitAround()
  } catch (issue) { error.value = issue instanceof Error ? issue.message : String(issue) }
}
function canvasPoint(event: MouseEvent, canvas: HTMLCanvasElement) {
  const rect = canvas.getBoundingClientRect()
  return [(event.clientX - rect.left) / rect.width * canvas.width, (event.clientY - rect.top) / rect.height * canvas.height]
}
function selectTrendStage(event: MouseEvent) {
  if (!trend.value || !chosen.value) return
  const [x] = canvasPoint(event, trend.value)
  const stage = chosen.value.stages[x < trend.value.width / 2 ? 0 : 1]
  if (stage) review.value?.select(stage.id)
}
function selectSectionPoint(event: MouseEvent) {
  if (!plot.value || !data.value) return
  const [x, y] = canvasPoint(event, plot.value)
  const hit = sectionHits.find(point => Math.hypot(x - point.x, y - point.y) <= 8)
  if (hit) {
    review.value?.focusPoint(hit.point)
    return
  }
  const { originX, originY, scale } = sectionProjection(plot.value, data.value.bounds)
  review.value?.selectCell((x - originX) / scale, (originY - y) / scale)
}

function sectionProjection(canvas: HTMLCanvasElement, [minX, maxX, minZ, maxZ]: Readonly<BenchResponseData['bounds']>) {
  const scale = Math.min((canvas.width - 18) / (maxX - minX), (canvas.height - 14) / (maxZ - minZ))
  return { scale, originX: canvas.width / 2 - (minX + maxX) / 2 * scale,
    originY: canvas.height / 2 + (minZ + maxZ) / 2 * scale }
}

watch(() => props.taskId, (taskId, _, onCleanup) => {
  try {
    const installed = installBenchResponse(viewerService.require(), taskId, props.chainage, props.labelLayout)
    review.value = installed
    onCleanup(() => { installed.dispose(); review.value = undefined })
  } catch (issue) { error.value = issue instanceof Error ? issue.message : String(issue) }
}, { immediate: true })

watchPostEffect(() => {
  const canvas = trend.value
  const result = data.value
  const stages = chosen.value?.stages
  const context = canvas?.getContext('2d')
  if (!canvas || !context || !stages || !result) return
  const allSettlements = result.schemes.flatMap(scheme => scheme.stages.map(stage => stage.crownSettlementMm))
  const low = Math.floor(Math.min(...allSettlements) * 10) / 10
  const high = Math.max(low + .1, Math.ceil(Math.max(...allSettlements) * 10) / 10)
  const bottom = 70, top = 30
  const points = stages.map((stage, index) => ({ x: canvas.width * (.28 + .44 * index),
    y: bottom - (stage.crownSettlementMm - low) / (high - low) * (bottom - top), stage }))
  context.fillStyle = '#101e2b'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#c9e0ef'
  context.font = '12px Microsoft YaHei'
  context.fillText('拱顶沉降（mm）', 8, 15)
  context.font = '11px sans-serif'
  context.strokeStyle = '#36536a'
  for (const [tick, y] of [[high, top], [low, bottom]]) {
    context.fillText(tick.toFixed(1), 9, y + 4)
    context.beginPath()
    context.moveTo(33, y)
    context.lineTo(canvas.width - 7, y)
    context.stroke()
  }
  context.strokeStyle = '#75cbd4'
  context.beginPath()
  points.forEach(({ x, y }, index) => index === 0 ? context.moveTo(x, y) : context.lineTo(x, y))
  context.stroke()
  for (const { x, y, stage } of points) {
    const active = stage.id === reading.value?.phase
    context.fillStyle = active ? '#ffd28b' : '#90dfe8'
    context.beginPath()
    context.arc(x, y, active ? 5 : 3, 0, Math.PI * 2)
    context.fill()
    context.fillText(stage.crownSettlementMm.toFixed(2), x + 8, y - 6)
  }
})

watchPostEffect(() => {
  const canvas = plot.value
  const result = data.value
  const current = reading.value
  const state = chosen.value?.stages.find(stage => stage.id === current?.phase)
  if (!canvas || !result || !state || !current) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const { scale, originX, originY } = sectionProjection(canvas, result.bounds)
  const xAt = (x: number) => originX + x * scale
  const yAt = (z: number) => originY - z * scale
  const path = (points: readonly (readonly [number, number])[]) => {
    ctx.beginPath()
    for (const [index, [x, z]] of points.entries()) {
      if (index === 0) ctx.moveTo(xAt(x), yAt(z))
      else ctx.lineTo(xAt(x), yAt(z))
    }
    ctx.closePath()
  }
  ctx.fillStyle = '#101e2b'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const difference = current.difference && review.value?.activeDifference()
  const changeLimit = current.difference?.rangeMPa[1] ?? 1
  const stresses = difference?.values ?? state.sigmaZMPa
  stresses.forEach((stress, index) => {
    if (stress === null && !difference?.excavated[index]) return
    path(result.elements[index].map(i => result.points[i]))
    const color = stress === null ? newlyExcavatedColor : difference
      ? stressChangePalette[stressChangeColorIndex(stress, changeLimit)] : stressPalette[stressColorIndex(stress, result.stressRangeMPa)]
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.lineWidth = .6
    ctx.fill()
    ctx.stroke()
  })
  path(result.outline)
  ctx.strokeStyle = '#f3f4ef'
  ctx.lineWidth = .85
  ctx.setLineDash([3, 3])
  ctx.stroke()
  ctx.setLineDash([])
  if (current.cell?.shownInSection) {
    path(result.elements[current.cell.index].map(index => result.points[index]))
    ctx.lineWidth = 3.5
    ctx.strokeStyle = '#162f41'
    ctx.stroke()
    ctx.lineWidth = 1.8
    ctx.strokeStyle = '#ffc65e'
    ctx.stroke()
  }
  const [crownX, crownZ] = result.crown
  const [patchX, patchZ] = result.springline.center
  sectionHits.splice(0, sectionHits.length,
    { point: 'crown', x: xAt(crownX), y: yAt(crownZ) },
    { point: 'springline', x: xAt(patchX), y: yAt(patchZ) })
  ctx.strokeStyle = '#152936'
  ctx.fillStyle = '#152936'
  ctx.font = '12px Microsoft YaHei'
  const focus = reading.value?.pointFocus
  ctx.strokeStyle = focus === 'springline' ? '#ffc65e' : '#152936'
  ctx.lineWidth = focus === 'springline' ? 2.5 : 1
  ctx.beginPath()
  ctx.arc(xAt(patchX), yAt(patchZ), result.springline.radiusM * scale, 0, Math.PI * 2)
  ctx.stroke()
  ctx.fillText('右拱脚', xAt(patchX + 1.3), yAt(patchZ + .3))
  ctx.beginPath()
  ctx.fillStyle = focus === 'crown' ? '#ffc65e' : '#152936'
  ctx.arc(xAt(crownX), yAt(crownZ), focus === 'crown' ? 5 : 3.5, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#152936'
  ctx.fillText('拱顶', xAt(crownX + .6), yAt(crownZ + .9))
})
</script>

<style scoped>
.response { color: #d9edf8; border-block: 1px solid #36536a; margin: 6px 0; padding: 7px 0; }
.response h4, .response p { margin: 4px 0; }
.basis { color: #b3c8d4; }
.scheme { display: flex; justify-content: space-between; gap: 4px; }
.scheme select { min-width: 0; font: inherit; color: #d2f0fc; background: #143147; border: 1px solid #426579; border-radius: 4px; padding: 3px; }
.cases { margin: 6px 0; color: #b4cedc; }
.cases summary { cursor: pointer; }
.actions { display: flex; gap: 4px; flex-wrap: wrap; margin-block: 5px; }
.actions button { font: inherit; color: #d2f0fc; background: #143147; border: 1px solid #426579; border-radius: 4px; padding: 3px 5px; cursor: pointer; }
.actions button[aria-pressed="true"] { border-color: #6fd7e7; background: #11516b; }
.stage-actions button { flex: 1; }
canvas { width: 100%; border-radius: 4px; display: block; }
canvas[role="img"] { cursor: pointer; }
.scale { display: flex; gap: 5px; align-items: center; white-space: nowrap; font-size: 11px; }
.scale div { display: flex; flex: 1; min-width: 0; }
.scale i { flex: 1; height: 7px; }
.change-labels { display: flex; justify-content: space-between; color: #bbd4e2; font-size: 10px; }
.change-key { color: #b9d3e0; }
.change-key i { display: inline-block; width: 10px; height: 8px; border: 1px solid #8a9db0; margin-right: 4px; }
.cell-readout { border: 1px solid #395568; border-radius: 4px; padding: 5px 7px; margin: 5px 0; font-variant-numeric: tabular-nums; }
.cell-heading { display: flex; align-items: center; justify-content: space-between; }
.cell-heading strong { color: #ffd28b; }
.cell-heading button { font: inherit; color: #cbe6f4; background: #143147; border: 1px solid #426579; border-radius: 4px; padding: 3px 5px; cursor: pointer; }
.cell-readout dl { display: grid; grid-template-columns: 1fr auto; column-gap: 7px; margin: 4px 0 0; }
.cell-readout dd { text-align: right; margin: 0; }
table { width: 100%; font-size: 11px; margin: 4px 0; text-align: left; font-variant-numeric: tabular-nums; }
caption { text-align: left; color: #b4cedc; }
.current { color: #a3f4ed; background: #153a4d; }
</style>
