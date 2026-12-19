import { describe, expect, it } from 'vitest'
import { selectCoolingScope, selectConcentrationScope, selectDispatchScope } from '@/platform/tasks/BlastAirVisualGoals'
import { airBandAt, buildAirSpatialProfile, preferredAirBand } from '@/modules/ventilation/air-spatial-profile'
import type { CfdData } from '@/views/ventilation-module/cesiumVentilation'

describe('task purpose maps to actual air data and spatial references', () => {
  const sample: CfdData = {
    meta: { n: 7, x_gap: 20 }, x: [22, 22, 18, 22, 22, 22, 22], y: Array(7).fill(0), z: [0, 5, 5, 10, 15, 20, 21],
    vx: Array(7).fill(0), vy: Array(7).fill(0), vz: Array(7).fill(0), vel: [2, 4, 99, 8, 10, 12, 99],
    temp: [303.15, 305.15, 399.15, 307.15, 309.15, 311.15, 399.15],
  }
  it('uses only same right-bore source samples, preserves IDs and handles the final station', () => {
    const range = { start: 3980, end: 4000 }
    const wind = buildAirSpatialProfile(sample, 'wind', source => source + 3980, range)
    expect(wind.count).toBe(5)
    expect(wind.bands).toMatchObject([
      { start: 3980, end: 3990, count: 2, indices: [0, 1], min: 2, mean: 3, max: 4 },
      { start: 3990, end: 4000, count: 3, indices: [3, 4, 5], min: 8, mean: 10, max: 12 },
    ])
    expect(preferredAirBand(wind).center).toBe(3985)
    expect(airBandAt(wind, 3997).indices).toEqual([3, 4, 5])
    const thermal = buildAirSpatialProfile(sample, 'thermal', source => source + 3980, range)
    expect(preferredAirBand(thermal).center).toBe(3995)
    expect(preferredAirBand(thermal).mean).toBeCloseTo(36)
  })
  it('does not invent a missing profile or unsupported measurement', () => {
    expect(() => buildAirSpatialProfile(sample, 'wind', source => source + 4100, { start: 3980, end: 4000 })).toThrow()
    expect(() => buildAirSpatialProfile(sample, 'wind', source => source + 3980, { start: 4000, end: 3980 })).toThrow()
    expect(selectConcentrationScope(3980, [3950, 4000], [])).toMatchObject({ strategy: 'sample-profile', range: { start: 3950, end: 4000 } })
    expect(selectConcentrationScope(3976, [3950, 4000], [{ start: 3951, end: 3970 }, { start: 3975, end: 3980 }])).toMatchObject({
      strategy: 'above-reference-segment', range: { start: 3975, end: 3980 },
    })
  })
  it('distinguishes matched cooling data from an initially equal pair', () => {
    const samples = [{ chainage: 3970, deltaC: 5 }, { chainage: 3980, deltaC: 9 }, { chainage: 3990, deltaC: 4 }]
    expect(selectCoolingScope(samples, 3970)).toMatchObject({ strategy: 'paired-cooling', selected: 3980, maxDeltaC: 9 })
    expect(selectCoolingScope(samples, 3970, 3990)).toMatchObject({ selected: 3990, strongest: 3980 })
    expect(selectCoolingScope(samples.map(item => ({ ...item, deltaC: 0 })), 3990)).toMatchObject({ strategy: 'no-cooling-difference', selected: 3990 })
    expect(() => selectCoolingScope(samples, 3970, 4000)).toThrow()
  })
  it('includes only the true overlap, nearest boundary or no-zone route context', () => {
    const route = { start: 3950, end: 4000 }
    expect(selectDispatchScope(route, [{ start: 3900, end: 3960 }, { start: 3980, end: 4010 }])).toMatchObject({
      strategy: 'route-overlap', range: route, intersections: [{ start: 3950, end: 3960 }, { start: 3980, end: 4000 }], distanceM: 0,
    })
    expect(selectDispatchScope(route, [{ start: 3700, end: 3800 }, { start: 4100, end: 4120 }])).toMatchObject({
      strategy: 'route-nearest-zone', range: { start: 3950, end: 4100 }, distanceM: 100, gap: { start: 4000, end: 4100 },
    })
    expect(selectDispatchScope(route, [{ start: 3850, end: 3900 }])).toMatchObject({ range: { start: 3900, end: 4000 }, distanceM: 50, gap: { start: 3900, end: 3950 } })
    expect(selectDispatchScope(route, [{ start: 4000, end: 4100 }])).toMatchObject({ strategy: 'route-boundary', distanceM: 0 })
    expect(selectDispatchScope(route, [])).toMatchObject({ strategy: 'route-no-zone', range: route, intersections: [] })
  })
})
