import { describe, expect, it } from 'vitest'
import { loadingDemo, muckingDustProfile } from '@/modules/dispatch/mucking-dust'

const run = (seconds: number) => muckingDustProfile({ start: 3956, end: 3994 }, 3986, seconds,
  { baseline: 40, increased: 70 }, 'baseline')

describe('装渣演练增量', () => {
  it('两档风量均满足控制体内质量与流出质量合计等于已发尘量', () => {
    for (const t of [0, 1, 45, 60, 75, 120]) {
      const { samples, outMg } = run(t)
      for (const id of ['baseline', 'increased'] as const) {
        const mass = samples.reduce((sum, s) => sum + s[id] * loadingDemo.areaM2 * loadingDemo.cellM, 0)
        expect(mass + outMg[id]).toBeCloseTo(Math.min(t, 60) * loadingDemo.sourceMgPerS, 7)
        expect(samples.every(s => s[id] >= 0)).toBe(true)
      }
    }
  })
  it('区分发尘、外运及到达，装渣点增量随风量改变', () => {
    expect(run(0).peak.baseline).toBe(0)
    const loading = run(45), moving = run(75)
    expect(loading.peak.baseline).toBeGreaterThan(loading.peak.increased)
    expect(loading.peak.station).toBe(3994)
    expect(moving.peak.station).toBeLessThan(loading.peak.station)
    expect(moving.truck).toBe(3971)
    expect(Math.abs(moving.atTruck.station - moving.truck)).toBeLessThanOrEqual(1)
    expect(run(120).truck).toBe(3956)
    expect(run(120).peak.baseline).toBeLessThan(moving.peak.baseline)
  })
  it('拒绝超出独立演练时钟或无效风量', () => {
    for (const t of [-1, 121, 1.5, NaN]) expect(() => run(t)).toThrow()
    expect(() => muckingDustProfile({ start: 3956, end: 3994 }, 3986, 3, { baseline: -1, increased: 70 }, 'baseline')).toThrow()
  })
})
