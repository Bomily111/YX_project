import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const base = new URL(process.env.BROWSER_APP_URL ?? 'http://127.0.0.1:5212')
base.searchParams.set('taskControls', 'manual')
const out = process.env.ACCEPTANCE_OUTPUT_DIR ?? 'docs/verification/2026-12-02-mucking-review'
const automaticOrbit = process.env.ACCEPTANCE_AUTOMATIC_ORBIT === '1'
const shortcut = process.env.ACCEPTANCE_REVIEW_SHORTCUT === '1'
const viewport = { width: Number(process.env.ACCEPTANCE_VIEWPORT_WIDTH ?? 1440), height: Number(process.env.ACCEPTANCE_VIEWPORT_HEIGHT ?? 900) }
const co = JSON.parse(await readFile('public/data/ventilation/co_transport_results.json', 'utf8')).Right
const heat = JSON.parse(await readFile('public/data/ventilation/transient_thermal_monitors.json', 'utf8'))
const cooling = JSON.parse(await readFile('public/data/ventilation/yk4000-cooling-comparison.json', 'utf8'))
const pollutants = JSON.parse(await readFile('public/data/ventilation/yk4000-return-air-comparison.json', 'utf8'))
await mkdir(out, { recursive: true })
const report = { passed: false, viewport, errors: [], checks: {} }
const browser = await chromium.launch({
  executablePath: process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  args: ['--enable-webgl', '--use-gl=angle', '--use-angle=d3d11'],
})
try {
  const page = await browser.newPage({ viewport })
  page.on('pageerror', error => report.errors.push(error.message))
  await page.goto(base.toString(), { waitUntil: 'domcontentloaded' })
  await page.locator('.agent-fab').click()
  await page.evaluate(() => {
    window.reviewObservationWindows = []
    let current
    new MutationObserver(() => {
      const cue = document.querySelector('[data-observing-scene]')
      const label = cue?.dataset.observingScene
      const stage = document.querySelector('[data-testid="construction-review"]')?.dataset.stage
      const mode = document.querySelector('[data-testid="blast-air-review"] button[aria-pressed="true"]')?.dataset.testid
      const phase = document.querySelector('[data-testid="mucking-phase"]')?.textContent
      const now = performance.now()
      if (current && current.label !== label) {
        current.ms = Math.round(now - current.start)
        window.reviewObservationWindows.push(current)
        current = undefined
      }
      if (!current && label) current = { label, stage, mode, phase, start: now }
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
    const output = await executeTool(name, input)
    return output.startsWith('{') ? JSON.parse(output) : { error: output }
  }, { name, input })
  const scenes = () => page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const viewer = viewerService.require()
    const C = window.Cesium
    const points = []
    for (let i = 0; i < viewer.scene.primitives.length; i++) {
      const p = viewer.scene.primitives.get(i)
      if (p instanceof C.PointPrimitiveCollection) points.push({
        count: p.length, show: p.show, thermal: !!p.length && p.get(0).id?.kind === 'thermal',
      })
    }
    const cooling = viewer.entities.values.filter(e => e.isShowing && e.label?.text?.getValue(viewer.clock.currentTime) === '制冷站 · 布置示意').length
    const duct = viewer.entities.values.filter(e => e.isShowing && e.name === '架空送风筒示意').length
    const outlet = viewer.entities.values.filter(e => e.isShowing && e.name === '送风方向示意').length
    const activeCoolingBand = viewer.entities.values.filter(e => e.isShowing && e.name === '风筒冷却段示意').length
    return { points, cooling, duct, outlet, activeCoolingBand }
  })
  const cameraPose = () => page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { camera } = viewerService.require()
    return [camera.positionWC, camera.directionWC].flatMap(({ x, y, z }) => [x, y, z])
  })
  const poseError = (a, b) => Math.hypot(...a.map((axis, index) => axis - b[index]))
  if (shortcut) {
    const preset = page.getByTestId('review-preset-blast-handoff')
    assert.match(await preset.innerText(), /爆后排烟降温与出渣[\s\S]*YK4\+000/)
    await page.getByTestId('review-preset-excavation-space').waitFor()
    await page.screenshot({ path: out + '/task-examples.png' })
    await preset.click()
    const naturalLanguage = await page.locator('.agent-messages .msg-row.user').innerText()
    assert.match(naturalLanguage, /YK4\+000 爆后排烟降温与出渣.*装渣二次扬尘/)
    report.checks.exampleMessage = naturalLanguage
  }
  else await send('在 YK4+000 做爆后排烟与出渣交接。查看爆后断面、气体与粉尘、温度、制冷对照和出渣安排。' +
    (automaticOrbit ? '请环绕查看风筒出口。' : ''), 'handoff')
  const eventSelect = page.getByRole('combobox', { name: '出渣演练事件' })
  await eventSelect.waitFor({ timeout: 90000 })
  await page.locator('.agent-messages .review-result .msg-bubble').last().waitFor({ timeout: 90000 })
  const initialHandoff = await call('review_mucking_dispatch', {})
  assert.match(initialHandoff.summary, /分别从第 620 秒和第 360 秒起/)
  const routeNotice = page.getByTestId('mucking-route-air')
  assert.deepEqual(initialHandoff.routeAir?.route, { start: 3956, end: 3994 })
  assert.deepEqual(initialHandoff.routeAir?.overlap, [])
  assert.equal(initialHandoff.routeAir?.nearestM, 146)
  assert.match(await routeNotice.innerText(), /YK3\+956–YK3\+994.*距最近的 CO 超线采样区 146 m/)
  const airHistory = page.getByTestId('mucking-air-history')
  assert.equal(await airHistory.evaluate(node => node.open), false)
  await airHistory.getByText('回看通风数值', { exact: true }).click()
  assert.match(await airHistory.innerText(), /31\.91 °C[\s\S]*24\.21 °C/)
  await airHistory.getByText('回看通风数值', { exact: true }).click()
  const observationWindows = await page.evaluate(() => window.reviewObservationWindows)
  assert.deepEqual(observationWindows.map(({ label, stage, mode }) => [label, stage, mode]), [
    ['爆后断面', 'blast', undefined],
    ['排烟与监测', 'ventilation', 'air-co-mode'],
    ['CO 风量对照', 'ventilation', 'air-return-mode'],
    ['NO₂ 风量对照', 'ventilation', 'air-return-mode'],
    ['呼吸性粉尘风量对照', 'ventilation', 'air-return-mode'],
    ['温度与制冷站', 'ventilation', 'air-thermal-mode'],
    ['通风与制冷对照', 'ventilation', 'air-cooling-mode'],
    ...(automaticOrbit && !shortcut ? [['环绕后的通风重点', 'ventilation', 'air-cooling-mode']] : []),
    ...(shortcut ? [['排烟与制冷对照', 'handoff', undefined], ['装渣二次扬尘', 'handoff', undefined]] : []),
  ])
  assert(observationWindows.every(window => !window.changedStage && window.ms >= 2700))
  if (shortcut) {
    assert.match(observationWindows.at(-2).phase, /持续通风.*装运位置预演/)
    assert.match(observationWindows.at(-1).phase, /持续通风.*装渣扬尘预演/)
    const summary = await page.locator('.agent-messages .msg-row.assistant .msg-bubble').last().innerText()
    assert.match(summary, /复盘结论[\s\S]*现场出渣待确认/)
    await page.waitForFunction(() => {
      const list = document.querySelector('.agent-messages')
      const heading = list?.querySelector('.review-result:last-child .msg-bubble b')
      const bounds = heading?.getBoundingClientRect(), viewport = list?.getBoundingClientRect()
      return bounds && viewport && bounds.top >= viewport.top && bounds.bottom <= viewport.bottom
    })
    report.checks.automaticReview = { summary, finalEvent: initialHandoff.at?.kind }
    await page.screenshot({ path: out + '/completed-blast-preset.png' })
  }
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
  assert.deepEqual(pollutionAt.co.aboveReferenceM, [{ start: 3700, end: 3810 }])
  assert.equal(pollutionAt.no2.reference.status, 'requires-both-nitrogen-oxides')
  assert.equal(pollutionAt.dust.reference.status, 'requires-dust-classification')
  assert.equal(initialHandoff.air.co.seconds, 1800)
  assert.equal(initialHandoff.air.co.outletPpm, co.history.洞口[1800])
  assert.match(initialHandoff.summary, /同期洞口为 1\.19 ppm/)
  await send('查看排烟与监测', 'ventilation')
  await page.getByTestId('air-co-mode').click()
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
  assert(warmDrawn.points.some(entry => entry.count > 3000 && entry.thermal && entry.show))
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
  assert.equal((await scenes()).duct, 1)
  assert.equal((await scenes()).outlet, 1)
  assert.equal((await scenes()).activeCoolingBand, 1)
  assert.deepEqual(compared.state.inputs.coilRange, [3976, 3980])
  assert.equal(compared.state.duct.end, 3984)
  await page.waitForTimeout(250)
  await page.screenshot({ path: out + '/cooling-comparison.png' })
  const orbitPanel = page.getByTestId('blast-air-review')
  const orbitBefore = await cameraPose()
  await page.locator('.agent-input').fill('环绕查看风筒出口')
  await page.locator('.agent-input').press('Enter')
  await orbitPanel.getByRole('button', { name: '停止环绕', exact: true }).waitFor()
  const orbitStart = Date.now()
  await page.waitForTimeout(500)
  const orbitFirst = await cameraPose()
  await page.waitForTimeout(2000)
  const orbitMiddle = await cameraPose()
  await page.screenshot({ path: out + '/cooling-orbit-outlet.png' })
  const restoreOrbit = orbitPanel.getByRole('button', { name: '恢复环绕前视角', exact: true })
  await restoreOrbit.waitFor({ timeout: 15000 })
  const orbitElapsedMs = Date.now() - orbitStart
  const orbitLast = await cameraPose()
  assert(orbitElapsedMs >= 6900)
  assert(poseError(orbitFirst, orbitMiddle) > 3)
  assert(poseError(orbitMiddle, orbitLast) > 3)
  await page.locator('.agent-messages').getByText(/已慢速环绕查看风筒出口/).last().waitFor()
  await restoreOrbit.click()
  assert(poseError(orbitBefore, await cameraPose()) < 1e-6)
  assert.deepEqual((await call('review_blast_air', { mode: 'inspect' })).state, compared.state)
  report.checks.ductOrbit = { elapsedMs: orbitElapsedMs, outletChainage: compared.state.duct.end,
    changedHeadingRad: Math.acos(orbitFirst.slice(3).reduce((sum, axis, index) => sum + axis * orbitLast[index + 3], 0)),
    restoredCamera: true, sameReading: true }
  const target = page.getByRole('combobox', { name: '制冷对照采样站' })
  await page.getByTestId('air-snapshot-time').selectOption('20')
  const beforeCoil = await call('review_blast_air', { mode: 'inspect' })
  assert.equal(beforeCoil.state.deltaC, 0)
  assert.equal((await scenes()).activeCoolingBand, 0)
  assert.equal((await scenes()).duct, 1)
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
  const previouslyShownCooling = page.locator('[data-ventilation-owner="ventilation.cooling-comparison"]')
  assert.equal(await previouslyShownCooling.count(), 1)
  assert.equal(await previouslyShownCooling.isVisible(), false)
  const renderedFlow = () => page.evaluate(async rangeStart => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { chainageService } = await import('/src/platform/coordinates/ChainageService.ts')
    const view = viewerService.require()
    const arrow = view.entities.values.find(entity => entity.name === '回风方向示意' && entity.isShowing)
    const sample = view.entities.values.find(entity => entity.name === '回风选中采样站' && entity.isShowing)
    const zones = view.entities.values.filter(entity => entity.name === 'CO 超参考线采样区段' && entity.isShowing)
    if (!arrow || !sample) return null
    const [start, end] = arrow.polyline.positions.getValue(view.clock.currentTime)
    const lower = chainageService.worldPositionAt(rangeStart)
    const { Cartesian3 } = window.Cesium
    return { flow: arrow.label.text.getValue(), sample: sample.label.text.getValue(), highZoneCount: zones.length,
      pointsTowardLowerChainage: Cartesian3.distance(end, lower) < Cartesian3.distance(start, lower) }
  }, pollutants.range[0])
  const originalFlow = await renderedFlow()
  assert.equal(originalFlow.flow, '回风 40 m³/s')
  assert.match(originalFlow.sample, /CO 37\.98 mg\/m³/)
  assert(originalFlow.pointsTowardLowerChainage)
  assert.equal(originalFlow.highZoneCount, 1)
  assert.match(await page.getByTestId('return-air-high-zones').innerText(), /YK3\+700–YK3\+810/)
  const returnChart = page.locator('[data-ventilation-owner="ventilation.return-air-comparison"]')
  const readReturnChart = () => page.evaluate(async () => {
    const { inspectVentilationCharts, RETURN_AIR_CHART } = await import('/src/modules/ventilation/resources.ts')
    return inspectVentilationCharts(true).find(chart => chart.owner === RETURN_AIR_CHART)
  })
  const beforeChartChange = await cameraPose()
  await orbitPanel.getByRole('button', { name: '沿程分布', exact: true }).click()
  await returnChart.getByText('同一时刻的沿程浓度', { exact: true }).waitFor()
  const profile = await readReturnChart()
  assert.equal(profile.timeUnit, 'YK / m')
  assert.deepEqual(profile.timeRange, [pollutants.sites.at(-1), pollutants.sites[0]])
  assert(profile.series.every(series => series.sampleCount === pollutants.sites.length))
  const chooseStation = 3762.5
  const indexAtStation = pollutants.sites.indexOf(chooseStation)
  assert.equal(profile.series[0].samples.find(point => point[0] === chooseStation)[1], pollutants.samples.co.baseline[time][indexAtStation])
  assert.equal(profile.series[1].samples.find(point => point[0] === chooseStation)[1], pollutants.samples.co.increased[time][indexAtStation])
  assert(poseError(beforeChartChange, await cameraPose()) < 1e-6)
  const profilePlot = await returnChart.locator('[data-ventilation-chart-canvas]').boundingBox()
  assert(profilePlot && profilePlot.width > 200)
  const [start, end] = profile.timeRange
  await page.mouse.click(profilePlot.x + 64 + (profilePlot.width - 104) * (chooseStation - start) / (end - start), profilePlot.y + 75)
  await page.waitForFunction(at => document.querySelector('[aria-label="回风采样站"]')?.value === String(at), chooseStation)
  const selectedOnChart = await call('review_blast_air', { mode: 'inspect' })
  assert.equal(selectedOnChart.state.seconds, 420)
  assert.equal(selectedOnChart.state.at.baseline, pollutants.samples.co.baseline[time][indexAtStation])
  assert.match((await renderedFlow()).sample, /YK3\+762\.5/)
  assert(poseError(beforeChartChange, await cameraPose()) > 1)
  const pickStation = 3752.5
  const pointPixel = await page.evaluate(async chainage => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const viewer = viewerService.require()
    const groups = viewer.scene.primitives
    const list = Array.from({ length: groups.length }, (_, i) => groups.get(i))
      .find(group => group instanceof window.Cesium.PointPrimitiveCollection && group.show && group.length > 0 && group.get(0)?.id?.chainage !== undefined)
    const point = Array.from({ length: list.length }, (_, i) => list.get(i)).find(point => point.id.chainage === chainage)
    const pixel = window.Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, point.position)
    const bounds = viewer.canvas.getBoundingClientRect()
    return { x: bounds.left + pixel.x, y: bounds.top + pixel.y }
  }, pickStation)
  await page.mouse.click(pointPixel.x, pointPixel.y)
  await page.waitForFunction(at => document.querySelector('[aria-label="回风采样站"]')?.value === String(at), pickStation)
  const selectedInScene = await call('review_blast_air', { mode: 'inspect' })
  assert.equal(selectedInScene.state.chartView, 'profile')
  assert.equal(selectedInScene.state.chainage, pickStation)
  assert.equal(selectedInScene.state.seconds, 420)
  await returnChart.getByText('3,762.50', { exact: true }).waitFor({ state: 'hidden', timeout: 4000 })
  await page.screenshot({ path: out + '/return-air-profile.png' })
  await page.getByTestId('air-snapshot-time').selectOption('430')
  const laterProfile = await readReturnChart()
  assert.equal(laterProfile.series[0].samples.find(point => point[0] === pickStation)[1],
    pollutants.samples.co.baseline[pollutants.seconds.indexOf(430)][pollutants.sites.indexOf(pickStation)])
  await page.getByTestId('air-snapshot-time').selectOption('420')
  await orbitPanel.getByRole('button', { name: '测点时程', exact: true }).click()
  await returnChart.getByText('测点浓度时程', { exact: true }).waitFor()
  const history = await readReturnChart()
  assert.equal(history.timeUnit, '时间 / s')
  assert.equal(history.series[0].samples[time][1], pollutants.samples.co.baseline[time][pollutants.sites.indexOf(pickStation)])
  assert.equal((await call('review_blast_air', { mode: 'inspect' })).state.chainage, pickStation)
  report.checks.returnChart = { profileSiteRange: profile.timeRange, sites: profile.series[0].sampleCount, seconds: 420,
    selectedOnChart: selectedOnChart.state.chainage, selectedInScene: selectedInScene.state.chainage,
    retainedOnHistory: true, updatesWithFrame: true, referenceZones: selectedInScene.state.aboveReferenceM }
  await page.locator('.agent-input').fill('查看第 420 秒 YK3+742.5 的 CO 回风沿程')
  await page.locator('.agent-input').press('Enter')
  await page.locator('.agent-messages').getByText(/已显示同一时刻的沿程浓度.*YK3\+742\.5/).last().waitFor()
  await page.getByRole('button', { name: '定位超线区段' }).click()
  await page.waitForTimeout(250)
  await page.screenshot({ path: out + '/return-air-high-zone.png' })
  await page.locator('.agent-input').fill('切到 70 m³/s 的 CO 回风工况')
  await page.locator('.agent-input').press('Enter')
  await page.locator('.agent-messages').getByText(/当前 70 m³\/s 工况在此时刻的全段样本均未超过示例参考线/).last().waitFor()
  await page.waitForFunction(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    return viewerService.require().entities.values.some(entity => entity.name === '回风方向示意' && entity.label.text.getValue() === '回风 70 m³/s')
  })
  const increasedFlow = await renderedFlow()
  assert.match(increasedFlow.sample, /CO 1\.44 mg\/m³/)
  assert(increasedFlow.pointsTowardLowerChainage)
  assert.equal(increasedFlow.highZoneCount, 0)
  assert.equal(await page.getByTestId('return-air-high-zones').count(), 0)
  const increasedState = (await call('review_blast_air', { mode: 'inspect' })).state
  assert.equal(increasedState.chainage, dilution.state.chainage)
  assert.equal(increasedState.chartView, 'profile')
  assert.deepEqual((await readReturnChart()).series.map(series => series.samples), profile.series.map(series => series.samples))
  report.checks.flowArrow = { originalFlow, increasedFlow }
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
  assert.equal((await scenes()).duct, 0)
  assert.equal(await renderedFlow(), null)
  await send('查看出渣交接', 'handoff')
  await eventSelect.waitFor()
  const dispatch = await call('review_mucking_dispatch', { event: 'handoff', locate: true })
  const retained = await scenes()
  assert(retained.points.some(entry => entry.count === localCount && !entry.show))
  assert.equal(retained.cooling, 1)
  assert.equal(retained.duct, 1)
  assert.equal(retained.outlet, 1)
  assert.equal(retained.activeCoolingBand, Number(clicked.state.coilOn))
  assert.equal(dispatch.cycleCode, 'DEMO-YK4000-01')
  assert.equal(dispatch.at.minute, 25)
  assert.equal(dispatch.fieldDispatch, 'unconfirmed')
  assert.equal(dispatch.air.co.seconds, resumed.state.seconds)
  assert.equal(dispatch.air.temperature.outletC, at600.state.outletC)
  const { mode: coolingMode, ...lastCooling } = clicked.state
  assert.equal(coolingMode, 'cooling')
  assert.deepEqual(dispatch.air.cooling, lastCooling)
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
  await send('仅启动。请做 YK4+000 爆后排烟与出渣交接复盘。', 'blast')
  assert.deepEqual(await page.locator('[data-ventilation-enhancement="chart"]').evaluateAll(charts =>
    charts.map(chart => chart.dataset.ventilationOwner)), ['ventilation.co-analysis'])
  await send('查看排烟与监测', 'ventilation')
  const beforeInvalid = await call('review_blast_air', { mode: 'inspect' })
  const invalidCases = [
    ['cooling', '**/yk4000-cooling-comparison.json', { schema: 1, basis: cooling.basis, range: cooling.range }, /尚未与当前展示区段配准/],
    ['return-air', '**/yk4000-return-air-comparison.json', { schema: 1, kind: pollutants.kind, direction: pollutants.direction, face: 4000 }, /风量或浓度数据不完整/],
  ]
  for (const [mode, pattern, json, message] of invalidCases) {
    await page.route(pattern, route => route.fulfill({ json }))
    assert.match((await call('review_blast_air', { mode })).error, message)
    assert.deepEqual((await call('review_blast_air', { mode: 'inspect' })).state, beforeInvalid.state)
    assert.equal((await scenes()).duct, 0)
    assert.equal(await renderedFlow(), null)
    await page.unroute(pattern)
    assert.equal((await call('review_blast_air', { mode })).state.mode, mode)
    await call('review_blast_air', { mode: 'co' })
  }
  report.checks.sourceRecovery = { invalidSourcesRejected: true, unchangedPriorReading: true, sameTaskRetry: true }
  const routeLines = () => page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const viewer = viewerService.require()
    return viewer.entities.values.filter(entity => entity.name === '出渣路线与 CO 超线采样重叠区' && entity.isShowing).map(entity =>
      entity.polyline.positions.getValue(viewer.clock.currentTime).map(({ x, y, z }) => [x, y, z]))
  })
  const sourceRouteOverlap = state => state.aboveReferenceM.flatMap(zone => {
    const start = Math.max(zone.start, 3956), end = Math.min(zone.end, 3994)
    return start < end ? [{ start, end }] : []
  })
  const early = await call('review_blast_air', { mode: 'return-air', seconds: 60, pollutant: 'co', caseId: 'baseline', chartView: 'profile' })
  assert.equal(early.state.seconds, 60)
  const earlyOverlap = sourceRouteOverlap(early.state)
  assert(earlyOverlap.length > 0)
  await send('查看出渣交接', 'handoff')
  await routeNotice.waitFor()
  const earlyRoute = await call('review_mucking_dispatch', {})
  assert.deepEqual(earlyRoute.routeAir.overlap, earlyOverlap)
  assert.equal(earlyRoute.fieldDispatch, 'unconfirmed')
  assert.match(await routeNotice.innerText(), /第 60 秒、40 m³\/s.*重叠于/)
  await airHistory.getByText('回看通风数值', { exact: true }).click()
  assert.match(await airHistory.innerText(), /回风示例第 60 秒/)
  await airHistory.getByText('回看通风数值', { exact: true }).click()
  assert.equal((await routeLines()).length, earlyOverlap.length)
  const beforeRouteView = await cameraPose()
  await page.getByRole('button', { name: '查看整段路线' }).click()
  assert(poseError(await cameraPose(), beforeRouteView) > 1)
  await page.screenshot({ path: out + '/mucking-route-co-overlap.png' })
  await send('查看排烟与监测', 'ventilation')
  assert.deepEqual(await routeLines(), [])
  const boosted = await call('review_blast_air', { mode: 'return-air', seconds: 60, pollutant: 'co', caseId: 'increased', chartView: 'profile' })
  const boostedOverlap = sourceRouteOverlap(boosted.state)
  assert.notDeepEqual(boostedOverlap, earlyOverlap)
  await send('查看出渣交接', 'handoff')
  await routeNotice.waitFor()
  const boostedRoute = await call('review_mucking_dispatch', {})
  assert.deepEqual(boostedRoute.routeAir.overlap, boostedOverlap)
  assert.match(await routeNotice.innerText(), /第 60 秒、70 m³\/s/)
  assert.equal((await routeLines()).length, boostedOverlap.length)
  await page.getByRole('button', { name: '查看整段路线' }).click()
  await page.screenshot({ path: out + '/mucking-route-co-overlap-70.png' })
  report.checks.routeCO = { at420: initialHandoff.routeAir, at60Baseline: earlyRoute.routeAir, at60Increased: boostedRoute.routeAir }
  await send('查看排烟与监测', 'ventilation')
  assert.deepEqual(await routeLines(), [])
  await page.route('**/handoff-cycles/demo?*', route => route.fulfill({ json: null }))
  await send('查看出渣交接', 'handoff')
  const absent = await call('review_mucking_dispatch', {})
  assert.equal(absent.at, undefined)
  assert.equal(absent.fieldDispatch, 'unconfirmed')
  assert.equal(absent.routeAir, undefined)
  assert.deepEqual(await vehicles(), { groups: [], vehicles: [], routes: 0 })
  report.checks.mucking = { initialHandoff, dispatch, standby, absent }
  assert.deepEqual(report.errors, [])
  report.checks.retainedAtHandoff = retained
  report.passed = true
} catch (error) {
  report.failure = String(error)
  throw error
} finally {
  await writeFile(out + '/report.json', JSON.stringify(report, null, 2))
  await browser.close()
}
