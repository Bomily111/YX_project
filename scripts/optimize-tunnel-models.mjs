import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MeshoptEncoder, MeshoptSimplifier, MeshoptDecoder } from 'meshoptimizer'

const source = 'public/data/tunnel'
const output = join(source, 'optimized')
const textureName = 'concrete-4k.jpg'
const targetErrorM = 0.015
const targetRatio = 0.1
const meshopt = 'EXT_meshopt_compression'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const align4 = length => (length + 3) & ~3
await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready, MeshoptDecoder.ready])
mkdirSync(output, { recursive: true })

function readGlb(path) {
  const glb = readFileSync(path)
  const jsonLength = glb.readUInt32LE(12)
  const document = JSON.parse(glb.subarray(20, 20 + jsonLength))
  return { glb, document, binary: glb.subarray(28 + jsonLength) }
}

function writeGlb(path, document, binary) {
  const json = Buffer.from(JSON.stringify(document))
  const jsonLength = align4(json.length)
  const glb = Buffer.alloc(28 + jsonLength + binary.length)
  glb.writeUInt32LE(0x46546c67, 0)
  glb.writeUInt32LE(2, 4)
  glb.writeUInt32LE(glb.length, 8)
  glb.writeUInt32LE(jsonLength, 12)
  glb.writeUInt32LE(0x4e4f534a, 16)
  glb.fill(0x20, 20, 20 + jsonLength)
  json.copy(glb, 20)
  glb.writeUInt32LE(binary.length, 20 + jsonLength)
  glb.writeUInt32LE(0x004e4942, 24 + jsonLength)
  binary.copy(glb, 28 + jsonLength)
  writeFileSync(path, glb)
  return glb.length
}

function optimize(index, expectedTextureHash) {
  const name = `tunnel${String(index).padStart(3, '0')}.glb`
  const { glb, document, binary } = readGlb(join(source, name))
  const primitive = document.meshes[0].primitives[0]
  if (document.meshes.length !== 1 || document.meshes[0].primitives.length !== 1 || document.images.length !== 1 ||
      document.accessors.length !== 4 || document.nodes.length !== 1) throw Error(`Unexpected source layout: ${name}`)
  const read = (id, Type, components) => {
    const accessor = document.accessors[id]
    const view = document.bufferViews[accessor.bufferView]
    if (view.byteStride || accessor.sparse) throw Error(`Unexpected accessor layout: ${name}`)
    return new Type(binary.buffer, binary.byteOffset + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0), accessor.count * components)
  }
  const position = read(primitive.attributes.POSITION, Float32Array, 3)
  const normal = read(primitive.attributes.NORMAL, Float32Array, 3)
  const uv = read(primitive.attributes.TEXCOORD_0, Float32Array, 2)
  const indices = read(primitive.indices, Uint32Array, 1)
  const vertexCount = position.length / 3
  const attributes = new Float32Array(vertexCount * 5)
  const locked = new Uint8Array(vertexCount)
  const bounds = document.accessors[primitive.attributes.POSITION]
  for (let i = 0; i < vertexCount; i++) {
    attributes.set(normal.subarray(3 * i, 3 * i + 3), 5 * i)
    attributes.set(uv.subarray(2 * i, 2 * i + 2), 5 * i + 3)
    for (let axis = 0; axis < 3; axis++) {
      const value = position[3 * i + axis]
      if (value === bounds.min[axis] || value === bounds.max[axis]) locked[i] = 1
    }
  }
  const [simplified, errorM] = MeshoptSimplifier.simplifyWithAttributes(indices, position, 3, attributes, 5,
    [.1, .1, .1, .05, .05], locked, Math.floor(indices.length * targetRatio / 3) * 3, targetErrorM, ['LockBorder', 'ErrorAbsolute'])
  if (!simplified.length || errorM > targetErrorM + 1e-6) throw Error(`Simplification error: ${name}, ${errorM}`)
  const [remap, retained] = MeshoptEncoder.reorderMesh(simplified, true, true)
  const compact = (input, width) => {
    const result = new Float32Array(retained * width)
    for (let i = 0; i < vertexCount; i++) if (remap[i] !== 0xffffffff) {
      result.set(input.subarray(i * width, (i + 1) * width), remap[i] * width)
    }
    return result
  }
  const compactPosition = compact(position, 3)
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < compactPosition.length; i++) {
    const axis = i % 3
    min[axis] = Math.min(min[axis], compactPosition[i])
    max[axis] = Math.max(max[axis], compactPosition[i])
  }
  if (min.some((value, axis) => value !== bounds.min[axis] || max[axis] !== bounds.max[axis])) {
    throw Error(`Segment bounds changed: ${name}`)
  }
  const compactNormal = compact(normal, 3)
  const compactUv = compact(uv, 2)
  const compactIndices = retained <= 65535 ? Uint16Array.from(simplified) : simplified
  const views = []
  const chunks = []
  let compressedOffset = 0, decodedOffset = 0
  for (const [array, width, mode, target] of [[compactPosition, 3, 'ATTRIBUTES', 34962],
    [compactNormal, 3, 'ATTRIBUTES', 34962], [compactUv, 2, 'ATTRIBUTES', 34962], [compactIndices, 1, 'TRIANGLES', 34963]]) {
    const stride = width * array.BYTES_PER_ELEMENT
    const count = array.length / width
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength)
    const encoded = MeshoptEncoder.encodeGltfBuffer(bytes, count, stride, mode, 0)
    const decoded = new Uint8Array(bytes.length)
    MeshoptDecoder.decodeGltfBuffer(decoded, count, stride, encoded, mode)
    if (mode === 'ATTRIBUTES' && !Buffer.from(decoded).equals(Buffer.from(bytes))) throw Error(`Attribute compression mismatch: ${name}`)
    if (mode === 'TRIANGLES') {
      const decodedIndices = new array.constructor(decoded.buffer)
      for (let i = 0; i < count; i += 3) {
        const a = array[i], b = array[i + 1], c = array[i + 2]
        const x = decodedIndices[i], y = decodedIndices[i + 1], z = decodedIndices[i + 2]
        if (!((x === a && y === b && z === c) || (x === b && y === c && z === a) || (x === c && y === a && z === b))) {
          throw Error(`Triangle compression mismatch: ${name}`)
        }
      }
    }
    views.push({ buffer: 1, byteOffset: decodedOffset, byteLength: bytes.length, target,
      extensions: { [meshopt]: { buffer: 0, byteOffset: compressedOffset, byteLength: encoded.length, byteStride: stride, count, mode } } })
    chunks.push(Buffer.from(encoded), Buffer.alloc(align4(encoded.length) - encoded.length))
    compressedOffset += align4(encoded.length)
    decodedOffset += align4(bytes.length)
  }
  const image = document.images[0]
  const imageView = document.bufferViews[image.bufferView]
  const texture = binary.subarray(imageView.byteOffset, imageView.byteOffset + imageView.byteLength)
  const textureHash = hash(texture)
  if (expectedTextureHash && textureHash !== expectedTextureHash) throw Error(`Texture differs: ${name}`)
  if (!expectedTextureHash) writeFileSync(join(output, textureName), texture)
  document.images = [{ name: image.name, uri: textureName, mimeType: 'image/jpeg' }]
  document.extensionsUsed = [...(document.extensionsUsed ?? []), meshopt]
  document.extensionsRequired = [...(document.extensionsRequired ?? []), meshopt]
  document.bufferViews = views
  document.buffers = [{ byteLength: compressedOffset }, { byteLength: decodedOffset, extensions: { [meshopt]: { fallback: true } } }]
  for (const id of [primitive.attributes.POSITION, primitive.attributes.NORMAL, primitive.attributes.TEXCOORD_0]) document.accessors[id].count = retained
  document.accessors[primitive.indices].count = compactIndices.length
  document.accessors[primitive.indices].componentType = retained <= 65535 ? 5123 : 5125
  const optimizedBytes = writeGlb(join(output, name), document, Buffer.concat(chunks))
  return { name, sourceBytes: glb.length, optimizedBytes, originalVertices: vertexCount, vertices: retained,
    sourceTriangles: indices.length / 3, triangles: simplified.length / 3, geometryBytes: decodedOffset, errorM, textureHash }
}

const args = process.argv.slice(2)
const indices = args.length ? args.map(Number) : Array.from({ length: 17 }, (_, i) => i)
let textureHash
const results = []
for (const index of indices) {
  if (!Number.isInteger(index) || index < 0 || index > 16) throw Error(`Invalid tunnel segment: ${index}`)
  const result = optimize(index, textureHash)
  textureHash = result.textureHash
  results.push(result)
  console.log(JSON.stringify(result))
}
if (indices.length === 17) writeFileSync(join(output, 'optimization.json'), JSON.stringify({ targetErrorM, targetRatio, textureName, segments: results }, null, 2) + '\n')
