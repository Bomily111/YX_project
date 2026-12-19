import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const base = new URL(process.env.BROWSER_APP_URL ?? 'http://127.0.0.1:5218')
const ablation = process.env.ACCEPTANCE_TRANSECT_ABLATION === '1'
const automaticOrbit = process.env.ACCEPTANCE_AUTOMATIC_ORBIT === '1'
const automaticSide = process.env.ACCEPTANCE_SIDE_REVIEW === '1'
const shortcut = process.env.ACCEPTANCE_REVIEW_SHORTCUT === '1'
const viewport = { width: Number(process.env.ACCEPTANCE_VIEWPORT_WIDTH ?? 1440), height: Number(process.env.ACCEPTANCE_VIEWPORT_HEIGHT ?? 960) }
if (ablation) base.searchParams.set('taskControls', 'manual')
const output = process.env.ACCEPTANCE_OUTPUT_DIR ?? 'docs/verification/2026-12-02-geology-transect'
await mkdir(output, { recursive: true })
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
  const panel = page.getByTestId('geology-transect')
  const input = page.locator('.agent-input')
  const assistants = page.locator('.agent-messages .msg-row.assistant .msg-block .msg-bubble')
  const send = async text => {
    const count = await assistants.count()
    await input.fill(text)
    await input.press('Enter')
    await assistants.nth(count).waitFor({ timeout: 120000 })
    await page.waitForFunction(index => !!document.querySelectorAll('.agent-messages .msg-row.assistant .msg-block .msg-bubble')[index]?.textContent?.trim(), count)
  }
  const call = (name, input = {}) => page.evaluate(async ({ name, input }) => {
    const { executeTool } = await import('/src/ai-agent/ToolRegistry.ts')
    const output = await executeTool(name, input)
    return output.startsWith('{') ? JSON.parse(output) : { error: output }
  }, { name, input })
  const scene = () => page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { getTaskVolumeKey, getTaskVolumeDomain } = await import('/src/platform/tasks/TaskVolumeCut.ts')
    const { getActiveThreeBenchModel } = await import('/src/modules/rock/three-bench-resource.ts')
    const { getTestSectionSupportModels } = await import('/src/modules/support/test-section-resource.ts')
    const view = viewerService.require()
    const marker = view.entities.getById('review-geology-station')
    const camera = [view.camera.positionWC, view.camera.directionWC].flatMap(p => [p.x, p.y, p.z])
    const bench = getActiveThreeBenchModel()
    if (!window.initialBench) window.initialBench = bench
    const models = view.scene.primitives
    const mesh = Array.from({ length: models.length }, (_, index) => models.get(index))
      .filter(model => model instanceof window.Cesium.Model && model.resource?.url?.includes('anomaly_k570_4x.glb')).length
    return { layerKey: getTaskVolumeKey(), dimensions: getTaskVolumeDomain()?.dimensionsM, camera, mesh,
      stationLabel: marker?.label.text.getValue(), markerPoints: marker?.polyline.positions.getValue().length,
      sameBench: bench === window.initialBench, support: getTestSectionSupportModels().length }
  })

  await send('仅启动。请做 YK2+244 地质揭示后的开挖与支护变更复核。')
  await send('查看揭示与影响范围')
  await panel.waitFor()
  const initial = await call('review_geology_transect')
  assert(initial.ok, JSON.stringify(initial))
  assert.equal(initial.station, 2250)
  assert.equal(initial.designGrade, 'IV')
  assert.equal(initial.fusedGrade, 'IV')
  assert(initial.temCovered)
  assert.equal(initial.nextAnomaly.start, 2269.25)
  assert.match(initial.summary, /前方 19\.25 m/)
  assert.equal(initial.faces.length, 3)
  assert(initial.range.start < 2244 && initial.range.end === 2344)
  const before = await scene()
  assert.equal(before.layerKey, 'tsp_integrity')
  assert.equal(before.stationLabel, 'YK2+250 观察断面')
  assert.equal(before.markerPoints, 5)
  assert(before.support > 0)
  await panel.getByRole('button', { name: '断面附近' }).click()
  const slicedTsp = await call('review_geology_transect')
  assert.equal(slicedTsp.slice.requestedLengthM, 6)
  assert(Math.abs(slicedTsp.slice.renderedLengthM - 6) < 1e-6, JSON.stringify(slicedTsp.slice))
  const tspWindow = await scene()
  assert.equal(tspWindow.dimensions[0], before.dimensions[0])
  assert.equal(tspWindow.dimensions[2], before.dimensions[2])
  assert(Math.abs(tspWindow.dimensions[1] - 6) < 1e-6, JSON.stringify(tspWindow.dimensions))
  const outOfCoverage = await call('review_geology_transect', { layer: 'rock.tem-resistivity', station: 2336 })
  assert(outOfCoverage.ok)
  assert.equal(outOfCoverage.layer.covered, false)
  assert.match(outOfCoverage.slice.issue, /没有可剖切/)
  assert.equal(outOfCoverage.fusedGrade, undefined)
  const after = await scene()
  assert.equal(after.layerKey, 'tem')
  assert(after.camera.every((value, index) => Math.abs(value - before.camera[index]) < 1e-7))
  assert(after.sameBench)
  assert.deepEqual(after.support, before.support)
  assert.equal(after.stationLabel, 'YK2+336 观察断面')
  assert.notDeepEqual(after.dimensions, before.dimensions)
  await panel.getByText(/当前断面在 TEM 视电阻率/).waitFor()
  await panel.getByRole('button', { name: '中台阶', exact: true }).click()
  const slicedTem = await call('review_geology_transect')
  assert.equal(slicedTem.station, 2250)
  assert(Math.abs(slicedTem.slice.renderedLengthM - 6) < 1e-6, JSON.stringify(slicedTem.slice))
  const temWindow = await scene()
  assert(Math.abs(temWindow.dimensions[0] - 6) < 1e-6, JSON.stringify(temWindow.dimensions))
  assert.deepEqual(temWindow.dimensions.slice(1), after.dimensions.slice(1))
  await panel.getByRole('button', { name: '定位断面' }).click()
  assert.notDeepEqual((await scene()).camera, before.camera)
  await page.screenshot({ path: output + '/tem-at-middle-bench.png' })
  await panel.getByRole('button', { name: '断面附近' }).click()
  assert.deepEqual((await scene()).dimensions, after.dimensions)
  report.checks.sectionWindow = { tspWidthM: tspWindow.dimensions[1], temWidthM: temWindow.dimensions[0],
    restoredFullVolume: true, handlesUncoveredStation: true }
  const upperPin = await page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const v = viewerService.require()
    const pin = v.entities.getById('review-geology-face-2')
    const projected = window.Cesium.SceneTransforms.worldToWindowCoordinates(v.scene, pin.position.getValue(v.clock.currentTime))
    const box = v.canvas.getBoundingClientRect()
    return { x: box.left + projected.x, y: box.top + projected.y }
  })
  await page.mouse.click(upperPin.x, upperPin.y)
  await page.waitForFunction(() => document.querySelector('[aria-label="观察断面里程"]')?.value === '2256')
  assert.equal((await call('review_geology_transect')).station, 2256)

  const layerSelect = panel.getByRole('combobox', { name: '三维围岩图层' })
  await layerSelect.selectOption('rock.tsp-anomaly')
  await page.waitForFunction(() => !document.querySelector('[aria-label="三维围岩图层"]')?.disabled)
  const anomaly = await call('review_geology_transect', { station: 2272 })
  assert.equal(anomaly.layer.id, 'rock.tsp-anomaly')
  assert(anomaly.anomalies.some(span => span.label.includes('TSP-A01')))
  assert.equal((await scene()).stationLabel, 'YK2+272 观察断面')
  await page.screenshot({ path: output + '/tsp-anomaly.png' })
  await send('切换到 TEM 视电阻率并定位 YK2+250')
  assert.match(await assistants.last().innerText(), /YK2\+250.*TEM 视电阻率/)
  assert.equal((await call('review_geology_transect')).taskId, initial.taskId)

  const fused = await call('review_geology_transect', { layer: 'rock.geophysical-grade', station: 2300 })
  assert.equal(fused.fusedGrade, 'III')
  assert(fused.layer.covered)
  assert.equal((await scene()).layerKey, 'geophysical_grade')
  const mesh = await call('review_geology_transect', { layer: 'rock.tem-anomaly-model' })
  assert(mesh.ok)
  assert.equal(mesh.layer.range, undefined)
  assert.equal((await scene()).layerKey, null)
  await page.getByText(/异常体网格为示意布置/).waitFor()
  const restoredVolume = await call('review_geology_transect', { layer: 'rock.tsp-anomaly' })
  assert(restoredVolume.ok)

  await send('完整度的侧剖呢')
  assert.match(await assistants.last().innerText(), /横向范围由 49\.0 m 减至 24\.5 m/)
  const side = await call('review_geology_transect')
  assert.equal(side.layer.id, 'rock.tsp-integrity')
  assert.equal(side.station, restoredVolume.station)
  assert.equal(side.taskId, restoredVolume.taskId)
  const cutScene = await scene()
  await panel.getByTestId('geology-side-section').waitFor()
  const numCutEdges = () => page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    return viewerService.require().entities.values.filter(entity => entity.name === '纵向侧剖切面边线').length
  })
  assert.equal(await numCutEdges(), 4)
  await page.screenshot({ path: output + '/integrity-side-section.png' })
  const sideOrbitEntry = await scene()
  await page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { getTaskVolumeDomain } = await import('/src/platform/tasks/TaskVolumeCut.ts')
    const C = window.Cesium
    const { scene: renderScene, camera } = viewerService.require()
    const { corners, sphere } = getTaskVolumeDomain()
    const normal = C.Cartesian3.normalize(C.Cartesian3.subtract(corners[4], corners[0], new C.Cartesian3()), new C.Cartesian3())
    const tracker = window.geologyOrbitTrack = { count: 0, min: Infinity, stop: undefined }
    tracker.stop = renderScene.postRender.addEventListener(() => {
      const offset = C.Cartesian3.subtract(camera.positionWC, sphere.center, new C.Cartesian3())
      tracker.count++
      tracker.min = Math.min(tracker.min, C.Cartesian3.dot(offset, normal))
    })
  })
  await send('慢速环绕围岩完整度侧剖')
  assert.equal((await call('review_geology_transect')).orbit, 'finished')
  assert.notDeepEqual((await scene()).camera, sideOrbitEntry.camera)
  const orbitTrack = await page.evaluate(() => {
    const { count, min, stop } = window.geologyOrbitTrack
    stop()
    return { count, min }
  })
  assert(orbitTrack.count > 20 && orbitTrack.min > 0, JSON.stringify(orbitTrack))
  await send('恢复环绕前机位')
  assert((await scene()).camera.every((value, index) => Math.abs(value - sideOrbitEntry.camera[index]) < 1e-7))
  const pendingOrbit = call('review_geology_transect', { orbit: 'start' })
  await page.waitForFunction(async () => {
    const { constructionReview } = await import('/src/platform/tasks/ConstructionReview.ts')
    const { currentGeologyTransect } = await import('/src/platform/tasks/GeologyTransect.ts')
    return currentGeologyTransect(constructionReview.value?.taskId)?.orbit.state.value === 'running'
  })
  await page.keyboard.press('Escape')
  const stoppedOrbit = await pendingOrbit
  assert.match(stoppedOrbit.reply, /本次环绕已停止/)
  assert.equal(stoppedOrbit.orbit, 'finished')
  assert.deepEqual(stoppedOrbit.sideSection, side.sideSection)
  await send('恢复环绕前机位')
  assert((await scene()).camera.every((value, index) => Math.abs(value - sideOrbitEntry.camera[index]) < 1e-7))
  const unsupported = await call('review_geology_transect', { layer: 'rock.tem-resistivity', sideSection: 'open' })
  assert.match(unsupported.error, /适用于 TSP/)
  assert.equal((await scene()).layerKey, 'tsp_integrity')
  await page.route('**/data/tsp_actual/hardness.json', route => route.fulfill({ status: 404 }))
  const missingHardness = await call('review_geology_transect', { layer: 'rock.tsp-hardness' })
  assert.match(missingHardness.error, /不可用/)
  assert.equal((await scene()).layerKey, 'tsp_integrity')
  assert.equal(await numCutEdges(), 4)
  await page.unroute('**/data/tsp_actual/hardness.json')
  await send('切换到围岩坚硬度')
  const samePlane = await scene()
  assert.equal(samePlane.layerKey, 'tsp_hardness')
  assert.deepEqual(samePlane.dimensions, cutScene.dimensions)
  assert(samePlane.camera.every((value, index) => Math.abs(value - cutScene.camera[index]) < 1e-7))
  await page.screenshot({ path: output + '/hardness-matched-side-section.png' })
  await send('切换到围岩完整度')
  await send('关闭围岩侧剖')
  await panel.getByTestId('geology-side-section').waitFor({ state: 'detached' })
  assert.equal(await numCutEdges(), 0)
  const uncutScene = await scene()
  assert(Math.abs(uncutScene.dimensions[0] - side.sideSection.fullWidthM) < 1e-7)
  assert.deepEqual(cutScene.dimensions.slice(1), uncutScene.dimensions.slice(1))
  assert(cutScene.camera.every((value, index) => Math.abs(value - uncutScene.camera[index]) < 1e-7))
  await page.screenshot({ path: output + '/integrity-side-section-restored.png' })
  await send('围岩坚硬度模型侧剖')
  assert.match(await assistants.last().innerText(), /TSP 坚硬度.*已沿隧道轴向侧剖/)
  const hardness = await call('review_geology_transect', { station: 2250 })
  assert(hardness.sideSection && hardness.layer.id === 'rock.tsp-hardness')
  await send('查看爆后断面和开挖图')
  assert.equal((await scene()).layerKey, null)
  await send('回看揭示')
  await panel.getByTestId('geology-side-section').waitFor()
  const recalledSide = await call('review_geology_transect')
  assert.equal(recalledSide.station, 2250)
  assert.equal(recalledSide.layer.id, 'rock.tsp-hardness')
  assert.deepEqual(recalledSide.sideSection, hardness.sideSection)
  const local = await call('review_geology_transect', { windowM: 6 })
  assert.equal(local.sideSection, undefined)
  assert(Math.abs(local.slice.renderedLengthM - 6) < 1e-6)
  await call('review_geology_transect', { layer: 'rock.tsp-anomaly', windowM: 0 })
  report.checks.sideSection = { ...side.sideSection, fixedCameraOnRestore: true, matchedLayerSwitch: true,
    recalled: recalledSide.sideSection, orbitTrack, interruptedByEscape: true, retainedOnLoadFailure: true }

  await page.route('**/data/tsp_actual/hardness.json', route => route.fulfill({ status: 404 }))
  const failed = await call('review_geology_transect', { layer: 'rock.tsp-hardness' })
  assert.match(failed.error, /不可用/)
  assert.equal((await scene()).layerKey, 'tsp_anomaly')
  await page.unroute('**/data/tsp_actual/hardness.json')
  assert.equal((await call('review_geology_transect', { station: 2400 })).error.includes('超出'), true)
  const savedReference = await call('review_geology_transect', { station: 2272, windowM: 8 })
  assert.equal(savedReference.slice.requestedLengthM, 8)
  await send('查看爆后断面和开挖图')
  assert.equal(await panel.count(), 0)
  const released = await scene()
  assert.equal(released.layerKey, null)
  assert.equal(released.stationLabel, undefined)
  await send('回看揭示')
  await panel.getByRole('combobox', { name: '三维围岩图层' }).waitFor()
  await page.waitForFunction(() => document.querySelector('[aria-label="三维围岩图层"]')?.value === 'rock.tsp-anomaly' &&
    !document.querySelector('[aria-label="三维围岩图层"]')?.disabled)
  const recalled = await call('review_geology_transect')
  assert.equal(recalled.station, savedReference.station)
  assert.equal(recalled.slice.requestedLengthM, savedReference.slice.requestedLengthM)
  assert(Math.abs(recalled.slice.renderedLengthM - 8) < 1e-6)
  await send('查看分步响应')
  const previousAtResponse = await call('review_bench_response')
  assert.equal(previousAtResponse.station, 2250)
  assert.equal(previousAtResponse.priorStation, 2272)
  assert.equal(previousAtResponse.priorAnomaly.start, 2269.25)
  assert.match(await page.getByTestId('bench-response').innerText(), /TSP-A01.*YK2\+269\.25/)
  report.checks.referenceContinuity = { station: recalled.station, layer: recalled.layer.id,
    windowM: recalled.slice.renderedLengthM, responseStation: previousAtResponse.station, anomaly: previousAtResponse.priorAnomaly }
  const calculated = JSON.parse(await readFile('public/data/rock/yk2250-bench-response.json', 'utf8'))
  if (shortcut || automaticOrbit || automaticSide) {
    await page.evaluate(async () => {
      const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
      const viewer = viewerService.require()
      window.geologyObservations = []
      let current
      new MutationObserver(() => {
        const label = document.querySelector('[data-observing-scene]')?.dataset.observingScene
        const stage = document.querySelector('[data-testid="construction-review"]')?.dataset.stage
        const layer = document.querySelector('[aria-label="三维围岩图层"]')?.value
        if (current && current.label !== label) {
          current.ms = Math.round(performance.now() - current.start)
          window.geologyObservations.push(current)
          current = undefined
        }
        if (!current && label) {
          const { positionWC, directionWC } = viewer.camera
          const camera = [positionWC, directionWC].flatMap(({ x, y, z }) => [x, y, z])
          const station = viewer.entities.getById('review-geology-station')?.label.text.getValue()
          current = { label, stage, layer, camera, station, start: performance.now() }
        }
        if (current && current.stage !== stage) current.changedStage = true
      }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-observing-scene', 'data-stage'] })
    })
    if (shortcut) {
      await page.getByRole('button', { name: '清空对话', exact: true }).click()
      const preset = page.getByTestId('review-preset-excavation-space')
      assert.match(await preset.innerText(), /开挖成型与初支施工空间[\s\S]*YK2\+244/)
      await send(await page.evaluate(async () => (await import('/src/platform/tasks/ConstructionReview.ts')).geologyReviewRequest))
      const naturalLanguage = await page.locator('.agent-messages .msg-row.user').innerText()
      assert.match(naturalLanguage, /在 YK2\+244 做地质揭示后的开挖与支护变更复核.*应力变化图/)
      await assistants.last().waitFor({ timeout: 120000 })
      report.checks.exampleMessage = naturalLanguage
    } else {
      const request = await page.evaluate(async () => (await import('/src/platform/tasks/ConstructionReview.ts')).geologyReviewRequest)
      await send(automaticSide ? request.replace('在同一观察窗口比较围岩等级、TSP 完整度、坚硬度和 TEM 视电阻率',
        '在同一纵向侧剖比较 TSP 完整度和坚硬度，再查看 TEM 视电阻率') : request)
    }
  } else {
    await send('请做 YK2+244 地质揭示后的开挖与支护变更复核，比较施工步的拱脚应力和拱顶沉降。')
  }
  const responsePanel = page.getByTestId('bench-response')
  await responsePanel.waitFor()
  assert.match(await assistants.last().innerText(), /2\.79 增至 3\.03 mm/)
  if (shortcut || automaticOrbit || automaticSide) {
    const summary = await assistants.last().innerText()
    assert.match(summary, /复盘结论[\s\S]*监测确定是否调整/)
    if (automaticSide) {
      assert.match(summary, /同一纵向侧剖下查看TSP 完整度、TSP 坚硬度/)
      assert.match(summary, /同一站位的 6 m 窗口对照TEM 视电阻率/)
    } else assert.match(summary, /同一站位的 6 m 窗口对照TSP 完整度、TSP 坚硬度、TEM 视电阻率/)
    assert.match(summary, /拟变更模型显示额外的锁脚锚杆分组/)
    assert.match(summary, /TSP-A01.*距初支展示段末端向前 26\.25 m/)
    assert.match(summary, /已慢速环绕查看断面和分部初支/)
    await page.waitForFunction(() => {
      const list = document.querySelector('.agent-messages')
      const heading = list?.querySelector('.review-result:last-child .msg-bubble b')
      const bounds = heading?.getBoundingClientRect(), viewport = list?.getBoundingClientRect()
      return bounds && viewport && bounds.top >= viewport.top && bounds.bottom <= viewport.bottom
    })
    const observations = await page.evaluate(() => window.geologyObservations)
    assert.deepEqual(observations.map(({ label, stage }) => [label, stage]), [
      ['观察掌子面岩面', 'workface'], ['揭示与影响范围', 'reveal'],
      [automaticSide ? 'TSP 完整度纵向侧剖' : 'TSP 完整度窗口', 'reveal'],
      [automaticSide ? 'TSP 坚硬度纵向侧剖' : 'TSP 坚硬度窗口', 'reveal'],
      ['TEM 视电阻率窗口', 'reveal'], ['TSP 异常段位置', 'reveal'],
      ['看爆后断面和开挖图', 'opening-profile'], ['复核原支护版本', 'baseline'], ['复核拟变更版本', 'candidate'],
      ['上台阶初支后', 'response'],
    ])
    assert(observations.every(observation => !observation.changedStage && observation.ms >= 2700))
    assert.deepEqual(observations.slice(2, 6).map(({ layer }) => layer), [
      'rock.tsp-integrity', 'rock.tsp-hardness', 'rock.tem-resistivity', 'rock.tsp-anomaly',
    ])
    assert(observations.slice(2, 5).every(observation => observation.station === 'YK2+250 观察断面'))
    const sameView = observations.slice(2, automaticSide ? 4 : 5)
    assert(sameView.every(observation => observation.camera.every((value, index) => Math.abs(value - sameView[0].camera[index]) < 1e-6)))
    assert.equal(observations[5].station, 'YK2+272.75 观察断面')
    const automatic = await call('review_bench_response')
    assert.equal(automatic.stressView, 'change')
    assert.equal(automatic.priorStation, (initial.nextAnomaly.start + initial.nextAnomaly.end) / 2)
    assert.equal(automatic.priorAnomaly?.label, initial.nextAnomaly.label)
    await responsePanel.getByRole('button', { name: '恢复环绕前视角', exact: true }).click()
    await page.screenshot({ path: output + '/completed-geology-preset.png' })
    report.checks.automaticReview = { observations, summary, station: automatic.station, stressView: automatic.stressView, anomaly: automatic.priorAnomaly }
    await call('review_bench_response', { phase: 'middle-excavated' })
  }
  const last = await call('review_bench_response')
  assert.equal(last.phase, 'middle-excavated')
  assert.equal(last.station, 2250)
  assert.equal(last.observation.crownSettlementMm, calculated.schemes[0].stages[1].crownSettlementMm)
  assert.deepEqual(last.stressRangeMPa, calculated.stressRangeMPa)
  assert(last.schematicSupport.middle)
  const responsePrimitives = () => page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const v = viewerService.require()
    const scene = v.scene.primitives
    const primitives = Array.from({ length: scene.length }, (_, i) => scene.get(i))
    const labels = v.entities.values.filter(entity => (entity.label?.text?.getValue() ?? '').includes('建议')).length
    return { total: primitives.length, shown: primitives.filter(p => p.show !== false).length, labels }
  })
  await responsePanel.getByRole('button', { name: '看断面', exact: true }).click()
  await page.waitForTimeout(350)
  await page.screenshot({ path: output + '/response-middle-cross-section.png' })
  const stateB = await responsePrimitives()
  await responsePanel.getByRole('button', { name: '上台阶初支后', exact: true }).click()
  const first = await call('review_bench_response')
  assert.equal(first.phase, 'upper-support')
  assert.equal(first.observation.crownSettlementMm, calculated.schemes[0].stages[0].crownSettlementMm)
  assert.deepEqual(first.stressRangeMPa, last.stressRangeMPa)
  assert.equal(first.schematicSupport.middle, undefined)
  assert.equal((await responsePrimitives()).shown, stateB.shown - 1)
  await page.waitForTimeout(300)
  await page.screenshot({ path: output + '/response-upper-cross-section.png' })
  const trend = responsePanel.getByRole('img', { name: '两施工步的拱顶沉降' })
  const trendBox = await trend.boundingBox()
  assert(trendBox && trendBox.width > 180)
  await trend.click({ position: { x: trendBox.width * .72, y: trendBox.height * .47 } })
  assert.equal((await call('review_bench_response')).phase, 'middle-excavated')
  assert.equal((await responsePrimitives()).shown, stateB.shown)
  const sectionPlot = responsePanel.getByRole('img', { name: '中台阶开挖后断面竖向应力' })
  const sectionBox = await sectionPlot.boundingBox()
  assert(sectionBox)
  const [minX, maxX, minZ, maxZ] = calculated.bounds
  const projectSection = (x, z) => {
    const scale = Math.min(302 / (maxX - minX), 221 / (maxZ - minZ))
    return { x: sectionBox.width * (.5 + (x - (minX + maxX) / 2) * scale / 320),
      y: sectionBox.height * (.5 - (z - (minZ + maxZ) / 2) * scale / 235) }
  }
  await sectionPlot.click({ position: projectSection(...calculated.crown) })
  assert.equal((await call('review_bench_response')).pointFocus, 'crown')
  const rightPin = await page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const viewer = viewerService.require()
    const entity = viewer.entities.values.find(item => item.label?.text?.getValue() === '右拱脚' && item.point)
    const position = entity.position.getValue(viewer.clock.currentTime)
    const { x, y } = window.Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, position)
    const bounds = viewer.canvas.getBoundingClientRect()
    return { x: x + bounds.left, y: y + bounds.top }
  })
  await page.mouse.click(rightPin.x, rightPin.y)
  await responsePanel.getByRole('button', { name: '标出右拱脚', pressed: true }).waitFor()
  report.checks.responseChart = { selectedStageFromTrend: 'middle-excavated', sectionClick: 'crown', sceneClick: 'springline' }
  await responsePanel.getByRole('button', { name: '上台阶初支后', exact: true }).click()
  const comparisonCamera = (await scene()).camera
  await send('查看 YK2+250 应力变化图，标出右拱脚')
  assert.match(await assistants.last().innerText(), /共同|同单元/)
  const change = await call('review_bench_response')
  const [upper, middle] = calculated.schemes[0].stages
  const differences = middle.sigmaZMPa.map((stress, i) => stress === null || upper.sigmaZMPa[i] === null ? null : stress - upper.sigmaZMPa[i])
  const finite = differences.filter(stress => stress !== null)
  const excavated = middle.sigmaZMPa.map((stress, i) => stress === null && upper.sigmaZMPa[i] !== null)
  assert.equal(change.stressView, 'change')
  assert.equal(change.phase, 'middle-excavated')
  assert.equal(change.difference.pairedCount, finite.length)
  assert.equal(change.difference.excavatedCount, excavated.filter(Boolean).length)
  assert.deepEqual(change.difference.extentMPa, [Math.min(...finite), Math.max(...finite)])
  assert.equal(change.difference.springlineMPa, middle.rightSpringlineRockSigmaZMPa - upper.rightSpringlineRockSigmaZMPa)
  assert.match(await responsePanel.getByTestId('bench-springline-change').innerText(), /\+0\.246 MPa/)
  const rightFootLabel = () => page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const view = viewerService.require()
    return view.entities.values.find(entity => entity.name === '右拱脚' && entity.point)?.label.text.getValue(view.clock.currentTime)
  })
  assert.equal(await rightFootLabel(), '右拱脚 Δσz +0.246 MPa')
  assert((await scene()).camera.every((value, index) => Math.abs(value - comparisonCamera[index]) < 1e-7))
  const centroid = i => calculated.elements[i].map(index => calculated.points[index])
    .reduce(([x, z], [nextX, nextZ]) => [x + nextX / 3, z + nextZ / 3], [0, 0])
  const mostCompressed = centroid(differences.indexOf(Math.min(...finite)))
  const excavationCell = excavated.flatMap((removed, i) => removed ? [centroid(i)] : [])
    .sort(([x, z], [a, b]) => Math.hypot(x, z - 1.2) - Math.hypot(a, b - 1.2))[0]
  const differenceCanvas = responsePanel.getByRole('img', { name: '中台阶开挖前后竖向应力变化' })
  await differenceCanvas.waitFor()
  const colors2D = await differenceCanvas.evaluate((canvas, { points, bounds }) => {
    const [minX, maxX, minZ, maxZ] = bounds
    const scale = Math.min((canvas.width - 18) / (maxX - minX), (canvas.height - 14) / (maxZ - minZ))
    const ctx = canvas.getContext('2d')
    return points.map(([x, z]) => Array.from(ctx.getImageData(
      Math.round(canvas.width / 2 + (x - (minX + maxX) / 2) * scale),
      Math.round(canvas.height / 2 - (z - (minZ + maxZ) / 2) * scale), 1, 1).data).slice(0, 3))
  }, { points: [mostCompressed, excavationCell], bounds: calculated.bounds })
  const colors3D = scheme => page.evaluate(async id => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const primitives = viewerService.require().scene.primitives
    const list = Array.from({ length: primitives.length }, (_, i) => primitives.get(i))
    return ['0', 'excavated'].map(bin => list.filter(primitive => primitive instanceof window.Cesium.Primitive && primitive.show && primitive.ready)
      .map(primitive => primitive.getGeometryInstanceAttributes(`bench-response/${id}/change/${bin}`)?.color)
      .filter(Boolean).map(color => Array.from(color).slice(0, 3)))
  }, scheme)
  await page.waitForTimeout(300)
  const activeColors = await colors3D('ivb-arch')
  assert.deepEqual(activeColors, [[[48, 58, 157]], [[66, 81, 99]]])
  assert(colors2D.every((pixel, i) => pixel.every((channel, j) => Math.abs(channel - activeColors[i][0][j]) < 12)), JSON.stringify(colors2D))
  await page.screenshot({ path: output + '/response-stress-change.png' })
  const closestElement = (mask, position) => mask.flatMap((included, i) => included ? [i] : [])
    .sort((a, b) => {
      const distance = i => Math.hypot(...centroid(i).map((axis, j) => axis - position[j]))
      return distance(a) - distance(b)
    })[0]
  const cast2D = async index => {
    const box = await differenceCanvas.boundingBox()
    const [x, z] = centroid(index)
    const scale = Math.min(302 / (maxX - minX), 221 / (maxZ - minZ))
    await differenceCanvas.click({ position: { x: box.width * (.5 + (x - (minX + maxX) / 2) * scale / 320),
      y: box.height * (.5 - (z - (minZ + maxZ) / 2) * scale / 235) } })
  }
  const pairedIndex = closestElement(differences.map(value => value !== null), [-8.5, 5.5])
  await cast2D(pairedIndex)
  const pickedOnDrawing = (await call('review_bench_response')).cell
  assert.equal(pickedOnDrawing.index, pairedIndex)
  assert.equal(pickedOnDrawing.upperMPa, upper.sigmaZMPa[pairedIndex])
  assert.equal(pickedOnDrawing.middleMPa, middle.sigmaZMPa[pairedIndex])
  assert.equal(pickedOnDrawing.deltaMPa, differences[pairedIndex])
  const outlineStatus = () => page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const view = viewerService.require()
    const outline = view.entities.values.find(entity => entity.name === '断面选中单元')
    return { showing: outline?.show ?? false, positions: outline?.polyline.positions?.getValue(view.clock.currentTime)?.length }
  })
  assert.deepEqual(await outlineStatus(), { showing: true, positions: 4 })
  await responsePanel.getByTestId('bench-cell-reading').scrollIntoViewIfNeeded()
  await page.screenshot({ path: output + '/response-stress-cell.png' })
  const possible = differences.flatMap((v, i) => {
    const point = centroid(i)
    return v !== null && point[0] > 8 && point[0] < 11 && point[1] > 6 && point[1] < 9 ? [{ index: i, point }] : []
  })
  const sceneCell = await page.evaluate(async choices => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { getActiveThreeBenchModel } = await import('/src/modules/rock/three-bench-resource.ts')
    const { excavationSectionPoint } = await import('/src/platform/tasks/ExcavationSectionFrame.ts')
    const { default: profile } = await import('/src/modules/face-sketch/tunnel-normal-sections.json?import')
    const view = viewerService.require(), C = window.Cesium
    const section = profile.sections.find(section => section.distanceM === 6)
    const model = getActiveThreeBenchModel()
    const rect = view.canvas.getBoundingClientRect()
    for (const { index, point } of choices) {
      const world = C.Matrix4.multiplyByPoint(model.modelMatrix, excavationSectionPoint(section, ...point), new C.Cartesian3())
      const pixel = C.SceneTransforms.worldToWindowCoordinates(view.scene, world)
      const x = rect.left + pixel.x, y = rect.top + pixel.y
      if (document.elementFromPoint(x, y) !== view.canvas) continue
      const id = view.scene.pick(pixel, 1, 1)?.id
      if (typeof id === 'string' && id.startsWith('bench-response/ivb-arch/change/')) return { index, x, y }
    }
  }, possible)
  assert(sceneCell, '断面应力面可见部位未找到可点选单元')
  await page.mouse.click(sceneCell.x, sceneCell.y)
  const pickedInScene = (await call('review_bench_response')).cell
  assert.equal(pickedInScene?.index, sceneCell.index, JSON.stringify({ sceneCell, pickedInScene }))
  assert.equal(pickedInScene.deltaMPa, differences[sceneCell.index])
  await call('review_bench_response', { scheme: 'va-arch' })
  const changedCell = (await call('review_bench_response')).cell
  assert.equal(changedCell.index, sceneCell.index)
  assert.equal(changedCell.middleMPa, calculated.schemes[1].stages[1].sigmaZMPa[sceneCell.index])
  await call('review_bench_response', { scheme: 'ivb-arch' })
  const excavatedIndex = closestElement(excavated, [0, 1.2])
  await cast2D(excavatedIndex)
  const removedCell = (await call('review_bench_response')).cell
  assert.equal(removedCell.index, excavatedIndex)
  assert.equal(removedCell.upperMPa, upper.sigmaZMPa[excavatedIndex])
  assert.equal(removedCell.middleMPa, null)
  assert.equal(removedCell.deltaMPa, null)
  assert.equal(removedCell.shownInSection, true)
  assert.equal((await outlineStatus()).showing, true)
  await responsePanel.getByRole('button', { name: '中台阶开挖后', exact: true }).click()
  const cellInVoid = (await call('review_bench_response')).cell
  assert.equal(cellInVoid.index, excavatedIndex)
  assert.equal(cellInVoid.shownInSection, false)
  assert.equal((await outlineStatus()).showing, false)
  await send('查看选中单元')
  assert.match(await assistants.last().innerText(), /已挖除.*缺开挖后的配对值/)
  await send('清除断面选点')
  assert.equal(await responsePanel.getByTestId('bench-cell-reading').count(), 0)
  assert.equal((await outlineStatus()).showing, false)
  report.checks.cellPicking = { pickedOnDrawing, pickedInScene, changedCell, removedCell, cellInVoid, clearOutline: true }
  await call('review_bench_response', { phase: 'upper-support', stressView: 'change' })
  await responsePanel.getByRole('button', { name: '标出右拱脚', exact: true }).click()
  await call('review_bench_response', { scheme: 'va-arch' })
  const changedThickness = await call('review_bench_response')
  assert.deepEqual(changedThickness.difference.rangeMPa, change.difference.rangeMPa)
  assert.notEqual(changedThickness.difference.springlineMPa, change.difference.springlineMPa)
  assert.equal(await rightFootLabel(), '右拱脚 Δσz +0.241 MPa')
  await call('review_bench_response', { scheme: 'ivb-arch' })
  await send('恢复施工步应力')
  const restoredPhase = await call('review_bench_response')
  assert.equal(restoredPhase.stressView, 'phase')
  assert.equal(restoredPhase.phase, 'upper-support')
  assert.equal(await rightFootLabel(), '右拱脚')
  assert.deepEqual(await colors3D('ivb-arch'), [[], []])
  assert((await scene()).camera.every((value, index) => Math.abs(value - comparisonCamera[index]) < 1e-7))
  report.checks.stressChange = { ...change.difference, colors2D, colors3D: activeColors, restoresPhase: true, sameCamera: true,
    matchesSpringlineLabels: true, alternateSpringlineMPa: changedThickness.difference.springlineMPa }
  await responsePanel.getByRole('button', { name: '中台阶开挖后', exact: true }).click()
  const sameSectionCamera = (await scene()).camera
  await responsePanel.getByRole('combobox', { name: '拱部喷层厚度' }).selectOption('va-arch')
  const thinOrThick = await call('review_bench_response', { phase: 'middle-excavated' })
  assert.equal(thinOrThick.scheme.thicknessMm, 260)
  assert.equal(thinOrThick.observation.crownSettlementMm, calculated.schemes[1].stages[1].crownSettlementMm)
  assert.deepEqual(thinOrThick.stressRangeMPa, last.stressRangeMPa)
  assert((await scene()).camera.every((value, index) => Math.abs(value - sameSectionCamera[index]) < 1e-7))
  await call('review_bench_response', { phase: 'middle-excavated', stressVisible: false, locate: 'longitudinal' })
  assert.equal((await call('review_bench_response')).stressVisible, false)
  await page.waitForTimeout(350)
  await page.screenshot({ path: output + '/response-partial-support.png' })
  await call('review_bench_response', { stressVisible: true, point: 'springline' })
  const orbitEntry = await scene()
  const focusBeforeOrbit = await call('review_bench_response')
  await responsePanel.getByRole('button', { name: '环绕断面', exact: true }).click()
  const stopOrbit = responsePanel.getByRole('button', { name: '停止环绕', exact: true })
  await stopOrbit.waitFor()
  await page.waitForTimeout(2350)
  const orbitMid = await scene()
  assert.notDeepEqual(orbitMid.camera, orbitEntry.camera)
  await page.screenshot({ path: output + '/response-orbit-springline.png' })
  await page.keyboard.press('Escape')
  await responsePanel.getByRole('button', { name: '恢复环绕前视角', exact: true }).waitFor()
  const stopped = await scene()
  await page.waitForTimeout(400)
  assert((await scene()).camera.every((value, index) => Math.abs(value - stopped.camera[index]) < (index < 3 ? 1e-6 : 1e-12)))
  await send('恢复环绕前视角')
  assert.match(await assistants.last().innerText(), /已恢复环绕前的视角/)
  assert((await scene()).camera.every((value, index) => Math.abs(value - orbitEntry.camera[index]) < 1e-6))
  assert.deepEqual((await call('review_bench_response')).observation, focusBeforeOrbit.observation)
  assert.equal((await call('review_bench_response')).pointFocus, 'springline')
  const inFlight = call('review_bench_response', { orbit: 'start' })
  await stopOrbit.waitFor()
  await send('复核原支护版本')
  assert.match((await inFlight).error, /分步响应节点已切换/)
  assert.equal(await responsePanel.count(), 0)
  assert.match((await call('review_bench_response')).error, /先进入/)
  report.checks.benchOrbit = { stoppedWithEscape: true, restoredCamera: true, sameReading: true,
    point: 'springline', stopsOnStageExit: true }
  if (ablation) {
    await send('仅装配整段复盘。地质揭示后的开挖与支护变更复核。')
    await send('下一步')
    await send('增强当前复盘')
    await panel.waitFor()
    const linked = await scene()
    await send('关闭复盘里程联动')
    await panel.getByRole('button', { name: '上台阶', exact: true }).click()
    const detached = await scene()
    assert.equal((await call('review_geology_transect')).station, 2256)
    assert.equal(detached.stationLabel, linked.stationLabel)
    assert(detached.camera.every((value, index) => Math.abs(value - linked.camera[index]) < 1e-7))
    await send('开启复盘里程联动')
    assert.equal((await scene()).stationLabel, 'YK2+256 观察断面')
    report.ablation = { linked, detached, restoredMarker: 'YK2+256 观察断面' }
    await send('恢复复盘装配表达')
    assert.equal(await panel.count(), 0)
    assert.equal((await scene()).stationLabel, undefined)
  }
  assert.deepEqual(report.errors, [])
  Object.assign(report.checks, { initial, before, outOfCoverage, after, anomaly, fused, mesh, released,
    response: { first, last, alternateThickness: thinOrThick, stateB } })
  report.passed = true
} catch (error) {
  report.failure = String(error)
  throw error
} finally {
  await writeFile(output + '/report.json', JSON.stringify(report, null, 2))
  await browser.close()
}
