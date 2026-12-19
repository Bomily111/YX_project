import type { CfdData } from '@/views/ventilation-module/cesiumVentilation'

export type AirProfileKind = 'wind' | 'thermal'
export type AirProfileBand = {
  start: number; end: number; center: number; count: number
  min: number; max: number; mean: number
  indices: number[]
}
export type AirSpatialProfile = {
  kind: AirProfileKind; range: { start: number; end: number }; bands: AirProfileBand[]; count: number
}

/** Group only the existing right-bore samples behind the face. A mean is a sample mean,
 * not a volume-weighted cross-section quantity. Empty bands do not create interpolated values. */
export function buildAirSpatialProfile(data: CfdData, kind: AirProfileKind, displayAt: (source: number) => number,
  range: { start: number; end: number }, width = 10): AirSpatialProfile {
  if (!Number.isFinite(range.start) || !Number.isFinite(range.end) || range.end <= range.start || !Number.isFinite(width) || width <= 0) {
    throw Error('风温采样分段范围无效')
  }
  const groups = Array.from({ length: Math.ceil((range.end - range.start) / width) }, (_, index) => ({
    start: range.start + index * width, end: Math.min(range.end, range.start + (index + 1) * width), indices: [] as number[], values: [] as number[],
  }))
  for (let index = 0; index < data.x.length; index++) {
    if (data.x[index] <= (data.meta.x_gap ?? 20)) continue
    const chainage = displayAt(data.z[index])
    if (!Number.isFinite(chainage) || chainage < range.start - .001 || chainage > range.end + .001) continue
    const value = kind === 'wind' ? data.vel[index] : data.temp[index] - 273.15
    if (!Number.isFinite(value)) throw Error('风温采样存在无效数值')
    const slot = Math.min(groups.length - 1, Math.max(0, Math.floor((chainage - range.start) / width)))
    groups[slot].indices.push(index)
    groups[slot].values.push(value)
  }
  const bands = groups.filter(group => group.values.length).map(({ start, end, indices, values }) => ({
    start, end, center: (start + end) / 2, count: values.length, indices,
    min: Math.min(...values), max: Math.max(...values), mean: values.reduce((sum, value) => sum + value, 0) / values.length,
  }))
  if (bands.length < 2) throw Error('当前展示区段缺少可供沿程判读的风温采样')
  return { kind, range, bands, count: bands.reduce((sum, band) => sum + band.count, 0) }
}

export function preferredAirBand(profile: AirSpatialProfile) {
  return profile.bands.reduce((best, band) => profile.kind === 'wind'
    ? band.mean < best.mean ? band : best
    : band.mean > best.mean ? band : best)
}

export function airBandAt(profile: AirSpatialProfile, coordinate: number) {
  return profile.bands.reduce((best, band) => Math.abs(band.center - coordinate) < Math.abs(best.center - coordinate) ? band : best)
}

export function summarizeAirBand({ indices: _indices, ...summary }: AirProfileBand) { return summary }
