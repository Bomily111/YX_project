import * as C from 'cesium'
import { extractSupportShell, supportShellNodes } from '@/modules/support/stationed-support-section'
import { getActiveStationedSupportBytes, getTestSectionSupportModels, testSupportCatalog } from '@/modules/support/test-section-resource'
import { viewerService } from '@/platform/viewer/ViewerService'

type Overlay = { source: C.Model; model: C.Model; groups: string[] }
type GhostShell = { resourceId: string; overlays: Overlay[]; dispose: () => void }
let prepared: GhostShell | undefined
let active: GhostShell | undefined
let pending: AbortController | undefined

export async function prepareSupportGhostShell(resourceId: string) {
  const sources = getTestSectionSupportModels([resourceId])
  if (prepared?.resourceId === resourceId && prepared.overlays.every(({ source }) => sources.includes(source))) return
  if (pending) throw Error('正在准备当前支护幽灵外壳')
  const asset = testSupportCatalog.find(item => item.id === resourceId)
  if (!asset || !sources.length || sources.some(model => !model.ready || !model.show)) throw Error('当前支护模型尚不可观察')
  const viewer = viewerService.require()
  const controller = new AbortController()
  pending = controller
  const { signal } = controller
  const overlays: Overlay[] = []
  let shader: C.CustomShader | undefined
  let url: string | undefined
  let stop: (() => void) | undefined
  const dispose = () => {
    stop?.()
    if (!viewer.isDestroyed()) for (const { model } of overlays) viewer.scene.primitives.remove(model)
    shader?.destroy()
  }
  try {
    let bytes = getActiveStationedSupportBytes(resourceId)
    if (!bytes) {
      const response = await fetch(asset.path, { signal })
      if (!response.ok) throw Error(`无法读取支护外壳源文件（${response.status}）`)
      bytes = await response.arrayBuffer()
    }
    signal.throwIfAborted()
    url = URL.createObjectURL(new Blob([extractSupportShell(bytes)], { type: 'model/gltf-binary' }))
    shader = new C.CustomShader({
      lightingModel: C.LightingModel.UNLIT,
      translucencyMode: C.CustomShaderTranslucencyMode.TRANSLUCENT,
      fragmentShaderText: `
        void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
          float facing = abs(dot(normalize(material.normalEC), normalize(-fsInput.attributes.positionEC)));
          float rim = pow(1.0 - facing, 2.7);
          material.diffuse = mix(vec3(0.31, 0.48, 0.55), vec3(0.60, 0.82, 0.88), rim);
          material.alpha = 0.07 + 0.46 * rim;
        }
      `,
    })
    for (const source of sources) {
      signal.throwIfAborted()
      const model = await C.Model.fromGltfAsync({
        url, show: false, allowPicking: false, customShader: shader,
        modelMatrix: C.Matrix4.clone(source.modelMatrix), upAxis: C.Axis.Z, forwardAxis: C.Axis.X,
      })
      if (signal.aborted || viewer.isDestroyed() || source.isDestroyed()) {
        model.destroy()
        throw Error('支护任务已变化，未显示幽灵外壳')
      }
      viewer.scene.primitives.add(model)
      overlays.push({ source, model, groups: [] })
    }
    const start = performance.now()
    while (overlays.some(({ model }) => !model.ready)) {
      signal.throwIfAborted()
      if (viewer.isDestroyed() || performance.now() - start > 10000) throw Error('幽灵外壳载入超时')
      viewer.scene.requestRender()
      await new Promise<void>(resolve => setTimeout(resolve, 30))
    }
    signal.throwIfAborted()
    if (sources.some(source => source.isDestroyed())) throw Error('支护任务已变化，未显示幽灵外壳')
    prepared?.dispose()
    const shell = { resourceId, overlays, dispose }
    stop = viewer.scene.preUpdate.addEventListener(() => {
      if (active !== shell) return
      for (const { source, model, groups } of overlays) {
        model.show = !source.isDestroyed() && source.show && groups.length > 0
        if (!model.show) continue
        for (const name of groups) {
          const node = model.getNode(name)
          if (node) node.show = source.getNode(name)?.show === false
        }
      }
    })
    prepared = shell
  } catch (error) {
    dispose()
    throw error
  } finally {
    if (url) URL.revokeObjectURL(url)
    if (pending === controller) pending = undefined
  }
}

function setActive(shell?: GhostShell) {
  for (const { model } of active?.overlays ?? []) if (!model.isDestroyed()) model.show = false
  active = shell
  for (const { model, groups } of shell?.overlays ?? []) if (!model.isDestroyed()) model.show = groups.length > 0
  viewerService.current?.scene.requestRender()
}

export function deactivateSupportGhostShell() {
  const resourceId = active?.resourceId
  setActive()
  return resourceId
}

export function captureSupportGhostShell() {
  const saved = active
  const savedGroups = saved?.overlays.map(({ groups }) => [...groups])
  return () => {
    if (saved && saved === prepared && savedGroups) {
      saved.overlays.forEach((overlay, index) => setOverlayGroups(overlay, savedGroups[index]))
      setActive(saved)
    } else setActive()
  }
}

function setOverlayGroups(overlay: Overlay, groups: string[]) {
  overlay.groups = groups
  for (const name of supportShellNodes) {
    const node = overlay.model.getNode(name)
    if (node) node.show = groups.includes(name)
  }
}

/** Resolve groups from the original visibility, before the opaque nodes are hidden. */
export function activateSupportGhostShell(resourceId: string) {
  if (!prepared || prepared.resourceId !== resourceId) throw Error('幽灵外壳尚未准备完成')
  for (const overlay of prepared.overlays) {
    setOverlayGroups(overlay, supportShellNodes.filter(name => overlay.source.getNode(name)?.show && overlay.model.getNode(name)))
  }
  if (!prepared.overlays.some(({ groups }) => groups.length)) throw Error('当前原模型的外壳组均已隐藏')
  setActive(prepared)
}

export function supportGhostShellState(source: C.Model) {
  const overlay = active?.overlays.find(item => item.source === source)
  if (!overlay || overlay.model.isDestroyed() || !overlay.model.ready || !overlay.model.show || !source.show) return null
  const groups = overlay.groups.filter(name => overlay.model.getNode(name)?.show && source.getNode(name)?.show === false)
  return groups.length ? { mode: 'ghost-shell', groups, geometry: 'original-shell-nodes' } as const : null
}

export function clearSupportGhostShell() {
  pending?.abort()
  setActive()
  prepared?.dispose()
  prepared = undefined
}

export function disposeInactiveSupportGhostShell() {
  if (active) return
  prepared?.dispose()
  prepared = undefined
}
