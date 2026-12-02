import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const base = process.env.BROWSER_APP_URL ?? 'http://127.0.0.1:5186'
const out = process.env.ACCEPTANCE_OUTPUT_DIR ?? 'docs/verification/2026-12-02-assembly-progress'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  args: ['--enable-webgl', '--use-gl=angle', '--use-angle=d3d11'],
})
const errors = []
const report = { passed: false, errors, cases: [] }
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(base, { waitUntil: 'domcontentloaded' })
  await page.locator('.agent-fab').click()
  await page.evaluate(async () => {
    const { resourceRegistry } = await import('/src/platform/resources/ResourceRegistry.ts')
    const { resourceManager } = await import('/src/platform/resources/ResourceManager.ts')
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { getTaskWorkflowController } = await import('/src/platform/tasks/TaskWorkflowBridge.ts')
    const ids = ['rock.three-bench', 'support.test-section-zz-ivb', 'support.test-section']
    const observed = new WeakMap()
    window.assemblyObservations = []
    window.assemblyStatuses = []
    window.assemblyReviewNodes = []
    new MutationObserver(() => {
      const progress = document.querySelector('.assembly-progress')
      const statusLine = progress?.querySelector('.assembly-phase')?.textContent.trim()
      if (statusLine && statusLine !== window.assemblyStatuses.at(-1)) window.assemblyStatuses.push(statusLine)
      const reviewNode = progress?.dataset.reviewNode
      if (reviewNode && reviewNode !== window.assemblyReviewNodes.at(-1)) window.assemblyReviewNodes.push(reviewNode)
      for (const row of document.querySelectorAll('.assembly-steps li[data-resource]')) {
        const state = row.dataset.state
        if (observed.get(row) === state) continue
        observed.set(row, state)
        const status = getTaskWorkflowController().getStatus()
        const item = {
          id: row.dataset.resource,
          state,
          reason: row.querySelector('p')?.textContent,
          active: status.lastCompletedStage?.assembledResourceIds ?? [],
          overviewHidden: ['.workface-panel', '.bottom-metrics-bar', '.floating-panel']
            .every(selector => getComputedStyle(document.querySelector(selector)).display === 'none'),
          models: ids.map(id => ({
            id,
            state: resourceManager.getState(id).status,
            visible: (resourceRegistry.get(id)?.getEnhanceTargets?.() ?? [])
              .filter(target => target.object?.ready && target.object?.show).length,
          })),
        }
        window.assemblyObservations.push(item)
        if (state === 'done') {
          const { scene, camera } = viewerService.require()
          let firstPosition
          const off = scene.postRender.addEventListener(() => {
            const overlay = document.querySelector('.tunnel-loading-overlay')
            item.rendered ||= !overlay || getComputedStyle(overlay).display === 'none'
            const { x, y, z } = camera.positionWC
            firstPosition ??= [x, y, z]
            if (Math.hypot(x - firstPosition[0], y - firstPosition[1], z - firstPosition[2]) > 0.1) {
              item.cameraMoved = true
              off()
            }
          })
          setTimeout(off, 450)
          scene.requestRender()
        }
      }
    }).observe(document.querySelector('.agent-messages'), {
      subtree: true, childList: true, attributes: true, characterData: true, attributeFilter: ['data-state', 'data-review-node'],
    })
  })

  const submit = async (request, replyIndex) => {
    const input = page.locator('.agent-input')
    const replies = page.locator('.agent-messages .msg-row.assistant .msg-block')
    await input.fill(request)
    await input.press('Enter')
    const progress = page.locator('.assembly-progress')
    await progress.waitFor({ state: 'visible', timeout: 120000 })
    assert.equal(await page.locator('.msg-bubble .assembly-progress, .msg-bubble.assembly-progress').count(), 0)
    if (replyIndex === 0) {
      await progress.getByText('正在思考', { exact: true }).waitFor({ state: 'visible', timeout: 120000 })
      await page.screenshot({ path: out + '/thinking.png' })
      const toggle = progress.getByRole('button', { name: '查看步骤' })
      await toggle.waitFor({ state: 'visible', timeout: 120000 })
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
      await toggle.click()
      const collapse = progress.getByRole('button', { name: '收起步骤' })
      assert.equal(await collapse.getAttribute('aria-expanded'), 'true')
      assert(await progress.locator('.assembly-expanded').isVisible())
      await collapse.click()
      assert.equal(await progress.locator('.assembly-expanded').isVisible(), false)
      await progress.locator('[data-resource="rock.three-bench"][data-state="done"]').waitFor({ state: 'attached', timeout: 120000 })
      await page.screenshot({ path: out + '/assembling.png' })
    }
    const reply = replies.nth(replyIndex)
    await reply.waitFor({ state: 'visible', timeout: 120000 })
    assert.equal(await replies.count(), replyIndex + 1, '每轮只保留一条智能体答复')
    assert.equal(await progress.count(), 0, '最终答复出现时应收起临时过程')
    assert.equal(await reply.locator('br').count(), 0, '最终答复应为一段话')
    return reply
  }

  const pair = await submit('在YK2+244做初支施工交底，装配三台阶和后方15米ZZ-IVb支护，检查开挖基准与初支的空间关系。', 0)
  assert.match(await pair.innerText(), /主场景装配完成/)
  const first = await page.evaluate(() => window.assemblyObservations)
  report.cases.push({ name: 'initial-support-pair', steps: first })
  const bench = first.find(item => item.id === 'rock.three-bench' && item.state === 'done')
  const support = first.find(item => item.id === 'support.test-section-zz-ivb' && item.state === 'done')
  assert(bench?.reason && support?.reason, '在线模型应返回两项资源各自用途')
  assert.deepEqual(bench.active, ['rock.three-bench'])
  assert(bench.models.find(model => model.id === bench.id).visible > 0)
  assert.equal(bench.models.find(model => model.id === support.id).visible, 0)
  assert.equal(bench.rendered, true, '三台阶单独入场时应实际绘制且没有全屏加载遮挡')
  assert.equal(bench.overviewHidden, true, '装配期间应隐藏其它里程的总览信息')
  assert.equal(bench.cameraMoved, true, '三台阶入场后镜头应在多个绘制帧之间移动')
  assert.deepEqual(support.active, ['rock.three-bench', 'support.test-section-zz-ivb'])
  assert(support.models.find(model => model.id === support.id).visible > 0)
  assert(first.indexOf(bench) < first.findIndex(item => item.id === support.id && item.state === 'running'))
  await page.screenshot({ path: out + '/support.png' })

  const single = await submit('在YK2+244单独查看三台阶开挖模型，观察上中下台阶关系。', 1)
  assert.match(await single.innerText(), /主场景装配完成/)
  const singleSteps = await page.evaluate(offset => window.assemblyObservations.slice(offset), first.length)
  assert.deepEqual([...new Set(singleSteps.map(step => step.id))], ['rock.three-bench'])
  report.cases.push({ name: 'excavation-only', steps: singleSteps })
  await page.screenshot({ path: out + '/excavation.png' })

  const review = await submit('掌子面揭示异常后，安排地质揭示后的开挖与支护变更复核，核对受影响的开挖循环、原初支与拟变更初支，列出班组交接要补的证据。', 2)
  assert.match(await review.innerText(), /复核拟变更版本/)
  const statuses = await page.evaluate(() => window.assemblyStatuses)
  assert(statuses.includes('正在思考'))
  assert(statuses.includes('正在执行'))
  const nodes = await page.evaluate(() => window.assemblyReviewNodes)
  assert.deepEqual(nodes, ['观察掌子面岩面', '揭示与影响范围', '看爆后断面和开挖图', '复核原支护版本', '复核拟变更版本'])
  report.cases.push({ name: 'geology-review', nodes, reply: await review.innerText() })

  const combined = await submit('在YK2+244做班前初支交底，装配三台阶与后方15米ZZ-IVb。班组需要看清中间一小段钢架的局部构造，同时知道它在整段钢架中的位置，并保留三台阶参照。请直接装配并调整到合适的观察效果，说明实际看到了什么。', 3)
  const visualReview = await page.evaluate(async () => {
    const { taskVisualReview } = await import('/src/platform/tasks/TaskVisualReview.ts')
    const { getTaskWorkflowController } = await import('/src/platform/tasks/TaskWorkflowBridge.ts')
    const result = taskVisualReview.value
    const workflow = getTaskWorkflowController().getStatus()
    return {
      phase: result?.phase, planTaskId: result?.plan.taskId, taskId: workflow.taskId,
      resources: result?.feedback?.after.resourceIds, supportLens: result?.plan.supportLens,
    }
  })
  report.cases.push({ name: 'assembly-and-visual-review', reply: await combined.innerText(), visualReview })
  assert.equal(visualReview.phase, 'applied')
  assert.equal(visualReview.planTaskId, visualReview.taskId)
  assert(visualReview.resources?.includes('support.test-section-zz-ivb'))
  assert.deepEqual(errors, [])
  report.passed = true
} finally {
  await writeFile(out + '/report.json', JSON.stringify(report, null, 2))
  await browser.close()
}
