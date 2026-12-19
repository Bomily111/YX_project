import type { Viewer } from 'cesium'
import { shallowReadonly, shallowRef } from 'vue'
import { fetchHandoffDemoCycle, type HandoffDemoCycle, type HandoffEventKind } from '@/services/api/client'
import { installMuckingScene } from '@/modules/dispatch/mucking-scene'
import type { AirObservations } from './BlastAirReview'
import type { AirReviewLabels } from './ConstructionReviewLabelLayout'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { describeSteadyWind } from '@/modules/ventilation/steady-wind-review'
import { selectDispatchScope } from './BlastAirVisualGoals'

const phases = ['blast', 'fan-start', 'sampling', 'handoff'] as const
const labels = { blast: '起爆', 'fan-start': '启风', sampling: '采样', handoff: '交接' }
const pending = '现场出渣待确认。还需同循环的气体、粉尘和温度实测、爆后检查及班组签认。'

function compareRouteAir(route: { start: number; end: number }, air?: AirObservations) {
  const reading = air?.pollutants?.co
  const zones = reading?.aboveReferenceM
  if (!reading || !zones) return
  const { intersections: overlap, distanceM: nearestM } = selectDispatchScope(route, zones)
  const formatSpan = (span: typeof route) => `${chainageService.format(span.start)}–${chainageService.format(span.end)}`
  const scope = `回风算例第 ${reading.seconds} 秒、${reading.flow[reading.caseId]} m³/s，车辆演练路线 ${formatSpan(route)}`
  const note = overlap.length ? `与 CO 超线采样区重叠于 ${overlap.map(formatSpan).join('、')}`
    : nearestM === undefined ? '所在算例的沿程样本均在线内'
      : nearestM > 0 ? `距最近的 CO 超线采样区 ${+nearestM.toFixed(2)} m` : '触及 CO 超线采样区边界'
  return { route, overlap, nearestM, seconds: reading.seconds, flow: reading.flow[reading.caseId], summary: `${scope}，${note}。` }
}

function handoffBrief(air: AirObservations | undefined, route: ReturnType<typeof compareRouteAir>, vehicleStatus?: string) {
  const co = air?.pollutants?.co
  const cooling = air?.cooling
  const concentration = (value: number) => value > 0 && value < .01 ? '<0.01' : value.toFixed(2)
  const limits = co?.reference.status === 'simulated-reference-comparison' ? co.reference.cases.map(test =>
    `${co.flow[test.caseId]} m³/s ${test.allSitesWithin ? '沿程样本均在参考线内' : '仍有超线样本'}`) : []
  const compare = limits.length ? `${limits.join('，')}。` : ''
  const routeText = route?.overlap.length ? `车辆路线的 CO 超线重叠段为 ${route.overlap.map(({ start, end }) =>
    `${chainageService.format(start)}–${chainageService.format(end)}`).join('、')}。`
    : route?.nearestM === 0 ? '演练路线触及 CO 超线采样区边界。'
      : route?.nearestM ? `演练路线距最近超参考线采样区 ${+route.nearestM.toFixed(2)} m。` : ''
  return [
    co && `回风算例第 ${co.seconds} 秒，${chainageService.format(co.chainage)} 在 ${co.flow.baseline}／${co.flow.increased} m³/s 下的 CO 为 ${concentration(co.at.baseline)}／${concentration(co.at.increased)} mg/m³。${compare}`,
    routeText,
    cooling && `制冷对照第 ${cooling.seconds} 秒，${chainageService.format(cooling.chainage)} 为 ${cooling.ventilationC.toFixed(2)} → ${cooling.cooledC.toFixed(2)} °C。`,
    `${vehicleStatus ? `当前${vehicleStatus}。` : ''}现场出渣待确认，需补同循环实测、爆后检查和签认。`,
  ].filter(Boolean).join('\n')
}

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
    const sustained = reference.status === 'simulated-reference-comparison' && reference.cases.every(entry => entry.firstSustainedSampleSeconds !== undefined)
      ? `两档算例分别从第 ${reference.cases[0].firstSustainedSampleSeconds} 秒和第 ${reference.cases[1].firstSustainedSampleSeconds} 秒起，后续全段样本维持在线值以内。` : ''
    const zones = result.aboveReferenceM?.map(zone => `${chainageService.format(zone.start)}–${chainageService.format(zone.end)}`).join('、')
    const range = zones ? `${flow[result.caseId]} m³/s 的超线采样区段为 ${zones}。` : ''
    const pendingReference = reference.status !== 'simulated-reference-comparison' ? reference.reason : ''
    return `回风示例第 ${seconds} 秒，${chainageService.format(chainage)} 的 ${name} 在 ${flow.baseline} 与 ${flow.increased} m³/s 下分别为 ${at.baseline.toFixed(2)}、${at.increased.toFixed(2)} mg/m³。${check}${range}${sustained}${pendingReference}`
  })
  return [
    co && `CO 模拟第 ${co.seconds / 60} 分钟，全程峰值 ${co.ppm.toFixed(2)} ppm，距掌子面 ${co.distanceM} m。${outletNote}`,
    air?.wind && describeSteadyWind(air.wind),
    heat && `独立热场第 ${heat.seconds} 秒，右洞出口 ${heat.outletC.toFixed(2)} °C。`,
    cooling && `制冷对照示例第 ${cooling.seconds} 秒，${chainageService.format(cooling.chainage)} 仅通风为 ${cooling.ventilationC.toFixed(2)} °C，加制冷为 ${cooling.cooledC.toFixed(2)} °C。`,
    ...pollutantNotes,
  ].filter(Boolean).join('\n')
}

let active: ReturnType<typeof installMuckingReview> | undefined
export function currentMuckingReview(taskId: string) {
  return active?.taskId === taskId ? active : undefined
}

export function installMuckingReview(viewer: Viewer, taskId: string, tunnelId: string | null, face: number, initialAir?: AirObservations, labelLayout?: AirReviewLabels) {
  const cycle = shallowRef<HandoffDemoCycle | null>(null)
  const message = shallowRef('正在读取演练记录…')
  const routeAir = shallowRef<ReturnType<typeof compareRouteAir>>()
  const air = shallowRef(initialAir)
  const state = shallowRef<{
    kind: HandoffEventKind; label: string; minute: number; eventStation: number; referenceId: string
    fan: string; vehicles: string; stations: { loader: number; truck: number }
  }>()
  const controller = new AbortController()
  let scene: ReturnType<typeof installMuckingScene> | undefined
  let eventLayout: typeof state.value
  let shownCO: NonNullable<AirObservations['pollutants']>['co']
  function updateAir(next?: AirObservations) {
    air.value = next
    if (!scene || shownCO === next?.pollutants?.co) return
    shownCO = next?.pollutants?.co
    routeAir.value = compareRouteAir(scene.route, next)
    scene.markOverlaps(routeAir.value?.overlap ?? [])
  }
  function select(kind: HandoffEventKind) {
    const event = cycle.value?.events.find(item => item.kind === kind)
    if (!event || !scene || controller.signal.aborted) throw Error('当前演练记录中无可用的对应工序')
    const planned = kind === 'handoff'
    state.value = { kind, label: labels[kind], minute: event.minute, eventStation: event.station, referenceId: event.referenceId,
      fan: kind === 'blast' ? '等待启风记录' : '演练持续通风',
      vehicles: planned ? '装运位置预演' : '车辆待命示意', stations: scene.show(planned) }
    eventLayout = state.value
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
      scene = installMuckingScene(viewer, face, labelLayout)
      updateAir(air.value)
      cycle.value = data
      select(data.events[data.events.length - 1].kind)
      message.value = ''
    } catch {
      scene?.dispose()
      scene = undefined
      cycle.value = null
      state.value = undefined
      routeAir.value = undefined
      if (!controller.signal.aborted) message.value = '演练记录或车辆场景暂时无法读取。'
    } finally {
      clearTimeout(timeout)
    }
  }
  const ready = load()
  const review = {
    taskId, cycle, message, state, routeAir, air: shallowReadonly(air), ready, select, updateAir, locate: (target?: 'vehicles' | 'route') => scene?.locate(target),
    visualContext() {
      const placement = scene, base = eventLayout
      if (!placement || !base || !routeAir.value) return undefined
      return { route: placement.route, stations: base.stations, event: base.kind, routeAir: routeAir.value,
        positionAt: placement.positionAt, setRouteEmphasis: placement.setRouteEmphasis,
        previewDust(profile?: Parameters<typeof placement.previewDust>[0]) {
          if (controller.signal.aborted || eventLayout !== base) return
          placement.previewDust(profile)
          state.value = profile ? { ...base, vehicles: `${profile.phase}预演`, stations: { loader: profile.loader, truck: profile.truck } } : base
        } }
    },
    inspect() {
      const at = state.value
      const phase = at ? `演练在起爆后 ${at.minute} 分钟记录${at.label}，${at.fan}，${at.vehicles}。` : message.value
      return { cycleCode: cycle.value?.cycleCode, sourceKind: cycle.value?.sourceKind, at, air: air.value, routeAir: routeAir.value,
        fieldDispatch: 'unconfirmed', brief: handoffBrief(air.value, routeAir.value, at?.vehicles),
        summary: [airObservationText(air.value), routeAir.value?.summary, phase + pending].filter(Boolean).join('\n') }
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
