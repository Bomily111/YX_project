import { readFileSync } from 'node:fs'
import * as C from 'cesium'
import { expect, it } from 'vitest'
import { assembleStationedSupport, extractSupportShell, supportShellNodes, SUPPORT_REFERENCE_METADATA } from '@/modules/support/stationed-support-section'
import { modelerSupportCatalog } from '@/modules/support/modeler-resources'

const reference = JSON.parse(readFileSync(`public${SUPPORT_REFERENCE_METADATA}`, 'utf8')).metadata.support_segments
const placement = (z: number) => C.Matrix4.fromTranslation(new C.Cartesian3(0,0,z))
const read = (type: string) => {
  const path = modelerSupportCatalog.find(asset=>asset.type===type)!.path
  const source = Uint8Array.from(readFileSync(`public${path}`))
  const section = assembleStationedSupport(source.buffer, reference.find(segment=>segment.support_type===type), placement)
  return {source,section}
}
const binaryStart = (bytes:Uint8Array) => 20+new DataView(bytes.buffer).getUint32(12,true)

it('keeps only original shell meshes and transforms in the ghost overlay scene', () => {
  const { source, section } = read('ZZ-IVb')
  for (const full of [source, section.bytes]) {
    const shell = extractSupportShell(full.buffer)
    const json = JSON.parse(new TextDecoder().decode(shell.subarray(20, binaryStart(shell))))
    const meshes: number[] = []
    const visit = (index: number, inShell: boolean) => {
      const node = json.nodes[index]
      const inside = inShell || supportShellNodes.some(name => name === node.name)
      if (node.mesh !== undefined) {
        expect(inside).toBe(true)
        meshes.push(node.mesh)
      }
      for (const child of node.children ?? []) visit(child, inside)
    }
    for (const root of json.scenes[0].nodes) visit(root, false)
    expect(meshes.length).toBeGreaterThan(0)
    expect(json.nodes.some((node: { name?: string }) => node.name === 'steelArchArrayGroup')).toBe(false)
    expect(Buffer.compare(shell.subarray(binaryStart(shell)), full.subarray(binaryStart(full)))).toBe(0)
  }
})

it('keeps ZZ-Va spacing across metre seams and reuses the original geometry buffers', () => {
  const {source,section} = read('ZZ-Va')
  const group = (component:string) => section.groups.find(item=>item.component===component)!
  const steel = group('steel_arch')
  expect(steel.stationOffsetsM.slice(0,4)).toEqual([-15.5,-14.7,-13.9,-13.1])
  expect(steel.stations).toBe(19)
  expect(group('system_anchor').stationOffsetsM).toEqual(steel.stationOffsetsM)
  expect(group('lock_foot_anchor').stationOffsetsM).toEqual(steel.stationOffsetsM)
  const n1 = group('secondary_rebar_N1')
  expect(n1.stations).toBe(60)
  expect(n1.stationOffsetsM[0]).toBe(-15.375)
  expect(n1.stationOffsetsM.at(-1)).toBe(-0.625)
  expect(group('primary_concrete').stationOffsetsM).toEqual(section.unitOffsetsM)
  const decoder = new TextDecoder()
  const gltf = (bytes:Uint8Array) => JSON.parse(decoder.decode(bytes.subarray(20,binaryStart(bytes))))
  expect(gltf(section.bytes).materials).toEqual(gltf(source).materials)
  expect(Buffer.compare(source.subarray(binaryStart(source)),section.bytes.subarray(binaryStart(section.bytes)))).toBe(0)
})

it('reports recorded steel missing from the original ZZ-IVsx and preserves partial Z-PM', () => {
  expect(read('ZZ-IVsx').section.missingComponents).toContain('steel_arch')
  const {section} = read('Z-PM')
  expect(section.sourceSegment).toBeNull()
  expect(section.groups.map(group=>group.component)).toEqual([
    'secondary_lining',...Array.from({length:7},(_,i)=>`secondary_rebar_N${i+1}`),
  ])
  expect(section.groups.every(group=>group.spacingM===null)).toBe(true)
})
