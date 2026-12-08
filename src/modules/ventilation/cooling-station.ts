import * as C from 'cesium'
import { chainageService } from '@/platform/coordinates/ChainageService'

/** Schematic chilled-water equipment and its air-side terminal, with no plant performance data. */
export function installCoolingStation(viewer: C.Viewer, chainage: number) {
  const station = chainageService.positionWithHeadingAt(chainage)
  if (!station) throw Error('制冷站示意站位超出中线')
  const origin = C.Cartesian3.fromDegrees(station.longitude, station.latitude, station.height - 1.6)
  const frame = C.Transforms.eastNorthUpToFixedFrame(origin)
  const sin = Math.sin(station.heading), cos = Math.cos(station.heading)
  const at = (x: number, along: number, z: number) => C.Matrix4.multiplyByPoint(frame,
    new C.Cartesian3(x * cos + along * sin, along * cos - x * sin, z), new C.Cartesian3())
  const orientation = C.Transforms.headingPitchRollQuaternion(origin, new C.HeadingPitchRoll(station.heading, 0, 0))
  const owned: C.Entity[] = []
  const structures = C.Color.fromCssColorString('#536577')
  const cabinet = C.Color.fromCssColorString('#207a8c')
  const exchanger = C.Color.fromCssColorString('#9fb6c3')
  const supply = C.Color.fromCssColorString('#32d7fb')
  const returnWater = C.Color.fromCssColorString('#da9e62')
  const add = (options: C.Entity.ConstructorOptions) => {
    const entity = viewer.entities.add(options)
    owned.push(entity)
    return entity
  }
  const box = (x: number, y: number, z: number, width: number, depth: number, height: number, material: C.Color, name?: string) => {
    add({ name, position: at(x, y, z), orientation,
      box: { dimensions: new C.Cartesian3(width, depth, height), material } })
  }
  const pipe = (points: C.Cartesian3[], material: C.Color, name: string) => {
    const shape = Array.from({ length: 10 }, (_, i) => {
      const angle = i * Math.PI / 5
      return new C.Cartesian2(.08 * Math.cos(angle), .08 * Math.sin(angle))
    })
    add({ name, polylineVolume: { positions: points, shape, material, cornerType: C.CornerType.ROUNDED } })
  }
  const dispose = () => {
    if (viewer.isDestroyed()) return
    for (const entity of owned) viewer.entities.remove(entity)
    viewer.scene.requestRender()
  }
  try {
    // Stations line the wall, leaving the centerline available as the observation reference.
    box(3, 0, .16, 2.25, 5.4, .28, structures)
    box(3.2, -1.15, 1.18, 1.55, 2.0, 1.76, cabinet, '冷水机组')
    box(3.2, -1.15, 2.1, 1.59, 2.05, .12, exchanger)
    box(3.2, 1.6, 1.35, 1.58, 1.45, 1.7, exchanger, '空气冷却器')
    for (const y of [1.1, 1.34, 1.58, 1.82, 2.06]) box(2.37, y, 1.35, .12, .09, 1.33, structures)
    for (const y of [-.18, .45]) {
      add({ name: '循环泵', position: at(3.55, y, .57), cylinder: { length: .55, topRadius: .22, bottomRadius: .27, material: structures } })
    }
    pipe([at(2.54, -1.12, 1.61), at(2.1, -1.12, 1.61), at(2.1, 1.43, 1.61), at(2.43, 1.43, 1.61)], supply, '冷冻水供水管')
    pipe([at(2.54, -1.12, .87), at(1.96, -1.12, .87), at(1.96, 1.73, .87), at(2.41, 1.73, .87)], returnWater, '冷冻水回水管')
    const label = add({ position: at(3, .3, 2.85), label: {
      text: '制冷站 · 布置示意', font: '600 14px Microsoft YaHei', fillColor: C.Color.WHITE,
      showBackground: true, backgroundColor: C.Color.fromCssColorString('#103047'),
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    } })
    viewer.scene.requestRender()
    return { center: at(3, 0, 1.3), dispose, label,
      setVisible(visible: boolean) { for (const entity of owned) entity.show = visible },
      parts: ['冷水机组', '循环泵', '供回水管', '空气冷却器'] as const }
  } catch (error) {
    dispose()
    throw error
  }
}
