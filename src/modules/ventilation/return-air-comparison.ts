import * as C from 'cesium'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { createScreenSpaceEventHandler } from '@/platform/input/ScreenSpaceEventRegistry'
import { openReturnAirChart } from './resources'
import { parseReturnAirData, referenceComparison, RETURN_AIR_SOURCE, returnAirNames, type ReturnAirCase, type ReturnAirPollutant } from './return-air-data'

export type ReturnAirSelection = { pollutant: ReturnAirPollutant; caseId: ReturnAirCase; seconds: number; chainage: number }
const colorLow = C.Color.fromCssColorString('#4e9cbd')
const colorHigh = C.Color.fromCssColorString('#ff914e')
const focus = C.Color.fromCssColorString('#ffe1a0')

export function installReturnAirComparison(viewer: C.Viewer, raw: unknown, face: number, select: (update: Partial<ReturnAirSelection>) => void) {
  const source = parseReturnAirData(raw, face)
  const sites = source.sites.map(chainage => {
    const station = chainageService.positionAt(chainage)
    if (!station) throw Error('回风采样站超出真实中线')
    return { position: C.Cartesian3.fromDegrees(station.longitude, station.latitude, station.height + 2.15), height: station.height }
  })
  const altitude = sites.map(site => site.height)
  const points = new C.PointPrimitiveCollection()
  let mark: C.Entity | undefined
  let chart: ReturnType<typeof openReturnAirChart> | undefined
  let pick: ReturnType<typeof createScreenSpaceEventHandler> | undefined
  const dispose = () => {
    pick?.destroy()
    chart?.dispose()
    if (!viewer.isDestroyed()) {
      if (mark) viewer.entities.remove(mark)
      viewer.scene.primitives.remove(points)
      if (!points.isDestroyed()) points.destroy()
      viewer.scene.requestRender()
    }
  }
  try {
    const owner = Symbol('return-air')
    const samples = sites.map(({ position }, i) => points.add({ position, pixelSize: 8, outlineWidth: 1,
      outlineColor: C.Color.fromCssColorString('#123443'), id: { owner, chainage: source.sites[i] },
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    }))
    viewer.scene.primitives.add(points)
    mark = viewer.entities.add({ label: { fillColor: focus, font: '600 13px Microsoft YaHei', showBackground: true,
      backgroundColor: C.Color.fromCssColorString('#152c3b'), pixelOffset: new C.Cartesian2(0, -20),
      disableDepthTestDistance: Number.POSITIVE_INFINITY } })
    chart = openReturnAirChart(source.seconds, [`当前 ${source.flow.baseline} m³/s`, `提高到 ${source.flow.increased} m³/s`],
      seconds => select({ seconds: source.seconds.reduce((best, time) =>
        Math.abs(time - seconds) < Math.abs(best - seconds) ? time : best) }))
    pick = createScreenSpaceEventHandler('task.return-air-pick', viewer.canvas)
    pick.setInputAction(({ position }: { position: C.Cartesian2 }) => {
      const id = viewer.scene.pick(position)?.id
      if (id?.owner === owner) select({ chainage: id.chainage })
    }, C.ScreenSpaceEventType.LEFT_CLICK)
    return {
      dispose, seconds: source.seconds, sites: source.sites,
      positionAt: (chainage: number) => sites[source.sites.indexOf(chainage)]?.position,
      apply(selection: ReturnAirSelection) {
        const { pollutant, caseId, seconds, chainage } = selection
        const selected = source.sites.indexOf(chainage)
        const index = source.seconds.indexOf(seconds)
        const scenarios = source.samples[pollutant]
        const readings = scenarios?.[caseId]?.[index]
        if (selected < 0 || !readings) throw Error('请选择已有的污染物、风量、时刻和采样站')
        const maximum = Math.max(...scenarios.baseline[0])
        const scale = Math.log1p(maximum)
        const peak = readings.reduce((best, value, i) => value > readings[best] ? i : best, 0)
        readings.forEach((value, i) => {
          const sample = samples[i]
          sample.color = C.Color.lerp(colorLow, colorHigh, Math.log1p(value) / scale, new C.Color())
          sample.pixelSize = i === selected ? 15 : i === peak && value > 0 ? 12 : 8
          sample.outlineColor = i === selected ? focus : C.Color.fromCssColorString('#123443')
          sample.outlineWidth = i === selected ? 2.5 : 1
        })
        mark!.position = new C.ConstantPositionProperty(sites[selected].position)
        mark!.label!.text = new C.ConstantProperty(`${chainageService.format(chainage)} · ${returnAirNames[pollutant]}`)
        const { baseline, increased } = scenarios
        const reference = referenceComparison(source, pollutant, altitude, index, selected)
        chart!.update(baseline.map(row => row[selected]), increased.map(row => row[selected]), maximum)
        chart!.mark(seconds, reference.status === 'simulated-reference-comparison' ? reference.limit.value : undefined)
        viewer.scene.requestRender()
        return { ...selection, name: returnAirNames[pollutant], unit: source.unit, basis: source.kind, source: RETURN_AIR_SOURCE,
          flow: source.flow, range: source.range as readonly [number, number], scaleMax: maximum,
          peak: { chainage: source.sites[peak], value: readings[peak] },
          at: { baseline: baseline[index][selected], increased: increased[index][selected] },
          reference, fieldStatus: 'unconfirmed' as const,
        }
      },
    }
  } catch (error) {
    dispose()
    throw error
  }
}
