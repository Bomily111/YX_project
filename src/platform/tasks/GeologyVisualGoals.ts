export const geologyVisualGoals = ['grade-comparison', 'anomaly-evidence', 'support-relation', 'restore'] as const
export type GeologyVisualGoal = typeof geologyVisualGoals[number]
export type ActiveGeologyGoal = Exclude<GeologyVisualGoal, 'restore'>
export type GeologyRange = { start: number; end: number }
type GradeSpan = GeologyRange & { label: string }
export type GeologyAnomaly = GradeSpan & { color?: string }

export const geologyGoalLabels: Record<ActiveGeologyGoal, string> = {
  'grade-comparison': '设计与融合分级对照',
  'anomaly-evidence': '同里程物探解释对照',
  'support-relation': '异常区与开挖、初支关系',
}

export function spanDistance(station: number, span: GeologyRange) {
  return Math.max(span.start - station, station - span.end, 0)
}

export function compareSpans(left: GeologyRange, right: GeologyRange) {
  const start = Math.max(left.start, right.start), end = Math.min(left.end, right.end)
  return { overlap: start < end ? { start, end } : undefined, distanceM: Math.max(start - end, 0) }
}

export function selectGradeComparison(design: readonly GradeSpan[], fused: readonly GradeSpan[], current: number, requested?: number) {
  const all = design.flatMap(d => fused.flatMap(f => {
    const { overlap } = compareSpans(d, f)
    return overlap ? [{ ...overlap, design: d.label, fused: f.label }] : []
  }))
  const station = requested ?? current
  const differences = all.filter(span => span.design !== span.fused)
  const eligible = requested === undefined ? (differences.length ? differences : all) : all.filter(span =>
    span.start <= station && station < span.end || station === span.end && !all.some(other => other.start === station))
  if (!eligible.length) throw Error('所选站位缺少可配对的设计和融合分级')
  const span = eligible.reduce((best, item) => spanDistance(station, item) < spanDistance(station, best) ? item : best)
  return { range: { start: span.start, end: span.end }, station: requested ?? (span.start + span.end) / 2,
    strategy: span.design === span.fused ? 'grade-agreement' as const : 'grade-difference' as const, design: span.design, fused: span.fused }
}

export function selectAnomalyEvidence(anomalies: readonly GeologyAnomaly[], current: number, requested: number | undefined, coverage: GeologyRange) {
  const at = requested ?? current
  const nearest = anomalies.length ? anomalies.reduce((best, item) => spanDistance(at, item) < spanDistance(at, best) ? item : best) : undefined
  const station = requested ?? (nearest ? (nearest.start + nearest.end) / 2 : Math.min(coverage.end, Math.max(coverage.start, current)))
  if (spanDistance(station, coverage)) throw Error('当前观察站位超出 TSP 解释范围')
  const atAnomaly = nearest && spanDistance(station, nearest) === 0
  const range = atAnomaly ? nearest : { start: Math.max(coverage.start, station - 5), end: Math.min(coverage.end, station + 5) }
  return { station, range: { start: range.start, end: range.end }, anomaly: nearest,
    strategy: atAnomaly ? 'registered-anomaly' as const : 'local-slice' as const, anomalyDistanceM: nearest ? spanDistance(station, nearest) : undefined }
}

export const GEOLOGY_SLICE_SOURCE = '/data/rock/yk2244-geology-slices.json'
type TspSlice = { station: number; count: number; vp: number; vs: number; ratio: number; anomalyP90: number; integrity: number[]; hardness: number[] }
type TemSlice = { station: number; count: number; mean: number; min: number; max: number; low: number }
type FusedSlice = { station: number; counts: number[] }
export type GeologySlices = { schema: 1; anchor: 2244; threshold: number; tsp: TspSlice[]; tem: TemSlice[]; fused: FusedSlice[]; basis: string; source: Record<string, string> }
const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value)
const classCounts = (values: unknown, total?: number) => Array.isArray(values) && values.length === 5 &&
  values.every(value => Number.isInteger(value) && value >= 0) && (total === undefined ? values.some(value => value > 0) : values.reduce((sum, value) => sum + value, 0) === total)
export function parseGeologySlices(raw: unknown): GeologySlices {
  const data = raw as GeologySlices
  const ordered = (items: { station: number }[]) => Array.isArray(items) && items.length > 1 &&
    items.every((item, index) => finite(item?.station) && (!index || item.station > items[index - 1].station))
  if (data?.schema !== 1 || data.anchor !== 2244 || !finite(data.threshold) || !data.basis || !data.source ||
    !ordered(data.tsp) || !ordered(data.tem) || !ordered(data.fused) || !data.tsp.every(row =>
      [row.vp, row.vs, row.ratio, row.anomalyP90].every(finite) && Number.isInteger(row.count) && row.count > 0 &&
      classCounts(row.integrity, row.count) && classCounts(row.hardness, row.count)) ||
    !data.tem.every(row => [row.mean, row.min, row.max].every(finite) && row.min <= row.mean && row.mean <= row.max &&
      Number.isInteger(row.count) && row.count > 0 && Number.isInteger(row.low) && row.low >= 0 && row.low <= row.count) ||
    !data.fused.every(row => classCounts(row.counts))) throw Error('围岩离散断面统计未通过校验')
  return data
}

export function geologySliceAt(data: GeologySlices, station: number) {
  const nearest = <T extends { station: number }>(rows: T[]) => station >= Math.max(data.anchor, rows[0].station) && station <= rows.at(-1)!.station
    ? rows.reduce((best, item) => Math.abs(item.station - station) < Math.abs(best.station - station) ? item : best) : undefined
  const tsp = nearest(data.tsp), tem = nearest(data.tem), fused = nearest(data.fused)
  return { station, source: GEOLOGY_SLICE_SOURCE, basis: data.basis,
    tsp: tsp && { ...tsp, fracturedPct: 100 * tsp.integrity.slice(0, 3).reduce((a, b) => a + b, 0) / tsp.count,
      hardPct: 100 * (tsp.hardness[3] + tsp.hardness[4]) / tsp.count },
    tem: tem && { ...tem, threshold: data.threshold, lowPct: 100 * tem.low / tem.count },
    fused: fused && { ...fused, valid: fused.counts.slice(1).reduce((a, b) => a + b, 0) },
  }
}
