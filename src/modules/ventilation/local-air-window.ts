import type { CfdData } from '@/views/ventilation-module/cesiumVentilation'

export type LocalAirSample = {
  index: number; sourceX: number; sourceY: number; sourceZ: number; chainage: number; speedMps: number; temperatureC: number
}

export function selectLocalAirWindow(steady: CfdData, thermal: CfdData, displayChainage: (source: number) => number,
  center: number, face: number, seconds: number) {
  if (steady.x.length !== thermal.x.length || (steady.meta.x_gap ?? 20) !== (thermal.meta.x_gap ?? 20) ||
      !steady.x.every((x, i) => x === thermal.x[i] && steady.y[i] === thermal.y[i] && steady.z[i] === thermal.z[i])) {
    throw Error('稳态风速和所选热场的采样坐标未通过同点核对')
  }
  const right = steady.x.map((x, index) => ({ x, index })).filter(sample => sample.x > (steady.meta.x_gap ?? 20))
  const chainages = right.map(sample => displayChainage(steady.z[sample.index]))
  const min = Math.max(Math.round(Math.min(...chainages)), 0)
  if (!Number.isFinite(center) || center < min || center > face) throw Error('局部风温窗口超出当前右洞风场展示范围')
  const start = Math.max(min, center - 3)
  const end = Math.min(face, center + 3)
  const samples: LocalAirSample[] = right.flatMap(({ index }) => {
    const chainage = displayChainage(steady.z[index])
    if (chainage < start - .001 || chainage > end) return []
    const speedMps = steady.vel[index], temperatureC = thermal.temp[index] - 273.15
    if (!Number.isFinite(speedMps) || !Number.isFinite(temperatureC)) throw Error('局部风温窗口含无效数值')
    return [{ index, sourceX: steady.x[index], sourceY: steady.y[index], sourceZ: steady.z[index],
      chainage, speedMps, temperatureC }]
  })
  if (!samples.length) throw Error('当前局部窗口内没有共同源样点')
  const stats = (values: number[]) => ({ min: Math.min(...values), max: Math.max(...values),
    mean: values.reduce((sum, value) => sum + value, 0) / values.length })
  return {
    samples, center, start, end, seconds, count: samples.length,
    speedMps: stats(samples.map(sample => sample.speedMps)),
    temperatureC: stats(samples.map(sample => sample.temperatureC)),
  }
}

export type LocalAirWindow = ReturnType<typeof selectLocalAirWindow>
