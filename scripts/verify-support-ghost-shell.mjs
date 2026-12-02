import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const base = process.env.BROWSER_APP_URL ?? 'http://127.0.0.1:5186'
const out = process.env.ACCEPTANCE_OUTPUT_DIR ?? 'docs/verification/2026-12-02-support-ghost-shell'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  args: ['--enable-webgl', '--use-gl=angle', '--use-angle=d3d11'],
})
const report = { passed: false, cases: [], errors: [] }
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', error => report.errors.push(error.message))
  await page.goto(base, { waitUntil: 'domcontentloaded' })
  await page.locator('.agent-fab').click()
  const sample = async (command, input = {}, resourceId = 'support.test-section-zz-ivb') =>
    page.evaluate(async ({ command, input, resourceId }) => {
      const { executeTool } = await import('/src/ai-agent/ToolRegistry.ts')
      const { getTestSectionSupportModels } = await import('/src/modules/support/test-section-resource.ts')
      const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
      const call = async (name, params) => {
        const raw = await executeTool(name, params)
        if (!raw.startsWith('{')) throw Error(raw)
        const value = JSON.parse(raw)
        if (!value.ok) throw Error(raw)
        return value
      }
      if (command) await call(command, input)
      const { scene } = await call('inspect_task_scene', {})
      const { camera, scene: cesium } = viewerService.require()
      const vector = ({ x, y, z }) => [x, y, z]
      return {
        id: scene.taskId,
        ids: scene.resourceIds,
        support: scene.resources.find(resource => resource.id === resourceId),
        camera: [vector(camera.positionWC), vector(camera.directionWC), vector(camera.upWC)],
        primitives: cesium.primitives.length,
        matrices: getTestSectionSupportModels([resourceId]).map(model => Array.from(model.modelMatrix)),
      }
    }, { command, input, resourceId })
  const ghostStates = snapshot => snapshot.support.observation.displayStyles.map(style => style.ghostShell)
  for (const { type, length, resourceId } of [
    { type: 'ZZ-IVb', length: 15, resourceId: 'support.test-section-zz-ivb' },
    { type: 'ZZ-Va', length: 5, resourceId: 'support.test-section' },
  ]) {
    const request = `在YK2+244装配三台阶和后方${length}米${type}支护`
    await sample('assemble_scene_at_mileage', {
      targetMileage: 'YK2+244', description: request, userRequest: request, resourceIds: ['rock.three-bench', resourceId],
    }, resourceId)
    const before = await sample('set_task_view', { view: 'overview' }, resourceId)
    await page.screenshot({ path: `${out}/${type}-before.png` })
    await sample('plan_task_visual_review', {
      objective: 'spatial-relation', focusResourceIds: [resourceId], focusComponent: 'steel_arch', supportGhostShell: true,
      questions: ['整段钢架与混凝土外边界的位置如何？'], userRequest: '观察整段钢架并同时保留混凝土外边界',
    }, resourceId)
    const after = await sample('apply_task_visual_review', { taskId: before.id }, resourceId)
    await page.screenshot({ path: `${out}/${type}-ghost.png` })
    const restored = await sample('restore_task_visual_review', { taskId: before.id }, resourceId)
    report.cases.push({ type, length, before, after, restored })
    assert(ghostStates(before).every(state => state === null))
    assert(ghostStates(after).every(state => state?.mode === 'ghost-shell' && state.groups.includes('primarySupportConcreteGroup')))
    assert(after.support.componentDisplay.some(item => item.component === 'steel_arch' && item.visibleNodes > 0))
    assert(after.support.componentDisplay.some(item => item.component === 'primary_concrete' && item.visibleNodes === 0))
    assert.deepEqual(after.ids, before.ids)
    assert.deepEqual(after.matrices, before.matrices)
    assert(after.camera.flat().every((value, index) => Math.abs(value - before.camera.flat()[index]) < 0.01))
    assert(ghostStates(restored).every(state => state === null))
    assert.deepEqual(restored.support.componentDisplay, before.support.componentDisplay)
    assert.equal(restored.primitives, before.primitives)
    assert(restored.camera.flat().every((value, index) => Math.abs(value - before.camera.flat()[index]) < 0.01))
  }
  const text = '在YK2+244做班前初支交底，装配三台阶和后方15米ZZ-IVb。我要同时看清整段钢架和混凝土外边界之间的位置，钢架要留在原位，外壳边界也要留在画面里，三台阶作为参照。请直接装配并调整到合适的观察效果，再说明实际画面。'
  await page.locator('.agent-input').fill(text)
  await page.locator('.agent-input').press('Enter')
  await page.locator('.agent-messages .msg-row.assistant .feedback-row').waitFor({ state: 'visible', timeout: 120000 })
  report.online = await sample()
  report.reply = await page.locator('.agent-messages .msg-row.assistant').innerText()
  assert(ghostStates(report.online).some(state => state?.mode === 'ghost-shell'))
  await page.screenshot({ path: out + '/online.png' })
  assert.deepEqual(report.errors, [])
  report.passed = true
} finally {
  await writeFile(out + '/report.json', JSON.stringify(report, null, 2))
  await browser.close()
}
