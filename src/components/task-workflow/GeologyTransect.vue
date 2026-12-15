<template>
  <section v-if="transect && reading" class="transect" data-testid="geology-transect">
    <h4>围岩与施工里程</h4>
    <label class="layer-label">三维围岩图层
      <select aria-label="三维围岩图层" :disabled="pending" :value="reading.layer?.id" @change="showLayer">
        <option v-for="layer in transect.layers" :key="layer.id" :value="layer.id">{{ layer.label }}</option>
      </select>
    </label>
    <p v-if="pending" role="status">正在切换图层…</p>
    <p v-else-if="error" role="status">{{ error }}</p>
    <div class="axis-labels"><span>{{ format(transect.range.start) }}</span><span>{{ format(transect.range.end) }}</span></div>
    <div class="tracks">
      <div v-for="row of transect.rows" :key="row.label" class="track-row">
        <span>{{ row.label }}</span>
        <div class="track">
          <button v-for="span of row.spans" :key="span.start" type="button" class="span"
            :title="`${span.label} · ${format(span.start)}–${format(span.end)}`"
            :aria-label="`${span.label} ${format(span.start)}至${format(span.end)}`"
            :style="{ left: pct(span.start), width: width(span.start, span.end), backgroundColor: span.color }"
            @click="transect.select((span.start + span.end) / 2)">
            {{ row.label.includes('分级') ? span.label : '' }}
          </button>
          <i class="cursor" aria-hidden="true" :style="{ left: pct(reading.station) }"></i>
        </div>
      </div>
    </div>
    <label class="station-label">观察断面 <strong>{{ format(reading.station) }}</strong>
      <input type="range" aria-label="观察断面里程" :min="transect.range.start" :max="transect.range.end" step="any"
        :value="reading.station" @input="transect.select(Math.round(Number(($event.target as HTMLInputElement).value) * 4) / 4)">
    </label>
    <div class="actions">
      <button v-for="face of transect.faces" :key="face.label" type="button"
        :aria-pressed="reading.station === face.station" @click="transect.select(face.station)">{{ face.label }}</button>
      <button type="button" :disabled="selection.referenceLinks === false" @click="transect.locate()">定位断面</button>
      <button type="button" :aria-pressed="reading.slice.requestedLengthM !== undefined"
        @click="transect.setWindow(reading.slice.requestedLengthM === undefined ? 6 : undefined)">断面附近</button>
    </div>
    <p data-testid="geology-transect-reading">设计 {{ reading.designGrade ?? '缺资料' }} · 融合 {{ reading.fusedGrade ?? '无有效分级' }} · TEM {{ reading.temCovered ? '有覆盖' : '范围外' }}</p>
    <p v-if="reading.anomalies.length">{{ reading.anomalies.map(span => span.label).join('、') }}</p>
    <p v-else-if="reading.nextAnomaly" class="source">前方 {{ +(reading.nextAnomaly.start - reading.station).toFixed(2) }} m 到 {{ reading.nextAnomaly.label }}</p>
    <p v-if="reading.layer?.covered === false">当前断面在 {{ reading.layer.label }} 的展示范围外。</p>
    <p v-else-if="reading.layer && !reading.layer.range">异常体网格为示意布置，断面覆盖尚待配准。</p>
    <p v-if="reading.sideSection" data-testid="geology-side-section">纵向侧剖 · 横向保留 {{ reading.sideSection.widthM.toFixed(1) }} m · 浅金边线标示切面</p>
    <p v-else-if="reading.slice.renderedLengthM">三维窗口 {{ reading.slice.renderedLengthM.toFixed(1) }} m</p>
    <p v-else-if="reading.slice.issue" role="status">{{ reading.slice.issue }}</p>
    <p class="source">TSP、TEM 与融合分级为示意资料。融合分级采用断面多数等级，TSP 与 TEM 覆盖范围见里程条。</p>
  </section>
  <p v-else-if="error" role="status">{{ error }}</p>
  <p v-else role="status">正在读取围岩纵向资料…</p>
</template>

<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { installGeologyTransect, loadGeologyTransectInputs } from '@/platform/tasks/GeologyTransect'
import { viewerService } from '@/platform/viewer/ViewerService'
import type { ConstructionReviewSelection } from '@/platform/tasks/ConstructionReview'

const props = defineProps<{ selection: ConstructionReviewSelection }>()
const transect = shallowRef<ReturnType<typeof installGeologyTransect>>()
const error = shallowRef('')
const pending = shallowRef(false)
const reading = computed(() => transect.value?.inspect())
const format = (value: number) => chainageService.format(value)
const pct = (station: number) => {
  const { start, end } = transect.value!.range
  return `${100 * (station - start) / (end - start)}%`
}
const width = (start: number, end: number) => {
  const range = transect.value!.range
  return `${100 * (end - start) / (range.end - range.start)}%`
}
async function showLayer(event: Event) {
  const input = event.target as HTMLSelectElement
  const current = transect.value
  if (!current) return
  error.value = ''
  pending.value = true
  try { await current.showLayer(input.value) }
  catch (issue) {
    input.value = current.inspect().layer?.id ?? ''
    error.value = issue instanceof Error ? issue.message : String(issue)
  } finally { pending.value = false }
}

watch(() => props.selection.taskId, async (taskId, _, onCleanup) => {
  error.value = ''
  const support = props.selection.references.find(item => item.role === 'support-span')
  const anchor = props.selection.references[0]?.start
  if (anchor === undefined || support?.end === undefined) return
  const load = new AbortController()
  let current: ReturnType<typeof installGeologyTransect>
  onCleanup(() => {
    load.abort()
    current?.dispose()
    transect.value = undefined
    pending.value = false
  })
  try {
    const sources = await loadGeologyTransectInputs(load.signal)
    if (load.signal.aborted) return
    const prior = props.selection.geologyView
    current = installGeologyTransect(viewerService.require(), taskId, anchor, { start: support.start, end: support.end }, sources, prior?.station)
    current.setLinks(props.selection.referenceLinks !== false)
    if (prior?.windowM !== undefined) current.setWindow(prior.windowM)
    transect.value = current
    if (prior?.layerId && current.inspect().layer?.id !== prior.layerId) {
      pending.value = true
      await current.showLayer(prior.layerId)
    }
    if (!load.signal.aborted && prior?.sideSection && props.selection.referenceLinks !== false) current.openSideSection()
  } catch (issue) {
    if (!load.signal.aborted) error.value = issue instanceof Error ? issue.message : String(issue)
  } finally {
    if (!load.signal.aborted) pending.value = false
  }
}, { immediate: true })
watch(() => props.selection.referenceLinks, enabled => transect.value?.setLinks(enabled !== false))
</script>

<style scoped>
.transect { border-block: 1px solid #36536a; padding: 6px 0; margin: 6px 0; color: #d9edf8; }
.transect h4, .transect p { margin: 4px 0; }
.axis-labels { display: flex; justify-content: space-between; margin-left: 66px; color: #a9c9da; font-size: 11px; }
.track-row { display: grid; grid-template-columns: 62px minmax(0, 1fr); align-items: center; gap: 4px; min-height: 21px; }
.track { position: relative; height: 12px; background: #182f41; border-radius: 2px; }
.span { position: absolute; height: 100%; border: 0; border-radius: 2px; font-size: 10px; line-height: 1; padding: 0; color: #101921; cursor: pointer; }
.span:focus-visible { z-index: 1; }
.cursor { position: absolute; height: 21px; top: -4px; width: 1px; background: #e0ffff; pointer-events: none; }
.station-label { display: grid; grid-template-columns: 1fr auto; margin: 5px 0; }
.layer-label { display: flex; align-items: center; justify-content: space-between; gap: 4px; margin: 5px 0; }
.layer-label select { min-width: 0; font: inherit; color: #d2f0fc; background: #143147; border: 1px solid #426579; border-radius: 4px; padding: 3px; }
.station-label input { grid-column: 1 / -1; width: 100%; accent-color: #5cd0de; }
.actions { display: flex; gap: 4px; flex-wrap: wrap; }
.actions button { font: inherit; color: #d2f0fc; background: #143147; border: 1px solid #426579; border-radius: 4px; padding: 3px 5px; cursor: pointer; }
.actions button[aria-pressed="true"] { background: #11516b; border-color: #6fd7e7; }
.source { color: #a9bfce; }
</style>
