import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import fs from 'node:fs/promises'

const output=process.env.VERIFICATION_OUTPUT || 'docs/verification/2026-11-30-three-bench-final'
const app=process.env.BROWSER_APP_URL || 'http://localhost:5173'
const viewport={width:1440,height:900}
const report={viewport,mileage:'YK2+244',errors:[],passed:false}
await fs.mkdir(output,{recursive:true})
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXE ||
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--enable-webgl','--use-gl=angle','--use-angle=d3d11']})
try {
  const page=await browser.newPage({viewport})
  page.on('pageerror',error=>report.errors.push(error.message))
  await page.goto(app,{waitUntil:'domcontentloaded'})
  await page.locator('.agent-fab').click({timeout:90000})
  const screenshot=async name=>{
    await page.locator('.tunnel-loading-overlay').waitFor({state:'hidden'})
    await page.screenshot({path:output+'/'+name+'.png'})
  }
  const run=(name,input)=>page.evaluate(async({name,input})=>{
    const {executeTool}=await import('/src/ai-agent/ToolRegistry.ts')
    const raw=await executeTool(name,input)
    if(!raw.startsWith('{'))throw Error(raw)
    return JSON.parse(raw)
  },{name,input})
  const capture=()=>page.evaluate(async()=>{
    const {resourceRegistry}=await import('/src/platform/resources/ResourceRegistry.ts')
    const {viewerService}=await import('/src/platform/viewer/ViewerService.ts')
    const bench=resourceRegistry.get('rock.three-bench')
    const supports=resourceRegistry.get('support.test-section-zz-ivb')
    const [target]=bench.getEnhanceTargets()
    const {camera,scene}=viewerService.require()
    const cutaway=[]
    for(let i=0;i<scene.primitives.length;i++){
      const collection=scene.primitives.get(i)
      if(!(collection instanceof window.Cesium.PrimitiveCollection))continue
      for(let j=0;j<collection.length;j++){
        const rock=collection.get(j)
        if(rock.appearance?.material?.type==='ExcavationCutawayRock'){
          cutaway.push({side:j,visible:collection.show&&rock.show,ready:rock.ready})
        }
      }
    }
    return {assets:bench.getActiveAssetPaths(),bench:target&&{ready:target.object.ready,matrix:Array.from(target.object.modelMatrix),
      fronts:[target.metadata.lowerFront,target.metadata.middleFront,target.metadata.upperFront],
      faceRelief:target.metadata.faceReliefLimitM,source:target.metadata.profileSource},
      supports:supports.getEnhanceTargets().map(target=>({ready:target.object.ready,matrix:Array.from(target.object.modelMatrix),length:target.metadata.lengthM})),
      cutaway,camera:{position:Array.from(window.Cesium.Cartesian3.pack(camera.positionWC,[])),
        direction:Array.from(window.Cesium.Cartesian3.pack(camera.directionWC,[]))}}
  })
  const request='在YK2+244装配三台阶和后方15米ZZ-IVb支护'
  const assembly=await run('assemble_scene_at_mileage',{targetMileage:report.mileage,description:request,userRequest:request,
    resourceIds:['rock.three-bench','support.test-section-zz-ivb']})
  assert.equal(assembly.ok,true,JSON.stringify(assembly))
  report.overview=await capture()
  assert.deepEqual(report.overview.assets,['/data/tunnel/三台阶.glb'])
  assert.equal(report.overview.bench.ready,true)
  assert.deepEqual(report.overview.bench.fronts,[0,6,12])
  assert.equal(report.overview.bench.faceRelief,.22)
  assert.equal(report.overview.supports.length,1)
  assert.equal(report.overview.supports[0].length,15)
  await screenshot('overview')
  report.overview=await capture()
  assert.equal(report.overview.cutaway.length,2)
  assert.equal(report.overview.cutaway.filter(rock=>rock.visible&&rock.ready).length,1)

  const plan=await run('plan_task_visual_review',{objective:'component-detail',focusResourceIds:['rock.three-bench'],
    questions:['能否辨认三个台阶？'],userRequest:'查看三个台阶的开挖面'})
  assert.equal(plan.ok,true,JSON.stringify(plan))
  const detail=await run('apply_task_visual_review',{taskId:plan.taskId})
  assert.equal(detail.ok,true,JSON.stringify(detail))
  report.detail=await capture()
  assert.deepEqual(report.detail.bench.matrix,report.overview.bench.matrix)
  assert.deepEqual(report.detail.supports,report.overview.supports)
  await screenshot('detail')
  report.detail=await capture()
  assert.equal(report.detail.cutaway.filter(rock=>rock.visible&&rock.ready).length,1)
  assert.notEqual(report.detail.cutaway.find(rock=>rock.visible).side,report.overview.cutaway.find(rock=>rock.visible).side)

  const restore=await run('restore_task_visual_review',{taskId:plan.taskId})
  assert.equal(restore.ok,true,JSON.stringify(restore))
  report.restored=await capture()
  const original=report.overview.camera,restored=report.restored.camera
  assert(original.position.every((value,index)=>Math.abs(value-restored.position[index])<.001))
  assert(original.direction.every((value,index)=>Math.abs(value-restored.direction[index])<1e-7))
  assert.deepEqual(report.restored.supports,report.overview.supports)

  const supportPlan=await run('plan_task_visual_review',{objective:'component-detail',focusResourceIds:['support.test-section-zz-ivb'],
    questions:['查看钢拱架。'],userRequest:'查看后方支护细部'})
  const supportDetail=await run('apply_task_visual_review',{taskId:supportPlan.taskId})
  assert.equal(supportDetail.ok,true,JSON.stringify(supportDetail))
  await screenshot('support-detail')
  report.supportDetail=await capture()
  assert.equal(report.supportDetail.cutaway.length,2)
  assert.equal(report.supportDetail.cutaway.some(rock=>rock.visible),false)

  const standaloneRequest='在YK2+244查看三台阶开挖'
  const standalone=await run('assemble_scene_at_mileage',{targetMileage:report.mileage,description:standaloneRequest,
    userRequest:standaloneRequest,resourceIds:['rock.three-bench']})
  assert.equal(standalone.ok,true,JSON.stringify(standalone))
  const standalonePlan=await run('plan_task_visual_review',{objective:'component-detail',focusResourceIds:['rock.three-bench'],
    questions:['分别检查三个掌子面。'],userRequest:standaloneRequest})
  assert.equal(standalonePlan.ok,true,JSON.stringify(standalonePlan))
  const standaloneDetail=await run('apply_task_visual_review',{taskId:standalonePlan.taskId})
  assert.equal(standaloneDetail.ok,true,JSON.stringify(standaloneDetail))
  report.standalone=await capture()
  assert.deepEqual(report.standalone.bench.matrix,report.overview.bench.matrix)
  assert.deepEqual(report.standalone.supports,[])
  await screenshot('standalone')
  report.standalone=await capture()
  assert.equal(report.standalone.cutaway.length,2)
  assert.equal(report.standalone.cutaway.filter(rock=>rock.visible&&rock.ready).length,1)
  await run('reset_task_scene',{})
  report.reset=await capture()
  assert.deepEqual(report.reset.cutaway,[])
  const renderErrors=await page.locator('.cesium-widget-errorPanel').allTextContents()
  assert.equal(renderErrors.length,0,renderErrors.join('\n'))
  assert.equal(report.errors.length,0,report.errors.join('\n'))
  report.passed=true
  console.log('Three-bench asset, 15 m support, detail view and restoration verified')
} finally {
  await fs.writeFile(output+'/report.json',JSON.stringify(report,null,2)+'\n')
  await browser.close()
}
