import * as C from 'cesium'
import { generatedBoundsWorldPoints, type GeneratedBounds } from './generated-bounds'
import { supportOffsets, SUPPORT_STATIONED_LENGTH_M } from './test-section-layout'

export const SUPPORT_REFERENCE_METADATA = '/support-modeler/outputs/centerline/real_YK1+098_YK2+162_support.metadata.json'
export const SUPPORT_STATIONED_LAYOUT = '1064m-unit-stations'

export const supportComponentNodes = [
  ['primary_concrete', 'primarySupportConcreteGroup'],
  ['primary_mesh', 'primarySupportMeshGroup'],
  ['steel_arch', 'steelArchArrayGroup'],
  ['system_anchor', 'systemAnchorGroup'],
  ['lock_foot_anchor', 'lockFootAnchorGroup'],
  ['secondary_lining', 'secondaryLiningGroup'],
  ...Array.from({ length: 7 }, (_, i) => [`secondary_rebar_N${i+1}`, `N${i+1}Group`] as const),
] as const

type Spacing = { steel_arch_m: number | null; system_anchor_m: number | null; secondary_ring_m: number | null }
type ReferenceSegment = { support_type: string; segment_index: number; model_status: string; spacing_m: Spacing }
type Node = {name?:string; children?:number[]; mesh?:number; matrix?:number[]; translation?:number[]; rotation?:number[]; scale?:number[]}
type Gltf = {
  scenes: {nodes:number[]}[]; scene?:number; nodes:Node[]
  meshes: {primitives:{attributes:{POSITION:number}}[]}[]
  accessors: GeneratedBounds[]
}

function nodeMatrix(node: Node) {
  if (node.matrix) return C.Matrix4.fromArray(node.matrix)
  return C.Matrix4.fromTranslationQuaternionRotationScale(
    node.translation ? C.Cartesian3.fromArray(node.translation) : C.Cartesian3.ZERO,
    node.rotation ? C.Quaternion.unpack(node.rotation) : C.Quaternion.IDENTITY,
    node.scale ? C.Cartesian3.fromArray(node.scale) : new C.Cartesian3(1,1,1),
  )
}

function boundsOf(points: C.Cartesian3[]): GeneratedBounds {
  const box = C.AxisAlignedBoundingBox.fromPoints(points)
  return {min:C.Cartesian3.pack(box.minimum,[]),max:C.Cartesian3.pack(box.maximum,[])}
}

function readSource(bytes: ArrayBuffer) {
  const header = new DataView(bytes)
  const end = 20 + header.getUint32(12,true)
  if (header.getUint32(0,true)!==0x46546c67 || header.getUint32(4,true)!==2 ||
      header.getUint32(16,true)!==0x4e4f534a || end>=bytes.byteLength) throw Error('支护源文件不是含内嵌几何的 GLB')
  return {
    gltf: JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,20,end-20))) as Gltf,
    binaryChunks: new Uint8Array(bytes,end),
  }
}

function packSection(gltf: Gltf, binaryChunks: Uint8Array) {
  const json = new TextEncoder().encode(JSON.stringify(gltf))
  const size = Math.ceil(json.length/4)*4
  const header = new ArrayBuffer(20)
  const view = new DataView(header)
  const fields = [0x46546c67,2,20+size+binaryChunks.length,size,0x4e4f534a]
  fields.forEach((value,i)=>view.setUint32(i*4,value,true))
  const result = new Uint8Array(20+size+binaryChunks.length)
  result.set(new Uint8Array(header))
  result.fill(0x20,20,20+size)
  result.set(json,20)
  result.set(binaryChunks,20+size)
  return result
}

export const supportShellNodes = ['primarySupportConcreteGroup', 'secondaryLiningGroup'] as const

/** Keep the original shell nodes, their ancestors and their binary geometry. */
export function extractSupportShell(source: ArrayBuffer) {
  const { gltf, binaryChunks } = readSource(source)
  const shellNames = new Set<string>(supportShellNodes)
  const nodes: Node[] = []
  const visit = (index: number, insideShell: boolean): number[] => {
    const node = gltf.nodes[index]
    const keepMesh = insideShell || shellNames.has(node.name ?? '')
    const children = (node.children ?? []).flatMap(child => visit(child, keepMesh))
    if (!keepMesh && !children.length) return []
    const { mesh, children: _children, ...transform } = node
    return [nodes.push({ ...transform, ...(keepMesh && mesh !== undefined ? { mesh } : {}),
      ...(children.length ? { children } : {}) }) - 1]
  }
  const roots = gltf.scenes[gltf.scene ?? 0].nodes.flatMap(index => visit(index, false))
  if (!roots.length) throw Error('当前支护源模型没有可用的混凝土外壳')
  return packSection({ ...gltf, scene: 0, scenes: [{ nodes: roots }], nodes }, binaryChunks)
}

function sourceComponentMeshes(gltf: Gltf) {
  const meshes = new Map<string,{node:Node; matrix:C.Matrix4; points:C.Cartesian3[]}[]>()
  const componentsByName = new Map<string,string>(supportComponentNodes.map(([component,name])=>[name,component]))
  const walk = (index:number, parent:C.Matrix4, inherited?:string) => {
    const node = gltf.nodes[index]
    const matrix = C.Matrix4.multiply(parent,nodeMatrix(node),new C.Matrix4())
    const component = componentsByName.get(node.name ?? '') ?? inherited
    if (node.mesh!==undefined) {
      if (!component) throw Error(`源支护单元有未登记的构件组：${node.name}`)
      const points = gltf.meshes[node.mesh].primitives.flatMap(primitive=>
        generatedBoundsWorldPoints(gltf.accessors[primitive.attributes.POSITION],matrix))
      const list = meshes.get(component) ?? []
      list.push({node,matrix,points})
      meshes.set(component,list)
    }
    node.children?.forEach(child=>walk(child,matrix,component))
  }
  gltf.scenes[gltf.scene ?? 0].nodes.forEach(index=>walk(index,C.Matrix4.IDENTITY))
  return meshes
}

const metreTemplateGroups = new Set(['primary_concrete','primary_mesh','secondary_lining','secondary_rebar_N3','secondary_rebar_N4'])

/** Reuse the source binary buffers. Only scene nodes and their placement transforms are rebuilt. */
export function assembleStationedSupport(
  source: ArrayBuffer, reference: ReferenceSegment | undefined, placement: (offset:number)=>C.Matrix4,
) {
  const {gltf,binaryChunks} = readSource(source)
  const meshes = sourceComponentMeshes(gltf)
  const spacing = reference?.spacing_m
  const unitOffsetsM = supportOffsets(SUPPORT_STATIONED_LENGTH_M)
  const start = unitOffsetsM[0]
  const steel = meshes.get('steel_arch')?.find(item=>item.node.name?.startsWith('steelArch_'))
  const zCenter = (points:C.Cartesian3[]) => C.AxisAlignedBoundingBox.fromPoints(points).center.z
  const nodes:Node[] = [{name:'supportSection',children:[]}]
  const groups = supportComponentNodes.flatMap(([component,name])=>{
    const sourceItems = meshes.get(component)
    if (!sourceItems?.length) return []
    const isRing = component==='secondary_rebar_N1'||component==='secondary_rebar_N2'
    let step = isRing ? spacing?.secondary_ring_m : component==='system_anchor' ? spacing?.system_anchor_m
      : component==='steel_arch'||component==='lock_foot_anchor' ? spacing?.steel_arch_m : null
    let templates = sourceItems
    let sourceZ = 0
    if (step) {
      if (component==='steel_arch' && steel) templates = [steel]
      else if (component==='system_anchor') templates = sourceItems.filter(item=>item.node.name?.startsWith('SystemAnchorMesh_01_'))
      else if (component==='lock_foot_anchor' && steel) templates = sourceItems.filter(item=>item.node.name?.startsWith('lockFootAnchor_arch001_'))
      else if (isRing) templates = sourceItems.slice(0,1)
      else templates = []
      if (templates.length) sourceZ = zCenter(component==='lock_foot_anchor' && steel ? steel.points : templates[0].points)
      else { step = null; templates = sourceItems }
    }
    const phase = isRing ? 0.5 : 0
    const stationOffsetsM = step
      ? Array.from({length:Math.ceil(SUPPORT_STATIONED_LENGTH_M/step-phase-1e-9)},
        (_,i)=>Number((start+step*(i+phase)).toFixed(6)))
      : unitOffsetsM
    const group:Node = {name,children:[]}
    nodes[0].children!.push(nodes.length)
    nodes.push(group)
    const corners:C.Cartesian3[] = []
    const axialShift = new C.Cartesian3(0,0,-sourceZ)
    for (const offset of stationOffsetsM) {
      const frame = C.Matrix4.multiplyByTranslation(placement(offset),axialShift,new C.Matrix4())
      for (const item of templates) {
        const matrix = C.Matrix4.multiply(frame,item.matrix,new C.Matrix4())
        group.children!.push(nodes.length)
        nodes.push({name:item.node.name,mesh:item.node.mesh,matrix:C.Matrix4.toArray(matrix)})
        for (const point of item.points) corners.push(C.Matrix4.multiplyByPoint(frame,point,new C.Cartesian3()))
      }
    }
    const basis = step ? 'reference-spacing' : metreTemplateGroups.has(component) ? 'metre-template' : 'original-unit-unverified'
    return [{component,name,basis,spacingM:step ?? null,stations:stationOffsetsM.length,stationOffsetsM,generatedBounds:boundsOf(corners)}]
  })
  const missingComponents = [
    ['steel_arch',spacing?.steel_arch_m],['system_anchor',spacing?.system_anchor_m],
    ['secondary_rebar_N1',spacing?.secondary_ring_m],['secondary_rebar_N2',spacing?.secondary_ring_m],
  ].filter(([component,step])=>step && !meshes.has(String(component))).map(([component])=>String(component))
  return {
    bytes:packSection({...gltf,scene:0,scenes:[{nodes:[0]}],nodes},binaryChunks),
    unitOffsetsM,groups,missingComponents,
    sourceSegment:reference?.model_status==='MODEL_INCOMPLETE' ? null : reference?.segment_index ?? null,
    referenceStatus:reference?.model_status ?? 'UNAVAILABLE',
    sectionStartOffsetM:start,sectionEndOffsetM:start+SUPPORT_STATIONED_LENGTH_M,
  }
}

export async function loadStationedSupport(
  sourcePath:string, type:string, placement:(offset:number)=>C.Matrix4, signal?:AbortSignal,
) {
  const fetchAsset = async (path:string) => {
    const response = await fetch(path,{signal})
    if (!response.ok) throw Error(`支护装配资料加载失败（${response.status}）：${path}`)
    return response
  }
  const [bytes,raw] = await Promise.all([
    fetchAsset(sourcePath).then(result=>result.arrayBuffer()),
    fetchAsset(SUPPORT_REFERENCE_METADATA).then(result=>result.json()),
  ])
  const segments = (raw.metadata.support_segments as ReferenceSegment[]).filter(segment=>segment.support_type===type)
  const reference = segments[0]
  if (!reference || segments.some(segment=>JSON.stringify(segment.spacing_m)!==JSON.stringify(reference.spacing_m))) {
    throw Error(`1064 米参考段缺少统一的 ${type} 布置记录`)
  }
  signal?.throwIfAborted()
  return assembleStationedSupport(bytes,reference,placement)
}
