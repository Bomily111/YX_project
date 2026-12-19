<template>
  <div class="scan" data-testid="scan-space">
    <p v-if="review.issue.value" role="alert">{{ review.issue.value }}</p>
    <template v-else-if="current">
      <p>{{ review.template }} · {{ review.grade ? '设计围岩 ' + review.grade + ' 级' : '围岩等级待查' }}</p>
      <p class="muted">YK1+346 点云 · 异源装配示意</p>
      <h4>{{ frame ? '钢架榀位' : '开挖轮廓 · 间隔 0.5 m' }} · 径向差</h4>
      <div class="matrix" :style="{ gridTemplateColumns: '42px repeat(' + review.rings.value.length + ', 1fr)' }">
        <span>部位</span>
        <span v-for="(_, i) in review.rings.value" :key="i">{{ i + 1 }}</span>
        <template v-for="sector in sectors" :key="sector">
          <span>{{ sector }}</span>
          <button v-for="(ring, i) in review.rings.value" :key="i" type="button"
            :aria-label="`第${i+1}${frame ? '榀' : '断面'}${sector}`" :disabled="!sample(ring, sector)"
            :title="`${chainageService.format(+ring.station.toFixed(2))} · ${ring.reason ?? (sample(ring, sector) ? '查看该部位径向差最小处' : '样本不足')}`"
            :class="{ chosen: ring === current.ring && sector === current.ray.sector }"
            :style="{ background: shade(sample(ring, sector)?.offset) }" @click="review.select(ring, sample(ring, sector)!)" />
        </template>
      </div>
      <div class="key"><span>{{ min.toFixed(2) }}</span><i/><span>{{ max.toFixed(2) }} m</span><em/>缺测或混杂</div>
      <h4>第 {{ review.rings.value.indexOf(current.ring) + 1 }} {{ frame ? '榀' : '断面' }} · 约 {{ chainageService.format(+current.ring.station.toFixed(2)) }}</h4>
      <svg viewBox="-7.5 -7.5 15 10.6" aria-label="面向掌子面的钢架与岩壁采样断面">
        <path d="M0 -7 V2 M-7 0 H7" stroke="#324757" stroke-width=".04" stroke-dasharray=".2 .2"/>
        <path :d="path('reference')" stroke="#afc9ff" :stroke-dasharray="frame ? '.28 .17' : undefined"/>
        <path v-if="frame" :d="path('arch')" stroke="#ffbb5e"/>
        <path :d="path('wall')" stroke="#55f2eb"/>
        <path :d="`M${xy(current.ray.angle, current.ray.target!)} L${xy(current.ray.angle, current.ray.wall!)}`"
          stroke="#ff7455" stroke-width=".22"/>
        <circle v-for="(r, i) in [current.ray.target!, current.ray.wall!]" :key="i"
          :cx="xy(current.ray.angle, r)[0]" :cy="xy(current.ray.angle, r)[1]" r=".15" fill="#fff"/>
      </svg>
      <div class="legend"><span>扫描</span> <span v-if="frame">钢架</span> <span>设计轮廓</span></div>
      <p class="reading" data-testid="scan-reading">{{ current.ray.sector }} · 径向差 {{ current.ray.offset!.toFixed(2) }} m</p>
      <p class="muted">点云半径减{{ frame ? '钢架外缘' : '设计轮廓' }}半径。外围岩体按设计轮廓示意，仅供模型对照。</p>
    </template>
    <p v-else>正在沿钢架位置提取扫描断面…</p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { sectors, type scanRing } from '@/modules/blast/scan-sections'
import type { installScanSpaceReview } from '@/platform/tasks/ScanSpaceReview'
import { chainageService } from '@/platform/coordinates/ChainageService'
const props = defineProps<{ review: ReturnType<typeof installScanSpaceReview> }>()
const current = computed(() => props.review.chosen.value)
const frame = computed(() => props.review.mode.value === 'frame')
const values = computed(() => props.review.rings.value.flatMap(ring => sectors.flatMap(s => sample(ring, s)?.offset ?? [])))
const min = computed(() => Math.min(...values.value))
const max = computed(() => Math.max(...values.value))
function sample(ring: ReturnType<typeof scanRing>, sector: string) {
  return ring.rays.filter(r => r.sector === sector && r.offset !== null).sort((a,b) => a.offset! - b.offset!)[0]
}
function shade(value?: number | null) {
  if (value == null) return '#233949'
  const t = (value - min.value) / (max.value - min.value || 1)
  return t < .25 ? '#da7055' : t < .5 ? '#eaa665' : t < .75 ? '#d5d7aa' : '#58c7c9'
}
const xy = (angle: number, r: number) => [r * Math.sin(angle * Math.PI / 180), -r * Math.cos(angle * Math.PI / 180)]
function path(key: 'reference' | 'arch' | 'wall') {
  return current.value?.ring.rays.map((r, i, all) => r[key] === null ? '' :
    (all[i - 1]?.[key] == null ? 'M' : 'L') + xy(r.angle, r[key]!)).join(' ')
}
</script>

<style scoped>
.scan { font-size: 12px; color: #d6e9ef; line-height: 1.55 }
.scan p { margin: 3px 0 }
.scan h4 { font-size: 13px; margin: 11px 0 6px; color: #e6f7ff }
.matrix { display: grid; align-items: center; gap: 3px; text-align: center; font-size: 11px }
.matrix button { height: 13px; border-radius: 2px; border: none; cursor: pointer; padding: 0 }
.matrix button:disabled { cursor: default }
.matrix button.chosen { outline: 2px solid white }
svg { width: 100%; max-height: 165px; display: block }
path { fill: none; stroke-width: .11 }
.muted, .key { color: #9bbaca }
.key, .legend { display: flex; gap: 6px; align-items: center; font-size: 11px; margin-top: 6px }
.key i { flex: 1; height: 6px; background: linear-gradient(to right,#da7055,#eaa665,#d5d7aa,#58c7c9) }
.key em { background: #233949; width: 12px; height: 9px; margin-left: 8px }
.legend { justify-content: space-evenly }
.legend span:first-child { color: #55f2eb }
.legend span:nth-child(2) { color: #ffbb5e }
.legend span:last-child { color: #afc9ff }
.reading { padding: 5px 0; font-size: 14px; color: #ffcf92; font-weight: bold }
</style>
