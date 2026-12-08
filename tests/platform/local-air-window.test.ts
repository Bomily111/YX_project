import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { selectLocalAirWindow } from '@/modules/ventilation/local-air-window'
import type { CfdData } from '@/views/ventilation-module/cesiumVentilation'

const raw = (file: string) => JSON.parse(readFileSync(`public/data/ventilation/${file}`, 'utf8')) as CfdData
const steady = raw('cfd_cell_data_lite.json')
const thermal = raw('cfd_transient_t600s.json')
const position = (z: number) => z - 3905.151001 + 4000

describe('matching local wind and thermal source cells', () => {
  it('retains the same cell index, chainage and units in the outlet window', () => {
    const window = selectLocalAirWindow(steady, thermal, position, 3984, 4000, 600)
    expect(window).toMatchObject({ start: 3981, end: 3987, count: 90, seconds: 600 })
    expect(window.speedMps.mean).toBeCloseTo(.976, 3)
    expect(window.temperatureC.mean).toBeCloseTo(29.344, 3)
    for (const sample of window.samples) {
      expect(sample.chainage).toBe(position(steady.z[sample.index]))
      expect(sample.speedMps).toBe(steady.vel[sample.index])
      expect(sample.temperatureC).toBe(thermal.temp[sample.index] - 273.15)
    }
  })

  it('bounds the display at the face and rejects a shifted thermal grid', () => {
    const atFace = selectLocalAirWindow(steady, thermal, position, 4000, 4000, 600)
    expect(atFace.end).toBe(4000)
    expect(atFace.samples.every(sample => sample.chainage <= 4000)).toBe(true)
    expect(() => selectLocalAirWindow(steady, thermal, position, 4010, 4000, 600)).toThrow(/超出/)
    const shifted = { ...thermal, x: [...thermal.x] }
    shifted.x[200] += .001
    expect(() => selectLocalAirWindow(steady, shifted, position, 3984, 4000, 600)).toThrow(/采样坐标/)
  })
})
