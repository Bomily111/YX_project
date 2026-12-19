import * as C from 'cesium'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { createScreenSpaceEventHandler } from '@/platform/input/ScreenSpaceEventRegistry'
import { openCoolingComparisonChart } from './resources'
import { installSupplyDuctLayout } from './supply-duct-layout'
import type { AirReviewLabels } from '@/platform/tasks/ConstructionReviewLabelLayout'

export const COOLING_COMPARISON_SOURCE = '/data/ventilation/yk4000-cooling-comparison.json'
type CoolingDataset = typeof import('../../../public/data/ventilation/yk4000-cooling-comparison.json')
const modes = ['ventilation', 'cooled'] as const
const colors = { ventilation: C.Color.fromCssColorString('#f4bc75'), cooled: C.Color.fromCssColorString('#52dbeb') }
const cold = C.Color.fromCssColorString('#267bc3')
const warm = C.Color.fromCssColorString('#ffc178')
const closest = (values: readonly number[], target: number) =>
  values.reduce((previous, value) => Math.abs(target - value) < Math.abs(target - previous) ? value : previous)

export function installCoolingComparison(viewer: C.Viewer, raw: unknown, face: number, selectChainage: (chainage: number) => void,
  labelLayout?: AirReviewLabels) {
  const source = raw as CoolingDataset
  if (source?.schema !== 1 || source.basis !== 'paired-sensible-heat-demo' || source.range?.[1] !== face ||
      !Number.isFinite(source.range[0]) || !Number.isFinite(source.station) || source.station <= source.range[0] || source.station + 6 >= face ||
      !Array.isArray(source.temperatureRangeC) || source.temperatureRangeC.length !== 2 ||
      !source.temperatureRangeC.every(Number.isFinite) || source.temperatureRangeC[0] >= source.temperatureRangeC[1] ||
      !Number.isFinite(source.inputs?.coilStartsS) || !Number.isFinite(source.inputs.coilKW) || source.inputs.coilKW <= 0 ||
      !Number.isFinite(source.inputs.airflowM3s) || source.inputs.airflowM3s <= 0 ||
      !Array.isArray(source.inputs.coilRange) || source.inputs.coilRange.length !== 2 || !source.inputs.coilRange.every(Number.isFinite) ||
      source.inputs.coilRange[0] < source.range[0] || source.inputs.coilRange[0] >= source.inputs.coilRange[1] ||
      source.inputs.coilRange[1] > source.station + 6 ||
      !Array.isArray(source.sampleSites) || !source.sampleSites.length || !source.sampleSites.every((site, i, all) => Number.isFinite(site) &&
        site > source.range[0] && site < face && (i === 0 || site > all[i-1])) ||
      !Array.isArray(source.frames) || source.frames.length < 2 || !source.frames.every((frame, i, all) =>
        Number.isFinite(frame?.seconds) && (i === 0 || frame.seconds > all[i-1].seconds) &&
        [frame.ventilationC, frame.cooledC].every(series => Array.isArray(series) && series.length === source.sampleSites.length && series.every(Number.isFinite)))) {
    throw Error('制冷对照工况尚未与当前展示区段配准')
  }
  const points = new C.PointPrimitiveCollection()
  const labels: C.Entity[] = []
  let chart: ReturnType<typeof openCoolingComparisonChart> | undefined
  let duct: ReturnType<typeof installSupplyDuctLayout> | undefined
  let coilOn = false
  let activeSample = -1
  let pick: ReturnType<typeof createScreenSpaceEventHandler> | undefined
  const dispose = () => {
    chart?.dispose()
    pick?.destroy()
    if (duct) { labelLayout?.untrack(duct.outlet); labelLayout?.untrack(duct.coolingBand); duct.dispose() }
    if (!viewer.isDestroyed()) {
      for (const label of labels) { labelLayout?.untrack(label); viewer.entities.remove(label) }
      viewer.scene.primitives.remove(points)
      if (!points.isDestroyed()) points.destroy()
      viewer.scene.requestRender()
    }
  }
  function world(at: number, lateral: number, height = 2.7) {
    const point = chainageService.positionWithHeadingAt(at)!
    return C.Matrix4.multiplyByPoint(C.Transforms.eastNorthUpToFixedFrame(
      C.Cartesian3.fromDegrees(point.longitude, point.latitude, point.height),
    ), new C.Cartesian3(lateral * Math.cos(point.heading), -lateral * Math.sin(point.heading), height), new C.Cartesian3())
  }
  try {
    const owner = Symbol('cooling-comparison')
    const rails = modes.map((mode, index) => {
      const effect = index === 0 ? -1.55 : 1.55
      labels.push(viewer.entities.add({ position: world(face - 4, effect, 4.35), label: {
        text: index === 0 ? '仅通风' : '通风加制冷', font: '600 13px Microsoft YaHei', fillColor: colors[mode],
        pixelOffset: new C.Cartesian2(index === 0 ? -24 : 24, index === 0 ? -14 : 14),
        showBackground: true, backgroundColor: C.Color.fromCssColorString('#102635'),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      } }))
      return source.sampleSites.map(chainage => points.add({ position: world(chainage, effect),
        pixelSize: 7, outlineWidth: 1.5, outlineColor: colors[mode], id: { owner, chainage },
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      }))
    })
    viewer.scene.primitives.add(points)
    const coilRange = [source.inputs.coilRange[0], source.inputs.coilRange[1]] as const
    duct = installSupplyDuctLayout(viewer, source.range[0], source.station + 6, coilRange)
    labelLayout?.track(duct.outlet, false, duct.mouth)
    labelLayout?.track(duct.coolingBand)
    for (const label of labels) labelLayout?.track(label, false, label.position?.getValue(viewer.clock.currentTime))
    const nearestSite = (chainage: number) => closest(source.sampleSites, chainage)
    const frame0 = source.frames[0]
    chart = openCoolingComparisonChart(source.sampleSites, frame0.ventilationC, frame0.cooledC,
      chainage => selectChainage(nearestSite(chainage)))
    pick = createScreenSpaceEventHandler('task.cooling-comparison-pick', viewer.canvas)
    pick.setInputAction(({ position }: { position: C.Cartesian2 }) => {
      const id = viewer.scene.pick(position)?.id
      if (id?.owner === owner) selectChainage(id.chainage)
    }, C.ScreenSpaceEventType.LEFT_CLICK)
    return {
      dispose,
      setVisible(geometry: boolean, plot: boolean, final: boolean, options: { samples?: boolean; emphasize?: boolean } = {}) {
        points.show = geometry && options.samples !== false
        for (const label of labels) label.show = points.show && (!final || !!options.emphasize)
        for (const rail of rails) rail.forEach((marker, index) => {
          marker.pixelSize = index === activeSample ? (options.emphasize ? 12 : final ? 7 : 14) : (final ? 2 : 7)
          marker.outlineWidth = index === activeSample ? (options.emphasize ? 2 : final ? 1.3 : 3) : (final ? 0 : 1.5)
          marker.color = marker.color.withAlpha(final && index !== activeSample ? .30 : 1)
        })
        duct!.setVisible(geometry, coilOn)
        chart!.setVisible(plot)
        chart!.setReviewSlot(final ? 'temperature' : undefined)
      },
      profileAt(seconds: number) {
        const frame = source.frames.find(frame => frame.seconds === seconds)
        if (!frame) throw Error('请选择已有的制冷对照时刻')
        return source.sampleSites.map((chainage, index) => ({ chainage, ventilationC: frame.ventilationC[index],
          cooledC: frame.cooledC[index], deltaC: frame.ventilationC[index] - frame.cooledC[index] }))
      },
      apply(seconds: number, chainage = source.sampleSites.at(-1)!) {
        const frame = source.frames.find(frame => frame.seconds === seconds)
        const sample = source.sampleSites.indexOf(chainage)
        if (!frame || sample < 0) throw Error('请选择已有的制冷对照时刻和采样站')
        activeSample = sample
        chart!.update(frame.ventilationC, frame.cooledC)
        chart!.mark(chainage)
        chart!.setReadingCaption(`t=${seconds} s · ${chainageService.format(chainage)} · ${frame.ventilationC[sample].toFixed(2)} → ${frame.cooledC[sample].toFixed(2)} °C`)
        const [low, high] = source.temperatureRangeC
        for (const [index, series] of [frame.ventilationC, frame.cooledC].entries()) {
          series.forEach((value, i) => {
            const marker = rails[index][i]
            marker.color = C.Color.lerp(cold, warm, C.Math.clamp((value - low) / (high - low), 0, 1), new C.Color())
            marker.pixelSize = i === sample ? 14 : 7
            marker.outlineWidth = i === sample ? 3 : 1.5
          })
        }
        coilOn = seconds > source.inputs.coilStartsS
        duct!.coolingBand.show = coilOn
        labelLayout?.schedule()
        viewer.scene.requestRender()
        return { seconds, chainage, station: source.station, source: COOLING_COMPARISON_SOURCE, basis: source.basis,
          coilOn,
          ventilationC: frame.ventilationC[sample], cooledC: frame.cooledC[sample],
          deltaC: frame.ventilationC[sample] - frame.cooledC[sample],
          duct: { start: duct!.start, end: duct!.end },
          inputs: { ...source.inputs, coilRange },
        }
      },
      centerAt: (chainage: number) => world(chainage, 0),
      outletCenter: duct.mouth,
      sites: source.sampleSites,
      seconds: source.frames.map(frame => frame.seconds),
    }
  } catch (error) {
    dispose()
    throw error
  }
}
