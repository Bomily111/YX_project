import type { Viewer } from 'cesium'
import { shallowRef } from 'vue'
import { fetchHandoffDemoCycle, type HandoffDemoCycle, type HandoffEventKind } from '@/services/api/client'
import { installMuckingScene } from '@/modules/dispatch/mucking-scene'
import type { AirObservations } from './BlastAirReview'
import { chainageService } from '@/platform/coordinates/ChainageService'

const phases = ['blast', 'fan-start', 'sampling', 'handoff'] as const
const labels = { blast: '起爆', 'fan-start': '启风', sampling: '采样', handoff: '交接' }
const pending = '现场出渣待确认。还需同循环的气体、粉尘和温度实测、爆后检查及班组签认。'

function usableCycle(cycle: HandoffDemoCycle, face: number) {
  return cycle.sourceKind === 'demo' && cycle.chainageM === face && !!cycle.cycleCode &&
    Array.isArray(cycle.events) && cycle.events.length > 0 && cycle.events.length <= phases.length &&
    cycle.events.every((e, i, all) => e?.kind === phases[i] && Number.isFinite(e.minute) &&
      (i === 0 ? e.minute === 0 : e.minute >= all[i-1].minute) && Number.isFinite(e.station) && !!e.referenceId)
}

export function airObservationText(air?: AirObservations) {
  const co = air?.co, heat = air?.temperature
  const cooling = air?.cooling
  const outlet = co?.outletPpm
  const outletNote = outlet !== undefined && co && outlet < co.ppm
    ? `同期洞口为 ${outlet > 0 && outlet < .01 ? '<0.01' : outlet.toFixed(2)} ppm，单看洞口会低估沿程峰值。` : ''
  const pollutantNotes = Object.values(air?.pollutants ?? {}).map(result => {
    const { at, chainage, seconds, flow, name, reference } = result
    const check = reference.status === 'simulated-reference-comparison' ? reference.cases.map(entry =>
      `${flow[entry.caseId]} m³/s 工况${entry.allSitesWithin ? '全段样本均低于或等于' : '有样本超过'}参考线`).join('，') + '。' : ''
    return `回风示例第 ${seconds} 秒，${chainageService.format(chainage)} 的${name}在 ${flow.baseline} 与 ${flow.increased} m³/s 下分别为 ${at.baseline.toFixed(2)}、${at.increased.toFixed(2)} mg/m³。${check}`
  })
  return [
    co && `CO 模拟第 ${co.seconds / 60} 分钟，全程峰值 ${co.ppm.toFixed(2)} ppm，距掌子面 ${co.distanceM} m。${outletNote}`,
    heat && `独立热场第 ${heat.seconds} 秒，右洞出口 ${heat.outletC.toFixed(2)} °C。`,
    cooling && `制冷对照示例第 ${cooling.seconds} 秒，${chainageService.format(cooling.chainage)} 仅通风为 ${cooling.ventilationC.toFixed(2)} °C，加制冷为 ${cooling.cooledC.toFixed(2)} °C。`,
    ...pollutantNotes,
  ].filter(Boolean).join('')
}

let active: ReturnType<typeof installMuckingReview> | undefined
export function currentMuckingReview(taskId: string) {
  return active?.taskId === taskId ? active : undefined
}

export function installMuckingReview(viewer: Viewer, taskId: string, tunnelId: string | null, face: number) {
  const cycle = shallowRef<HandoffDemoCycle | null>(null)
  const message = shallowRef('正在读取演练记录…')
  const state = shallowRef<{
    kind: HandoffEventKind; label: string; minute: number; eventStation: number; referenceId: string
    fan: string; vehicles: string; stations: { loader: number; truck: number }
  }>()
  const controller = new AbortController()
  let scene: ReturnType<typeof installMuckingScene> | undefined
  function select(kind: HandoffEventKind) {
    const event = cycle.value?.events.find(item => item.kind === kind)
    if (!event || !scene || controller.signal.aborted) throw Error('当前演练记录中无可用的对应工序')
    const planned = kind === 'handoff'
    state.value = { kind, label: labels[kind], minute: event.minute, eventStation: event.station, referenceId: event.referenceId,
      fan: kind === 'blast' ? '等待启风记录' : '演练持续通风',
      vehicles: planned ? '装运位置预演' : '车辆待命示意', stations: scene.show(planned) }
  }
  async function load() {
    if (!tunnelId) { message.value = '当前工点暂无演练记录。'; return }
    const timeout = setTimeout(() => {
      controller.abort()
      message.value = '读取演练记录超时，可重新进入交接节点。'
    }, 8000)
    try {
      const data = await fetchHandoffDemoCycle(tunnelId, face, controller.signal)
      if (controller.signal.aborted) return
      if (!data) { message.value = '当前工点暂无演练记录。'; return }
      if (!usableCycle(data, face)) { message.value = '演练事件或里程未通过核对。'; return }
      scene = installMuckingScene(viewer, face)
      cycle.value = data
      select(data.events[data.events.length - 1].kind)
      message.value = ''
    } catch {
      if (!controller.signal.aborted) message.value = '演练记录或车辆场景暂时无法读取。'
    } finally {
      clearTimeout(timeout)
    }
  }
  const ready = load()
  const review = {
    taskId, cycle, message, state, ready, select, locate: () => scene?.locate(),
    inspect(air?: AirObservations) {
      const at = state.value
      const phase = at ? `演练在起爆后 ${at.minute} 分钟记录${at.label}，${at.fan}，${at.vehicles}。` : message.value
      return { cycleCode: cycle.value?.cycleCode, sourceKind: cycle.value?.sourceKind, at, air,
        fieldDispatch: 'unconfirmed', summary: airObservationText(air) + phase + pending }
    },
    dispose() {
      controller.abort()
      if (active === review) active = undefined
      scene?.dispose()
    },
  }
  active = review
  return review
}
