import * as C from 'cesium'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { createScreenSpaceEventHandler } from '@/platform/input/ScreenSpaceEventRegistry'
import { openReturnAirChart } from './resources'
import { parseReturnAirData, referenceComparison, returnAirAboveReference, RETURN_AIR_SOURCE, returnAirNames, type ReturnAirCase, type ReturnAirChartView, type ReturnAirPollutant } from './return-air-data'
import type { AirReviewLabels } from '@/platform/tasks/ConstructionReviewLabelLayout'

export type ReturnAirSelection = { pollutant: ReturnAirPollutant; caseId: ReturnAirCase; seconds: number; chainage: number; chartView: ReturnAirChartView }
const colorLow = C.Color.fromCssColorString('#4e9cbd')
const colorHigh = C.Color.fromCssColorString('#ff914e')
const focus = C.Color.fromCssColorString('#ffe1a0')

export function installReturnAirComparison(viewer: C.Viewer, raw: unknown, face: number, select: (update: Partial<ReturnAirSelection>, locate?: boolean) => void,
  labelLayout?: AirReviewLabels) {
  const source = parseReturnAirData(raw, face)
  const orderedSites = source.sites.slice().reverse()
  const sites = source.sites.map(chainage => {
    const station = chainageService.positionAt(chainage)
    if (!station) throw Error('回风采样站超出真实中线')
    return { position: C.Cartesian3.fromDegrees(station.longitude, station.latitude, station.height + 2.15), height: station.height }
  })
  const altitude = sites.map(site => site.height)
  const points = new C.PointPrimitiveCollection()
  let mark: C.Entity | undefined
  let flowArrow: C.Entity | undefined
  const highZones: C.Entity[] = []
  let chart: ReturnType<typeof openReturnAirChart> | undefined
  let pick: ReturnType<typeof createScreenSpaceEventHandler> | undefined
  let selectedIndex = -1
  let peakIndex = -1
  let peakHasData = false
  const dispose = () => {
    pick?.destroy()
    chart?.dispose()
    if (!viewer.isDestroyed()) {
      for (const entity of [mark, flowArrow]) if (entity) {
        labelLayout?.untrack(entity)
        viewer.entities.remove(entity)
      }
      for (const entity of highZones) viewer.entities.remove(entity)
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
    mark = viewer.entities.add({ name: '回风选中采样站', label: { fillColor: focus, font: '600 13px Microsoft YaHei', showBackground: true,
      backgroundColor: C.Color.fromCssColorString('#152c3b'), pixelOffset: new C.Cartesian2(0, -20),
      disableDepthTestDistance: Number.POSITIVE_INFINITY } })
    flowArrow = viewer.entities.add({ name: '回风方向示意', polyline: { width: 5, arcType: C.ArcType.NONE,
      material: new C.PolylineArrowMaterialProperty(C.Color.fromCssColorString('#85e1ec')) },
      label: { fillColor: C.Color.fromCssColorString('#b7f7ff'), font: '600 13px Microsoft YaHei', showBackground: true,
        backgroundColor: C.Color.fromCssColorString('#152c3b'), pixelOffset: new C.Cartesian2(0, -22),
        disableDepthTestDistance: Number.POSITIVE_INFINITY },
    })
    labelLayout?.track(mark)
    labelLayout?.track(flowArrow)
    const at = (chainage: number, height: number) => {
      const point = chainageService.positionAt(chainage)
      if (!point) throw Error('示例回风方向超出中线')
      return C.Cartesian3.fromDegrees(point.longitude, point.latitude, point.height + height)
    }
    const highMaterial = new C.PolylineOutlineMaterialProperty({ color: C.Color.fromCssColorString('#ff9b59'),
      outlineColor: C.Color.fromCssColorString('#243140'), outlineWidth: 1.5 })
    chart = openReturnAirChart(source.seconds, [`基准 ${source.flow.baseline} m³/s`, `提高至 ${source.flow.increased} m³/s`],
      (view, coordinate) => {
        const values = view === 'profile' ? orderedSites : source.seconds
        const nearest = values.reduce((best, value) => Math.abs(value - coordinate) < Math.abs(best - coordinate) ? value : best)
        if (view === 'profile') select({ chainage: nearest }, true)
        else select({ seconds: nearest })
      })
    pick = createScreenSpaceEventHandler('task.return-air-pick', viewer.canvas)
    pick.setInputAction(({ position }: { position: C.Cartesian2 }) => {
      const sample = viewer.scene.drillPick(position, 8).find(hit => hit.id?.owner === owner)
      if (sample) select({ chainage: sample.id.chainage })
    }, C.ScreenSpaceEventType.LEFT_CLICK)
    return {
      dispose, seconds: source.seconds, sites: source.sites,
      setRouteReference: chart.setRouteReference,
      setVisible(geometry: boolean, plot: boolean, final: boolean) {
        points.show = geometry
        mark!.show = geometry
        flowArrow!.show = geometry
        for (const zone of highZones) zone.show = geometry
        samples.forEach((marker, index) => {
          const important = index === selectedIndex || (index === peakIndex && peakHasData)
          marker.pixelSize = index === selectedIndex ? (final ? 10 : 15)
            : important ? (final ? 7 : 12) : (final ? 3 : 8)
          marker.color = marker.color.withAlpha(final && !important ? .44 : 1)
          marker.outlineWidth = final && !important ? 0 : 1
        })
        chart!.setVisible(plot)
        chart!.setReviewSlot(final ? 'concentration' : undefined)
      },
      positionAt: (chainage: number) => sites[source.sites.indexOf(chainage)]?.position,
      apply(selection: ReturnAirSelection) {
        const { pollutant, caseId, seconds, chainage, chartView } = selection
        const selected = source.sites.indexOf(chainage)
        const index = source.seconds.indexOf(seconds)
        const scenarios = source.samples[pollutant]
        const readings = scenarios?.[caseId]?.[index]
        if (selected < 0 || !readings || !['time', 'profile'].includes(chartView)) throw Error('请选择已有的污染物、风量、时刻和采样站')
        const maximum = Math.max(...scenarios.baseline[0])
        const scale = Math.log1p(maximum)
        const peak = readings.reduce((best, value, i) => value > readings[best] ? i : best, 0)
        selectedIndex = selected
        peakIndex = peak
        peakHasData = readings[peak] > 0
        readings.forEach((value, i) => {
          const sample = samples[i]
          sample.color = C.Color.lerp(colorLow, colorHigh, Math.log1p(value) / scale, new C.Color())
          sample.pixelSize = i === selected ? 15 : i === peak && value > 0 ? 12 : 8
          sample.outlineColor = i === selected ? focus : C.Color.fromCssColorString('#123443')
          sample.outlineWidth = i === selected ? 2.5 : 1
        })
        mark!.position = new C.ConstantPositionProperty(sites[selected].position)
        const value = readings[selected]
        const concentration = value > 0 && value < .01 ? '<0.01' : value.toFixed(2)
        chart!.setReadingCaption(`${returnAirNames[pollutant]} · t=${seconds} s · ${chainageService.format(chainage)} · ${source.flow[caseId]} m³/s`)
        mark!.label!.text = new C.ConstantProperty(`${chainageService.format(chainage)} · ${returnAirNames[pollutant]} ${concentration} ${source.unit}`)
        const arrowStart = Math.min(face, chainage + 7.5)
        const arrowEnd = Math.max(source.range[0], arrowStart - 15)
        flowArrow!.position = new C.ConstantPositionProperty(at((arrowStart + arrowEnd) / 2, 4.65))
        flowArrow!.polyline!.positions = new C.ConstantProperty([at(arrowStart, 4.65), at(arrowEnd, 4.65)])
        flowArrow!.label!.text = new C.ConstantProperty(`回风 ${source.flow[caseId]} m³/s`)
        const { baseline, increased } = scenarios
        const reference = referenceComparison(source, pollutant, altitude, index, selected)
        const aboveReferenceM = reference.status === 'simulated-reference-comparison'
          ? returnAirAboveReference(source, caseId, index, reference.limit.value) : undefined
        const intervals = aboveReferenceM ?? []
        for (const [i, zone] of intervals.entries()) {
          const entry = highZones[i] ?? viewer.entities.add({ name: 'CO 超参考线采样区段', polyline: {
            width: 7, arcType: C.ArcType.NONE, material: highMaterial, depthFailMaterial: highMaterial,
          } })
          const positions = [at(zone.start, 1.35)]
          for (let offset = zone.start + 5; offset < zone.end; offset += 5) positions.push(at(offset, 1.35))
          positions.push(at(zone.end, 1.35))
          entry.polyline!.positions = new C.ConstantProperty(positions)
          highZones[i] = entry
        }
        for (const entity of highZones.splice(intervals.length)) viewer.entities.remove(entity)
        const limit = reference.status === 'simulated-reference-comparison' ? reference.limit.value : undefined
        if (chartView === 'profile') chart!.update(chartView, orderedSites,
          baseline[index].slice().reverse(), increased[index].slice().reverse(), maximum, chainage, limit, intervals)
        else chart!.update(chartView, source.seconds, baseline.map(row => row[selected]), increased.map(row => row[selected]), maximum, seconds, limit)
        labelLayout?.schedule()
        viewer.scene.requestRender()
        return { ...selection, name: returnAirNames[pollutant], unit: source.unit, basis: source.kind, source: RETURN_AIR_SOURCE,
          flow: source.flow, range: source.range as readonly [number, number], scaleMax: maximum,
          peak: { chainage: source.sites[peak], value: readings[peak] },
          at: { baseline: baseline[index][selected], increased: increased[index][selected] },
          reference, aboveReferenceM, fieldStatus: 'unconfirmed' as const,
        }
      },
    }
  } catch (error) {
    dispose()
    throw error
  }
}
