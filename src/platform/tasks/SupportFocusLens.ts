import * as C from 'cesium'
import { viewerService } from '@/platform/viewer/ViewerService'

type LensInput = { models:C.Model[]; sphere:C.BoundingSphere; axisWorld:C.Cartesian3 }
let active: {input:LensInput; shaders:C.CustomShader[]; restore:()=>void} | undefined

export function clearSupportFocusLens() {
  const previous=active
  active=undefined
  previous?.restore()
}

export function captureSupportFocusLens() {
  const saved=active?.input
  return () => {
    clearSupportFocusLens()
    if(saved && saved.models.every(model=>!model.isDestroyed())) applySupportFocusLens(saved)
  }
}

export function supportFocusLensState(model:C.Model) {
  const index=active?.input.models.indexOf(model) ?? -1
  if(!active || index<0 || model.customShader!==active.shaders[index]) return null
  return {mode:'focus-context-lens',radiusM:lensRadius(active.input.sphere),
    centerWorld:C.Cartesian3.pack(active.input.sphere.center,[]),context:'ghosted-contours'}
}

const lensRadius=(sphere:C.BoundingSphere)=>C.Math.clamp(sphere.radius*.18,1.2,2.4)

/** A view-dependent contour context surrounds the solid, warm focus region. */
export function applySupportFocusLens(input:LensInput) {
  const viewer=viewerService.require()
  clearSupportFocusLens()
  if(!input.models.length || input.models.some(model=>!model.ready||model.customShader)) {
    throw Error('焦点透镜需要就绪支护，且当前没有其他自定义材质')
  }
  const saved=input.models.map(model=>({model,shader:model.customShader}))
  const shaders:C.CustomShader[]=[]
  const eyeCenter=new C.Cartesian3()
  const eyeAxis=new C.Cartesian3()
  let stop:(()=>void)|undefined
  const restore=()=>{
    stop?.()
    for(let i=0;i<saved.length;i++){
      const {model,shader}=saved[i]
      if(!model.isDestroyed() && model.customShader===shaders[i]) model.customShader=shader
    }
    shaders.forEach(shader=>{if(!shader.isDestroyed())shader.destroy()})
    if(!viewer.isDestroyed())viewer.scene.requestRender()
  }
  try {
    C.Matrix4.multiplyByPoint(viewer.camera.viewMatrix,input.sphere.center,eyeCenter)
    C.Matrix4.multiplyByPointAsVector(viewer.camera.viewMatrix,input.axisWorld,eyeAxis)
    for(const {model} of saved){
      const shader=new C.CustomShader({
        translucencyMode:C.CustomShaderTranslucencyMode.TRANSLUCENT,
        uniforms:{
          u_lensCenterEC:{type:C.UniformType.VEC3,value:C.Cartesian3.clone(eyeCenter)},
          u_lensRadius:{type:C.UniformType.FLOAT,value:lensRadius(input.sphere)},
          u_lensAxisEC:{type:C.UniformType.VEC3,value:C.Cartesian3.clone(eyeAxis)},
        },
        fragmentShaderText:`
          void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
            vec3 eyePosition=fsInput.attributes.positionEC;
            float distanceM=abs(dot(eyePosition-u_lensCenterEC,normalize(u_lensAxisEC)));
            float focus=1.0-smoothstep(u_lensRadius*.75,u_lensRadius*1.25,distanceM);
            float rim=pow(1.0-abs(dot(normalize(material.normalEC),normalize(-eyePosition))),2.0);
            vec3 original=material.diffuse;
            vec3 context=mix(vec3(.18,.28,.34),vec3(.54,.73,.78),rim);
            material.diffuse=mix(context,mix(original,vec3(.98,.73,.32),.48),focus);
            material.alpha*=mix(.14+.40*rim,1.0,focus);
            material.emissive+=vec3(.09,.07,.025)*focus+vec3(.035,.045,.05)*rim*(1.0-focus);
          }
        `,
      })
      shaders.push(shader)
      model.customShader=shader
    }
    stop=viewer.scene.preUpdate.addEventListener(()=>{
      C.Matrix4.multiplyByPoint(viewer.camera.viewMatrix,input.sphere.center,eyeCenter)
      C.Matrix4.multiplyByPointAsVector(viewer.camera.viewMatrix,input.axisWorld,eyeAxis)
      shaders.forEach(shader=>{
        shader.setUniform('u_lensCenterEC',eyeCenter)
        shader.setUniform('u_lensAxisEC',eyeAxis)
      })
    })
    active={input,shaders,restore}
    viewer.scene.requestRender()
  } catch(error) {restore();throw error}
}
