/** Independent, illustrative loading cycle. No site calibration or background exposure. */
export const loadingDemo = {
  areaM2: 60, cellM: 2, sourceMgPerS: 80, loadingSeconds: 60, haulSeconds: 30, endSeconds: 120,
} as const

export type DustCase = 'baseline' | 'increased'
export type DustRoute = { start: number; end: number }

export function muckingDustProfile(route: DustRoute, truckStart: number, seconds: number,
  flow: Record<DustCase, number>, caseId: DustCase) {
  const { areaM2, cellM, sourceMgPerS, loadingSeconds, haulSeconds, endSeconds } = loadingDemo
  const cells = 1 + (route.end - route.start) / cellM
  if (!Number.isInteger(cells) || cells < 2 || cells > 500 || !Number.isFinite(truckStart) ||
    truckStart < route.start || truckStart > route.end) throw Error('装渣点和运输路线无法对齐')
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > endSeconds) throw Error('装渣演练时刻为 0–120 整秒')
  if (caseId !== 'baseline' && caseId !== 'increased') throw Error('请选择已有的风量对照')
  const volume = areaM2 * cellM
  // Well-mixed cells, 1 s upwind mass balance. The return flows toward decreasing mileage.
  function run(q: number) {
    const exchanged = q / volume
    if (!Number.isFinite(q) || q <= 0 || exchanged > 1) throw Error('当前风量超出扬尘示例的计算范围')
    const c = Array<number>(cells).fill(0)
    let outMg = 0
    for (let t = 0; t < seconds; t++) {
      outMg += c[0]! * q
      for (let i = 0; i < cells; i++) c[i] = (1 - exchanged) * c[i]! + exchanged * (c[i + 1] ?? 0)
      if (t < loadingSeconds) c[cells - 1] += sourceMgPerS / volume
    }
    return { c, outMg }
  }
  const baseline = run(flow.baseline), increased = run(flow.increased)
  const samples = baseline.c.map((value, i) => ({ station: route.start + i * cellM,
    baseline: value, increased: increased.c[i]! }))
  const travel = Math.min(1, Math.max(0, (seconds - loadingSeconds) / haulSeconds))
  const truck = truckStart + (route.start - truckStart) * travel
  const nearest = (station: number) => samples.reduce((best, sample) =>
    Math.abs(sample.station - station) < Math.abs(best.station - station) ? sample : best)
  const peak = samples.reduce((best, s) => s[caseId] >= best[caseId] ? s : best)
  return { seconds, flow, caseId, truck, loader: route.end, atTruck: nearest(truck), peak, samples,
    load: Math.min(seconds / loadingSeconds, 1), outMg: { baseline: baseline.outMg, increased: increased.outMg },
    phase: seconds === 0 ? '开始装渣' : seconds < loadingSeconds ? '装渣扬尘' : travel < 1 ? '停装外运' : '车辆抵达路线起点' }
}

export type MuckingDustProfile = ReturnType<typeof muckingDustProfile>
export function dustValue(value: number) { return value > 0 && value < .005 ? '<0.005' : value.toFixed(2) }
