import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

// Run once against a frozen pre-change server with STAGE_BASELINE=1, then against the current server.
const before = process.env.STAGE_BASELINE === '1'
const base = process.env.BROWSER_APP_URL ?? 'http://127.0.0.1:5186'
const out = process.env.ACCEPTANCE_OUTPUT_DIR ?? 'docs/verification/2026-12-02-excavation-stage'
const pass = before ? 'before' : 'after'
const viewport = { width: 1440, height: 900 }
const ivb = 'support.test-section-zz-ivb', va = 'support.test-section'
await mkdir(out, { recursive: true })
const previous = before ? null : JSON.parse(await readFile(out + '/before.json', 'utf8'))
const report = { passed: false, viewport, pass, views: {}, checks: {}, errors: [] }
const browser = await chromium.launch({
  executablePath: process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  args: ['--enable-webgl', '--use-gl=angle', '--use-angle=d3d11'],
})
try {
  const page = await browser.newPage({ viewport })
  page.on('pageerror', error => report.errors.push(error.message))
  await page.goto(base, { waitUntil: 'domcontentloaded' })
  await page.locator('.agent-fab').click()
  const call = (tool, input = {}) => page.evaluate(async ({ tool, input }) => {
    const { executeTool } = await import('/src/ai-agent/ToolRegistry.ts')
    const result = JSON.parse(await executeTool(tool, input))
    if (!result.ok) throw Error(JSON.stringify(result))
    return result
  }, { tool, input })
  const inspect = async id => {
    const { scene } = await call('inspect_task_scene')
    const resource = scene.resources.find(r => r.id === id)
    const observed = await page.evaluate(async id => {
      const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
      const { getTestSectionSupportModels, getTestSectionSupportSummaries } = await import('/src/modules/support/test-section-resource.ts')
      const v = viewerService.require()
      const vec = ({ x, y, z }) => [x, y, z]
      const c = v.camera
      const s = getTestSectionSupportSummaries([id])[0]
      return {
        camera: { position: vec(c.positionWC), direction: vec(c.directionWC), up: vec(c.upWC) },
        section: s && { start: s.sectionStartOffsetM, end: s.sectionEndOffsetM, offsets: s.unitOffsetsM, length: s.lengthM, layout: s.layout },
        matrices: getTestSectionSupportModels([id]).map(m => Array.from(m.modelMatrix)),
        primitives: v.scene.primitives.length,
        stageLabels: v.entities.values.filter(e => e.show && e.label).map(e => e.label.text?.getValue(v.clock.currentTime)).filter(t => /初支|台阶|示意/.test(t)),
      }
    }, id)
    return { taskId: scene.taskId, ids: scene.resourceIds, assets: resource?.assetPaths, ...observed,
      components: resource?.componentDisplay.map(({ component, totalNodes, visibleNodes }) => ({ component, totalNodes, visibleNodes })),
      ghost: resource?.observation.displayStyles.map(s => s.ghostShell) }
  }
  const poseCamera = (pose) => page.evaluate(async pose => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { getActiveThreeBenchModel } = await import('/src/modules/rock/three-bench-resource.ts')
    const { default: p } = await import('/src/modules/face-sketch/tunnel-normal-sections.json')
    const v = viewerService.require(), C = window.Cesium
    const vec = a => C.Cartesian3.fromArray(a)
    let destination, direction, up
    if (pose) {
      destination = vec(pose.position)
      direction = vec(pose.direction)
      up = vec(pose.up)
    } else {
      const matrix = getActiveThreeBenchModel().modelMatrix
      const point = (section, x, h) => {
        const { center, lateral, up } = section.frame
        const q = center.map((v, i) => v + x*lateral[i] + h*up[i] - p.sourceGltfOrigin[i])
        return C.Matrix4.multiplyByPoint(matrix, new C.Cartesian3(q[2], q[1], -q[0]), new C.Cartesian3())
      }
      const eye = p.supportSections.find(s => s.distanceM === -9.5)
      destination = point(eye, -1.6, -1.5)
      const target = point(p.sections.find(s => s.distanceM === 6), 0, .8)
      direction = C.Cartesian3.normalize(C.Cartesian3.subtract(target, destination, new C.Cartesian3()), new C.Cartesian3())
      up = C.Cartesian3.subtract(point(eye, -1.6, -.5), destination, new C.Cartesian3())
    }
    v.camera.cancelFlight()
    v.camera.lookAtTransform(C.Matrix4.IDENTITY)
    v.camera.setView({ destination, orientation: { direction, up } })
    v.scene.requestRender()
  }, pose)
  const closeCamera = (a, b) => {
    for (const key of ['position','direction','up']) {
      assert(Math.hypot(...a[key].map((v, i) => v - b[key][i])) < (key === 'position' ? .01 : .0001), key)
    }
  }
  const assemble = async (id, type, length, bench = true) => {
    const request = '在YK2+244装配' + (bench ? '三台阶和后方' : '') + length + '米' + type + '支护'
    await call('assemble_scene_at_mileage', { targetMileage: 'YK2+244', description: request, userRequest: request,
      resourceIds: [...(bench ? ['rock.three-bench'] : []), id] })
  }
  await assemble(ivb, 'ZZ-IVb', 15)
  for (const view of ['overview', 'interior', 'support']) {
    if (view === 'interior' && before) await poseCamera(null)
    else await call('set_task_view', { view: view === 'interior' ? 'excavation-interior' : view })
    if (!before) {
      report.views[view] = { normalCamera: (await inspect(ivb)).camera }
      if (view === 'interior') closeCamera(report.views[view].normalCamera, previous.views[view].camera)
      await poseCamera(previous.views[view].camera)
    }
    await page.waitForTimeout(450)
    const state = await inspect(ivb)
    report.views[view] = { ...report.views[view], ...state }
    if (!before) {
      closeCamera(state.camera, previous.views[view].camera)
      assert.deepEqual(state.matrices, previous.views[view].matrices)
      assert.deepEqual(state.assets, previous.views[view].assets)
    }
    await page.screenshot({ path: out + '/' + pass + '-' + view + '.png' })
  }
  const secondary = s => s.components.filter(c => c.component.startsWith('secondary_'))
  const initial = s => {
    assert(secondary(s).some(c => c.component === 'secondary_lining'))
    assert(secondary(s).every(c => c.visibleNodes === 0))
    assert(s.components.some(c => c.component === 'primary_concrete' && c.visibleNodes > 0))
  }
  if (before) assert(secondary(report.views.overview).some(c => c.visibleNodes > 0))
  else {
    initial(report.views.overview)
    const start = await inspect(ivb)
    await call('plan_task_visual_review', { objective: 'spatial-relation', focusResourceIds: [ivb], focusComponent: 'steel_arch', supportGhostShell: true,
      questions: ['整段钢架与初支外边界的位置如何？'], userRequest: '观察整段钢架并同时保留混凝土外边界' })
    await call('apply_task_visual_review', { taskId: start.taskId })
    const applied = await inspect(ivb)
    assert(applied.ghost.some(g => g?.mode === 'ghost-shell' && g.groups.includes('primarySupportConcreteGroup')))
    assert(applied.ghost.every(g => !g?.groups.includes('secondaryLiningGroup')))
    assert(secondary(applied).every(c => c.visibleNodes === 0))
    await call('restore_task_visual_review', { taskId: start.taskId })
    const restored = await inspect(ivb)
    assert.deepEqual(restored.components, start.components)
    assert.deepEqual(restored.matrices, start.matrices)
    closeCamera(restored.camera, start.camera)
    assert.equal(restored.primitives, start.primitives)
    report.checks.ghost = { applied, restored }
    await call('set_support_layers', { userRequest: '显示二衬' })
    const manual = await inspect(ivb)
    assert(secondary(manual).every(c => c.visibleNodes === c.totalNodes))
    await call('set_support_layers', { userRequest: '恢复支护默认显示' })
    const defaults = await inspect(ivb)
    assert.deepEqual(defaults.components, start.components)
    report.checks.manual = { shown: manual.components, defaults: defaults.components }
    const review = userRequest => call('run_construction_review', { userRequest })
    const crewRequest = await page.evaluate(async () => {
      const { geologyReviewRequest } = await import('/src/platform/tasks/ConstructionReview.ts')
      window.crewReviewSteps = []
      new MutationObserver(() => {
        const step = document.querySelector('.assembly-progress')?.dataset.reviewNode
        if (step && step !== window.crewReviewSteps.at(-1)) window.crewReviewSteps.push(step)
      }).observe(document.querySelector('.agent-messages'), { childList: true, subtree: true, attributes: true })
      return geologyReviewRequest
    })
    const shortcut = page.getByRole('button', { name: crewRequest, exact: true })
    if (await shortcut.isVisible()) await shortcut.click()
    else {
      await page.locator('.agent-input').fill(crewRequest)
      await page.locator('.agent-input').press('Enter')
    }
    const crewReply = page.locator('.agent-messages .msg-row.assistant').filter({ hasText: '看爆后断面和开挖图' }).last()
    await crewReply.locator('.feedback-row').waitFor({ state: 'visible', timeout: 120000 })
    const nodes = await page.evaluate(() => window.crewReviewSteps)
    const reply = await crewReply.innerText()
    report.checks.crewReview = { nodes, reply, request: crewRequest }
    assert.deepEqual(nodes, ['观察掌子面岩面', '揭示与影响范围', '看爆后断面和开挖图', '复核原支护版本', '复核拟变更版本'])
    assert.match(reply, /复核拟变更版本/)
    const blastState = () => page.evaluate(async () => {
      const { getBlastModel } = await import('/src/views/tunnel-module/blast.ts')
      const { resourceManager } = await import('/src/platform/resources/ResourceManager.ts')
      const model = getBlastModel()
      const drawing = document.querySelector('[data-testid="blast-design-panel"] svg')
      return {
        loaded: resourceManager.getState('blast.effect').status,
        cloud: model?.ready ? { show: model.show, pointcloud: model.getNode('pointcloud')?.show, holes: model.getNode('holes')?.show } : null,
        drawingVisible: !!drawing?.checkVisibility(),
      }
    })
    await review('回看爆后断面')
    await page.locator('[data-testid="blast-design-panel"] svg').waitFor({ state: 'visible' })
    const profile = await blastState()
    report.checks.crewReview.openingProfile = profile
    assert.deepEqual(profile, { loaded: 'loaded', cloud: { show: true, pointcloud: true, holes: false }, drawingVisible: true })
    await page.waitForTimeout(300)
    await page.screenshot({ path: out + '/opening-profile.png' })
    await review('复核原支护版本')
    const released = await blastState()
    report.checks.crewReview.afterBaseline = released
    assert.notEqual(released.loaded, 'loaded')
    assert.equal(released.cloud, null)
    assert.equal(released.drawingVisible, false)
    const baseline = await inspect(ivb)
    await review('复核拟变更版本')
    const candidate = await inspect(va)
    initial(baseline)
    initial(candidate)
    assert(secondary(candidate).some(c => c.component.startsWith('secondary_rebar_')))
    closeCamera(baseline.camera, candidate.camera)
    report.checks.versions = { baseline, candidate }
    await assemble(va, 'ZZ-Va', 5, false)
    report.checks.independent = await inspect(va)
    assert(secondary(report.checks.independent).every(c => c.visibleNodes === c.totalNodes))
    await call('reset_task_scene')
    const detached = await page.evaluate(async () => {
      const { getTestSectionSupportModels } = await import('/src/modules/support/test-section-resource.ts')
      const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
      const v = viewerService.require()
      return { modelCount: getTestSectionSupportModels().length,
        stageLabels: v.entities.values.filter(e => /分部初支|后方初支/.test(e.label?.text?.getValue(v.clock.currentTime))).length }
    })
    assert.deepEqual(detached, { modelCount: 0, stageLabels: 0 })
    report.checks.exit = detached
  }
  assert.deepEqual(report.errors, [])
  report.passed = true
} catch (error) {
  report.failure = String(error)
  throw error
} finally {
  await writeFile(out + '/' + pass + '.json', JSON.stringify(report, null, 2))
  await browser.close()
}
