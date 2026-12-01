import assert from 'node:assert/strict'
import fs from 'node:fs'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { Vector3 } from 'three'

const name=process.argv[2] || '三台阶'
const output=process.argv[3] || 'docs/verification/2026-11-30-three-bench-final/geometry.json'
const root='public/data/tunnel/'
const meta=JSON.parse(fs.readFileSync(root+name+'.metadata.json'))
const profile=JSON.parse(fs.readFileSync('src/modules/face-sketch/tunnel-normal-sections.json'))
const cavity=JSON.parse(fs.readFileSync('src/modules/rock/three-bench-cavity.json'))
assert.deepEqual(meta.cavityProfile,cavity)
const source=profile.sections[0].outline
const sourceWidth=Math.max(...source.map(([x])=>Math.abs(x)))
const sourceCrown=Math.max(...source.map(([,h])=>h))
const sourceFloor=Math.min(...source.map(([,h])=>h))
const outline=source.map(([x,h])=>[
  x*(cavity.halfWidthM-cavity.benchInsetM)/sourceWidth,
  h*(h<0?(cavity.floorM+cavity.benchInsetM)/sourceFloor:(cavity.crownM-cavity.benchInsetM)/sourceCrown),
])
const bytes=fs.readFileSync(root+name+'.glb')
const gltf=await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer,'')
const frames=profile.sections.map(section => ({
  ...section,
  outline,
  center:new Vector3(...section.frame.center),
  forward:new Vector3(...section.frame.forward),
  up:new Vector3(...section.frame.up),
  lateral:new Vector3(...section.frame.lateral),
  low:cavity.floorM+cavity.benchInsetM,
  high:cavity.crownM-cavity.benchInsetM,
}))
const report={meshes:0,vertices:0,triangles:0,signedVolumeM3:0,maxProfileOverflowM:0,fronts:[],passed:false}

function widthAt(section,height) {
  const h=Math.max(section.low+.000001,Math.min(section.high-.000001,height))
  let left=Infinity,right=-Infinity
  for(let i=0;i<section.outline.length;i++){
    const a=section.outline[i],b=section.outline[(i+1)%section.outline.length]
    if((a[1]<h)===(b[1]<h))continue
    const x=a[0]+(h-a[1])/(b[1]-a[1])*(b[0]-a[0])
    left=Math.min(left,x)
    right=Math.max(right,x)
  }
  return [left,right]
}

gltf.scene.updateMatrixWorld(true)
gltf.scene.traverse(mesh=>{
  if(!mesh.isMesh)return
  report.meshes++
  const geometry=mesh.geometry
  const p=geometry.getAttribute('position'),color=geometry.getAttribute('color'),idx=geometry.index
  assert.equal(color.count,p.count)
  const edges=new Map(),points=[],keys=[]
  report.vertices+=p.count
  report.triangles+=idx.count/3
  const delta=new Vector3(),center=new Vector3(),up=new Vector3(),lateral=new Vector3()
  const stations=[meta.lowerFront,meta.middleFront,meta.upperFront]
  const bands=stations.map((front,index)=>({front,minHeight:meta.elevations[index],maxHeight:meta.elevations[index+1],outlineVertices:0,reliefSamples:0,maxRecessM:0}))
  for(let i=0;i<p.count;i++){
    const v=new Vector3().fromBufferAttribute(p,i).applyMatrix4(mesh.matrixWorld)
    const source=new Vector3(meta.sourceGltfOrigin[0]-v.z,meta.sourceGltfOrigin[1]+v.y,meta.sourceGltfOrigin[2]+v.x)
    const localDistance=frame=>delta.subVectors(source,frame.center).dot(frame.forward)
    let hi=frames.findIndex(frame=>localDistance(frame)<=0)
    if(hi<0)hi=frames.length-1
    hi=Math.max(1,hi)
    const a=frames[hi-1],b=frames[hi]
    const da=localDistance(a),db=localDistance(b)
    const t=Math.max(0,Math.min(1,da/(da-db)))
    delta.subVectors(source,center.lerpVectors(a.center,b.center,t))
    const h=delta.dot(up.lerpVectors(a.up,b.up,t))
    const x=delta.dot(lateral.lerpVectors(a.lateral,b.lateral,t))
    const u=widthAt(a,h),w=widthAt(b,h)
    const left=u[0]+(w[0]-u[0])*t,right=u[1]+(w[1]-u[1])*t
    report.maxProfileOverflowM=Math.max(report.maxProfileOverflowM,left-x,x-right,h-(a.high+(b.high-a.high)*t),a.low+(b.low-a.low)*t-h)
    for(const band of bands){
      if(h<band.minHeight+.05||h>band.maxHeight-.05)continue
      const distance=localDistance(frames[band.front])
      if(distance>0.005&&distance<meta.meshStationSpacingM-.008){
        band.reliefSamples++
        band.maxRecessM=Math.max(band.maxRecessM,distance)
      }
      if(Math.abs(distance)<.001&&Math.min(Math.abs(x-left),Math.abs(x-right))<.003)band.outlineVertices++
    }
    points.push(v)
    keys.push(v.toArray().join(','))
  }
  const cross=new Vector3()
  for(let i=0;i<idx.count;i+=3){
    const ids=[idx.getX(i),idx.getX(i+1),idx.getX(i+2)]
    const [a,b,c]=ids.map(index=>points[index])
    report.signedVolumeM3+=a.dot(cross.crossVectors(b,c))/6
    for(let j=0;j<3;j++){
      const from=keys[ids[j]],to=keys[ids[(j+1)%3]]
      assert.notEqual(from,to,'Degenerate triangle edge')
      const forward=from<to
      const key=forward?from+':'+to:to+':'+from
      const record=edges.get(key)??{count:0,winding:0}
      record.count++
      record.winding+=forward?1:-1
      edges.set(key,record)
    }
  }
  report.nonManifoldEdges=[...edges.values()].filter(edge=>edge.count!==2||edge.winding!==0).length
  report.fronts=bands
})
assert.equal(report.meshes,1)
assert.equal(report.nonManifoldEdges,0)
assert(report.signedVolumeM3>0,'The rock mesh must have outward winding')
assert(report.maxProfileOverflowM<.025,JSON.stringify(report))
assert(report.fronts.every(band=>band.outlineVertices>30&&band.reliefSamples>100&&band.maxRecessM<=meta.faceReliefLimitM+.002),JSON.stringify(report))
report.passed=true
fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n')
console.log(JSON.stringify(report))
