export const RETURN_AIR_SOURCE = '/data/ventilation/yk4000-return-air-comparison.json'
export const returnAirPollutants = ['co', 'no2', 'dust'] as const
export const returnAirCases = ['baseline', 'increased'] as const
export type ReturnAirPollutant = typeof returnAirPollutants[number]
export type ReturnAirCase = typeof returnAirCases[number]
export type ReturnAirChartView = 'time' | 'profile'
export const returnAirNames = { co: 'CO', no2: 'NO₂', dust: '呼吸性粉尘' }
type ReturnAirData = {
  schema: 1
  kind: 'return-air-dilution-demo'
  direction: 'decreasing-yk-return'
  unit: 'mg/m³'
  range: [number, number]
  face: number
  sites: number[]
  seconds: number[]
  flow: Record<ReturnAirCase, number>
  samples: Record<ReturnAirPollutant, Record<ReturnAirCase, number[][]>>
}

export function parseReturnAirData(raw: unknown, face: number) {
  const sample = raw as ReturnAirData
  if (sample?.schema !== 1 || sample.kind !== 'return-air-dilution-demo' || sample.unit !== 'mg/m³' ||
      sample.direction !== 'decreasing-yk-return' || sample.face !== face || sample.range?.[1] !== face ||
      !Number.isFinite(sample.range[0]) || sample.range[0] >= face ||
      !Array.isArray(sample.sites) || sample.sites.length < 2 || !sample.sites.every((s, i, all) =>
        Number.isFinite(s) && s > sample.range[0] && s < face && (i === 0 || s < all[i - 1])) ||
      !Array.isArray(sample.seconds) || sample.seconds.length < 2 || sample.seconds[0] !== 0 ||
      !sample.seconds.every((s, i, all) => Number.isFinite(s) && (i === 0 || s > all[i - 1])) ||
      !returnAirCases.every(c => Number.isFinite(sample.flow?.[c]) && sample.flow[c] > 0) ||
      sample.flow.baseline >= sample.flow.increased ||
      !returnAirPollutants.every(pollutant => returnAirCases.every(c => {
        const frames = sample.samples?.[pollutant]?.[c]
        return Array.isArray(frames) && frames.length === sample.seconds.length && frames.every(frame =>
          Array.isArray(frame) && frame.length === sample.sites.length && frame.every(v => Number.isFinite(v) && v >= 0)) &&
          frames[0].some(value => value > 0)
      }))) throw Error('通风稀释示例的工段、风量或浓度数据不完整')
  if (returnAirPollutants.some(p => sample.samples[p].baseline[0].some((value, index) => value !== sample.samples[p].increased[0][index]))) {
    throw Error('两种风量工况的初始浓度不同')
  }
  return sample
}

export const CO_EXPOSURE_REFERENCE = {
  standard: 'GBZ 2.1—2019 表1第313项',
  kind: 'MAC',
  value: 20,
  altitudeM: [2000, 3000] as const,
  url: 'https://wsbz.nhc.gov.cn/wsbzw/upload/StandardLibrary/cdc1be43a11d40618f8350b458b2b6c8.pdf#page=29',
} as const

export function referenceComparison(source: ReturnAirData, pollutant: ReturnAirPollutant, altitude: readonly number[], index: number, site: number) {
  if (pollutant === 'dust') return { status: 'requires-dust-classification' as const, reason: '现场需确定呼尘成分、游离二氧化硅含量与采样时段。' }
  if (pollutant === 'no2') return { status: 'requires-both-nitrogen-oxides' as const,
    reason: 'GBZ 2.1 的氮氧化物项包含 NO 和 NO₂。需补 NO 及同窗口的短时接触浓度。' }
  if (!altitude.length || !altitude.every(h => h >= CO_EXPOSURE_REFERENCE.altitudeM[0] && h <= CO_EXPOSURE_REFERENCE.altitudeM[1])) {
    return { status: 'requires-altitude-context' as const, reason: '需核对全段海拔适用档。' }
  }
  const limit = CO_EXPOSURE_REFERENCE
  const cases = returnAirCases.map(c => {
    const frames = source.samples.co[c]
    let sustained: number | undefined
    for (let i = frames.length - 1; i >= 0; i--) {
      if (frames[i].some(value => value > limit.value)) break
      sustained = source.seconds[i]
    }
    return { caseId: c, selectedSiteWithin: frames[index][site] <= limit.value,
      allSitesWithin: frames[index].every(value => value <= limit.value), firstSustainedSampleSeconds: sustained }
  })
  return { status: 'simulated-reference-comparison' as const, limit, cases: cases as Readonly<typeof cases>,
    altitudeM: [Math.min(...altitude), Math.max(...altitude)] as const }
}

/** Join adjacent above-reference sampling cells without interpolating concentration. */
export function returnAirAboveReference(source: ReturnAirData, caseId: ReturnAirCase, frame: number, limit: number):
  readonly { start: number; end: number }[] {
  const sites = source.sites
  const intervals: Array<{ start: number; end: number }> = []
  let previous = -2
  for (const [index, value] of source.samples.co[caseId][frame].entries()) {
    if (value <= limit) continue
    const start = index + 1 < sites.length ? (sites[index] + sites[index + 1]) / 2 : source.range[0]
    const end = index > 0 ? (sites[index - 1] + sites[index]) / 2 : source.range[1]
    if (index === previous + 1) intervals.at(-1)!.start = start
    else intervals.push({ start, end })
    previous = index
  }
  return intervals
}
