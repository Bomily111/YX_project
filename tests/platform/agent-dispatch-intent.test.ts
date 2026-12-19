import { describe, expect, it } from 'vitest'
import { routeWorkflowToolCall, wantsTaskExecution, wantsDirectSceneAssembly, wantsBlastLayerControl, mustReviseAssemblyBeforeAdvance, blocksUnrevisedSceneAdvance } from '@/ai-agent/AgentDispatchIntent'
import { wantsAssemblyThenVisualReview, wantsOverviewThenDetail, wantsTaskCutControl, wantsTaskViewControl } from '@/ai-agent/AgentDispatchIntent'
import { blastHandoffReviewRequest, constructionReviews, geologyReviewRequest, geologySupportRelation, resolveConstructionReviewRequest, scanSpaceRequest } from '@/platform/tasks/ConstructionReview'
import { requestedReturnAirFrame, resolveReviewFollowUp } from '@/ai-agent/ConstructionReviewFollowUp'

describe('agent dispatch intent gate', () => {
  it('keeps the loading clock and the two geometric references scoped to their own scenes', () => {
    const air = { kind: 'blast-handoff' as const, stepIndex: 2, taskId: 'air', references: [] }
    const scan = { kind: 'excavation-space' as const, stepIndex: 0, taskId: 'scan', references: [] }
    expect(resolveConstructionReviewRequest(scanSpaceRequest, air)).toEqual({ kind: scan.kind, stepIndex: 0, start: true })
    expect(resolveConstructionReviewRequest('分析本轮爆破后的开挖成型情况，结合围岩特征和初支布置，找出影响钢拱架安装的区域，并展示这些位置的空间关系。', null)?.kind).toBe(scan.kind)
    expect(resolveConstructionReviewRequest('分析爆破后及出渣过程中的粉尘、气体和温度变化，结合通风制冷效果与车辆调度，判断各阶段的作业环境变化。', null)?.kind).toBe(air.kind)
    expect(resolveConstructionReviewRequest('换成 ZZ-Va', scan)).toEqual({ kind: scan.kind, stepIndex: 1, start: false })
    expect(resolveReviewFollowUp('正视开挖轮廓', scan)).toMatchObject({ name: 'review_scan_space', input: { reference: 'design', view: 'section' } })
    expect(resolveReviewFollowUp('查看第5榀右拱肩', scan)).toMatchObject({ input: { reference: 'frame', index: 5, sector: '右拱肩' } })
    expect(resolveReviewFollowUp('查看装渣二次扬尘第45秒，风量70 m³/s', air)).toMatchObject({
      name: 'review_blast_air', input: { visualGoal: 'mucking-dust', seconds: 45, caseId: 'increased' } })
    expect(resolveReviewFollowUp('查看装渣二次扬尘第45秒，风量70 m³/s', scan)).toBeUndefined()
    expect(resolveReviewFollowUp('查看开挖轮廓 YK3+500', scan)).toBeUndefined()
  })
  it('uses the requested return-air frame without borrowing independent cooling times', () => {
    expect(requestedReturnAirFrame('先看第 240 秒的制冷温度，再比较第 60 秒的 CO，用 70 m³/s 风量核对路线。'))
      .toEqual({ seconds: 60, caseId: 'increased' })
    expect(requestedReturnAirFrame('比较回风的 40 m³/s 与 70 m³/s 工况。')).toEqual({ seconds: undefined, caseId: undefined })
    expect(requestedReturnAirFrame('看看第 240 秒的制冷温度')).toEqual({ seconds: undefined, caseId: undefined })
  })
  it('routes explicit follow-ups to the active comparison without promoting read-only queries to mutations', () => {
    const scoped = (kind: keyof typeof constructionReviews, stage: string) =>
      ({ kind, taskId: 'review-task', stepIndex: constructionReviews[kind].steps.findIndex(step => step.key === stage), references: [] })
    const reveal = scoped('geology-change', 'reveal')
    expect(resolveReviewFollowUp('切换到 TEM 视电阻率并定位 YK2+272.5', reveal)).toMatchObject({
      name: 'review_geology_transect', input: { layer: 'rock.tem-resistivity', station: 2272.5, locate: true },
    })
    expect(resolveReviewFollowUp('只读 TEM 电阻率', reveal)).toEqual({ name: 'review_geology_transect', input: {} })
    expect(resolveReviewFollowUp('剖切 YK2+250 断面附近 12 米，显示 TSP 完整度', reveal)).toMatchObject({
      name: 'review_geology_transect', input: { layer: 'rock.tsp-integrity', station: 2250, windowM: 12 },
    })
    expect(resolveReviewFollowUp('恢复全段显示', reveal)).toMatchObject({ input: { windowM: 0 } })
    expect(resolveReviewFollowUp('完整度的侧剖呢', reveal)).toMatchObject({
      name: 'review_geology_transect', input: { layer: 'rock.tsp-integrity', sideSection: 'open' },
    })
    expect(resolveReviewFollowUp('剖切 YK2+250 的围岩坚硬度，做纵向侧剖', reveal)).toMatchObject({
      name: 'review_geology_transect', input: { layer: 'rock.tsp-hardness', station: 2250, sideSection: 'open' },
    })
    expect(resolveReviewFollowUp('关闭围岩侧剖', reveal)).toMatchObject({ input: { sideSection: 'restore' } })
    expect(resolveReviewFollowUp('慢速环绕围岩完整度侧剖', reveal)).toMatchObject({
      input: { layer: 'rock.tsp-integrity', sideSection: 'open', orbit: 'start' },
    })
    expect(resolveReviewFollowUp('恢复环绕前机位', reveal)).toMatchObject({ input: { orbit: 'restore' } })
    expect(resolveReviewFollowUp('不要切换到完整度侧剖', reveal)).toBeUndefined()
    expect(resolveReviewFollowUp('环绕查看风筒出口', scoped('blast-handoff', 'ventilation'))).toMatchObject({
      name: 'review_blast_air', input: { mode: 'cooling', orbit: 'start', target: 'duct' },
    })
    expect(resolveReviewFollowUp('恢复环绕前的风筒出口视角', scoped('blast-handoff', 'ventilation'))).toMatchObject({
      input: { mode: 'inspect', orbit: 'restore' },
    })
    expect(resolveReviewFollowUp('切到 70 m³/s 的 CO 回风工况', scoped('blast-handoff', 'ventilation'))).toMatchObject({
      input: { mode: 'return-air', pollutant: 'co', caseId: 'increased' },
    })
    expect(resolveReviewFollowUp('定位 CO 超参考线区段', scoped('blast-handoff', 'ventilation'))).toMatchObject({
      input: { mode: 'return-air', pollutant: 'co', target: 'high-zone', locate: true },
    })
    expect(resolveReviewFollowUp('查看第 420 秒 CO 回风沿程', scoped('blast-handoff', 'ventilation'))).toMatchObject({
      input: { mode: 'return-air', pollutant: 'co', seconds: 420, chartView: 'profile' },
    })
    expect(resolveReviewFollowUp('切换到测点时程', scoped('blast-handoff', 'ventilation'))).toMatchObject({
      input: { mode: 'return-air', chartView: 'time' },
    })
    expect(resolveReviewFollowUp('环绕查看 YK2+250 断面的右拱脚', scoped('geology-change', 'response'))).toMatchObject({
      name: 'review_bench_response', input: { point: 'springline', orbit: 'start' },
    })
    expect(resolveReviewFollowUp('查看 YK2+250 应力变化图，标出右拱脚', scoped('geology-change', 'response'))).toMatchObject({
      name: 'review_bench_response', input: { stressView: 'change', point: 'springline' },
    })
    expect(resolveReviewFollowUp('恢复施工步应力', scoped('geology-change', 'response'))).toMatchObject({
      name: 'review_bench_response', input: { stressView: 'phase' },
    })
    expect(resolveReviewFollowUp('查看选中单元', scoped('geology-change', 'response'))).toEqual({ name: 'review_bench_response', input: {} })
    expect(resolveReviewFollowUp('请 清除断面选点', scoped('geology-change', 'response'))).toMatchObject({ input: { clearCell: true } })
    expect(resolveReviewFollowUp('查看 YK2+272 选中单元', scoped('geology-change', 'response'))).toBeUndefined()
    expect(resolveReviewFollowUp('定位出渣路线', scoped('blast-handoff', 'handoff'))).toMatchObject({
      name: 'review_mucking_dispatch', input: { locate: true, target: 'route' },
    })
    const handoff = scoped('blast-handoff', 'handoff')
    expect(resolveReviewFollowUp('核对送风布置', handoff)).toMatchObject({ input: { mode: 'inspect', visualGoal: 'supply-layout' } })
    expect(resolveReviewFollowUp('判读当前回风浓度影响范围', handoff)).toMatchObject({ input: { mode: 'inspect', visualGoal: 'concentration-impact' } })
    expect(resolveReviewFollowUp('判读风流覆盖', handoff)).toMatchObject({ input: { mode: 'inspect', visualGoal: 'wind-coverage' } })
    expect(resolveReviewFollowUp('判读热场分布', handoff)).toMatchObject({ input: { mode: 'inspect', visualGoal: 'thermal-distribution' } })
    expect(resolveReviewFollowUp('核对制冷效果', handoff)).toMatchObject({ input: { mode: 'inspect', visualGoal: 'cooling-effect' } })
    expect(resolveReviewFollowUp('核对出渣路线与CO影响区', handoff)).toMatchObject({ input: { mode: 'inspect', visualGoal: 'dispatch-route' } })
    expect(resolveReviewFollowUp('恢复通风判读前画面', handoff)).toMatchObject({ input: { mode: 'inspect', visualGoal: 'restore' } })
    expect(resolveReviewFollowUp('先不要围岩', handoff)).toMatchObject({ input: { section: 'tunnel-only', locate: false } })
    expect(resolveReviewFollowUp('只看隧道侧剖', handoff)).toMatchObject({ input: { section: 'tunnel-only', locate: true } })
    expect(resolveReviewFollowUp('加上围岩', handoff)).toMatchObject({ input: { section: 'open', locate: false } })
    expect(resolveReviewFollowUp('查看送风全段', handoff)).toMatchObject({ input: { mode: 'inspect', locate: true, target: 'supply-route' } })
    expect(resolveReviewFollowUp('查看稳态 CFD 风场', handoff)).toMatchObject({ input: { mode: 'wind-field', locate: true, target: 'wind-field' } })
    expect(resolveReviewFollowUp('查看风场流线', handoff)).toMatchObject({ input: { mode: 'wind-field', windFocus: 'streamlines', locate: true } })
    expect(resolveReviewFollowUp('播放风场流线', handoff)).toMatchObject({ input: { mode: 'wind-field', windFocus: 'overview', windMotion: 'play', locate: true } })
    expect(resolveReviewFollowUp('暂停播放风场', handoff)).toMatchObject({ input: { windFocus: 'overview', windMotion: 'pause', locate: false } })
    expect(resolveReviewFollowUp('查看 CFD 采样点', handoff)).toMatchObject({ input: { windFocus: 'samples', locate: true } })
    expect(resolveReviewFollowUp('查看 CFD 采样点和风向矢量', handoff)).toMatchObject({ input: { windFocus: 'overview', locate: true } })
    expect(resolveReviewFollowUp('暂停播放温度场', handoff)).toMatchObject({ input: { mode: 'temperature', thermalMotion: 'pause', locate: false } })
    expect(resolveReviewFollowUp('播放第 600 秒的温度场', handoff)).toMatchObject({ input: { mode: 'temperature', thermalMotion: 'play', seconds: 600 } })
    expect(resolveReviewFollowUp('查看第 600 秒的温度场', handoff)).toMatchObject({ input: { mode: 'temperature', seconds: 600, target: 'thermal-field', locate: true } })
    expect(resolveReviewFollowUp('暂停动态粒子', handoff)).toMatchObject({ input: { mode: 'wind-field', windMotion: 'pause', locate: false } })
    expect(resolveReviewFollowUp('继续播放动态粒子', handoff)).toMatchObject({ input: { mode: 'wind-field', windMotion: 'play', locate: false } })
    expect(resolveReviewFollowUp('查看风筒出口附近第 600 秒的风速和温度', handoff)).toMatchObject({ input: { mode: 'local-air-window', seconds: 600, ductOutlet: true, locate: true } })
    expect(resolveReviewFollowUp('查看 YK3+978 第 200 秒的风速和温度', handoff)).toMatchObject({ input: { mode: 'local-air-window', seconds: 200, chainage: 3978 } })
    expect(resolveReviewFollowUp('查看 YK3+978 第 200 秒的温度场', handoff)).toMatchObject({ input: { mode: 'local-air-window', seconds: 200, chainage: 3978, locate: true } })
    expect(resolveReviewFollowUp('查看 YK3+978 的制冷对照', handoff)).toMatchObject({ input: { mode: 'cooling', chainage: 3978 } })
    expect(resolveReviewFollowUp('查看围岩模型和隧道侧剖', handoff)).toMatchObject({ input: { mode: 'inspect', section: 'open', locate: true } })
    expect(resolveReviewFollowUp('恢复完整洞壁', handoff)).toMatchObject({ input: { mode: 'inspect', section: 'restore', locate: false } })
    expect(resolveReviewFollowUp('只读查询稳态风场', handoff)).toMatchObject({ input: { mode: 'inspect', locate: false, target: 'wind-field' } })
    expect(resolveReviewFollowUp('定位制冷站', handoff)).toMatchObject({ input: { mode: 'inspect', locate: true, target: 'device' } })
    expect(resolveReviewFollowUp('查看出口温度', handoff)).toMatchObject({ input: { mode: 'temperature' } })
    expect(resolveReviewFollowUp('回看通风数值', handoff)).toEqual({ name: 'review_mucking_dispatch', input: { detail: true } })
    expect(resolveReviewFollowUp('环绕 YK2+272 断面', scoped('geology-change', 'response'))).toBeUndefined()
    expect(resolveReviewFollowUp('不要切到 TSP 完整度', reveal)).toBeUndefined()
    expect(resolveReviewFollowUp('查看 TEM 电阻率', { ...reveal, assemblyOnly: true })).toBeUndefined()
    expect(resolveReviewFollowUp('查看第 240 秒制冷对照', scoped('blast-handoff', 'ventilation'))).toMatchObject({
      name: 'review_blast_air', input: { mode: 'cooling', seconds: 240 },
    })
    expect(resolveReviewFollowUp('切到 260 毫米喷层的中台阶开挖后', scoped('geology-change', 'response'))).toMatchObject({
      name: 'review_bench_response', input: { phase: 'middle-excavated', scheme: 'va-arch' },
    })
  })
  it('starts the field-language review and offers its separate three-dimensional blast profile', () => {
    const kind = 'geology-change' as const
    expect(resolveConstructionReviewRequest(geologyReviewRequest, null)).toMatchObject({ kind, start: true })
    expect(resolveConstructionReviewRequest(blastHandoffReviewRequest, null)).toMatchObject({ kind: 'blast-handoff', start: true })
    const { steps } = constructionReviews[kind]
    const baseline = steps.findIndex(step => step.key === 'baseline')
    const result = resolveConstructionReviewRequest('回看爆后断面和开挖图', { kind, taskId: 'review', stepIndex: baseline })
    expect(steps[result!.stepIndex]).toMatchObject({ key: 'opening-profile', ids: ['blast.effect', 'blast.design-data'], view: 'blast' })
  })
  it('reports the preserved anomaly relative to the actual displayed support span', () => {
    const selection = {
      kind: 'geology-change', stepIndex: 4, taskId: 'example',
      references: [{ role: 'support-span', label: 'ZZ-Va 初支', start: 2238, end: 2243 }],
      geologyView: { station: 2272.75, anomaly: { start: 2269.25, end: 2276.25, label: 'TSP-A01' } },
    } as const
    expect(geologySupportRelation(selection)).toMatch(/YK2\+269\.25–YK2\+276\.25.*向前 26\.25 m/)
    expect(geologySupportRelation({ ...selection, references: [] })).toBeUndefined()
    expect(geologySupportRelation({ ...selection, references: [{ ...selection.references[0], end: 2270 }] })).toContain('里程相交')
  })
  it('routes face views within geology review and leaves consultation outside the execution route', () => {
    const kind = 'geology-change' as const
    const steps = constructionReviews[kind].steps
    const active = { kind, taskId: 'demo-review', stepIndex: steps.findIndex(step => step.key === 'candidate') }
    const front = resolveConstructionReviewRequest('请正视掌子面。', active)
    expect(front).toMatchObject({ kind, start: false, workfaceView: 'front' })
    expect(steps[front!.stepIndex].key).toBe('workface')
    expect(resolveConstructionReviewRequest('查看初支锚杆', active)).toMatchObject({ stepIndex: active.stepIndex, supportDisplay: 'assembled' })
    expect(resolveConstructionReviewRequest('回看掌子面', { ...active, kind: 'blast-handoff' })).toBeUndefined()
    expect(resolveConstructionReviewRequest('请介绍地质揭示后的开挖与支护变更复核', active)).toBeUndefined()
    expect(resolveConstructionReviewRequest('地质揭示后的开挖与支护变更复核，暂不执行。', active)).toBeUndefined()
  })
  it('routes tunnel side sections separately from TSP and new assembly', () => {
    expect(wantsTaskViewControl('打开隧道侧剖')).toBe(true)
    expect(wantsTaskCutControl('打开隧道侧剖')).toBe(false)
    expect(routeWorkflowToolCall('set_task_view', {}, '关闭隧道侧剖').input.view).toBe('restore-tunnel-section')
    expect(wantsTaskCutControl('打开当前TSP解释体纵向剖切')).toBe(true)
    expect(wantsTaskViewControl('不要开启隧道侧剖')).toBe(false)
    expect(wantsDirectSceneAssembly('请在YK2+244装配三台阶和后方支护并采用隧道侧剖')).toBe(true)
  })
  it('recognizes two explicitly ordered visual steps without counting overall context alone', () => {
    expect(wantsOverviewThenDetail('请装配已有模型，先看整体关系并保留后方支护，再切到钢拱架细部。')).toBe(true)
    expect(wantsOverviewThenDetail('请装配已有模型，保留整体参照并显露钢拱架。')).toBe(false)
  })
  it('continues from assembly only when the construction request authorizes visual actions', () => {
    expect(wantsAssemblyThenVisualReview('准备班前交底，请装配已有支护并完成视觉分析。')).toBe(true)
    expect(wantsAssemblyThenVisualReview('班前要交底YK2+244三台阶后方初支。请装配已有ZZ-Va，保留三台阶为参照，暂避混凝土外壳并看钢架细部。请直接执行。')).toBe(true)
    expect(wantsAssemblyThenVisualReview('请装配已有ZZ-Va，先不要显露钢架。')).toBe(false)
    expect(wantsAssemblyThenVisualReview('只给我装配和细部增强方案，不执行。')).toBe(false)
    expect(wantsAssemblyThenVisualReview('请直接执行当前钢架细部视觉分析。')).toBe(false)
    expect(wantsAssemblyThenVisualReview('请直接执行本次三台阶与后方支护装配。')).toBe(false)
    expect(wantsAssemblyThenVisualReview('在YK2+244做班前初支交底，装配三台阶与后方15米ZZ-IVb。班组需要看清中间一小段钢架的局部构造，同时知道它在整段钢架中的位置，并保留三台阶参照。请直接装配并调整到合适的观察效果。')).toBe(true)
  })
  it('recognizes business preparation while leaving how-to questions conversational', () => {
    expect(wantsDirectSceneAssembly('目前平台支持哪些模型和资料，先不要装配')).toBe(false)
    expect(wantsDirectSceneAssembly('准备YK1+346施工交底场景，说明岩体完整性与ZZ-Va支护关系')).toBe(true)
    expect(wantsDirectSceneAssembly('如何准备支护交底场景')).toBe(false)
  })
  it.each(['只保留炮孔，隐藏爆后点云', '显示爆后点云', '关闭炮孔', '恢复炮孔和爆后点云显示'])('routes existing blast layer changes without reassembly: %s', message => {
    expect(wantsBlastLayerControl(message)).toBe(true)
    expect(wantsDirectSceneAssembly(message)).toBe(false)
  })
  it.each(['YK4+000只显示炮孔和点云', '查看炮孔二维设计图', '如何隐藏爆后点云', '只给隐藏炮孔的计划，不执行', '装配爆后点云', '隐藏CFD计算点云', '显示爆后点云和支护', '显示炮孔并查看GPR测线1'])('keeps non-display requests out of blast layer control: %s', message => {
    expect(wantsBlastLayerControl(message)).toBe(false)
  })
  it.each([
    'YK1+346 炮孔施工交底，调出二维设计图和循环进尺',
    'YK1+346 请展示扫描点云，不用设计图',
    'YK4+000 请调出右洞流线',
    'YK4+000 请查看模拟200秒的温度场',
  ])('recognizes construction objects without requiring the module name: %s', message => {
    expect(wantsDirectSceneAssembly(message)).toBe(true)
    expect(wantsDirectSceneAssembly(`先给计划，不执行。${message}`)).toBe(false)
  })
  it('uses the single assembly entry for ordinary scene requests, while preserving explicit debugging', () => {
    expect(wantsDirectSceneAssembly('在 DK278+330 主场景同屏装配设计围岩与支护钢架')).toBe(true)
    expect(wantsDirectSceneAssembly('请展示 YK2+244 的 TSP 模型')).toBe(true)
    expect(wantsDirectSceneAssembly('YK1+346 初期支护施工交底，把岩体坚硬程度和既有支护放到同一场景查看')).toBe(true)
    expect(wantsDirectSceneAssembly('YK2+244 掌子面超前地质预报交底，需要查看前方岩体完整性变化')).toBe(true)
    expect(wantsDirectSceneAssembly('YK2+244 掌子面疑似富水，调出电阻率异常分布')).toBe(true)
    expect(wantsDirectSceneAssembly('YK2+244 支护质量检查，需要查看现有支护')).toBe(false)
    expect(wantsDirectSceneAssembly('把 assemblyModes 设为 replace，再逐步修订装配计划')).toBe(false)
    expect(wantsDirectSceneAssembly('先给我场景计划，不执行')).toBe(false)
    expect(wantsDirectSceneAssembly('检查 DK278+330 初期支护质量')).toBe(false)
    expect(wantsDirectSceneAssembly('在 YK2+244 逐层展示四种物探解释模型')).toBe(false)
    expect(wantsDirectSceneAssembly('在 YK1+346 先展示围岩再展示支护')).toBe(false)
  })
  it('holds an explicitly requested scene revision before the next advance', () => {
    const message = '先执行围岩，之后调用 revise_next_scene_assembly 将第二阶段改为 retain，再继续执行'
    expect(mustReviseAssemblyBeforeAdvance(message)).toBe(true)
    expect(blocksUnrevisedSceneAdvance(message, 0, false, 'advance_platform_task')).toBe(false)
    expect(blocksUnrevisedSceneAdvance(message, 1, false, 'advance_platform_task')).toBe(true)
    expect(blocksUnrevisedSceneAdvance(message, 1, true, 'advance_platform_task')).toBe(false)
    expect(blocksUnrevisedSceneAdvance('正常连续展示', 1, false, 'advance_platform_task')).toBe(false)
  })
  it('routes a model-selected scene plan tool to validated preparation for an explicit goal', () => {
    const input = { description: '围岩与既有支护', resourceIds: ['rock.design-grade', 'support.legacy-assembly'] }
    expect(routeWorkflowToolCall('compose_scene_workflow', input,
      '自主构建并展示围岩与既有支护两阶段场景，请逐步执行')).toEqual({
      name: 'prepare_platform_task', input: { ...input, kind: 'scene-exploration' }, routed: true,
    })
  })

  it('keeps a plan-only request at the planning boundary', () => {
    expect(wantsTaskExecution('请先生成计划，等待我确认后再执行')).toBe(false)
    expect(routeWorkflowToolCall('compose_scene_workflow', { resourceIds: ['rock.design-grade'] },
      '只生成场景计划，不要执行').routed).toBe(false)
    expect(wantsTaskExecution('生成自主场景计划，但不要自动执行')).toBe(false)
  })

  it('routes quality-check creation only when completion is requested', () => {
    const routed = routeWorkflowToolCall('create_task', { start: 278330, end: 278340 }, '自动完成支护质量检查')
    expect(routed.name).toBe('prepare_platform_task')
    expect(routed.input.kind).toBe('quality-check')
    expect(routeWorkflowToolCall('get_task_status', {}, '自动完成支护质量检查').routed).toBe(false)
    expect(routeWorkflowToolCall('orchestrate_platform_task', { kind: 'scene-exploration' }, '自主展示').name).toBe('prepare_platform_task')
  })
})
