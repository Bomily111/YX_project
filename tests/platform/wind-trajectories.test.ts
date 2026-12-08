import { describe, expect, it } from 'vitest'
import { buildWindTrajectories } from '@/modules/ventilation/wind-trajectories'
import type { CfdData } from '@/views/ventilation-module/cesiumVentilation'

function constantWind(stations: number[]): CfdData {
  const points = stations.flatMap(z => [30, 35, 40, 45].flatMap(x => [0, 2, 4, 6].map(y => ({ x, y, z }))))
  return { meta: { n: points.length }, x: points.map(p => p.x), y: points.map(p => p.y), z: points.map(p => p.z),
    vx: points.map(() => 0), vy: points.map(() => 0), vz: points.map(() => .8),
    vel: points.map(() => .8), temp: points.map(() => 300) }
}

describe('steady CFD display trajectories', () => {
  it('follows the signed sample velocity and clips the final step to the source window', () => {
    const data = constantWind([0, 5, 10, 15, 20, 25, 30, 35, 39])
    const paths = buildWindTrajectories(data, data.x.map((_, index) => index))
    expect(paths.length).toBeGreaterThan(0)
    for (const path of paths) {
      const first = path.points[0]
      expect(path.points.at(-1)?.z).toBeCloseTo(39)
      for (const point of path.points) {
        expect(point.x).toBeCloseTo(first.x)
        expect(point.y).toBeCloseTo(first.y)
        expect(point.z - first.z).toBeCloseTo(.8 * point.seconds)
      }
    }
  })

  it('ends paths where neighboring CFD samples no longer support interpolation', () => {
    const data = constantWind([0, 5, 10, 15, 20, 90, 95, 100])
    const paths = buildWindTrajectories(data, data.x.map((_, index) => index))
    expect(paths.length).toBeGreaterThan(0)
    expect(paths.every(path => path.points.every(point => point.z <= 28))).toBe(true)
  })
})
