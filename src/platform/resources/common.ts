import type * as Cesium from 'cesium'
import {
  hasTunnelGlb,
  getTunnelGlbSegment,
  getTunnelSegmentAssetPath,
  tunnelConcreteTexturePath,
  loadTunnelGlb,
  waitForAllTunnelGlbSegments,
  removeTunnelGlb,
  setTunnelGlbVisible,
} from '@/utils/Common/DrawLine'
import { resourceRegistry } from './ResourceRegistry'
import type { SceneResource } from './types'

let tunnelViewer: Cesium.Viewer | undefined

export const commonTunnelResource: SceneResource = {
  id: 'common.tunnel',
  module: 'common',
  type: 'segmented-tunnel',
  processes: [],
  states: ['reference'],
  estimatedMemoryMb: 450,
  lifetime: 'task',
  async load(context) {
    tunnelViewer = context.viewer
    if (!hasTunnelGlb(context.viewer)) loadTunnelGlb(context.viewer)
    setTunnelGlbVisible(true)
    context.reportProgress?.(0.1, '公共隧道全线预加载')
    try {
      await waitForAllTunnelGlbSegments(context.viewer, context.signal)
      context.reportProgress?.(1, '公共隧道全线已就绪')
    } catch (error) {
      if (!context.viewer.isDestroyed()) removeTunnelGlb(context.viewer)
      tunnelViewer = undefined
      throw error
    }
  },
  async activate() {
    setTunnelGlbVisible(true)
    tunnelViewer?.scene.requestRender()
  },
  async deactivate() {
    setTunnelGlbVisible(false)
    tunnelViewer?.scene.requestRender()
  },
  async unload() {
    if (tunnelViewer && !tunnelViewer.isDestroyed()) removeTunnelGlb(tunnelViewer)
    tunnelViewer = undefined
  },
  getActiveAssetPaths() {
    const segments = Array.from({ length: 17 }, (_, index) => index)
      .filter(index => getTunnelGlbSegment(index)?.ready)
      .map(getTunnelSegmentAssetPath)
    return segments.length ? [...segments, tunnelConcreteTexturePath] : []
  },
}

export function registerCommonResources(): void {
  if (!resourceRegistry.get(commonTunnelResource.id)) resourceRegistry.register(commonTunnelResource)
}
