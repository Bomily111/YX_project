import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const base = process.env.BROWSER_APP_URL ?? 'http://127.0.0.1:5212'
const out = process.env.ACCEPTANCE_OUTPUT_DIR ?? 'docs/verification/2026-12-02-mucking-review'
const co = JSON.parse(await readFile('public/data/ventilation/co_transport_results.json', 'utf8')).Right
const heat = JSON.parse(await readFile('public/data/ventilation/transient_thermal_monitors.json', 'utf8'))
const cooling = JSON.parse(await readFile('public/data/ventilation/yk4000-cooling-comparison.json', 'utf8'))
const pollutants = JSON.parse(await readFile('public/data/ventilation/yk4000-return-air-comparison.json', 'utf8'))
await mkdir(out, { recursive: true })
const report = { passed: false, errors: [], checks: {} }
const browser = await chromium.launch({
  executablePath: process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  args: ['--enable-webgl', '--use-gl=angle', '--use-angle=d3d11'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', error => report.errors.push(error.message))
  await page.goto(base, { waitUntil: 'domcontentloaded' })
  await page.locator('.agent-fab').click()
  await page.evaluate(() => {
    window.reviewObservationWindows = []
    let current
    new MutationObserver(() => {
      const cue = document.querySelector('[data-observing-scene]')
      const label = cue?.dataset.observingScene
      const stage = document.querySelector('[data-testid="construction-review"]')?.dataset.stage
      const mode = document.querySelector('[data-testid="blast-air-review"] button[aria-pressed="true"]')?.dataset.testid
      const now = performance.now()
      if (current && current.label !== label) {
        current.ms = Math.round(now - current.start)
        window.reviewObservationWindows.push(current)
        current = undefined
      }
      if (!current && label) current = { label, stage, mode, start: now }
      if (current && stage !== current.stage) current.changedStage = true
    }).observe(document.body, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['data-observing-scene', 'data-stage', 'aria-pressed'] })
  })
  const send = async (message, stage) => {
    await page.locator('.agent-input').fill(message)
    await page.locator('.agent-input').press('Enter')
    await page.locator(`[data-testid="construction-review"][data-stage="${stage}"]`).waitFor({ timeout: 90000 })
  }
  const call = (name, input) => page.evaluate(async ({ name, input }) => {
    const { executeTool } = await import('/src/ai-agent/ToolRegistry.ts')
    return JSON.parse(await executeTool(name, input))
  }, { name, input })
  const scenes = () => page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const viewer = viewerService.require()
    const points = []
    for (let i = 0; i < viewer.scene.primitives.length; i++) {
      const p = viewer.scene.primitives.get(i)
      if (p instanceof window.Cesium.PointPrimitiveCollection) points.push({ count: p.length, show: p.show })
    }
    const cooling = viewer.entities.values.filter(e => e.label?.text?.getValue(viewer.clock.currentTime) === '制冷站 · 布置示意').length
    return { points, cooling }
  })
  await send('在 YK4+000 做爆后排烟与出渣交接。查看爆后断面、气体与粉尘、温度、制冷对照和出渣安排。', 'handoff')
  const eventSelect = page.getByRole('combobox', { name: '出渣演练事件' })
  await eventSelect.waitFor()
  await page.locator('.agent-messages').getByText(/31\.91 °C.*24\.21 °C.*现场出渣待确认/).last().waitFor()
  const initialHandoff = await call('review_mucking_dispatch', {})
  const observationWindows = await page.evaluate(() => window.reviewObservationWindows)
  assert.deepEqual(observationWindows.map(({ label, stage, mode }) => [label, stage, mode]), [
    ['爆后断面', 'blast', undefined],
    ['排烟与监测', 'ventilation', 'air-co-mode'],
    ['CO 风量对照', 'ventilation', 'air-return-mode'],
    ['NO₂ 风量对照', 'ventilation', 'air-return-mode'],
    ['呼吸性粉尘风量对照', 'ventilation', 'air-return-mode'],
    ['温度与制冷站', 'ventilation', 'air-thermal-mode'],
    ['通风与制冷对照', 'ventilation', 'air-cooling-mode'],
  ])
  assert(observationWindows.every(window => !window.changedStage && window.ms >= 2700))
  report.checks.observationWindows = observationWindows
  assert.equal(initialHandoff.air.temperature.seconds, 600)
  assert.equal(initialHandoff.air.cooling.seconds, 240)
  assert.equal(initialHandoff.air.cooling.cooledC, cooling.frames.at(-1).cooledC.at(-1))
  const pollutionAt = initialHandoff.air.pollutants
  const site = pollutants.sites.indexOf(pollutionAt.co.chainage)
  const time = pollutants.seconds.indexOf(420)
  assert.equal(pollutionAt.co.at.baseline, pollutants.samples.co.baseline[time][site])
  assert.equal(pollutionAt.co.at.increased, pollutants.samples.co.increased[time][site])
  assert.deepEqual(pollutionAt.co.reference.cases.map(entry => [entry.allSitesWithin, entry.firstSustainedSampleSeconds]),
    [[false, 620], [true, 360]])
  assert.equal(pollutionAt.no2.reference.status, 'requires-both-nitrogen-oxides')
  assert.equal(pollutionAt.dust.reference.status, 'requires-dust-classification')
  assert.equal(initialHandoff.air.co.seconds, 1800)
  assert.equal(initialHandoff.air.co.outletPpm, co.history.洞口[1800])
  assert.match(initialHandoff.summary, /同期洞口为 1\.19 ppm/)
  await send('查看排烟与监测', 'ventilation')
  await page.getByTestId('air-snapshot-time').selectOption('1800')
  const at30 = await call('review_blast_air', { mode: 'inspect' })
  assert.equal(at30.state.seconds, 1800)
  assert.equal(at30.state.peak.ppm, Math.max(...co.snapshots[30].c_ppm))
  assert.equal(at30.state.peak.distanceM, 1520)
  assert.equal(at30.state.readings.find(entry => entry.name === '1000m').ppm, co.history['1000m'][1800])
  const localCount = co.snapshots[30].x.filter(distance => distance <= 100).length
  assert(at30.state.displayPeak.chainage >= 3900)
  const coDrawn = await scenes()
  assert(coDrawn.points.some(entry => entry.count === localCount && entry.show))
  await page.getByTestId('air-locate-co').click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: out + '/co-30min.png' })
  const plot = await page.locator('[data-ventilation-owner="ventilation.co-analysis"] [data-ventilation-chart-canvas]').boundingBox()
  assert(plot && plot.width > 200 && plot.height > 100)
  await page.mouse.click(plot.x + 64 + (plot.width - 104) * .75, plot.y + 77)
  await page.waitForFunction(() => document.querySelector('[data-testid="air-snapshot-time"]')?.value !== '1800', undefined, { timeout: 8000 })
  const fromChart = await call('review_blast_air', { mode: 'inspect' })
  assert(fromChart.state.seconds >= 2400 && fromChart.state.seconds <= 3300)
  assert.equal(fromChart.state.readings.find(entry => entry.name === '洞口').ppm, co.history.洞口[fromChart.state.seconds])
  report.checks.co = { at30, drawn: coDrawn, fromChart }

  await page.getByTestId('air-thermal-mode').click()
  await page.getByTestId('air-thermal-reading').waitFor()
  const at600 = await call('review_blast_air', { mode: 'temperature', seconds: 600, locate: true })
  assert.equal(at600.state.outletC, heat.T_outlet_right_K[heat.times_s.indexOf(600)] - 273.15)
  assert.equal(at600.state.stationChainage, 3978)
  assert.equal(at600.state.parts.length, 4)
  const warmDrawn = await scenes()
  assert.equal(warmDrawn.cooling, 1)
  assert(warmDrawn.points.some(entry => entry.count > 3000 && entry.show))
  const thermalChart = page.locator('[data-ventilation-owner="ventilation.blast-thermal-review"]')
  await thermalChart.waitFor()
  assert.equal(await page.locator('[data-ventilation-owner="ventilation.co-analysis"]').isVisible(), false)
  await page.waitForTimeout(300)
  await page.screenshot({ path: out + '/temperature-and-cooling.png' })
  report.checks.thermal = { at600, drawn: warmDrawn }
  await page.getByTestId('air-cooling-mode').click()
  const compared = await call('review_blast_air', { mode: 'cooling', seconds: 240, chainage: 3999, locate: true })
  assert.equal(compared.state.ventilationC, cooling.frames.at(-1).ventilationC.at(-1))
  assert.equal(compared.state.cooledC, cooling.frames.at(-1).cooledC.at(-1))
  assert((await scenes()).points.some(point => point.show && point.count === cooling.sampleSites.length * 2))
  await page.waitForTimeout(250)
  await page.screenshot({ path: out + '/cooling-comparison.png' })
  const target = page.getByRole('combobox', { name: '制冷对照采样站' })
  await page.getByTestId('air-snapshot-time').selectOption('20')
  const beforeCoil = await call('review_blast_air', { mode: 'inspect' })
  assert.equal(beforeCoil.state.deltaC, 0)
  const coolingPlot = await page.locator('[data-ventilation-owner="ventilation.cooling-comparison"] [data-ventilation-chart-canvas]').boundingBox()
  assert(coolingPlot && coolingPlot.width > 200)
  await page.mouse.click(coolingPlot.x + 64 + (coolingPlot.width - 104) * .55, coolingPlot.y + 75)
  const clicked = await call('review_blast_air', { mode: 'inspect' })
  assert(clicked.state.chainage >= 3943 && clicked.state.chainage <= 3965)
  assert.equal(await target.inputValue(), String(clicked.state.chainage))
  report.checks.cooling = { compared, beforeCoil, clicked }
  await page.getByTestId('air-return-mode').click()
  await page.getByTestId('return-air-reading').waitFor()
  const dilution = await call('review_blast_air', { mode: 'return-air', pollutant: 'co', seconds: 420, caseId: 'baseline', locate: true })
  assert((await scenes()).points.some(point => point.show && point.count === pollutants.sites.length))
  assert.equal(dilution.state.peak.value, Math.max(...pollutants.samples.co.baseline[time]))
  assert.equal(await page.locator('[data-ventilation-owner="ventilation.cooling-comparison"]').count(), 0)
  await page.waitForTimeout(250)
  await page.screenshot({ path: out + '/return-air-comparison.png' })
  await page.getByRole('combobox', { name: '回风污染物' }).selectOption('dust')
  await page.waitForFunction(() => document.querySelector('[data-testid="return-air-reading"]')?.textContent.includes('呼吸性粉尘'))
  const dust = await call('review_blast_air', { mode: 'inspect' })
  assert.equal(dust.state.at.baseline, pollutants.samples.dust.baseline[time][site])
  assert.equal(dust.state.reference.status, 'requires-dust-classification')
  report.checks.returnAir = { dilution, dust }
  await page.getByTestId('air-co-mode').click()
  const resumed = await call('review_blast_air', { mode: 'inspect' })
  assert.equal(resumed.state.seconds, fromChart.state.seconds)
  assert.equal((await scenes()).cooling, 0)
  await send('查看出渣交接', 'handoff')
  assert.equal(await page.getByTestId('blast-air-review').count(), 0)
  const exited = await scenes()
  assert(!exited.points.some(entry => entry.count === localCount))
  assert.equal(exited.cooling, 0)
  await eventSelect.waitFor()
  const dispatch = await call('review_mucking_dispatch', { event: 'handoff', locate: true })
  assert.equal(dispatch.cycleCode, 'DEMO-YK4000-01')
  assert.equal(dispatch.at.minute, 25)
  assert.equal(dispatch.fieldDispatch, 'unconfirmed')
  assert.equal(dispatch.air.co.seconds, resumed.state.seconds)
  assert.equal(dispatch.air.temperature.outletC, at600.state.outletC)
  const vehicles = () => page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const viewer = viewerService.require()
    const objects = viewer.entities.values
    return { groups: objects.filter(e => e.isShowing && ['车辆装运预演','车辆待命示意'].includes(e.name)).map(e => e.name),
      vehicles: objects.filter(e => e.isShowing && ['自卸车示意','装载机示意'].includes(e.name)).map(e => e.name).sort(),
      routes: objects.filter(e => e.name === '出渣计划路线').length }
  })
  assert.deepEqual((await vehicles()).groups, ['车辆装运预演'])
  assert.equal((await vehicles()).vehicles.length, 2)
  await page.getByRole('button', { name: '定位两车' }).click()
  await page.waitForTimeout(350)
  await page.screenshot({ path: out + '/mucking-plan.png' })
  const cameraPosition = () => page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { x, y, z } = viewerService.require().camera.positionWC
    return [x, y, z]
  })
  const loadingCamera = await cameraPosition()
  await eventSelect.selectOption('sampling')
  assert.notDeepEqual(await cameraPosition(), loadingCamera)
  const standby = await call('review_mucking_dispatch', {})
  assert.equal(standby.at.minute, 18)
  assert.equal(standby.at.fan, '演练持续通风')
  assert(standby.at.stations.truck < dispatch.at.stations.truck)
  assert.deepEqual((await vehicles()).groups, ['车辆待命示意'])
  await page.waitForTimeout(250)
  await page.screenshot({ path: out + '/mucking-standby.png' })
  await eventSelect.selectOption('fan-start')
  assert.match(await page.getByTestId('mucking-phase').innerText(), /演练持续通风/)
  await eventSelect.selectOption('blast')
  assert.match(await page.getByTestId('mucking-phase').innerText(), /等待启风记录/)
  await send('查看排烟与监测', 'ventilation')
  assert.deepEqual(await vehicles(), { groups: [], vehicles: [], routes: 0 })
  await page.route('**/handoff-cycles/demo?*', route => route.fulfill({ json: null }))
  await send('查看出渣交接', 'handoff')
  const absent = await call('review_mucking_dispatch', {})
  assert.equal(absent.at, undefined)
  assert.equal(absent.fieldDispatch, 'unconfirmed')
  assert.deepEqual(await vehicles(), { groups: [], vehicles: [], routes: 0 })
  report.checks.mucking = { initialHandoff, dispatch, standby, absent }
  assert.deepEqual(report.errors, [])
  report.checks.release = exited
  report.passed = true
} catch (error) {
  report.failure = String(error)
  throw error
} finally {
  await writeFile(out + '/report.json', JSON.stringify(report, null, 2))
  await browser.close()
}
