import * as C from 'cesium'
import { readonly, shallowRef } from 'vue'
import { captureReviewCamera } from './ConstructionReviewScene'
import { markTaskStationCamera } from './TaskCameraView'
import { fitTaskCameraToViewport } from './TaskViewport'

const durationMs = 6400
const stops = [0, .25, .5, .75, 1]

export function createTaskReviewOrbit(viewer: C.Viewer) {
  const state = shallowRef<'idle' | 'running' | 'finished'>('idle')
  let cancel: (() => void) | undefined
  let restoreCamera: (() => void) | undefined

  function stop() { cancel?.() }
  function reset() {
    stop()
    restoreCamera = undefined
    state.value = 'idle'
  }
  function restore() {
    stop()
    if (restoreCamera && !viewer.isDestroyed()) restoreCamera()
    reset()
  }

  function start(sphere: C.BoundingSphere, heading: number, pitch: number, range: number) {
    reset()
    if (viewer.isDestroyed()) throw Error('当前三维视窗已释放')
    const { camera, scene, canvas } = viewer
    const restoreEntry = captureReviewCamera(viewer)
    const poses: Array<{ position: C.Cartesian3; direction: C.Cartesian3; up: C.Cartesian3 }> = []
    try {
      camera.cancelFlight()
      for (const stop of stops) {
        const angle = heading + (stop - .5) * C.Math.toRadians(100)
        camera.viewBoundingSphere(sphere, new C.HeadingPitchRange(angle, pitch, range))
        camera.lookAtTransform(C.Matrix4.IDENTITY)
        if (fitTaskCameraToViewport(viewer, sphere).status !== 'fitted') throw Error('三维视窗空间不足，无法环绕当前对象')
        poses.push({ position: C.Cartesian3.clone(camera.positionWC), direction: C.Cartesian3.clone(camera.directionWC),
          up: C.Cartesian3.clone(camera.upWC) })
      }
    } finally {
      restoreEntry()
    }
    restoreCamera = restoreEntry
    const path = (key: 'position' | 'direction' | 'up') => new C.CatmullRomSpline({ times: stops, points: poses.map(pose => pose[key]) })
    const position = path('position'), direction = path('direction'), up = path('up')
    const frame = { destination: new C.Cartesian3(), orientation: { direction: new C.Cartesian3(), up: new C.Cartesian3() } }
    markTaskStationCamera(viewer)
    state.value = 'running'

    return new Promise<boolean>(resolve => {
      let firstFrame: number | undefined
      let animationFrame: number
      const finish = (completed: boolean) => {
        cancelAnimationFrame(animationFrame)
        canvas.removeEventListener('pointerdown', interrupted, true)
        canvas.removeEventListener('wheel', interrupted, true)
        cancel = undefined
        state.value = 'finished'
        resolve(completed)
      }
      const interrupted = () => finish(false)
      const render = (now: number) => {
        if (viewer.isDestroyed()) { finish(false); return }
        firstFrame ??= now
        const t = Math.min(1, (now - firstFrame) / durationMs)
        const progress = t * t * (3 - 2 * t)
        position.evaluate(progress, frame.destination)
        direction.evaluate(progress, frame.orientation.direction)
        up.evaluate(progress, frame.orientation.up)
        try {
          camera.setView(frame)
          scene.requestRender()
        } catch {
          finish(false)
          return
        }
        if (t >= 1) finish(true)
        else animationFrame = requestAnimationFrame(render)
      }
      cancel = interrupted
      canvas.addEventListener('pointerdown', interrupted, { capture: true })
      canvas.addEventListener('wheel', interrupted, { capture: true, passive: true })
      animationFrame = requestAnimationFrame(render)
    })
  }
  return { state: readonly(state), start, stop, restore, reset }
}
