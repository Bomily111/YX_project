import * as C from 'cesium'
import { readonly, shallowRef } from 'vue'
import { captureReviewCamera } from './ConstructionReviewScene'
import { markTaskStationCamera } from './TaskCameraView'
import { fitTaskCameraToViewport } from './TaskViewport'

const approachMs = 1000
const durationMs = 6400
const stops = [0, .25, .5, .75, 1]
const ease = (value: number) => value * value * (3 - 2 * value)

export function createTaskReviewOrbit(viewer: C.Viewer, updateAnnotations?: () => void) {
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

  function start(sphere: C.BoundingSphere, heading: number, pitch: number, range: number, signal?: AbortSignal) {
    reset()
    if (viewer.isDestroyed()) throw Error('当前三维视窗已释放')
    const { camera, scene, canvas } = viewer
    const document = canvas.ownerDocument
    if (signal?.aborted || document.hidden) return Promise.resolve(false)
    const restoreEntry = captureReviewCamera(viewer)
    const readPose = () => ({ position: C.Cartesian3.clone(camera.positionWC), direction: C.Cartesian3.clone(camera.directionWC),
      up: C.Cartesian3.clone(camera.upWC) })
    const entry = readPose()
    const poses: ReturnType<typeof readPose>[] = []
    try {
      camera.cancelFlight()
      for (const stop of stops) {
        const angle = heading + (stop - .5) * C.Math.toRadians(100)
        camera.viewBoundingSphere(sphere, new C.HeadingPitchRange(angle, pitch, range))
        camera.lookAtTransform(C.Matrix4.IDENTITY)
        if (fitTaskCameraToViewport(viewer, sphere).status !== 'fitted') throw Error('三维视窗空间不足，无法环绕当前对象')
        poses.push(readPose())
      }
    } finally {
      restoreEntry()
    }
    restoreCamera = restoreEntry
    const first = poses[0]
    const rotationOf = ({ direction, up }: typeof entry) => {
      const right = C.Cartesian3.cross(direction, up, new C.Cartesian3())
      const matrix = new C.Matrix3(right.x, up.x, -direction.x,
        right.y, up.y, -direction.y, right.z, up.z, -direction.z)
      return C.Quaternion.fromRotationMatrix(matrix)
    }
    const entryRotation = rotationOf(entry), firstRotation = rotationOf(first)
    const rotation = new C.Quaternion(), basis = new C.Matrix3()
    const path = (key: 'position' | 'direction' | 'up') => new C.CatmullRomSpline({ times: stops, points: poses.map(pose => pose[key]) })
    const position = path('position'), direction = path('direction'), up = path('up')
    const frame = { destination: new C.Cartesian3(), orientation: { direction: new C.Cartesian3(), up: new C.Cartesian3() } }
    markTaskStationCamera(viewer)
    state.value = 'running'

    return new Promise<boolean>(resolve => {
      let firstFrame: number | undefined
      let lastAnnotationUpdate = -Infinity
      let animationFrame: number
      const finish = (completed: boolean) => {
        cancelAnimationFrame(animationFrame)
        canvas.removeEventListener('pointerdown', interrupted, true)
        canvas.removeEventListener('wheel', interrupted, true)
        document.removeEventListener('visibilitychange', visibilityChanged)
        document.removeEventListener('keydown', keyPressed)
        signal?.removeEventListener('abort', interrupted)
        cancel = undefined
        state.value = 'finished'
        resolve(completed)
      }
      const interrupted = () => finish(false)
      const keyPressed = (event: KeyboardEvent) => { if (event.key === 'Escape') interrupted() }
      const visibilityChanged = () => { if (document.hidden) interrupted() }
      const render = (now: number) => {
        if (viewer.isDestroyed()) { finish(false); return }
        firstFrame ??= now
        const elapsed = now - firstFrame
        const progress = ease(C.Math.clamp((elapsed - approachMs) / durationMs, 0, 1))
        if (elapsed < approachMs) {
          const approach = ease(elapsed / approachMs)
          C.Cartesian3.lerp(entry.position, first.position, approach, frame.destination)
          C.Quaternion.slerp(entryRotation, firstRotation, approach, rotation)
          C.Matrix3.fromQuaternion(rotation, basis)
          C.Matrix3.getColumn(basis, 2, frame.orientation.direction)
          C.Cartesian3.negate(frame.orientation.direction, frame.orientation.direction)
          C.Matrix3.getColumn(basis, 1, frame.orientation.up)
        } else {
          position.evaluate(progress, frame.destination)
          direction.evaluate(progress, frame.orientation.direction)
          up.evaluate(progress, frame.orientation.up)
        }
        try {
          camera.setView(frame)
          scene.requestRender()
          if (progress >= 1 || now - lastAnnotationUpdate >= 140) {
            updateAnnotations?.()
            lastAnnotationUpdate = now
          }
        } catch {
          finish(false)
          return
        }
        if (progress >= 1) finish(true)
        else animationFrame = requestAnimationFrame(render)
      }
      cancel = interrupted
      canvas.addEventListener('pointerdown', interrupted, { capture: true })
      canvas.addEventListener('wheel', interrupted, { capture: true, passive: true })
      document.addEventListener('visibilitychange', visibilityChanged)
      document.addEventListener('keydown', keyPressed)
      signal?.addEventListener('abort', interrupted, { once: true })
      animationFrame = requestAnimationFrame(render)
    })
  }
  return { state: readonly(state), start, stop, restore, reset }
}
