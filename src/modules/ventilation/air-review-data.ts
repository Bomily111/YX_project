interface CoSnapshot {
  t: number
  x: number[]
  c_ppm: number[]
}
interface CoBranch {
  times: number[]
  history: Record<string, number[]>
  snapshots: CoSnapshot[]
}

export const CO_REVIEW_SOURCE = '/data/ventilation/co_transport_results.json'
export const THERMAL_REVIEW_SOURCE = '/data/ventilation/transient_thermal_monitors.json'

export function rightBoreCoReview(source: unknown) {
  const branch = (source as { Right?: CoBranch } | undefined)?.Right
  if (!branch?.times?.length || !branch.snapshots?.length || !branch.history) throw Error('右洞 CO 示意数据不可用')
  const distances = branch.snapshots[0].x
  if (!distances.length || distances.some((x, i) => !Number.isFinite(x) || x < 0 || (i > 0 && x <= distances[i - 1]))) {
    throw Error('CO 沿程位置无效')
  }
  const monitors = Object.entries(branch.history)
  if (!monitors.length || monitors.some(([, values]) => values.length !== branch.times.length)) throw Error('CO 测点时序长度不一致')
  return branch.snapshots.map((snapshot, index) => {
    const sampleIndex = branch.times.indexOf(snapshot.t)
    if (sampleIndex < 0 || (index > 0 && snapshot.t <= branch.snapshots[index - 1].t) ||
        snapshot.x.length !== distances.length || snapshot.x.some((x, i) => x !== distances[i]) ||
        snapshot.c_ppm.length !== distances.length || snapshot.c_ppm.some(value => !Number.isFinite(value) || value < 0)) {
      throw Error('CO 沿程快照与时序基准不一致')
    }
    const peakIndex = snapshot.c_ppm.reduce((best, value, i, samples) => value > samples[best] ? i : best, 0)
    const readings = monitors.map(([name, values]) => ({ name, ppm: values[sampleIndex] }))
    if (readings.some(({ ppm }) => !Number.isFinite(ppm) || ppm < 0)) throw Error('CO 测点读数无效')
    return {
      seconds: snapshot.t,
      distances,
      concentrations: snapshot.c_ppm,
      peak: { distanceM: distances[peakIndex], ppm: snapshot.c_ppm[peakIndex] },
      readings,
    }
  })
}

export function rightBoreThermalReview(source: unknown) {
  const data = source as { times_s?: number[]; T_outlet_right_K?: number[] }
  const seconds = data?.times_s
  const kelvin = data?.T_outlet_right_K
  if (!seconds?.length || !kelvin || kelvin.length !== seconds.length ||
      seconds.some((value, i) => !Number.isFinite(value) || (i > 0 && value <= seconds[i - 1])) ||
      !kelvin.every(Number.isFinite)) throw Error('右洞出口温度时序无效')
  return { seconds, celsius: kelvin.map(value => value - 273.15) }
}
