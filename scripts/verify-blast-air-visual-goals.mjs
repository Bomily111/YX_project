import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const url = process.env.BROWSER_APP_URL ?? 'http://127.0.0.1:5173'
const output = process.env.ACCEPTANCE_OUTPUT_DIR ?? 'docs/verification/2026-12-18-blast-air-goal-mapping'
await mkdir(output, { recursive: true })
const report = { passed: false, pageErrors: [], modelRequests: 0 }
const browser = await chromium.launch({
  executablePath: process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  args: ['--enable-webgl', '--use-gl=angle', '--use-angle=d3d11'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.addInitScript(() => performance.setResourceTimingBufferSize(4096))
  page.on('pageerror', error => report.pageErrors.push(error.message))
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/ai-agent/chat')) report.modelRequests++ })
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelector('[data-loaded-tunnel-segments]')
    ?.getAttribute('data-loaded-tunnel-segments')?.split(',').filter(Boolean).length === 17, undefined, { timeout: 180000 })
  await page.locator('.agent-fab').click()
  const messages = page.locator('.agent-messages .msg-row.assistant .msg-bubble')
  const input = page.locator('.agent-input')
  const panel = page.getByTestId('construction-review')
  const charts = page.locator('[data-ventilation-enhancement="chart"]')
  const goalLabel = page.getByTestId('air-visual-goal')
  const read = (args) => page.evaluate(async args => {
    const { executeTool } = await import('/src/ai-agent/ToolRegistry.ts')
    const result = await executeTool('review_blast_air', args)
    return result.startsWith('{') ? JSON.parse(result) : { ok: false, error: result }
  }, args)
  const chat = async message => {
    const count = await messages.count()
    await input.fill(message)
    await input.press('Enter')
    await messages.nth(count).waitFor({ timeout: 120000 })
    await page.waitForFunction(index => !!document.querySelectorAll('.agent-messages .msg-row.assistant .msg-bubble')[index]?.textContent?.trim(), count)
    return messages.nth(count).innerText()
  }
  const goal = (visualGoal, params = {}) => read({ mode: 'inspect', visualGoal, ...params })
  const profileOwner = kind => `ventilation.${kind}-spatial-review`
  const plot = owner => page.locator(`[data-ventilation-owner="${owner}"]`)
  const snapshot = () => page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { getFocusedTunnelSegment, getTunnelGlbSegment } = await import('/src/utils/Common/DrawLine.ts')
    const viewer = viewerService.require(), shell = getTunnelGlbSegment(getFocusedTunnelSegment())
    const camera = viewer.camera
    const vec = v => [v.x, v.y, v.z]
    return { pose: [...vec(camera.positionWC), ...vec(camera.directionWC), ...vec(camera.upWC)],
      section: shell.clippingPolygons?.get(0)?.positions.map(vec), alpha: shell.color.alpha,
      markers: viewer.entities.values.filter(entity => ['风温判读采样段', '制冷对照目标站', '出渣演练路线边界', '出渣与 CO 重叠边界', '路线间距标注'].includes(entity.name)).map(entity => entity.name) }
  })
  const stats = (kind) => page.evaluate(async kind => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { primitives } = viewerService.require().scene
    const C = window.Cesium
    const children = Array.from({ length: primitives.length }, (_, i) => primitives.get(i))
    const layer = kind === 'wind' ? children.find(item => item instanceof C.PrimitiveCollection && item.length && item.get(0) instanceof C.PointPrimitiveCollection &&
      item.get(0).length && item.get(0).get(0).id?.kind === 'blast-steady-wind-sample')?.get(0)
      : children.find(item => item instanceof C.PointPrimitiveCollection && item.length && item.get(0).id?.kind === 'thermal')
    if (!layer) return undefined
    const all = Array.from({ length: layer.length }, (_, i) => layer.get(i))
    const selected = all.filter(p => p.show && p.outlineWidth === 1 && p.pixelSize === 6)
    return { total: all.length, visible: all.filter(p => p.show).length, selected: selected.length,
      alpha: selected[0]?.color.alpha, sourceIndices: selected.map(p => kind === 'wind' ? p.id.sourceIndex : p.id.index) }
  }, kind)
  const selectChartBand = async (kind, band) => {
    const owner = profileOwner(kind)
    const coords = await page.evaluate(async ({ owner, x, y }) => {
      const moduleUrl = performance.getEntriesByType('resource').map(resource => resource.name).find(name => new URL(name).pathname.endsWith('/echarts.js'))
      const { getInstanceByDom } = await import(moduleUrl)
      const surface = document.querySelector(`[data-ventilation-owner="${owner}"] [data-ventilation-chart-canvas]`)
      const rect = surface.getBoundingClientRect()
      const pixel = getInstanceByDom(surface).convertToPixel({ seriesIndex: 0 }, [x, y])
      return { x: rect.left + pixel[0], y: rect.top + pixel[1] }
    }, { owner, x: band.center, y: band.mean })
    await page.mouse.click(coords.x, coords.y)
    await page.waitForFunction(({ owner, center }) => document.querySelector(`[data-ventilation-owner="${owner}"]`)?.dataset.airReading?.includes(`YK ${(center - 5).toFixed(0)}–`), { owner, center: band.center })
    await page.mouse.move(coords.x - 30, coords.y - 80)
    const result = await read({ mode: 'inspect' })
    assert.equal(result.profileBand.band.center, band.center)
    assert.equal((await stats(kind)).selected, band.count)
    return result.profileBand
  }
  const selectSceneBand = async (kind, bands, previous) => {
    const hit = await page.evaluate(async ({ kind, previous }) => {
      const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
      const { executeTool } = await import('/src/ai-agent/ToolRegistry.ts')
      const { captureVentilationFrame } = await import('/src/views/ventilation-module/spatialFrame.ts')
      const C = window.Cesium, viewer = viewerService.require(), scene = viewer.scene
      const bounds = viewer.canvas.getBoundingClientRect()
      const air = JSON.parse(await executeTool('review_blast_air', { mode: 'inspect' }))
      if (air.profileBand?.band.center !== previous.center) return
      const roots = Array.from({ length: scene.primitives.length }, (_, i) => scene.primitives.get(i))
      const points = kind === 'wind' ? roots.find(layer => layer instanceof C.PrimitiveCollection && layer.length && layer.get(0) instanceof C.PointPrimitiveCollection &&
        layer.get(0).length && layer.get(0).get(0).id?.kind === 'blast-steady-wind-sample')?.get(0)
        : roots.find(layer => layer instanceof C.PointPrimitiveCollection && layer.length && layer.get(0).id?.kind === 'thermal')
      const transform = captureVentilationFrame(true)
      for (let i = 0; i < points.length; i++) {
        const point = points.get(i)
        const station = kind === 'wind' ? transform.displayChainage(point.id.sourceChainage) : transform.displayChainage(transform.toLocal(point.position).z)
        if (!point.show || point.outlineWidth || station >= previous.start && station <= previous.end) continue
        const screen = C.SceneTransforms.worldToWindowCoordinates(scene, point.position)
        if (!screen || document.elementFromPoint(screen.x + bounds.left, screen.y + bounds.top) !== viewer.canvas) continue
        const id = scene.drillPick(screen, 8).find(pick => pick.id?.kind === point.id.kind)?.id
        if (id !== point.id) continue
        return { station, x: screen.x + bounds.left, y: screen.y + bounds.top }
      }
    }, { kind, previous })
    assert(hit, 'expected a visible source point outside the previously selected band')
    await page.mouse.click(hit.x, hit.y)
    const band = bands.find(band => hit.station >= band.start && hit.station < band.end) ?? bands.at(-1)
    await page.waitForFunction(async center => {
      const { executeTool } = await import('/src/ai-agent/ToolRegistry.ts')
      return JSON.parse(await executeTool('review_blast_air', { mode: 'inspect' })).profileBand?.band.center === center
    }, band.center)
    assert.equal((await stats(kind)).selected, band.count)
    return band.center
  }

  await page.getByTestId('review-preset-blast-handoff').click()
  await page.waitForFunction(() => document.querySelector('[data-testid="construction-review"]')?.dataset.stage === 'handoff' &&
    Array.from(document.querySelectorAll('[data-ventilation-enhancement="chart"]')).length === 4, undefined, { timeout: 150000 })
  await messages.first().waitFor({ timeout: 90000 })
  assert.match(await messages.first().innerText(), /装渣扬尘/)
  assert.match(await chat('恢复通风判读前画面'), /已恢复/)
  assert.equal(await panel.getAttribute('data-stage'), 'handoff')
  const ordinary = await snapshot()
  const ordinaryReading = await read({ mode: 'inspect' })

  report.windChat = await chat('判读风流覆盖')
  assert.match(report.windChat, /最低.*均值分组/)
  const wind = await goal('wind-coverage')
  assert(wind.ok, JSON.stringify(wind))
  assert.equal(wind.visual.strategy, 'lowest-sample-mean-band')
  assert(wind.visual.after.every(anchor => anchor.inView), JSON.stringify(wind.visual.after))
  assert.equal(wind.visual.profile.selected.mean, Math.min(...wind.visual.profile.bands.map(band => band.mean)))
  assert(await plot(profileOwner('wind')).isVisible())
  assert.equal(await charts.filter({ visible: true }).count(), 2)
  const windStats = await stats('wind')
  assert.equal(windStats.selected, wind.visual.profile.selected.count)
  assert.equal(windStats.total, wind.visual.profile.count)
  await page.screenshot({ path: output + '/wind-coverage.png' })
  const otherWindBand = wind.visual.profile.bands.find(band => band.center !== wind.visual.profile.selected.center && band.end - band.start === 10)
  report.windSelection = await selectChartBand('wind', otherWindBand)
  report.windSceneSelection = await selectSceneBand('wind', wind.visual.profile.bands, otherWindBand)
  await page.screenshot({ path: output + '/wind-selection.png' })
  report.wind = { ...wind.visual, samples: windStats.total, selected: windStats.selected }

  report.thermalChat = await chat('判读热场分布')
  assert.match(report.thermalChat, /最高.*均值分组/)
  assert.equal(await plot(profileOwner('wind')).count(), 0)
  const heat = await goal('thermal-distribution')
  assert(heat.ok, JSON.stringify(heat))
  assert.equal(heat.visual.strategy, 'highest-sample-mean-band')
  assert.equal(heat.visual.profile.selected.mean, Math.max(...heat.visual.profile.bands.map(band => band.mean)))
  assert(await plot(profileOwner('thermal')).isVisible())
  assert.equal((await stats('thermal')).selected, heat.visual.profile.selected.count)
  assert.equal((await stats('thermal')).visible, heat.visual.profile.count)
  assert.equal((await stats('wind')).selected, 0)
  await page.screenshot({ path: output + '/thermal-distribution.png' })
  const otherThermalBand = heat.visual.profile.bands.find(band => band.center !== heat.visual.profile.selected.center && band.end - band.start === 10)
  report.heatSelection = await selectChartBand('thermal', otherThermalBand)
  const changedHeat = await goal('thermal-distribution', { seconds: 200 })
  assert(changedHeat.ok, JSON.stringify(changedHeat))
  assert.equal(changedHeat.visual.profile.seconds, 200)
  assert.equal((await stats('thermal')).selected, changedHeat.visual.profile.selected.count)
  const invalid = await goal('thermal-distribution', { seconds: 250 })
  assert.equal(invalid.ok, false)
  assert.equal((await read({ mode: 'inspect' })).profileBand.seconds, 200)
  report.thermal = { initial: heat.visual, changed: changedHeat.visual }

  report.coolingChat = await chat('核对制冷效果')
  assert.match(report.coolingChat, /制冷对照.*差值/)
  assert.equal(await plot(profileOwner('thermal')).count(), 0)
  const cooling = await goal('cooling-effect')
  assert(cooling.ok, JSON.stringify(cooling))
  assert.equal(cooling.visual.strategy, 'paired-cooling')
  assert.equal(cooling.visual.reading.chainage, cooling.visual.strongest)
  assert.equal(cooling.visual.reading.deltaC, cooling.visual.maxDeltaC)
  assert(cooling.visual.after.every(anchor => anchor.inView))
  await page.screenshot({ path: output + '/cooling-effect.png' })
  const noCooling = await goal('cooling-effect', { seconds: 0 })
  assert(noCooling.ok, JSON.stringify(noCooling))
  assert.equal(noCooling.visual.strategy, 'no-cooling-difference')
  assert.equal(noCooling.visual.maxDeltaC, 0)
  report.cooling = { initial: cooling.visual, zero: noCooling.visual }

  report.dispatchChat = await chat('核对出渣路线与CO影响区')
  assert.match(report.dispatchChat, /车辆演练路线.*现场出渣待确认/)
  const dispatch = await goal('dispatch-route', { seconds: 0, caseId: 'baseline' })
  assert(dispatch.ok, JSON.stringify(dispatch))
  assert.equal(dispatch.visual.route.seconds, 0)
  assert.equal(dispatch.visual.route.flow, 40)
  assert.equal(dispatch.visual.strategy, 'route-overlap')
  assert(dispatch.visual.route.overlap.length > 0)
  assert((await snapshot()).markers.includes('出渣与 CO 重叠边界'))
  assert.match(await plot('ventilation.return-air-comparison').innerText(), /青色虚框.*出渣演练路线/)
  await page.screenshot({ path: output + '/dispatch-overlap.png' })
  const gap = await goal('dispatch-route', { seconds: 420, caseId: 'baseline' })
  assert(gap.ok, JSON.stringify(gap))
  assert.equal(gap.visual.strategy, 'route-nearest-zone')
  assert(gap.visual.route.nearestM > 0)
  assert((await snapshot()).markers.includes('路线间距标注'))
  await page.screenshot({ path: output + '/dispatch-gap.png' })
  const cleared = await read({ mode: 'return-air', seconds: 420, caseId: 'increased', pollutant: 'co' })
  assert(cleared.ok, JSON.stringify(cleared))
  assert.equal(cleared.visualGoal, 'dispatch-route')
  const noZone = await goal('dispatch-route')
  assert.equal(noZone.visual.strategy, 'route-no-zone')
  assert.equal(noZone.visual.route.overlap.length, 0)
  assert.equal(noZone.visual.route.nearestM, undefined)
  report.dispatch = { overlap: dispatch.visual, gap: gap.visual, noZone: noZone.visual }
  await page.screenshot({ path: output + '/dispatch-no-zone.png' })

  assert.match(await chat('恢复通风判读前画面'), /已恢复/)
  await goalLabel.waitFor({ state: 'detached' })
  assert.equal(await charts.count(), 4)
  assert.equal(await charts.filter({ visible: true }).count(), 2)
  const restored = await snapshot()
  assert.equal(restored.markers.length, 0)
  assert.deepEqual(restored.section, ordinary.section)
  assert.equal(restored.alpha, ordinary.alpha)
  assert(restored.pose.every((value, i) => Math.abs(value - ordinary.pose[i]) < 1e-7), 'should restore the original view after switching goal and data')
  const restoredReading = await read({ mode: 'inspect' })
  assert.equal(restoredReading.state.caseId, 'increased')
  assert.equal(restoredReading.state.seconds, 420)
  assert.equal(restoredReading.state.chartView, ordinaryReading.state.chartView)
  assert.doesNotMatch(await plot('ventilation.return-air-comparison').innerText(), /青色虚框/)
  report.restore = { sameCamera: true, sameSection: true, temporaryMarkers: restored.markers.length, explicitDataKept: true }
  if (process.env.VERIFY_OPEN_INTENT === '1') {
    const before = report.modelRequests
    const question = '现场还要观察气流有没有覆盖薄弱的地段，请根据目前场景中的实际风速数据，把最需要关注的区域和气流方向在画面上表达出来。'
    const answer = await chat(question)
    await input.fill('idle')
    await page.locator('.send-btn').waitFor({ state: 'visible' })
    await page.waitForFunction(() => !document.querySelector('.send-btn')?.disabled, undefined, { timeout: 120000 })
    await input.fill('')
    const actual = await read({ mode: 'inspect' })
    report.online = { question, answer: await messages.last().innerText(), requests: report.modelRequests - before, goal: actual.visualGoal, band: actual.profileBand }
    assert(report.online.requests > 0, answer)
    assert.equal(actual.visualGoal, 'wind-coverage', report.online.answer)
    assert(actual.profileBand)
  }
  assert.deepEqual(report.pageErrors, [])
  report.passed = true
} catch (error) {
  report.error = String(error.stack ?? error)
  throw error
} finally {
  await writeFile(output + '/report.json', JSON.stringify(report, null, 2))
  await browser.close()
}
