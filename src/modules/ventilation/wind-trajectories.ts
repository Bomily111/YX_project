import type { CfdData } from '@/views/ventilation-module/cesiumVentilation'

type Point = { x: number; y: number; z: number }
type Step = Point & { seconds: number }
export type WindTrajectory = { points: readonly Step[]; duration: number }

const bucketWidth = 5
const supportRadius = 8
const stepSeconds = 2.5
const minSpeed = .03
const squaredDistance = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2
const advance = (position: Point, velocity: Point, seconds: number) =>
  ({ x: position.x + velocity.x * seconds, y: position.y + velocity.y * seconds, z: position.z + velocity.z * seconds })

/** Integrate display trajectories from the selected original CFD velocity samples. */
export function buildWindTrajectories(data: CfdData, indices: readonly number[]): WindTrajectory[] {
  if (!indices.length) return []
  const samples = indices.map(i => ({ x: data.x[i], y: data.y[i], z: data.z[i],
    velocity: { x: data.vx[i], y: data.vy[i], z: data.vz[i] } }))
  const boundary = (axis: 'x' | 'y' | 'z') => {
    const coordinates = samples.map(sample => sample[axis])
    return [Math.min(...coordinates), Math.max(...coordinates)] as const
  }
  const [xMin, xMax] = boundary('x'), [yMin, yMax] = boundary('y'), [zMin, zMax] = boundary('z')
  if (zMax <= zMin) return []
  const buckets = new Map<number, typeof samples>()
  const bucketAt = (z: number) => Math.floor((z - zMin) / bucketWidth)
  for (const sample of samples) {
    const key = bucketAt(sample.z)
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key)!.push(sample)
  }
  function velocityAt(point: Point) {
    if (point.x < xMin || point.x > xMax || point.y < yMin || point.y > yMax) return
    const neighbors: { distance2: number; velocity: Point }[] = []
    for (let key = bucketAt(point.z - supportRadius); key <= bucketAt(point.z + supportRadius); key++) {
      for (const sample of buckets.get(key) ?? []) {
        const distance2 = squaredDistance(sample, point)
        if (distance2 <= supportRadius ** 2) neighbors.push({ distance2, velocity: sample.velocity })
      }
    }
    if (!neighbors.length) return
    neighbors.sort((a, b) => a.distance2 - b.distance2)
    if (neighbors[0].distance2 < 1e-8) return neighbors[0].velocity
    let weight = 0, x = 0, y = 0, z = 0
    for (const neighbor of neighbors.slice(0, 8)) {
      const factor = 1 / neighbor.distance2
      weight += factor
      x += factor * neighbor.velocity.x
      y += factor * neighbor.velocity.y
      z += factor * neighbor.velocity.z
    }
    return { x: x / weight, y: y / weight, z: z / weight }
  }

  const inlet = samples.filter(sample => sample.z < zMin + 10 && sample.velocity.z > minSpeed)
  if (!inlet.length) return []
  const seeds = new Set<typeof samples[number]>()
  for (const height of [.22, .46, .70]) for (const lateral of [.26, .50, .74]) {
    const target = { x: xMin + lateral * (xMax - xMin), y: yMin + height * (yMax - yMin), z: zMin + 4 }
    seeds.add(inlet.reduce((nearest, sample) => squaredDistance(sample, target) < squaredDistance(nearest, target) ? sample : nearest))
  }
  const trajectories: WindTrajectory[] = []
  for (const seed of seeds) {
    const points: Step[] = [{ x: seed.x, y: seed.y, z: seed.z, seconds: 0 }]
    for (let step = 0; step < 150; step++) {
      const point = points.at(-1)!
      const first = velocityAt(point)
      if (!first) break
      const middle = velocityAt(advance(point, first, stepSeconds / 2))
      if (!middle || Math.hypot(middle.x, middle.y, middle.z) < minSpeed) break
      let delta = stepSeconds
      const remaining = middle.z > 0 ? zMax - point.z : point.z - zMin
      if (Math.abs(middle.z) * delta > remaining) delta = remaining / Math.abs(middle.z)
      if (delta < 1e-5) break
      const next = advance(point, middle, delta)
      if (!velocityAt(next)) break
      points.push({ ...next, seconds: point.seconds + delta })
      if (delta < stepSeconds) break
    }
    const duration = points.at(-1)!.seconds
    if (duration >= 10) trajectories.push({ points, duration })
  }
  return trajectories
}
