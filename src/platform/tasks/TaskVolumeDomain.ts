import * as C from 'cesium'
import {watch} from 'vue'
import {getTaskVolumeDomain,taskVolumeCutDisplay} from './TaskVolumeCut'

const setVisibility = new WeakMap<C.Viewer, (visible: boolean) => void>()

export function suspendTaskVolumeDomain(viewer: C.Viewer) {
  const show = setVisibility.get(viewer)
  show?.(false)
  return () => show?.(true)
}

/** Thin spatial reference only. Never denotes interpreted geological interfaces. */
export function installTaskVolumeDomain(viewer:C.Viewer){
 let entities:C.Entity[]=[]
 let visible = true
 setVisibility.set(viewer, value => {
   visible = value
   if (viewer.isDestroyed()) return
   entities.forEach(entity => { entity.show = value })
   viewer.scene.requestRender()
 })
 const clear=()=>{if(!viewer.isDestroyed())for(const e of entities)viewer.entities.remove(e);entities=[]}
 const update=()=>{
   clear();if(viewer.isDestroyed())return
   const domain=getTaskVolumeDomain();if(!domain)return
   const sideSection = taskVolumeCutDisplay.value.preset === 'geology-section'
   const frameColor = C.Color.fromCssColorString('#6bb9ca').withAlpha(.5)
   const cutColor = C.Color.fromCssColorString('#ffdc9a')
   for (let index = 0; index < domain.corners.length; index++) {
     for (const axisBit of [1, 2, 4]) {
       if (index & axisBit) continue
       // Corner order sets bit 4 on the x-max face, where the longitudinal cut removes the near side.
       const cutEdge = sideSection && (index & 4) !== 0
       entities.push(viewer.entities.add({
         show: visible, name: cutEdge ? '纵向侧剖切面边线' : '体数据采样范围边框（非地质边界）',
         properties: { taskVolumeDomain: true },
         polyline: { positions: [domain.corners[index], domain.corners[index | axisBit]],
           width: cutEdge ? 2.4 : 1.2, material: cutEdge ? cutColor : frameColor },
       }))
     }
   }
   viewer.scene.requestRender()
 }
 update()
 const stop=watch(taskVolumeCutDisplay,update,{flush:'sync'})
 return ()=>{setVisibility.delete(viewer);stop();clear();if(!viewer.isDestroyed())viewer.scene.requestRender()}
}
