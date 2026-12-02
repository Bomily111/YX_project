<template>
  <section v-if="review" class="response" data-testid="bench-response">
    <h4>{{ chainageService.format(review.station) }} · 分步响应</h4>
    <p class="basis">平面应变计算示例 · 示意岩体参数</p>
    <p v-if="previousStation !== undefined && previousStation !== review.station">
      围岩观察站 {{ chainageService.format(previousStation) }} · 计算结果位于本页标题所示断面
    </p>
    <p v-if="review.issue.value" role="alert">{{ review.issue.value }}</p>
    <p v-else-if="!data" role="status">正在读取施工步计算结果…</p>
    <template v-else>
      <label class="scheme">拱部喷层厚度
        <select aria-label="拱部喷层厚度" :value="reading.scheme.id" @change="selectScheme">
          <option v-for="scheme in data.schemes" :key="scheme.id" :value="scheme.id">{{ scheme.template }} · {{ scheme.thicknessMm }} mm</option>
        </select>
      </label>
      <div class="actions">
        <button v-for="stage in chosen?.stages" :key="stage.id" type="button" :aria-pressed="reading.phase === stage.id"
          @click="review.select(stage.id)">{{ review.stageLabels[stage.id] }}</button>
      </div>
      <canvas ref="plot" width="320" height="235" role="img" :aria-label="`${reading.label}断面竖向应力`" />
      <div class="scale" aria-label="固定竖向应力色标">
        <span>{{ data.stressRangeMPa[0] }}</span>
        <div><i v-for="color in stressPalette" :key="color" :style="{ backgroundColor: color }"></i></div>
        <span>{{ data.stressRangeMPa[1] }} MPa</span>
      </div>
      <div class="actions" aria-label="断面读数位置">
        <button type="button" :aria-pressed="reading.pointFocus === 'crown'" @click="review.focusPoint('crown')">标出拱顶</button>
        <button type="button" :aria-pressed="reading.pointFocus === 'springline'" @click="review.focusPoint('springline')">标出右拱脚</button>
      </div>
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
import { stressColorIndex, stressPalette, type BenchResponseScheme } from '@/modules/rock/bench-response-data'
import { installBenchResponse } from '@/platform/tasks/BenchResponse'
import { viewerService } from '@/platform/viewer/ViewerService'

const props = defineProps<{ taskId: string; chainage: number; previousStation?: number }>()
const review = shallowRef<ReturnType<typeof installBenchResponse>>()
const plot = shallowRef<HTMLCanvasElement>()
const error = shallowRef('')
const data = computed(() => review.value?.data.value)
const reading = computed(() => review.value?.inspect())
const chosen = computed(() => data.value?.schemes.find(scheme => scheme.id === reading.value?.scheme?.id))
const orbitLabel = computed(() => review.value?.orbit.state.value === 'running' ? '停止环绕'
  : review.value?.orbit.state.value === 'finished' ? '恢复环绕前视角' : '环绕断面')
const span = (interval: { start: number; end: number }) => `${chainageService.format(interval.start)}–${chainageService.format(interval.end)}`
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

watch(() => props.taskId, (taskId, _, onCleanup) => {
  try {
    const installed = installBenchResponse(viewerService.require(), taskId, props.chainage)
    review.value = installed
    onCleanup(() => { installed.dispose(); review.value = undefined })
  } catch (issue) { error.value = issue instanceof Error ? issue.message : String(issue) }
}, { immediate: true })

watchPostEffect(() => {
  const canvas = plot.value
  const result = data.value
  const state = chosen.value?.stages.find(stage => stage.id === reading.value?.phase)
  if (!canvas || !result || !state) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const [minX, maxX, minZ, maxZ] = result.bounds
  const scale = Math.min((canvas.width - 18) / (maxX - minX), (canvas.height - 14) / (maxZ - minZ))
  const xAt = (x: number) => canvas.width / 2 + (x - (minX + maxX) / 2) * scale
  const yAt = (z: number) => canvas.height / 2 - (z - (minZ + maxZ) / 2) * scale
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
  state.sigmaZMPa.forEach((stress, index) => {
    if (stress === null) return
    path(result.elements[index].map(i => result.points[i]))
    const color = stressPalette[stressColorIndex(stress, result.stressRangeMPa)]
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
  const [crownX, crownZ] = result.crown
  const [patchX, patchZ] = result.springline.center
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
canvas { width: 100%; border-radius: 4px; display: block; }
.scale { display: flex; gap: 5px; align-items: center; white-space: nowrap; font-size: 11px; }
.scale div { display: flex; flex: 1; min-width: 0; }
.scale i { flex: 1; height: 7px; }
table { width: 100%; font-size: 11px; margin: 4px 0; text-align: left; font-variant-numeric: tabular-nums; }
caption { text-align: left; color: #b4cedc; }
.current { color: #a3f4ed; background: #153a4d; }
</style>
