/** Task-level goals separate the user's judgement problem from visual operations. */
export const blastAirVisualGoals = ['supply-layout', 'concentration-impact', 'wind-coverage', 'thermal-distribution', 'cooling-effect', 'dispatch-route', 'mucking-dust', 'restore'] as const
export type BlastAirVisualGoal = typeof blastAirVisualGoals[number]
export type ActiveAirVisualGoal = Exclude<BlastAirVisualGoal, 'restore'>
export type AirRange = { start: number; end: number }

export const blastAirGoalLabels: Record<ActiveAirVisualGoal, string> = {
  'supply-layout': '送风布置 · 风机、风筒出口、掌子面',
  'concentration-impact': '回风浓度 · 当前算例沿程采样',
  'wind-coverage': '风流覆盖 · 稳态风速与方向',
  'thermal-distribution': '热场分布 · 当前近似温度时间片',
  'cooling-effect': '制冷效果 · 同站同秒两工况',
  'dispatch-route': '出渣路线 · CO 采样区与车辆',
  'mucking-dust': '装渣二次扬尘 · 沿程增量演练',
}

export function selectConcentrationScope(chainage: number, sites: readonly number[], zones: readonly AirRange[]) {
  const zone = zones.find(item => chainage >= item.start && chainage <= item.end)
    ?? [...zones].sort((a, b) => (b.end - b.start) - (a.end - a.start))[0]
  return { zone, range: zone ?? { start: Math.min(...sites), end: Math.max(...sites) },
    strategy: zone ? 'above-reference-segment' as const : 'sample-profile' as const }
}

export function selectCoolingScope(samples: readonly { chainage: number; deltaC: number }[], current: number, requested?: number) {
  if (!samples.length) throw Error('当前制冷对照无共同采样站')
  const strongest = samples.reduce((best, sample) => sample.deltaC > best.deltaC ? sample : best)
  const selected = requested === undefined
    ? strongest.deltaC > 0 ? strongest : samples.find(sample => sample.chainage === current) ?? samples[0]
    : samples.find(sample => sample.chainage === requested)
  if (!selected) throw Error('当前制冷对照无指定采样站')
  return { selected: selected.chainage, strongest: strongest.chainage, maxDeltaC: strongest.deltaC,
    strategy: strongest.deltaC > 0 ? 'paired-cooling' as const : 'no-cooling-difference' as const }
}

export function selectDispatchScope(route: AirRange, zones: readonly AirRange[]) {
  const distance = (zone: AirRange) => Math.max(zone.start - route.end, route.start - zone.end, 0)
  const intersections = zones.flatMap(zone => {
    const start = Math.max(route.start, zone.start), end = Math.min(route.end, zone.end)
    return start < end ? [{ start, end }] : []
  })
  const nearest = zones.length ? zones.reduce((best, zone) => distance(zone) < distance(best) ? zone : best) : undefined
  if (intersections.length || !nearest) return { range: route, intersections, nearest, gap: undefined, distanceM: nearest ? distance(nearest) : undefined,
    strategy: intersections.length ? 'route-overlap' as const : 'route-no-zone' as const }
  // Include the nearest boundary and full vehicle route; the rest of the zone remains on the profile chart.
  const boundary = nearest.end <= route.start ? nearest.end : nearest.start
  const routeBoundary = boundary <= route.start ? route.start : route.end
  return { range: { start: Math.min(route.start, boundary), end: Math.max(route.end, boundary) }, intersections, nearest,
    distanceM: distance(nearest), gap: { start: Math.min(boundary, routeBoundary), end: Math.max(boundary, routeBoundary) },
    strategy: distance(nearest) === 0 ? 'route-boundary' as const : 'route-nearest-zone' as const }
}
