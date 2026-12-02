import * as C from 'cesium'
import profile from '@/modules/face-sketch/tunnel-normal-sections.json'
import cavityProfile from '@/modules/rock/three-bench-cavity.json'

const sourceOutline = profile.sections[0].outline
const sourceHalfWidth = Math.max(...sourceOutline.map(([x]) => Math.abs(x)))
const sourceCrown = Math.max(...sourceOutline.map(([, h]) => h))
const sourceFloor = Math.min(...sourceOutline.map(([, h]) => h))
export const excavationCavityOutline = sourceOutline.map(([x, h]) => [
  x * cavityProfile.halfWidthM / sourceHalfWidth,
  h * (h < 0 ? cavityProfile.floorM / sourceFloor : cavityProfile.crownM / sourceCrown),
])

/** Express a source normal-section point in the mounted three-bench model's local axes. */
export function excavationSectionPoint(section: typeof profile.sections[number], lateralM: number, heightM: number) {
  const { center, lateral, up } = section.frame
  const origin = profile.sourceGltfOrigin
  const point = center.map((value, i) => value + lateral[i] * lateralM + up[i] * heightM)
  return new C.Cartesian3(point[2] - origin[2], point[1] - origin[1], origin[0] - point[0])
}

export function excavationInteriorPose(matrix: C.Matrix4) {
  // Camera inside the rear bore, looking up the fitted centerline toward the middle bench.
  const rear = profile.supportSections.find(section => section.distanceM === -9.5)!
  const front = profile.sections.find(section => section.distanceM === 6)!
  const world = (point: C.Cartesian3) => C.Matrix4.multiplyByPoint(matrix, point, new C.Cartesian3())
  const destination = world(excavationSectionPoint(rear, -1.6, -1.5))
  const target = world(excavationSectionPoint(front, 0, .8))
  const direction = C.Cartesian3.normalize(C.Cartesian3.subtract(target, destination, new C.Cartesian3()), new C.Cartesian3())
  const vertical = C.Cartesian3.subtract(world(excavationSectionPoint(rear, -1.6, -.5)), destination, new C.Cartesian3())
  const right = C.Cartesian3.normalize(C.Cartesian3.cross(direction, vertical, new C.Cartesian3()), new C.Cartesian3())
  const up = C.Cartesian3.cross(right, direction, new C.Cartesian3())
  return { destination, orientation: { direction, up } }
}
