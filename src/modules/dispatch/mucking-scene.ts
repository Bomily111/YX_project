import * as C from 'cesium'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { fitTaskCameraToViewport } from '@/platform/tasks/TaskViewport'
import { markTaskStationCamera } from '@/platform/tasks/TaskCameraView'
import { getFocusedTunnelSegment, getTunnelGlbSegment } from '@/utils/Common/DrawLine'

/** Vehicle positions in the rehearsal layout use offsets from the YK face. */
export function installMuckingScene(viewer: C.Viewer, face: number) {
  const owned: C.Entity[] = []
  const add = (options: C.Entity.ConstructorOptions) => {
    const entity = viewer.entities.add(options)
    owned.push(entity)
    return entity
  }
  function frameAt(mileage: number) {
    const station = chainageService.positionWithHeadingAt(mileage)
    if (!station) throw Error('出渣示意站位超出中线')
    const origin = C.Cartesian3.fromDegrees(station.longitude, station.latitude, station.height - 1.6)
    const frame = C.Transforms.eastNorthUpToFixedFrame(origin)
    const heading = station.heading
    const cos = Math.cos(heading), sin = Math.sin(heading)
    const at = (x: number, along: number, z: number) => C.Matrix4.multiplyByPoint(frame,
      new C.Cartesian3(x*cos + along*sin, along*cos - x*sin, z), new C.Cartesian3())
    const rotation = (pitch = 0, roll = 0) =>
      C.Transforms.headingPitchRollQuaternion(origin, new C.HeadingPitchRoll(heading, pitch, roll))
    return { at, rotation, heading }
  }
  const amber = C.Color.fromCssColorString('#f6ad43')
  const blue = C.Color.fromCssColorString('#41a9b9')
  const glass = C.Color.fromCssColorString('#426071')
  const rubber = C.Color.fromCssColorString('#29323a')
  function vehicle(kind: 'loader' | 'truck', station: number, group: C.Entity) {
    const { at, rotation } = frameAt(station)
    const truck = kind === 'truck'
    const color = truck ? blue : amber
    const body = add({ name: truck ? '自卸车示意' : '装载机示意', parent: group, position: at(0, 0, 1.1),
      orientation: rotation(), box: { dimensions: new C.Cartesian3(1.85, truck ? 5 : 4, .55), material: color } })
    const box = (x: number, y: number, z: number, w: number, l: number, h: number, material: C.Color, tilt = 0) =>
      add({ parent: body, position: at(x, y, z), orientation: rotation(0, tilt),
        box: { dimensions: new C.Cartesian3(w, l, h), material } })
    const cab = truck ? 1.85 : -.35
    box(0, cab, 1.85, 1.72, 1.24, 1.36, glass)
    box(0, cab, 2.59, 1.88, 1.42, .16, color)
    for (const x of [-.99, .99]) for (const y of truck ? [-1.65, -.42, 1.82] : [-1.25, 1.23]) {
      add({ parent: body, position: at(x, y, .59), orientation: rotation(Math.PI / 2),
        cylinder: { length: .44, topRadius: .59, bottomRadius: .59, material: rubber } })
    }
    if (truck) {
      box(0, -.79, 1.45, 2.08, 3.42, .18, glass)
      for (const x of [-.98, .98]) box(x, -.79, 1.96, .15, 3.48, .91, blue)
      for (const y of [-2.46, .88]) box(0, y, 1.96, 2.08, .14, .91, blue)
    } else {
      box(0, -1.49, 1.6, 1.67, 1.13, .64, amber)
      for (const x of [-.63, .63]) box(x, 1.84, 1.08, .18, 2.16, .28, amber, -.28)
      box(0, 3.04, .48, 2.19, 1.04, .15, glass)
      box(0, 2.57, .77, 2.19, .18, .65, glass)
    }
  }
  const standby = { loader: face - 34, truck: face - 44 }
  const loading = { loader: face - 6, truck: face - 14 }
  const index = getFocusedTunnelSegment()
  const shell = index === null ? undefined : getTunnelGlbSegment(index)
  const original = shell && C.Color.clone(shell.color)
  const faded = original?.withAlpha(Math.min(original.alpha, .065))
  const dispose = () => {
    if (viewer.isDestroyed()) return
    if (shell && original && !shell.isDestroyed() && C.Color.equals(shell.color, faded)) shell.color = original
    for (const entity of owned) viewer.entities.remove(entity)
    viewer.scene.requestRender()
  }
  try {
    const waiting = add({ name: '车辆待命示意' })
    const planned = add({ name: '车辆装运预演', show: false })
    for (const kind of ['loader', 'truck'] as const) {
      vehicle(kind, standby[kind], waiting)
      vehicle(kind, loading[kind], planned)
    }
    const points = []
    for (let station = standby.truck; station <= loading.loader; station += 2) points.push(frameAt(station).at(0, 0, .22))
    add({ name: '出渣计划路线', polyline: { positions: points, width: 3, arcType: C.ArcType.NONE,
      material: new C.PolylineDashMaterialProperty({ color: blue, dashLength: 12 }) } })
    if (shell && faded) shell.color = faded
    let preview = false
    let locatedCamera: C.Cartesian3 | undefined
    function show(isPlanned: boolean) {
      const follow = preview !== isPlanned && locatedCamera &&
        C.Cartesian3.distance(viewer.camera.positionWC, locatedCamera) < .1
      preview = isPlanned
      waiting.show = !preview
      planned.show = preview
      if (follow) locate()
      viewer.scene.requestRender()
      return preview ? loading : standby
    }
    function locate() {
      const layout = preview ? loading : standby
      const frame = frameAt((layout.loader + layout.truck) / 2)
      const sphere = new C.BoundingSphere(frame.at(0, .4, 1.1), 8)
      viewer.camera.cancelFlight()
      viewer.camera.viewBoundingSphere(sphere, new C.HeadingPitchRange(frame.heading + 1.25, -.32, 26))
      viewer.camera.lookAtTransform(C.Matrix4.IDENTITY)
      markTaskStationCamera(viewer)
      fitTaskCameraToViewport(viewer, sphere)
      locatedCamera = C.Cartesian3.clone(viewer.camera.positionWC)
      viewer.scene.requestRender()
    }
    return { show, locate, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}
