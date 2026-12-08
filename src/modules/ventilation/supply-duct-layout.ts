import * as C from 'cesium'
import { chainageService } from '@/platform/coordinates/ChainageService'

export const reviewSupplyDuct = { upstream: 3900, lateral: -2.65, height: 5.0, fanToDuctEndM: 5.08 } as const

/** Exhibit the supply route and outlet in the paired-temperature scene. */
export function installSupplyDuctLayout(viewer: C.Viewer, start: number, end: number, coilRange: readonly [number, number]) {
  const owns: C.Entity[] = []
  const { lateral, height } = reviewSupplyDuct
  const radius = .60
  const casing = C.Color.fromCssColorString('#b68a49')
  const rim = C.Color.fromCssColorString('#e2c177')
  const air = C.Color.fromCssColorString('#7ce2f1')
  const add = (options: C.Entity.ConstructorOptions) => {
    const entity = viewer.entities.add(options)
    owns.push(entity)
    return entity
  }
  function at(chainage: number, side: number, offset: number) {
    const point = chainageService.positionWithHeadingAt(chainage)
    if (!point) throw Error('示意风筒超出中线')
    const enu = C.Transforms.eastNorthUpToFixedFrame(C.Cartesian3.fromDegrees(point.longitude, point.latitude, point.height))
    return C.Matrix4.multiplyByPoint(enu, new C.Cartesian3(side * Math.cos(point.heading),
      -side * Math.sin(point.heading), offset), new C.Cartesian3())
  }
  const perimeter = (r: number) => Array.from({ length: 16 }, (_, i) => {
    const angle = i * Math.PI / 8
    return new C.Cartesian2(r * Math.cos(angle), r * Math.sin(angle))
  })
  const dispose = () => {
    if (viewer.isDestroyed()) return
    for (const entity of owns.splice(0)) viewer.entities.remove(entity)
    viewer.scene.requestRender()
  }
  try {
    const positions = []
    for (let position = start; position < end; position += 2) positions.push(at(position, lateral, height))
    positions.push(at(end, lateral, height))
    add({ name: '架空送风筒示意', polylineVolume: { positions, shape: perimeter(radius), material: casing } })
    for (let station = start + 6; station < end; station += 8) {
      const band = [at(station - .09, lateral, height), at(station + .09, lateral, height)]
      add({ polylineVolume: { positions: band, shape: perimeter(radius + .025), material: rim } })
      add({ polyline: { positions: [at(station, lateral, height + radius), at(station, lateral, height + 1.2)],
        width: 1.5, arcType: C.ArcType.NONE, material: rim } })
    }
    const mouth = at(end, lateral, height)
    const [coilStart, coilEnd] = coilRange
    const coilPosition = at((coilStart + coilEnd) / 2, lateral, height + radius)
    const coolingBand = add({ name: '风筒冷却段示意', show: false, position: coilPosition,
      polylineVolume: { positions: [at(coilStart, lateral, height), at((coilStart + coilEnd) / 2, lateral, height), at(coilEnd, lateral, height)],
        shape: perimeter(radius + .06), material: air.withAlpha(.82) },
      label: { text: '冷却段 · 已启用', fillColor: air, font: '600 13px Microsoft YaHei', showBackground: true,
        backgroundColor: C.Color.fromCssColorString('#123141'), pixelOffset: new C.Cartesian2(0, -22),
        disableDepthTestDistance: Number.POSITIVE_INFINITY },
    })
    const path = [mouth, at(end + 7, lateral * .72, height - .2)]
    const outlet = add({ name: '送风方向示意',
      position: path[1], polyline: { positions: path, width: 4, arcType: C.ArcType.NONE, material: new C.PolylineArrowMaterialProperty(air) },
      label: { text: '风筒出口 · 送风向掌子面', fillColor: air, font: '600 13px Microsoft YaHei',
        showBackground: true, backgroundColor: C.Color.fromCssColorString('#123141'),
        pixelOffset: new C.Cartesian2(18, -18), disableDepthTestDistance: Number.POSITIVE_INFINITY },
    })
    viewer.scene.requestRender()
    return { dispose, start, end, mouth, outlet, coolingBand,
      setVisible(visible: boolean, coilOn: boolean) {
        for (const entity of owns) entity.show = visible && (entity !== coolingBand || coilOn)
      },
    }
  } catch (error) {
    dispose()
    throw error
  }
}
