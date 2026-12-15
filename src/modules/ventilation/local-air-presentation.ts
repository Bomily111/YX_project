import * as C from 'cesium'
import * as echarts from 'echarts'
import type { CfdData } from '@/views/ventilation-module/cesiumVentilation'
import { createCfdMapper, temperatureColor, velocityColor, velocityScale } from '@/views/ventilation-module/cesiumVentilation'
import { captureVentilationFrame } from '@/views/ventilation-module/spatialFrame'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { createScreenSpaceEventHandler } from '@/platform/input/ScreenSpaceEventRegistry'
import type { LocalAirWindow } from './local-air-window'

const formatWindow = ({ start, end }: LocalAirWindow) => `${chainageService.format(start)}–${chainageService.format(end)}`
export const describeLocalAir = (reading: LocalAirWindow) =>
  `${formatWindow(reading)} 的 ${reading.count} 个同位置样点，风速 ${reading.speedMps.min.toFixed(2)}–${reading.speedMps.max.toFixed(2)} m/s。近似热场第 ${reading.seconds} 秒为 ${reading.temperatureC.min.toFixed(1)}–${reading.temperatureC.max.toFixed(1)} °C。两项读数使用同一网格；制冷与浓度仍沿用各自算例。`

export function installLocalAirPresentation(viewer: C.Viewer, steady: CfdData, reading: LocalAirWindow, linksEnabled: () => boolean) {
  const frame = captureVentilationFrame(true)
  const mapper = createCfdMapper(steady, frame.toWorld)
  const points = new C.PointPrimitiveCollection()
  const positions = reading.samples.map(sample => mapper.position(sample.sourceX, sample.sourceY, sample.sourceZ))
  const locals = positions.map(frame.toLocal)
  const owner = Symbol('local-air-window')
  const temperatures = reading.samples.map(sample => temperatureColor(sample.temperatureC + 273.15))
  const wind = reading.samples.map(sample => velocityColor(sample.speedMps))
  positions.forEach((position, index) => points.add({
    position, color: temperatures[index].withAlpha(.78), pixelSize: 5,
    id: { owner, kind: 'blast-local-air-sample', index },
  }))
  const selectedMarker = points.add({ position: positions[0], show: false, pixelSize: 12, color: C.Color.WHITE,
    outlineColor: C.Color.fromCssColorString('#ffc982'), outlineWidth: 3, disableDepthTestDistance: Number.POSITIVE_INFINITY })
  const document = viewer.canvas.ownerDocument
  const host = document.createElement('section')
  host.dataset.ventilationEnhancement = 'chart'
  host.dataset.ventilationOwner = 'ventilation.local-air-window'
  host.dataset.airReviewSlot = 'temperature'
  host.dataset.testid = 'local-air-window'
  Object.assign(host.style, { position: 'absolute', left: '20px', bottom: '64px', zIndex: '30', width: 'min(470px, calc(100% - 40px))',
    height: '260px', boxSizing: 'border-box', padding: '12px', display: 'flex', flexDirection: 'column',
    color: '#a8c4d5', background: 'rgba(2,18,31,.96)', border: '1px solid #146475', borderRadius: '6px', font: '11px Microsoft YaHei' })
  const heading = document.createElement('strong')
  heading.textContent = '右洞局部风速与温度'
  Object.assign(heading.style, { fontSize: '13px', color: '#9cecff', marginBottom: '4px' })
  const caption = document.createElement('div')
  caption.textContent = `${chainageService.format(reading.center)} 断面 · t=${reading.seconds} s · ${reading.count} 个源样点`
  const surface = document.createElement('div')
  surface.dataset.ventilationChartCanvas = 'true'
  Object.assign(surface.style, { flex: '1', minHeight: '0' })
  const note = document.createElement('div')
  note.textContent = `${formatWindow(reading)} 样点投影 · 二维与三维可点选`
  host.append(heading, caption, surface, note)
  let chart: ReturnType<typeof echarts.init> | undefined
  let resize: ResizeObserver | undefined
  let pick: ReturnType<typeof createScreenSpaceEventHandler> | undefined
  let selected: number | undefined
  const dispose = () => {
    resize?.disconnect()
    pick?.destroy()
    chart?.dispose()
    host.remove()
    if (!viewer.isDestroyed()) viewer.scene.primitives.remove(points)
    if (!points.isDestroyed()) points.destroy()
  }
  try {
    viewer.container.append(host)
    chart = echarts.init(surface)
    const grid = [{ left: '10%', width: '35%', top: 36, bottom: 29 }, { left: '57%', width: '35%', top: 36, bottom: 29 }]
    const axis = { type: 'value', splitLine: { lineStyle: { color: '#234153' } },
      axisLabel: { color: '#9fc1d2', fontSize: 10 }, axisLine: { lineStyle: { color: '#29475c' } } }
    chart.setOption({
      animation: false,
      title: [{ text: `风速 ${velocityScale.min}–${velocityScale.max} m/s`, left: '11%' }, { text: '温度 20–45 °C', left: '58%' }]
        .map(item => ({ ...item, top: 8, padding: 0, textStyle: { color: '#c1dde9', fontSize: 11, fontWeight: 'normal' } })),
      grid,
      xAxis: grid.map((_, gridIndex) => ({ ...axis, gridIndex, min: -6, max: 6, interval: 3, name: '横向 m',
        nameLocation: 'middle', nameGap: 17, nameTextStyle: { color: '#a7bdcb', fontSize: 10 } })),
      yAxis: grid.map((_, gridIndex) => ({ ...axis, gridIndex, min: 0, max: 7, interval: 2, name: '高度 m',
        nameGap: 8, nameTextStyle: { color: '#a7bdcb', fontSize: 9 } })),
      tooltip: { trigger: 'item', confine: true, backgroundColor: '#102d3c', borderColor: '#4793a0',
        textStyle: { color: '#e2f5f5', fontSize: 11 }, formatter: ({ dataIndex }: { dataIndex: number }) => {
        const sample = reading.samples[dataIndex]
        return `${chainageService.format(sample.chainage)} · ${sample.speedMps.toFixed(2)} m/s · ${sample.temperatureC.toFixed(1)} °C`
      } },
      series: [wind, temperatures].map((palette, index) => ({ type: 'scatter', xAxisIndex: index, yAxisIndex: index, symbolSize: 6,
        data: locals.map(({ x, y }, i) => ({ value: [x, y], itemStyle: { color: palette[i].toCssColorString() } })),
        emphasis: { scale: 1.8, itemStyle: { borderWidth: 2, borderColor: '#fff1bf' } } })),
    })
    const select = (index: number) => {
      const sample = reading.samples[index]
      if (!linksEnabled() || !host.isConnected || host.hidden || !sample) return
      for (let seriesIndex = 0; seriesIndex < 2; seriesIndex++) {
        if (selected !== undefined) chart!.dispatchAction({ type: 'downplay', seriesIndex, dataIndex: selected })
        chart!.dispatchAction({ type: 'highlight', seriesIndex, dataIndex: index })
      }
      selected = index
      host.dataset.airSample = String(sample.index)
      selectedMarker.position = positions[index]
      selectedMarker.show = true
      note.textContent = `${chainageService.format(sample.chainage)} · 风速 ${sample.speedMps.toFixed(2)} m/s · 温度 ${sample.temperatureC.toFixed(1)} °C`
      viewer.scene.requestRender()
    }
    chart.on('click', ({ dataIndex }) => { if (typeof dataIndex === 'number') select(dataIndex) })
    // Associate plotted samples with their rendered positions without touching other task picking.
    pick = createScreenSpaceEventHandler('task.local-air-window-pick', viewer.canvas)
    pick.setInputAction(({ position }: { position: C.Cartesian2 }) => {
      if (!points.show || !linksEnabled()) return
      const sample = viewer.scene.drillPick(position, 6).find(hit => hit.id?.owner === owner)
      if (sample) select(sample.id.index)
    }, C.ScreenSpaceEventType.LEFT_CLICK)
    resize = new ResizeObserver(() => chart?.resize())
    resize.observe(host)
    viewer.scene.primitives.add(points)
    return {
      reading, sphere: C.BoundingSphere.fromPoints(positions), get selected() { return selected === undefined ? undefined : reading.samples[selected] },
      selectSourceIndex(sourceIndex: number) { select(reading.samples.findIndex(sample => sample.index === sourceIndex)) },
      setVisible(value: boolean) {
        points.show = value
        host.hidden = !value
        host.style.display = value ? 'flex' : 'none'
        if (value) chart?.resize()
        viewer.scene.requestRender()
      },
      dispose,
    }
  } catch (error) {
    dispose()
    throw error
  }
}
