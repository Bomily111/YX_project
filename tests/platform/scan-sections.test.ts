import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { designRadii, scanRing, sourcePositions, steelSection } from '@/modules/blast/scan-sections'

const asset = (path: string) => new Uint8Array(readFileSync('public/' + path)).buffer
const ivb = 'support-modeler/outputs/multi_support/ZZ-IVb_support_1m.glb'
const va = 'support-modeler/outputs/master_demo/ZZ-Va_support_1m_current.glb'
const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]

describe('点云与原始钢架横断面', () => {
  it('按真实网格读取不同的钢架数量与截面位置', () => {
    const scan = sourcePositions(asset('data/blast/blast_effect.glb'), /^pointcloud$/)
    expect(scan[0]!.length / 3).toBe(450000)
    const first = sourcePositions(asset(ivb), /^steelArch_\d+$/).map(steelSection)
    const second = sourcePositions(asset(va), /^steelArch_\d+$/).map(steelSection)
    expect(first).toHaveLength(1)
    expect(first[0]!.z).toBeCloseTo(.5)
    expect(first[0]!.radii[10]).toBeCloseTo(6.16)
    expect(second).toHaveLength(2)
    expect(second[0]!.z).toBeCloseTo(.1)
    expect(second[1]!.z).toBeCloseTo(.9)
    expect(second[0]!.radii[10]).toBeCloseTo(6.32)
    expect(() => sourcePositions(asset(ivb), /pointcloud/)).toThrow()
  })
  it('区分设计轮廓、岩壁减钢架的符号、左右方向与缺测', () => {
    const ref = designRadii([[7,0,0],[7,0,9],[-7,0,9],[-7,0,0]], -2)
    expect(ref[10]).toBeCloseTo(7)
    const cloud = new Float32Array([...Array(35).fill([-5,0,0, 0,6.25,0, 6.5,0,0]).flat(), 0,0,3])
    const ring = scanRing(cloud, identity, { radii: Array(21).fill(6), z: 0 }, ref)
    expect(ring.count).toBe(3)
    expect(ring.selected).toMatchObject({ sector: '右边墙', offset: -1, deviation: -2 })
    expect(ring.rays[10]).toMatchObject({ sector: '拱顶', offset: .25, deviation: -.75 })
    expect(ring.rays[1]).toMatchObject({ sector: '左边墙', offset: .5 })
    expect(ring.rays[2]!.offset).toBeNull()
    expect(scanRing(cloud, identity, { radii: Array(21).fill(6), z: 2 }, ref).reason).toBe('掌子面混杂区')
    expect(scanRing(cloud, identity, { radii: Array(21).fill(6), z: -2 }, ref).reason).toBe('扫描范围外')
  })
})
