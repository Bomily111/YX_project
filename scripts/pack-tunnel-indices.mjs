import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'

const source = 'public/data/tunnel/optimized'
const output = 'public/data/tunnel/resident'
const extension = 'EXT_meshopt_compression'
// glTF reserves the largest index of each component type for primitive restart.
const maxVertices = 65535
const align4 = size => (size + 3) & ~3
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready])
mkdirSync(output, { recursive: true })

function loadGlb(path) {
  const glb = readFileSync(path)
  const length = glb.readUInt32LE(12)
  return { glb, doc: JSON.parse(glb.subarray(20, 20 + length)), binary: glb.subarray(28 + length) }
}

function writeGlb(path, doc, binary) {
  const json = Buffer.from(JSON.stringify(doc))
  const length = align4(json.length)
  const glb = Buffer.alloc(28 + length + binary.length)
  glb.writeUInt32LE(0x46546c67, 0)
  glb.writeUInt32LE(2, 4)
  glb.writeUInt32LE(glb.length, 8)
  glb.writeUInt32LE(length, 12)
  glb.writeUInt32LE(0x4e4f534a, 16)
  glb.fill(0x20, 20, 20 + length)
  json.copy(glb, 20)
  glb.writeUInt32LE(binary.length, 20 + length)
  glb.writeUInt32LE(0x004e4942, 24 + length)
  binary.copy(glb, 28 + length)
  writeFileSync(path, glb)
  return glb.length
}

function pack(name) {
  const { glb, doc, binary } = loadGlb(join(source, name))
  const primitive = doc.meshes[0].primitives[0]
  if (doc.meshes.length !== 1 || doc.meshes[0].primitives.length !== 1 || doc.accessors.length !== 4) {
    throw Error(`Unexpected tunnel layout: ${name}`)
  }
  const decode = (id, Type) => {
    const accessor = doc.accessors[id]
    const view = doc.bufferViews[accessor.bufferView]
    const encoded = view.extensions[extension]
    const bytes = new Uint8Array(encoded.count * encoded.byteStride)
    MeshoptDecoder.decodeGltfBuffer(bytes, encoded.count, encoded.byteStride,
      binary.subarray(encoded.byteOffset, encoded.byteOffset + encoded.byteLength), encoded.mode)
    return new Type(bytes.buffer)
  }
  const position = decode(primitive.attributes.POSITION, Float32Array)
  const normal = decode(primitive.attributes.NORMAL, Float32Array)
  const uv = decode(primitive.attributes.TEXCOORD_0, Float32Array)
  const index = decode(primitive.indices, doc.accessors[primitive.indices].componentType === 5123 ? Uint16Array : Uint32Array)
  const vertexCount = position.length / 3
  const oldGeometryBytes = position.byteLength + normal.byteLength + uv.byteLength + index.byteLength
  const chunks = [], views = [], accessors = [], primitives = []
  let compressedOffset = 0, decodedOffset = 0, packedVertices = 0

  function addAccessor(array, width, type, target, mode, min, max) {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength)
    const stride = width * array.BYTES_PER_ELEMENT
    const count = array.length / width
    const compressed = mode === 'ATTRIBUTES'
      ? MeshoptEncoder.encodeVertexBufferLevel(bytes, count, stride, 3, 0)
      : MeshoptEncoder.encodeGltfBuffer(bytes, count, stride, mode, 0)
    const restored = new Uint8Array(bytes.length)
    MeshoptDecoder.decodeGltfBuffer(restored, count, stride, compressed, mode)
    if (mode === 'ATTRIBUTES') {
      if (!Buffer.from(restored).equals(Buffer.from(bytes))) throw Error(`Attribute encoding changed: ${name}`)
    } else {
      const indices = new Uint16Array(restored.buffer)
      for (let i = 0; i < count; i += 3) {
        const a = array[i], b = array[i + 1], c = array[i + 2]
        const x = indices[i], y = indices[i + 1], z = indices[i + 2]
        if (!((a === x && b === y && c === z) || (a === y && b === z && c === x) || (a === z && b === x && c === y))) {
          throw Error(`Triangle encoding changed: ${name}`)
        }
      }
    }
    const bufferView = views.length
    views.push({ buffer: 1, byteOffset: decodedOffset, byteLength: bytes.length, target,
      extensions: { [extension]: { buffer: 0, byteOffset: compressedOffset, byteLength: compressed.length, byteStride: stride, count, mode } } })
    chunks.push(Buffer.from(compressed), Buffer.alloc(align4(compressed.length) - compressed.length))
    compressedOffset += align4(compressed.length)
    decodedOffset += align4(bytes.length)
    accessors.push({ bufferView, componentType: mode === 'TRIANGLES' ? 5123 : 5126, count, type, ...(min ? { min, max } : {}) })
    return accessors.length - 1
  }

  let local = new Map(), vertices = [], triangles = []
  function flush() {
    if (!triangles.length) return
    const copy = (input, width) => {
      const result = new Float32Array(vertices.length * width)
      for (let i = 0; i < vertices.length; i++) result.set(input.subarray(vertices[i] * width, (vertices[i] + 1) * width), i * width)
      return result
    }
    const positions = copy(position, 3)
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < positions.length; i++) {
      const axis = i % 3
      min[axis] = Math.min(min[axis], positions[i])
      max[axis] = Math.max(max[axis], positions[i])
    }
    primitives.push({ ...primitive, attributes: {
      POSITION: addAccessor(positions, 3, 'VEC3', 34962, 'ATTRIBUTES', min, max),
      NORMAL: addAccessor(copy(normal, 3), 3, 'VEC3', 34962, 'ATTRIBUTES'),
      TEXCOORD_0: addAccessor(copy(uv, 2), 2, 'VEC2', 34962, 'ATTRIBUTES'),
    }, indices: addAccessor(Uint16Array.from(triangles), 1, 'SCALAR', 34963, 'TRIANGLES') })
    packedVertices += vertices.length
    local = new Map(); vertices = []; triangles = []
  }
  // Preserve the existing triangle order and winding. Only vertex indices local to each draw are remapped.
  for (let i = 0; i < index.length; i += 3) {
    const triangle = [index[i], index[i + 1], index[i + 2]]
    const missing = new Set(triangle.filter(vertex => !local.has(vertex))).size
    if (local.size + missing > maxVertices) flush()
    for (const vertex of triangle) {
      if (!local.has(vertex)) { local.set(vertex, vertices.length); vertices.push(vertex) }
      triangles.push(local.get(vertex))
    }
  }
  flush()
  const bounds = doc.accessors[primitive.attributes.POSITION]
  for (let axis = 0; axis < 3; axis++) {
    const mins = primitives.map(p => accessors[p.attributes.POSITION].min[axis])
    const maxs = primitives.map(p => accessors[p.attributes.POSITION].max[axis])
    if (Math.min(...mins) !== bounds.min[axis] || Math.max(...maxs) !== bounds.max[axis]) throw Error(`Bounds changed: ${name}`)
  }
  doc.meshes[0].primitives = primitives
  doc.accessors = accessors
  doc.bufferViews = views
  doc.buffers = [{ byteLength: compressedOffset }, { byteLength: decodedOffset, extensions: { [extension]: { fallback: true } } }]
  doc.images[0].uri = '../optimized/concrete-4k.jpg'
  const packedBytes = writeGlb(join(output, name), doc, Buffer.concat(chunks))
  return { name, sourceBytes: glb.length, packedBytes, sourceVertices: vertexCount, packedVertices,
    triangles: index.length / 3, primitives: primitives.length, sourceGeometryBytes: oldGeometryBytes,
    geometryBytes: packedVertices * 32 + index.length * 2 }
}

const segments = Array.from({ length: 17 }, (_, index) => {
  const result = pack(`tunnel${String(index).padStart(3, '0')}.glb`)
  console.log(JSON.stringify(result))
  return result
})
writeFileSync(join(output, 'packing.json'), JSON.stringify({ source: 'optimized', maxVertices, segments }, null, 2) + '\n')
