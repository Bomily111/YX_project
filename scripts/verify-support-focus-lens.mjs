import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
const out='docs/verification/2026-12-01-support-focus-lens'
await mkdir(out,{recursive:true})
const browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--enable-webgl','--use-gl=angle','--use-angle=d3d11']})
const report={passed:false,checks:[],errors:[]}
try{
 const page=await browser.newPage({viewport:{width:1440,height:900}})
 page.on('pageerror',e=>report.errors.push(e.message))
 await page.goto('http://127.0.0.1:5186/',{waitUntil:'domcontentloaded'})
 await page.locator('.agent-fab').click()
 for(const length of [5,15]){
  const result=await page.evaluate(async length=>{
   const {executeTool}=await import('/src/ai-agent/ToolRegistry.ts')
   const {resourceRegistry}=await import('/src/platform/resources/ResourceRegistry.ts')
   const call=async(name,input)=>{
    const raw=await executeTool(name,input)
    if(!raw.startsWith('{'))throw Error(raw)
    const value=JSON.parse(raw)
    if(!value.ok)throw Error(raw)
    return value
   }
   const request='在YK2+244装配三台阶和后方'+length+'米ZZ-IVb支护'
   await call('assemble_scene_at_mileage',{targetMileage:'YK2+244',description:request,userRequest:request,resourceIds:['rock.three-bench','support.test-section-zz-ivb']})
   const targets=()=>resourceRegistry.get('support.test-section-zz-ivb').getEnhanceTargets()
   const before=targets().map(t=>({matrix:Array.from(t.object.modelMatrix),shader:t.object.customShader??null,show:t.object.getNode('primarySupportConcreteGroup').show}))
   const p=await call('plan_task_visual_review',{objective:'spatial-relation',focusResourceIds:['support.test-section-zz-ivb'],focusComponent:'steel_arch',supportLens:true,questions:['局部钢架及沿程布置如何？'],userRequest:'观察局部钢架及沿程布置，保留开挖参照'})
   await call('apply_task_visual_review',{taskId:p.taskId})
   const scene=(await call('inspect_task_scene',{})).scene
   return {taskId:p.taskId,before,observation:scene.resources.find(r=>r.id==='support.test-section-zz-ivb').observation}
  },length)
  await page.locator('.tunnel-loading-overlay').waitFor({state:'hidden'})
  await page.screenshot({path:out+'/lens-'+length+'.png'})
  assert.equal(await page.locator('.cesium-widget-errorPanel').count(),0)
  assert(result.observation.displayStyles.every(style=>style.focusLens?.mode==='focus-context-lens'))
  const restored=await page.evaluate(async taskId=>{
   const {executeTool}=await import('/src/ai-agent/ToolRegistry.ts')
   const {resourceRegistry}=await import('/src/platform/resources/ResourceRegistry.ts')
   const raw=await executeTool('restore_task_visual_review',{taskId})
   if(!JSON.parse(raw).ok)throw Error(raw)
   return resourceRegistry.get('support.test-section-zz-ivb').getEnhanceTargets().map(t=>({matrix:Array.from(t.object.modelMatrix),shader:t.object.customShader??null,show:t.object.getNode('primarySupportConcreteGroup').show}))
  },result.taskId)
  assert.deepEqual(restored,result.before)
  await page.screenshot({path:out+'/restored-'+length+'.png'})
  report.checks.push({length,...result,restored})
 }
 assert.deepEqual(report.errors,[])
 const text='在YK2+244做班前初支交底，装配三台阶与后方15米ZZ-IVb。班组需要看清中间一小段钢架的局部构造，同时知道它在整段钢架中的位置，并保留三台阶参照。请直接装配并调整到合适的观察效果，说明实际看到了什么。'
 await page.locator('.agent-input').fill(text)
 await page.locator('.agent-input').press('Enter')
 await page.waitForFunction(()=>document.querySelectorAll('.agent-messages .msg-row.assistant .feedback-row').length>0,{},{timeout:150000})
 report.online=await page.evaluate(async()=>{
  const {executeTool}=await import('/src/ai-agent/ToolRegistry.ts')
  const {getTaskWorkflowController}=await import('/src/platform/tasks/TaskWorkflowBridge.ts')
  return {status:getTaskWorkflowController().getStatus().status,scene:JSON.parse(await executeTool('inspect_task_scene',{})).scene}
 })
 report.replies=await page.locator('.agent-messages .msg-row.assistant').allTextContents()
 await page.screenshot({path:out+'/online.png'})
 assert.equal(report.online.status,'completed')
 assert(report.online.scene.resources.some(resource=>resource.observation.displayStyles.some(style=>style.focusLens?.mode==='focus-context-lens')))
 assert.deepEqual(report.errors,[])
 report.passed=true
}finally{
 await writeFile(out+'/report.json',JSON.stringify(report,null,2))
 await browser.close()
}
console.log('Focus lens and recovery verified for 5 m and 15 m assemblies')
