// Source unit axes: +Z advance, +Y up, +X to the left when facing the workface.
export const sectors = ['左边墙', '左拱腰', '左拱肩', '拱顶', '右拱肩', '右拱腰', '右边墙'] as const
const radians = Math.PI / 180
const band = (x: number, y: number) => Math.round(Math.atan2(-x, y) / radians / 10) + 10
const angles = Array.from({ length: 21 }, (_, i) => (i - 10) * 10)
export const sectionBandM = .15
export const faceBufferM = 1.5

/** The delivered assets have one untransformed Float32 POSITION per source mesh. Fail closed if replaced. */
export function sourcePositions(bytes: ArrayBuffer, nodePattern: RegExp) {
  const header = new DataView(bytes)
  const length = header.getUint32(12, true)
  if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 ||
    header.getUint32(16, true) !== 0x4e4f534a || header.getUint32(24 + length, true) !== 0x004e4942)
    throw Error('无法读取扫描或钢架几何')
  const glb = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, length)))
  const selected: Float32Array[] = []
  const visit = (index: number, transformed: boolean) => {
    const node = glb.nodes[index]
    const local = !!(transformed || node.rotation || node.matrix || node.translation || node.scale)
    if (nodePattern.test(node.name ?? '')) {
      const parts = glb.meshes[node.mesh].primitives
      const attr = glb.accessors[parts[0].attributes.POSITION]
      const view = glb.bufferViews[attr.bufferView]
      if (local || parts.length !== 1 || attr.type !== 'VEC3' || attr.componentType !== 5126 ||
        attr.sparse || view.buffer !== 0 || (view.byteStride ?? 12) !== 12 || view.extensions ||
        !Number.isInteger(attr.count) || attr.count < 1 || (attr.byteOffset ?? 0) + attr.count * 12 > view.byteLength)
        throw Error('几何坐标格式已变化，需重新核对变换')
      selected.push(new Float32Array(bytes, 28 + length + (view.byteOffset ?? 0) + (attr.byteOffset ?? 0), 3 * attr.count))
    }
    for (const child of node.children ?? []) visit(child, local)
  }
  for (const root of glb.scenes[glb.scene ?? 0].nodes) visit(root, false)
  if (!selected.length) throw Error('未找到点云或原钢架网格')
  return selected
}

export function steelSection(vertices: Float32Array) {
  const radii = angles.map(() => 0)
  let low = Infinity, high = -Infinity
  for (let i = 0; i < vertices.length; i += 3) {
    const x = vertices[i]!, y = vertices[i + 1]!, z = vertices[i + 2]!
    low = Math.min(low, z)
    high = Math.max(high, z)
    const ray = band(x, y)
    if (ray >= 0 && ray < radii.length) radii[ray] = Math.max(radii[ray]!, Math.hypot(x, y))
  }
  if (!Number.isFinite(low + high) || radii.some(radius => !(radius > 0))) throw Error('钢架原始网格覆盖不足')
  return { radii, z: (low + high) / 2 }
}

// Local design contour uses right-positive abscissa with a floor datum.
export function designRadii(contour: number[][], floor: number) {
  return angles.map(angle => {
    const x = Math.sin(angle * radians), y = Math.cos(angle * radians)
    for (let i = 1; i < contour.length; i++) {
      const a = contour[i - 1]!, b = contour[i]!
      const ax = a[0]!, ay = a[2]! + floor
      const dx = b[0]! - ax, dy = b[2]! + floor - ay
      const denominator = x * dy - y * dx
      if (Math.abs(denominator) < 1e-9) continue
      const t = (ax * y - ay * x) / denominator
      const r = (ax * dy - ay * dx) / denominator
      if (r > 0 && t >= -1e-6 && t <= 1 + 1e-6) return r
    }
    return null
  })
}

export function scanRing(cloud: Float32Array, matrix: ArrayLike<number>, plane: { z: number; radii?: number[] },
  design: ReturnType<typeof designRadii>) {
  const bins = angles.map(() => [] as number[])
  let first = Infinity, last = -Infinity
  // Transform source cloud into the *rendered* support unit, including glTF basis correction.
  for (let i = 0; i < cloud.length; i += 3) {
    const a = cloud[i]!, b = cloud[i + 1]!, c = cloud[i + 2]!
    const z = matrix[2]! * a + matrix[6]! * b + matrix[10]! * c + matrix[14]!
    first = Math.min(first, z)
    last = Math.max(last, z)
    if (Math.abs(z - plane.z) > sectionBandM) continue
    const x = matrix[0]! * a + matrix[4]! * b + matrix[8]! * c + matrix[12]!
    const y = matrix[1]! * a + matrix[5]! * b + matrix[9]! * c + matrix[13]!
    bins[band(x, y)]?.push(Math.hypot(x, y))
  }
  const reason = plane.z + sectionBandM < first || plane.z - sectionBandM > last ? '扫描范围外'
    : plane.z + sectionBandM > last - faceBufferM ? '掌子面混杂区' : undefined
  const rays = angles.map((angle, index) => {
    const points = bins[index]!
    points.sort((a, b) => a - b)
    const percentile = (p: number) => points[Math.floor(p * points.length)]!
    // Reject sparse or mixed returns instead of bridging them with a surface.
    const wall = !reason && points.length >= 25 && percentile(.9) - percentile(.1) < .45 ? percentile(.5) : null
    const arch = plane.radii?.[index] ?? null
    const reference = design[index] ?? null
    const target = arch ?? reference
    return { angle, sector: sectors[Math.floor(index / 3)]!, arch, wall, reference, target,
      offset: wall === null || target === null ? null : wall - target,
      deviation: wall === null || reference === null ? null : wall - reference }
  })
  const valid = rays.filter(s => s.offset !== null)
  const selected = valid.sort((a, b) => a.offset! - b.offset!)[0]
  return { rays, selected, count: valid.length, first, last, z: plane.z,
    reason: reason ?? (valid.length ? undefined : '岩壁样本不足') }
}
