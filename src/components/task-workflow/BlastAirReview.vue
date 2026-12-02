<template>
  <section class="air-review" data-testid="blast-air-review">
    <div class="air-controls" v-if="review">
      <button type="button" data-testid="air-co-mode" :aria-pressed="state?.mode === 'co'" @click="show('co')">CO 扩散</button>
      <button type="button" data-testid="air-thermal-mode" :aria-pressed="state?.mode === 'temperature'" @click="show('temperature')">温度与制冷站</button>
      <button type="button" data-testid="air-cooling-mode" :aria-pressed="state?.mode === 'cooling'" @click="show('cooling')">制冷对照</button>
      <button type="button" data-testid="air-return-mode" :aria-pressed="state?.mode === 'return-air'" @click="show('return-air')">气体与粉尘</button>
    </div>
    <template v-if="state">
      <label class="air-time">
        <span>{{ state.mode === 'co' ? 'CO 模拟时刻' : state.mode === 'cooling' ? '制冷对照时刻' : state.mode === 'return-air' ? '回风稀释时刻' : '热场模拟时刻' }}</span>
        <select data-testid="air-snapshot-time" :value="state.seconds" @change="show(state.mode, Number(($event.target as HTMLSelectElement).value))">
          <option v-for="seconds in times" :key="seconds" :value="seconds">{{ state.mode === 'co' ? `${seconds / 60} min` : `${seconds} s` }}</option>
        </select>
      </label>
      <template v-if="state.mode === 'co'">
        <p data-testid="air-co-peak">沿程峰值 {{ state.peak.ppm.toFixed(2) }} ppm · 离掌子面 {{ state.peak.distanceM }} m</p>
        <div class="co-legend" aria-label="模拟浓度对数色标"><span>低</span><i></i><span>高</span></div>
        <p class="air-note">右洞模拟 · 三维显示本工段对应范围</p>
        <button type="button" data-testid="air-locate-co" @click="locate()">定位展示段峰值 · {{ chainageService.format(state.displayPeak.chainage) }}</button>
      </template>
      <template v-else-if="state.mode === 'temperature'">
        <p data-testid="air-thermal-reading">右洞出口 {{ state.outletC.toFixed(2) }} °C</p>
        <div class="co-legend thermal-legend" aria-label="模拟温度色标"><span>20 °C</span><i></i><span>45 °C</span></div>
        <p class="air-note">独立近似热场 · 制冷站布置示意</p>
        <button type="button" data-testid="air-locate-cooling" @click="locate()">查看制冷站 · {{ chainageService.format(state.stationChainage) }}</button>
      </template>
      <template v-else-if="state.mode === 'cooling'">
        <label class="air-time">选中采样站
          <select aria-label="制冷对照采样站" :value="state.chainage" @change="show('cooling', state.seconds, Number(($event.target as HTMLSelectElement).value))">
            <option v-for="site in review?.comparisonSites()" :key="site" :value="site">{{ chainageService.format(site) }}</option>
          </select>
        </label>
        <p data-testid="air-cooling-reading">仅通风 {{ state.ventilationC.toFixed(2) }} °C · 加制冷 {{ state.cooledC.toFixed(2) }} °C</p>
        <p>降温 {{ state.deltaC.toFixed(2) }} °C · {{ state.coilOn ? '冷却器已启用' : '冷却器启动前' }}</p>
        <div class="co-legend cooling-legend" aria-label="固定对照温度色标"><span>17 °C</span><i></i><span>35 °C</span></div>
        <p class="air-note">一维送风侧显热示意 · 风量 {{ state.inputs.airflowM3s }} m³/s · 冷却器 {{ state.inputs.coilKW }} kW</p>
        <p class="air-note">风筒出口 {{ chainageService.format(state.duct.end) }} · 送风朝掌子面</p>
        <div class="air-controls">
          <button type="button" @click="locate('reading')">定位采样站</button>
          <button type="button" @click="locate('device')">定位制冷站</button>
          <button type="button" @click="locate('duct')">定位风筒出口</button>
        </div>
      </template>
      <template v-else>
        <div class="compare-controls">
          <label>污染物
            <select aria-label="回风污染物" :value="state.pollutant" @change="changePollutant">
              <option v-for="pollutant in returnAirPollutants" :key="pollutant" :value="pollutant">{{ returnAirNames[pollutant] }}</option>
            </select>
          </label>
          <label>三维风量
            <select aria-label="回风工况" :value="state.caseId" @change="changeCase">
              <option v-for="scenario in returnAirCases" :key="scenario" :value="scenario">{{ state.flow[scenario] }} m³/s</option>
            </select>
          </label>
        </div>
        <label class="air-time">采样站
          <select aria-label="回风采样站" :value="state.chainage" @change="show('return-air', state.seconds, Number(($event.target as HTMLSelectElement).value))">
            <option v-for="site in review?.returnOptions()?.sites" :key="site" :value="site">{{ chainageService.format(site) }}</option>
          </select>
        </label>
        <p data-testid="return-air-reading">{{ state.name }} · {{ state.flow.baseline }} m³/s 为 {{ concentration(state.at.baseline) }}，{{ state.flow.increased }} m³/s 为 {{ concentration(state.at.increased) }} {{ state.unit }}</p>
        <p>当前工况峰值 {{ concentration(state.peak.value) }} {{ state.unit }} · {{ chainageService.format(state.peak.chainage) }}</p>
        <div class="co-legend return-legend" aria-label="当前污染物对数色标"><span>0</span><i></i><span>{{ state.scaleMax }} {{ state.unit }}</span></div>
        <p class="air-note">回风侧一维浓度示例</p>
        <template v-if="state.reference.status === 'simulated-reference-comparison'">
          <p>按展示段海拔核对 CO 参考线 {{ state.reference.limit.value }} mg/m³ <a :href="state.reference.limit.url" target="_blank" rel="noopener noreferrer">标准依据</a></p>
          <p v-for="result in state.reference.cases" :key="result.caseId">
            {{ state.flow[result.caseId] }} m³/s · 全段{{ result.allSitesWithin ? '样本在参考线以内' : '有样本超过参考线' }}
            <template v-if="result.firstSustainedSampleSeconds !== undefined"> · 从 {{ result.firstSustainedSampleSeconds }} s 起</template>
          </p>
        </template>
        <p v-else>{{ state.reference.reason }}</p>
        <div class="air-controls">
          <button type="button" @click="locate('reading')">定位采样站</button>
          <button type="button" @click="locate('peak')">定位峰值</button>
        </div>
      </template>
      <button type="button" class="air-orbit" :disabled="pending" @click="toggleOrbit">{{ orbitLabel }}</button>
    </template>
    <p v-if="pending" role="status">正在读取通风分析数据…</p>
    <p v-if="error || review?.issue.value" role="alert">{{ error || review?.issue.value }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { installBlastAirReview, type AirMode } from '@/platform/tasks/BlastAirReview'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { viewerService } from '@/platform/viewer/ViewerService'
import { returnAirCases, returnAirNames, returnAirPollutants, type ReturnAirCase, type ReturnAirPollutant } from '@/modules/ventilation/return-air-data'

const props = defineProps<{ taskId: string; chainage: number; linksEnabled: boolean }>()
const review = shallowRef<ReturnType<typeof installBlastAirReview>>()
const error = ref('')
const state = computed(() => review.value?.state.value)
const pending = computed(() => review.value?.pending.value)
const orbitLabel = computed(() => review.value?.orbit.state.value === 'running' ? '停止环绕'
  : review.value?.orbit.state.value === 'finished' ? '恢复环绕前视角' : '环绕当前重点')
let orbitTarget: 'reading' | 'device' | 'peak' | 'duct' = 'reading'
const times = computed(() => state.value?.mode === 'temperature' ? review.value?.thermalSeconds
  : state.value?.mode === 'cooling' ? review.value?.coolingOptions()?.seconds
  : state.value?.mode === 'return-air' ? review.value?.returnOptions()?.seconds : review.value?.coSeconds)

function report(e: unknown) { error.value = e instanceof Error ? e.message : String(e) }
const concentration = (value: number) => value > 0 && value < .01 ? '<0.01' : value.toFixed(2)
async function show(mode: AirMode, seconds?: number, chainage?: number, pollutant?: ReturnAirPollutant, caseId?: ReturnAirCase) {
  error.value = ''
  try { await review.value?.show(mode, seconds, chainage, pollutant, caseId) } catch (e) { report(e) }
}
function changePollutant(event: Event) { void show('return-air', undefined, undefined, (event.target as HTMLSelectElement).value as ReturnAirPollutant) }
function changeCase(event: Event) { void show('return-air', undefined, undefined, undefined, (event.target as HTMLSelectElement).value as ReturnAirCase) }
function locate(target: 'reading' | 'device' | 'peak' | 'duct' = 'reading') {
  error.value = ''
  try { review.value?.locate(target); orbitTarget = target } catch (e) { report(e) }
}
function toggleOrbit() {
  const current = review.value
  if (!current) return
  error.value = ''
  try {
    if (current.orbit.state.value === 'running') current.orbit.stop()
    else if (current.orbit.state.value === 'finished') current.orbit.restore()
    else void current.orbitAround(orbitTarget)
  } catch (e) { report(e) }
}

onMounted(() => {
  try {
    review.value = installBlastAirReview(viewerService.require(), props.taskId, props.chainage)
    review.value.setLinks(props.linksEnabled)
  }
  catch (e) { report(e) }
})
onBeforeUnmount(() => { review.value?.dispose() })
watch(() => props.linksEnabled, enabled => review.value?.setLinks(enabled))
watch(() => state.value?.mode, () => { orbitTarget = 'reading' })
</script>

<style scoped>
.air-review { color: #d5eaf3; margin: 8px 0; padding: 9px 0; border-block: 1px solid #29495e; }
.air-review p { margin: 4px 0; }
.air-controls, .air-time, .co-legend { display: flex; align-items: center; gap: 6px; }
.air-controls { flex-wrap: wrap; }
.compare-controls { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 6px; margin-top: 7px; }
.compare-controls label { display: grid; gap: 3px; }
.compare-controls select { min-width: 0; }
.air-time { margin-top: 7px; justify-content: space-between; }
.air-review button, .air-review select { font: inherit; color: #c7e7f5; background: #143147; border: 1px solid #385970; border-radius: 4px; padding: 3px 6px; }
.air-review button { cursor: pointer; }
.air-review button[aria-pressed="true"] { border-color: #6fd7e7; background: #11516b; color: #fff; }
.co-legend { font-size: 11px; }
.co-legend i { flex: 1; height: 4px; background: linear-gradient(90deg,#2383b5,#ff8849); }
.thermal-legend i { background: linear-gradient(90deg,#193399,#1effff,#f9fd00,#ff6600,#f00); }
.cooling-legend i { background: linear-gradient(90deg,#267bc3,#ffc178); }
.return-legend i { background: linear-gradient(90deg,#4e9cbd,#ff914e); }
.air-note { color: #a8c4d5; }
</style>
