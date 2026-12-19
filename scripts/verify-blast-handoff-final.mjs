import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const url = process.env.BROWSER_APP_URL ?? 'http://127.0.0.1:5173'
const output = process.env.ACCEPTANCE_OUTPUT_DIR ?? 'docs/verification/2026-12-08-blast-combined-wind'
const viewport = { width: Number(process.env.ACCEPTANCE_VIEWPORT_WIDTH ?? 1440), height: Number(process.env.ACCEPTANCE_VIEWPORT_HEIGHT ?? 900) }
await mkdir(output, { recursive: true })
const report = { passed: false, viewport, pageErrors: [] }
const browser = await chromium.launch({
  executablePath: process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  args: ['--enable-webgl', '--use-gl=angle', '--use-angle=d3d11'],
})
try {
  const page = await browser.newPage({ viewport })
  const assets = new Set()
  const tunnelAssets = new Set()
  const tunnelRequests = new Map()
  page.on('pageerror', error => report.pageErrors.push(error.message))
  page.on('response', response => {
    const path = new URL(response.url()).pathname
    if (response.ok() && path.startsWith('/data/ventilation/')) assets.add(path)
    if (response.ok() && (path.startsWith('/data/tunnel/resident/') || path.startsWith('/data/tunnel/optimized/'))) tunnelAssets.add(path)
    if (response.ok() && path.startsWith('/data/tunnel/resident/') && path.endsWith('.glb')) {
      tunnelRequests.set(path, (tunnelRequests.get(path) ?? 0) + 1)
    }
  })
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelector('[data-loaded-tunnel-segments]')
    ?.getAttribute('data-loaded-tunnel-segments')?.split(',').filter(Boolean).length === 17, undefined, { timeout: 180000 })
  await page.evaluate(async () => {
    const { getLoadedTunnelSegmentIndices, getTunnelGlbSegment } = await import('/src/utils/Common/DrawLine.ts')
    window.residentTunnelModels = getLoadedTunnelSegmentIndices().map(index => getTunnelGlbSegment(index))
  })
  await page.locator('.agent-fab').click()
  const messages = page.locator('.agent-messages .msg-row.assistant .msg-bubble')
  const input = page.locator('.agent-input')
  const panel = page.getByTestId('construction-review')
  const charts = page.locator('[data-ventilation-enhancement="chart"]')
  const windLegend = page.getByTestId('steady-wind-legend')
  const sectionLegend = page.getByTestId('handoff-tunnel-section')
  const thermalLegend = page.getByTestId('thermal-field-legend')
  const read = (name, args) => page.evaluate(async ({ name, args }) => {
    const { executeTool } = await import('/src/ai-agent/ToolRegistry.ts')
    const text = await executeTool(name, args)
    return text.startsWith('{') ? JSON.parse(text) : { error: text }
  }, { name, args })
  const chat = async message => {
    const count = await messages.count()
    await input.fill(message)
    await input.press('Enter')
    await messages.nth(count).waitFor({ timeout: 90000 })
    await page.waitForFunction(index => !!document.querySelectorAll('.agent-messages .msg-row.assistant .msg-bubble')[index]?.textContent?.trim(), count)
    return messages.nth(count).innerText()
  }

  await page.getByTestId('review-preset-blast-handoff').click()
  await page.waitForFunction(() => document.querySelector('[data-testid="construction-review"]')?.dataset.stage === 'ventilation' &&
    document.querySelector('[data-testid="blast-air-review"]')?.dataset.airMode === 'cooling' &&
    document.querySelectorAll('[data-ventilation-enhancement="chart"]').length === 4, undefined, { timeout: 90000 })
  await windLegend.waitFor()
  await page.evaluate(async () => {
    const charts = [...document.querySelectorAll('[data-ventilation-enhancement="chart"]')]
    const { constructionReview } = await import('/src/platform/tasks/ConstructionReview.ts')
    const { currentBlastAirReview } = await import('/src/platform/tasks/BlastAirReview.ts')
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { getBlastModel } = await import('/src/views/tunnel-module/blast.ts')
    const { getFocusedTunnelSegment, getTunnelGlbSegment } = await import('/src/utils/Common/DrawLine.ts')
    const taskId = constructionReview.value.taskId
    const air = currentBlastAirReview(taskId)
    const { primitives } = viewerService.require().scene
    const windLayer = Array.from({ length: primitives.length }, (_, i) => primitives.get(i)).find(layer =>
      layer instanceof window.Cesium.PrimitiveCollection && layer.length &&
      layer.get(0) instanceof window.Cesium.PointPrimitiveCollection && layer.get(0).length &&
      layer.get(0).get(0).id?.kind === 'blast-steady-wind-sample')
    const shell = getTunnelGlbSegment(getFocusedTunnelSegment())
    const basePlanes = Array.from({ length: shell.clippingPlanes.length }, (_, i) => shell.clippingPlanes.get(i))
    window.beforeHandoff = { charts, air, taskId, windLayer, shell, basePlanes, blast: getBlastModel(),
      blastShader: getBlastModel()?.customShader, canvas: document.querySelector('.cesium-widget canvas') }
  })
  await messages.first().waitFor({ timeout: 90000 })
  const brief = await messages.first().innerText()
  report.brief = brief
  assert.match(brief, /装渣扬尘.*[\s\S]*停装外运/)
  assert.match(await chat('恢复通风判读前画面'), /已恢复/)
  const diagnostic = await page.evaluate(async () => {
    const { constructionReview } = await import('/src/platform/tasks/ConstructionReview.ts')
    const { getTaskWorkflowController } = await import('/src/platform/tasks/TaskWorkflowBridge.ts')
    const { status, lastCompletedStage, notice } = getTaskWorkflowController().getStatus()
    return { status, notice, roots: lastCompletedStage?.assembledResourceIds, selection: constructionReview.value?.stepIndex }
  })
  assert.match(brief, /复盘结论[\s\S]*37\.98[\s\S]*24\.21[\s\S]*现场出渣待确认/)
  assert.equal(await panel.count(), 1, JSON.stringify(diagnostic))
  assert.equal(await panel.getAttribute('data-stage'), 'handoff')
  assert(brief.length < 280)
  assert.equal(await panel.getByRole('button').count(), 0)
  assert.equal(await panel.getByRole('combobox').count(), 0)
  assert(await windLegend.isVisible())
  assert.match(await thermalLegend.innerText(), /600 s[\s\S]*45 °C/)
  assert.match(await sectionLegend.innerText(), /设计围岩 IV 级.*隧道侧剖/)
  assert.match(await panel.getByTestId('mucking-phase').innerText(), /装运位置预演/)
  assert.equal(await charts.count(), 4)
  assert.equal(await charts.filter({ visible: true }).count(), 2)
  for (const [owner, slot, caption] of [
    ['ventilation.return-air-comparison', 'concentration', /CO.*420 s/],
    ['ventilation.cooling-comparison', 'temperature', /240 s.*24\.21 °C/],
  ]) {
    const chart = page.locator(`[data-ventilation-owner="${owner}"]`)
    assert(await chart.isVisible())
    assert.equal(await chart.getAttribute('data-air-review-slot'), slot)
    assert.match(await chart.getAttribute('data-air-reading'), caption)
  }

  const windRead = await read('review_blast_air', { mode: 'inspect', target: 'wind-field' })
  assert(windRead.ok && windRead.wind)
  const readSection = () => page.evaluate(async () => {
    const { getFocusedTunnelSegment, getTunnelGlbSegment } = await import('/src/utils/Common/DrawLine.ts')
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { primitives } = viewerService.require().scene
    const shell = getTunnelGlbSegment(getFocusedTunnelSegment())
    const rock = Array.from({ length: primitives.length }, (_, i) => primitives.get(i)).find(layer =>
      layer instanceof window.Cesium.PrimitiveCollection && layer.length === 2 &&
      layer.get(0).appearance?.material?.type === 'ExcavationCutawayRock')
    const before = window.beforeHandoff
    window.handoffRockLayer ??= rock
    return { sameShell: shell === before.shell, shellShown: shell.show,
      basePlanesRetained: before.basePlanes.every((plane, index) => shell.clippingPlanes.get(index) === plane),
      extraPlanes: shell.clippingPlanes.length - before.basePlanes.length,
      localWindows: shell.clippingPolygons?.length ?? 0,
      rockVisible: rock?.show, sameRock: !!rock && window.handoffRockLayer === rock,
      halvesShown: rock ? [0, 1].filter(index => rock.get(index).show).length : 0 }
  })
  const sectionInfo = await read('review_blast_air', { mode: 'inspect', target: 'tunnel-section' })
  assert.deepEqual(sectionInfo.section, { start: 3800, end: 4083, grade: 'IV' })
  const rockExtent = await page.evaluate(async () =>
    (await import('/src/platform/tasks/ExcavationRockCutaway.ts')).blastRockExtent)
  assert.deepEqual(rockExtent, { halfWidth: 15, above: 85, below: 7 })
  const defaultSection = await readSection()
  assert.deepEqual(defaultSection, { sameShell: true, shellShown: true, basePlanesRetained: true, extraPlanes: 0, localWindows: 1,
    rockVisible: true, sameRock: true, halvesShown: 1 })
  const finalScene = await page.evaluate(async wind => {
    const { constructionReview } = await import('/src/platform/tasks/ConstructionReview.ts')
    const { currentBlastAirReview } = await import('/src/platform/tasks/BlastAirReview.ts')
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { getActiveJetFan, getActiveAxialFan, getActiveAxialFanDuct, getAxialFanPlacement } = await import('/src/modules/ventilation/axial-fan-resource.ts')
    const { getBlastModel } = await import('/src/views/tunnel-module/blast.ts')
    const { inspectVentilationCharts } = await import('/src/modules/ventilation/resources.ts')
    const view = viewerService.require()
    const taskId = constructionReview.value.taskId
    const before = window.beforeHandoff
    const C = window.Cesium
    const casing = view.entities.values.find(entity => entity.name === '架空送风筒示意')
    const inlet = casing?.polylineVolume.positions.getValue(view.clock.currentTime)[0]
    const hose = getActiveAxialFanDuct()
    const hoseOutlet = hose && C.Matrix4.multiplyByPoint(hose.modelMatrix, new C.Cartesian3(0, .91, 5.08), new C.Cartesian3())
    const connectionGapM = inlet && hoseOutlet ? C.Cartesian3.distance(inlet, hoseOutlet) : undefined
    const models = [getActiveJetFan(), getActiveAxialFan(), getActiveAxialFanDuct(), getBlastModel()]
      .map(model => ({ ready: model?.ready, shown: model?.show }))
    const primitives = Array.from({ length: view.scene.primitives.length }, (_, i) => view.scene.primitives.get(i))
    const points = primitives.filter(primitive => primitive instanceof C.PointPrimitiveCollection)
      .map(collection => ({ count: collection.length, visible: collection.show, thermal: collection.length > 0 && collection.get(0).id?.kind === 'thermal' }))
    const windLayer = primitives.find(layer => layer instanceof C.PrimitiveCollection &&
      layer.length >= 2 && layer.get(0) instanceof C.PointPrimitiveCollection &&
      layer.get(0).length && layer.get(0).get(0).id?.kind === 'blast-steady-wind-sample')
    window.windLayer = windLayer
    const { captureVentilationFrame } = await import('/src/views/ventilation-module/spatialFrame.ts')
    const frame = captureVentilationFrame(true)
    const vector = windLayer?.get(1).get(0)
    const along = vector && frame.toLocal(vector.positions[1]).z - frame.toLocal(vector.positions[0]).z
    return { taskId, sameTask: taskId === before.taskId, sameReview: currentBlastAirReview(taskId) === before.air,
      sameCanvas: view.canvas === before.canvas, sameCharts: before.charts.every(chart => chart.isConnected),
      axialStation: getAxialFanPlacement()?.chainage, connectionGapM, models, points,
      wind: wind && { ...wind, shown: windLayer?.show, sameLayer: !!windLayer && windLayer === before.windLayer, pointsDrawn: windLayer?.get(0).length,
        vectorsDrawn: windLayer?.get(1).length, sampleVectorAlongM: along,
        rawPointsVisible: windLayer?.get(0).show,
        overviewArrows: Array.from({ length: windLayer?.get(1).length ?? 0 }, (_, index) => windLayer.get(1).get(index)).filter(vector => vector.show).length,
        streamlinesDrawn: windLayer?.get(2).length, particlesDrawn: windLayer?.get(3).length,
        pathBounds: Array.from({ length: windLayer?.get(2).length ?? 0 }, (_, index) => {
          const z = windLayer.get(2).get(index).positions.map(point => frame.displayChainage(frame.toLocal(point).z))
          return { start: Math.min(...z), end: Math.max(...z) }
        }) },
      entities: view.entities.values.filter(entity => entity.isShowing).map(entity => entity.name).filter(Boolean),
      charts: inspectVentilationCharts().map(({ owner, width, height }) => ({ owner, width, height })),
    }
  }, windRead.wind)
  report.finalScene = finalScene
  const optimized = JSON.parse(await readFile('public/data/tunnel/resident/packing.json', 'utf8')).segments[5]
  const tunnelMemory = await page.evaluate(() => {
    const { shell } = window.beforeHandoff
    return { triangles: shell.statistics.trianglesLength, geometryBytes: shell.statistics.geometryByteLength,
      textureBytes: shell.statistics.texturesByteLength }
  })
  assert.equal(tunnelMemory.triangles, optimized.triangles)
  assert.equal(tunnelMemory.geometryBytes, optimized.geometryBytes)
  assert(tunnelAssets.has('/data/tunnel/resident/tunnel005.glb') && tunnelAssets.has('/data/tunnel/optimized/concrete-4k.jpg'))
  report.tunnelOptimization = { ...tunnelMemory, requestedAssets: [...tunnelAssets].sort() }
  assert(finalScene.sameTask && finalScene.sameReview && finalScene.sameCanvas && finalScene.sameCharts)
  assert(finalScene.models.every(model => model.ready && model.shown), JSON.stringify(finalScene.models))
  assert(Math.abs(finalScene.axialStation - 3894.92) < 1e-6)
  assert(finalScene.connectionGapM < .20, JSON.stringify({ connectionGapM: finalScene.connectionGapM }))
  assert(finalScene.points.some(collection => collection.thermal && collection.count > 3000 && collection.visible))
  assert(finalScene.points.some(collection => collection.count === 60))
  assert(finalScene.wind?.shown && finalScene.wind.sameLayer)
  assert.equal(finalScene.wind.rawPointsVisible, false)
  assert(finalScene.wind.overviewArrows > 0 && finalScene.wind.overviewArrows <= 4)
  assert.equal(finalScene.wind.cellCount, finalScene.wind.pointsDrawn)
  assert.equal(finalScene.wind.vectorCount, finalScene.wind.vectorsDrawn)
  assert(finalScene.wind.pointsDrawn > 1000 && finalScene.wind.vectorsDrawn >= 35)
  assert.equal(finalScene.wind.streamlinesDrawn, finalScene.wind.streamlineCount)
  assert.equal(finalScene.wind.particlesDrawn, finalScene.wind.particleCount)
  assert(finalScene.wind.streamlinesDrawn >= 6 && finalScene.wind.particlesDrawn >= 18)
  assert(finalScene.wind.pathBounds.every(path => path.start >= 3899.99 && path.end <= 4000.001 &&
    path.end - path.start > 10))
  assert(finalScene.wind.sampleVectorAlongM > 0 && finalScene.wind.displayRange.start >= 3899.99 && finalScene.wind.displayRange.end <= 4000)
  for (const name of ['架空送风筒示意', '送风方向示意', '风筒冷却段示意', '冷水机组', '循环泵', '空气冷却器', '冷冻水供水管', '冷冻水回水管',
    '回风方向示意', '装载机示意', '自卸车示意', '出渣计划路线']) assert(finalScene.entities.includes(name), name)
  assert.equal(finalScene.entities.filter(name => name === '冷水机组').length, 1)
  for (const file of ['ceiling-jet-fan.glb', 'axial-fan.glb', 'axial-fan-duct.glb', 'cfd_cell_data_lite.json', 'cfd_arrows.json']) {
    assert(assets.has(`/data/ventilation/${file}`), file)
  }
  report.loadedAssets = [...assets].sort()
  await page.screenshot({ path: output + '/final-handoff.png' })
  assert.match(await chat('恢复完整洞壁'), /已恢复完整洞壁/)
  await sectionLegend.waitFor({ state: 'detached' })
  const closedSection = await readSection()
  assert.equal(closedSection.extraPlanes, 0)
  assert.equal(closedSection.localWindows, 0)
  assert(closedSection.sameShell && closedSection.basePlanesRetained && !closedSection.rockVisible)
  assert.match(await chat('查看围岩模型和隧道侧剖'), /已显示 YK3\+800–YK4\+083.*IV 级/)
  const reopenedSection = await readSection()
  assert.deepEqual(reopenedSection, defaultSection)
  assert.equal(await charts.filter({ visible: true }).count(), 2)
  await page.screenshot({ path: output + '/rock-and-tunnel-section.png' })
  const sectionPose = () => page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { camera } = viewerService.require()
    return [camera.positionWC, camera.directionWC, camera.upWC].flatMap(value => [value.x, value.y, value.z])
  })
  const combinedPose = await sectionPose()
  assert.match(await chat('先不要围岩'), /隧道洞壁侧剖。已隐藏围岩模型/)
  assert.equal(await sectionLegend.innerText(), '隧道洞壁侧剖')
  const tunnelOnly = await readSection()
  assert(tunnelOnly.sameShell && tunnelOnly.sameRock && tunnelOnly.shellShown && !tunnelOnly.rockVisible)
  assert.equal(tunnelOnly.localWindows, defaultSection.localWindows)
  assert((await sectionPose()).every((value, index) => Math.abs(value - combinedPose[index]) < 1e-7))
  assert.equal(await charts.filter({ visible: true }).count(), 2)
  await page.screenshot({ path: output + '/tunnel-only-section.png' })
  assert.match(await chat('加上围岩'), /围岩模型与隧道侧剖/)
  assert.deepEqual(await readSection(), defaultSection)
  assert((await sectionPose()).every((value, index) => Math.abs(value - combinedPose[index]) < 1e-7))
  report.tunnelOnly = tunnelOnly
  assert.match(await chat('只看隧道侧剖'), /隧道洞壁侧剖。已隐藏围岩模型/)
  assert.notDeepEqual(await sectionPose(), combinedPose)
  assert.equal(await windLegend.count(), 0)
  assert.equal(await thermalLegend.count(), 0)
  assert.equal(await charts.filter({ visible: true }).count(), 2)
  await page.screenshot({ path: output + '/tunnel-only-focused.png' })
  assert.match(await chat('查看围岩模型和隧道侧剖'), /围岩模型与隧道侧剖/)
  assert.deepEqual(await readSection(), defaultSection)
  assert(await windLegend.isVisible() && await thermalLegend.isVisible())
  const sideChange = await page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { scene, camera } = viewerService.require()
    const C = window.Cesium
    const { shell } = window.beforeHandoff
    const rock = window.handoffRockLayer
    const [start, nearEdge, , end] = shell.clippingPolygons.get(0).positions
    const midpoint = C.Cartesian3.midpoint(start, end, new C.Cartesian3())
    const along = C.Cartesian3.subtract(end, start, new C.Cartesian3())
    const up = C.Ellipsoid.WGS84.geodeticSurfaceNormal(midpoint)
    const normal = C.Cartesian3.normalize(C.Cartesian3.cross(along, up, new C.Cartesian3()), new C.Cartesian3())
    const plane = C.Plane.fromPointNormal(midpoint, normal)
    const pose = { destination: C.Cartesian3.clone(camera.positionWC), orientation: {
      direction: C.Cartesian3.clone(camera.directionWC), up: C.Cartesian3.clone(camera.upWC) } }
    const reflect = (vector, offset = 0) => C.Cartesian3.subtract(vector, C.Cartesian3.multiplyByScalar(plane.normal,
      2 * (C.Cartesian3.dot(vector, plane.normal) + offset), new C.Cartesian3()), new C.Cartesian3())
    const frame = () => new Promise(resolve => {
      const stop = scene.postRender.addEventListener(() => { stop(); resolve() })
      scene.requestRender()
    })
    const originalHalf = rock.get(0).show
    camera.setView({ destination: reflect(pose.destination, plane.distance),
      orientation: { direction: reflect(pose.orientation.direction), up: reflect(pose.orientation.up) } })
    await frame()
    const switchedEdge = shell.clippingPolygons.get(0).positions[1]
    const result = { rockSwitched: rock.get(0).show !== originalHalf,
      shellSwitched: C.Plane.getPointDistance(plane, nearEdge) * C.Plane.getPointDistance(plane, switchedEdge) < 0 }
    camera.setView(pose)
    await frame()
    return result
  })
  assert.deepEqual(sideChange, { rockSwitched: true, shellSwitched: true })
  if (process.env.ACCEPTANCE_SECTION_ORBIT === '1') {
    const start = Date.now()
    assert.match(await chat('环绕查看隧道侧剖'), /已慢速环绕查看围岩与隧道侧剖/)
    assert(Date.now() - start >= 6900)
    assert.match(await chat('恢复环绕前的隧道侧剖视角'), /已恢复环绕前的视角/)
  }
  assert((await read('set_task_view', { view: 'overview' })).ok)
  await sectionLegend.waitFor({ state: 'detached' })
  const sharedViewRestored = await readSection()
  assert.equal(sharedViewRestored.extraPlanes, 0)
  assert.equal(sharedViewRestored.localWindows, 0)
  assert(!sharedViewRestored.rockVisible)
  assert.match(await chat('查看围岩与隧道侧剖'), /已显示 YK3\+800–YK4\+083/)
  assert.deepEqual(await readSection(), defaultSection)
  assert.match(await chat('定位 CO 超参考线区段'), /YK3\+700–YK3\+810/)
  const outerTunnelVisible = await page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { chainageService } = await import('/src/platform/coordinates/ChainageService.ts')
    const C = window.Cesium
    const { scene } = viewerService.require()
    return [3720, 3750, 3780, 3800].some(chainage => {
      const point = chainageService.positionAt(chainage)
      return [1, 3, 5, 7].some(offset => {
        const world = C.Cartesian3.fromDegrees(point.longitude, point.latitude, point.height + offset)
        const pixel = C.SceneTransforms.worldToWindowCoordinates(scene, world)
        return pixel && scene.drillPick(pixel, 6).some(hit => hit.primitive === window.beforeHandoff.shell)
      })
    })
  })
  assert(outerTunnelVisible, 'CO 区段应保留侧剖窗口外的原始隧道')
  await page.screenshot({ path: output + '/outer-co-with-tunnel.png' })
  report.section = { geometry: sectionInfo.section, rockExtent, defaultSection, closedSection, reopenedSection, sideChange, sharedViewRestored, outerTunnelVisible }
  assert.match(await chat('查看稳态 CFD 风场'), /已定位稳态 CFD 风场.*0\.03–1\.25 m\/s.*各自独立/)
  assert(await page.evaluate(() => window.windLayer.get(0).show))
  assert.equal(await charts.filter({ visible: true }).count(), 2)
  assert.match(await chat('查看风场流线'), /已突出通风版块流线.*源风向样点/)
  assert.match(await windLegend.innerText(), /稳态流线 · 风速[\s\S]*1\.4 m\/s/)
  assert.equal(await thermalLegend.isVisible(), false)
  assert(await page.evaluate(() => {
    const lines = window.windLayer.get(2)
    return lines.show && lines.length === 6 && lines.get(0).width === 1.5 && !window.windLayer.get(3).show
  }))
  assert(await page.evaluate(() => window.beforeHandoff.blast.customShader !== window.beforeHandoff.blastShader))
  await page.screenshot({ path: output + '/steady-wind.png' })
  const lineMarkerPosition = () => page.evaluate(() => {
    const { x, y, z } = window.windLayer.get(4).get(0).position
    return [x, y, z]
  })
  const markerMoved = previous => page.waitForFunction(([x, y, z]) => {
    const position = window.windLayer.get(4).get(0).position
    return Math.hypot(position.x - x, position.y - y, position.z - z) > .5
  }, previous)
  assert.match(await chat('查看 CFD 采样点'), /已显示 1674 个 CFD 风速采样点/)
  assert(await page.evaluate(() => window.windLayer.get(0).show && !window.windLayer.get(2).show))
  assert.match(await chat('查看风向矢量'), /40 条源数据矢量/)
  assert(await page.evaluate(() => !window.windLayer.get(0).show && window.windLayer.get(1).get(0).show))
  assert.match(await chat('播放风场'), /已播放风场.*1674 个 CFD 采样点、40 支风向矢量和 6 条流线/)
  await markerMoved(await lineMarkerPosition())
  assert.match(await windLegend.innerText(), /播放中/)
  assert.match(await windLegend.innerText(), /CFD 采样点 · 矢量 · 流线/)
  assert.match(await windLegend.innerText(), /\b0\s+0\.7\s+1\.4 m\/s/)
  const windScale = await page.evaluate(async () => {
    const { velocityColor, velocityScale } = await import('/src/views/ventilation-module/cesiumVentilation.ts')
    const expected = (color, speed) => {
      const modelColor = velocityColor(speed)
      return color.red === modelColor.red && color.green === modelColor.green && color.blue === modelColor.blue
    }
    const rendered = [0, 1, 2].map(index => {
      const layer = window.windLayer.get(index)
      return Array.from({ length: layer.length }, (_, i) => layer.get(i))
    })
    return rendered.map(items => ({
      max: Math.max(...items.map(item => item.id.speedMps)),
      matches: items.every(item => expected(item.color ?? item.material.uniforms.color, item.id.speedMps)),
      atUpperLimit: items.filter(item => item.id.speedMps >= velocityScale.max).length,
    }))
  })
  assert(windScale.every(layer => layer.matches && layer.atUpperLimit === 0))
  report.windScale = windScale
  const visibleWindLayers = () => page.evaluate(() => {
    const [points, vectors, lines, , markers] = [0, 1, 2, 3, 4].map(index => window.windLayer.get(index))
    return {
      samples: points.show ? points.length : 0,
      vectors: Array.from({ length: vectors.length }, (_, index) => vectors.get(index)).filter(vector => vector.show).length,
      lines: lines.show ? lines.length : 0,
      movingMarkers: markers.show ? markers.length : 0,
    }
  })
  const combinedWind = await visibleWindLayers()
  assert.deepEqual(combinedWind, { samples: 1674, vectors: 40, lines: 6, movingMarkers: 6 })
  await page.screenshot({ path: output + '/combined-wind-playback.png' })
  assert.match(await chat('暂停播放风场'), /已暂停风场.*采样点、风向矢量和流线保留/)
  const fixedMarker = await lineMarkerPosition()
  await page.waitForTimeout(250)
  assert.deepEqual(await lineMarkerPosition(), fixedMarker)
  assert.deepEqual(await visibleWindLayers(), combinedWind)
  assert.match(await chat('继续播放风场流线'), /已播放风场.*同屏/)
  await markerMoved(fixedMarker)
  const particlePositions = () => page.evaluate(() => {
    const particles = window.windLayer.get(3)
    return Array.from({ length: particles.length }, (_, index) => {
      const { x, y, z } = particles.get(index).position
      return [x, y, z]
    })
  })
  assert.match(await chat('查看动态粒子'), /已突出动态粒子/)
  await page.screenshot({ path: output + '/wind-particles.png' })
  assert.match(await chat('暂停动态粒子'), /已暂停动态粒子/)
  const paused = await particlePositions()
  await page.waitForTimeout(350)
  assert.deepEqual(await particlePositions(), paused)
  assert.match(await chat('继续播放动态粒子'), /已继续播放动态粒子/)
  await page.waitForFunction(previous => {
    const point = window.windLayer.get(3).get(0).position
    return Math.hypot(point.x - previous[0], point.y - previous[1], point.z - previous[2]) > .10
  }, paused[0])
  const windStatus = await read('review_blast_air', { mode: 'inspect', target: 'wind-field' })
  assert.deepEqual(windStatus.windView, { focus: 'particles', animated: true, streamlinePlayback: 'paused' })
  report.motion = { paused: true, resumedAlongPath: true, streamlinePauseAndResume: true, combinedWind, view: windStatus.windView }
  assert.match(await chat('查看送风全段'), /已定位送风全段/)
  await page.screenshot({ path: output + '/supply-route.png' })

  assert.match(await chat('定位轴流风机和近机风筒'), /已定位.*轴流风机/)
  await page.screenshot({ path: output + '/supply-fan.png' })
  assert.match(await chat('定位制冷站'), /已定位制冷站/)
  await page.screenshot({ path: output + '/cooling-station.png' })
  assert.match(await chat('查看第 600 秒的温度场'), /已定位三维温度场.*31\.91 °C/)
  assert.equal(await windLegend.isVisible(), false)
  assert(await page.evaluate(() => !window.windLayer.show))
  const focusedThermal = await page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { temperatureColor } = await import('/src/views/ventilation-module/cesiumVentilation.ts')
    const { scene } = viewerService.require()
    const C = window.Cesium
    const points = Array.from({ length: scene.primitives.length }, (_, i) => scene.primitives.get(i)).find(layer =>
      layer instanceof C.PointPrimitiveCollection && layer.length > 0 && layer.get(0).id?.kind === 'thermal')
    const sample = points?.get(0)
    return { count: points?.show ? points.length : 0, originalPalette: !!sample &&
      C.Color.equals(sample.color, temperatureColor(sample.id.temperature, .78)) }
  })
  assert(focusedThermal.count > 3000 && focusedThermal.originalPalette)
  report.focusedThermal = focusedThermal
  await page.screenshot({ path: output + '/thermal-chart.png' })
  const temperatureChart = page.locator('[data-ventilation-owner="ventilation.blast-thermal-review"]')
  const readThermalFrame = seconds => page.waitForFunction(time => document
    .querySelector('[data-ventilation-owner="ventilation.blast-thermal-review"]')?.dataset.airReading?.includes(`t=${time} s`), seconds)
  assert.match(await chat('播放第 600 秒的温度场'), /从第 600 秒按已有时间片播放温度场/)
  const cameraPose = () => page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { positionWC, directionWC } = viewerService.require().camera
    return [positionWC.x, positionWC.y, positionWC.z, directionWC.x, directionWC.y, directionWC.z]
  })
  const playbackPose = await cameraPose()
  await readThermalFrame(800)
  assert((await cameraPose()).every((value, index) => Math.abs(value - playbackPose[index]) < 1e-7))
  assert.match(await thermalLegend.innerText(), /播放中 · 800 s/)
  await page.screenshot({ path: output + '/thermal-playback.png' })
  assert.match(await chat('暂停播放温度场'), /温度场停在第 800 秒/)
  await page.waitForTimeout(1950)
  assert.match(await temperatureChart.getAttribute('data-air-reading'), /t=800 s/)
  assert.match(await chat('继续播放温度场'), /从第 800 秒按已有时间片播放温度场/)
  await readThermalFrame(1000)
  await page.waitForFunction(() => !document.querySelector('[data-testid="thermal-field-legend"]')?.textContent?.includes('播放中'))
  report.thermalPlayback = { frames: [600, 800, 1000], pauseAndResume: true, stableCamera: true }
  assert.match(await chat('查看第 600 秒的温度场'), /31\.91 °C/)
  assert.match(await chat('查看出口温度'), /31\.91 °C/)
  assert.equal(await panel.getAttribute('data-stage'), 'handoff')
  assert(await page.locator('[data-ventilation-owner="ventilation.blast-thermal-review"]').isVisible())
  assert(await page.locator('[data-ventilation-owner="ventilation.return-air-comparison"]').isVisible())
  assert.match(await chat('查看第 60 秒 40 m³/s 的 CO 回风沿程'), /第 60 秒/)
  const baseline = await read('review_mucking_dispatch', {})
  assert.equal(baseline.at?.label, '交接')
  assert.deepEqual(baseline.routeAir.overlap, [{ start: 3956, end: 3985 }])
  assert.match(await chat('查看第 60 秒 70 m³/s 的 CO 回风沿程'), /第 60 秒/)
  const increased = await read('review_mucking_dispatch', {})
  assert.deepEqual(increased.routeAir.overlap, [{ start: 3956, end: 3960 }])
  assert.deepEqual(increased.air.wind, windRead.wind)
  assert.deepEqual(baseline.air.wind, windRead.wind)
  assert.equal(increased.fieldDispatch, 'unconfirmed')
  assert.match(await chat('定位出渣路线'), /YK3\+956–YK3\+960/)
  await page.screenshot({ path: output + '/route-overlap.png' })
  assert.match(await chat('回看通风数值'), /420|第 60 秒/)
  assert.match(await chat('回看爆后断面'), /已定位爆后断面/)
  assert.match(await chat('回看排烟与监测'), /回风示例第 60 秒/)
  assert.match(await chat('查看车辆待命'), /车辆待命/)
  assert.match(await chat('查看装运车辆'), /装运位置预演/)
  assert.match(await chat('回看最终场景'), /交接总览/)
  assert.equal(await panel.getAttribute('data-stage'), 'handoff')
  assert.equal(await charts.count(), 4)
  report.followUps = { baseline: baseline.routeAir, increased: increased.routeAir, stage: await panel.getAttribute('data-stage') }

  assert.match(await chat('查看风筒出口附近第 600 秒的风速和温度'), /YK3\+981–YK3\+987.*90 个同位置样点.*0\.77–1\.17 m\/s.*22\.8–35\.8 °C/)
  const localPlot = page.getByTestId('local-air-window')
  await localPlot.waitFor()
  assert.equal(await charts.count(), 5)
  assert.equal(await charts.filter({ visible: true }).count(), 2)
  assert(await page.locator('[data-ventilation-owner="ventilation.return-air-comparison"]').isVisible())
  const localPlotArea = localPlot.locator('[data-ventilation-chart-canvas]')
  const rect = await localPlotArea.boundingBox()
  const pixel = await page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { captureVentilationFrame } = await import('/src/views/ventilation-module/spatialFrame.ts')
    const { primitives } = viewerService.require().scene
    const C = window.Cesium
    const points = Array.from({ length: primitives.length }, (_, i) => primitives.get(i)).find(layer => layer instanceof C.PointPrimitiveCollection &&
      layer.length && layer.get(0).id?.kind === 'blast-local-air-sample')
    window.localAirPoints = points
    const transform = captureVentilationFrame(true)
    const { x, y } = transform.toLocal(points.get(Math.floor(points.length / 2)).position)
    const moduleUrl = performance.getEntriesByType('resource').map(resource => resource.name)
      .find(name => new URL(name).pathname.endsWith('/echarts.js'))
    const { getInstanceByDom } = await import(moduleUrl)
    const surface = document.querySelector('[data-testid="local-air-window"] [data-ventilation-chart-canvas]')
    return getInstanceByDom(surface).convertToPixel({ seriesIndex: 0 }, [x, y])
  })
  assert(rect)
  await page.screenshot({ path: output + '/local-air-window.png' })
  await page.mouse.click(rect.x + pixel[0], rect.y + pixel[1])
  await page.waitForFunction(() => !!document.querySelector('[data-testid="local-air-window"]')?.dataset.airSample, undefined, { timeout: 5000 })
  const windowRead = (await read('review_blast_air', { mode: 'inspect', target: 'local-air-window' })).localAir
  const selectedIndex = Number(await localPlot.getAttribute('data-air-sample'))
  assert.equal(windowRead.selected.index, selectedIndex)
  assert(await page.evaluate(() => window.localAirPoints.get(window.localAirPoints.length - 1).show))
  await page.mouse.move(rect.x - 24, rect.y - 32)
  await page.waitForTimeout(150)
  await page.screenshot({ path: output + '/local-air-window.png' })
  const hit = await page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const C = window.Cesium
    const { canvas, scene } = viewerService.require()
    const bounds = canvas.getBoundingClientRect()
    const points = window.localAirPoints
    const previous = points.get(points.length - 1).position
    for (let i = 0; i < points.length - 1; i++) {
      if (C.Cartesian3.equals(points.get(i).position, previous)) continue
      const p = C.SceneTransforms.worldToWindowCoordinates(scene, points.get(i).position)
      if (!p || document.elementFromPoint(p.x + bounds.left, p.y + bounds.top) !== canvas) continue
      const front = scene.drillPick(p, 6).find(pick => pick.id?.kind === 'blast-local-air-sample')
      if (front?.id?.index === i) return { x: p.x + bounds.left, y: p.y + bounds.top }
    }
  })
  assert(hit, '应能在三维视窗点选局部风温样点')
  await page.mouse.click(hit.x, hit.y)
  await page.waitForFunction(index => Number(document.querySelector('[data-testid="local-air-window"]')?.dataset.airSample) !== index, selectedIndex)
  const fromScene = (await read('review_blast_air', { mode: 'inspect', target: 'local-air-window' })).localAir
  assert.equal(fromScene.selected.index, Number(await localPlot.getAttribute('data-air-sample')))
  assert.notEqual(fromScene.selected.index, selectedIndex)
  assert.match(await chat('查看风筒出口附近第 250 秒的风速和温度'), /请选择现有的热场时间片/)
  assert.deepEqual((await read('review_blast_air', { mode: 'inspect', target: 'local-air-window' })).localAir, fromScene)
  if (process.env.ACCEPTANCE_FINAL_FAILURE === '1') {
    const mismatchedRoute = '**/data/ventilation/cfd_transient_t800s.json'
    const mismatchedField = JSON.parse(await readFile('public/data/ventilation/cfd_transient_t800s.json', 'utf8'))
    mismatchedField.x[200] += .02
    await page.route(mismatchedRoute, route => route.fulfill({ json: mismatchedField }))
    assert.match(await chat('查看风筒出口附近第 800 秒的风速和温度'), /采样坐标未通过同点核对/)
    assert.deepEqual((await read('review_blast_air', { mode: 'inspect', target: 'local-air-window' })).localAir, fromScene)
    assert.equal((await read('review_mucking_dispatch', {})).air.temperature.seconds, 600)
    await page.unroute(mismatchedRoute)
    assert.match(await chat('查看风筒出口附近第 800 秒的风速和温度'), /近似热场第 800 秒/)
    report.localRecovery = { wrongGridRejected: true, priorViewPreserved: true, sameTaskRetry: true }
  }
  assert.match(await chat('查看当前风温窗口第 400 秒'), /YK3\+981–YK3\+987.*第 400 秒/)
  const sameCellLater = (await read('review_blast_air', { mode: 'inspect', target: 'local-air-window' })).localAir
  assert.equal(sameCellLater.selected.index, fromScene.selected.index)
  assert.equal(sameCellLater.selected.speedMps, fromScene.selected.speedMps)
  assert.notEqual(sameCellLater.selected.temperatureC, fromScene.selected.temperatureC)
  assert.match(await chat('查看 YK3+978 第 200 秒的温度场'), /已显示 YK3\+978 的风温样点.*YK3\+975–YK3\+981.*105 个同位置样点.*第 200 秒/)
  const earlierWindow = (await read('review_blast_air', { mode: 'inspect', target: 'local-air-window' })).localAir
  assert.equal(earlierWindow.seconds, 200)
  assert.equal(earlierWindow.center, 3978)
  assert.notEqual(earlierWindow.temperatureC.mean, windowRead.temperatureC.mean)
  assert.match(await localPlot.innerText(), /YK3\+978 断面 · t=200 s/)
  assert.match(await thermalLegend.innerText(), /YK3\+978 局部温度采样[\s\S]*200 s/)
  await page.screenshot({ path: output + '/station-section-3978.png' })
  assert.match(await chat('查看当前风温窗口第 600 秒'), /YK3\+975–YK3\+981.*第 600 秒/)
  assert.match(await chat('查看 YK3+880 第 200 秒的温度场'), /局部风温窗口超出当前右洞风场展示范围/)
  assert.match(await localPlot.innerText(), /YK3\+978 断面 · t=600 s/)
  assert.match(await chat('查看风筒出口附近第 600 秒的风速和温度'), /YK3\+981–YK3\+987/)
  assert.match(await chat('回看最终场景'), /已定位交接总览/)
  assert(await page.evaluate(() => window.beforeHandoff.blast.customShader === window.beforeHandoff.blastShader))
  assert.equal(await localPlot.isVisible(), false)
  assert(await page.locator('[data-ventilation-owner="ventilation.cooling-comparison"]').isVisible())
  assert.match(await chat('查看当前风温窗口第 600 秒'), /YK3\+981–YK3\+987/)
  assert(await localPlot.isVisible())
  assert.match(await chat('查看制冷对照'), /24\.21 °C/)
  assert.equal(await localPlot.isVisible(), false)
  assert.equal(await charts.filter({ visible: true }).count(), 2)
  report.localAir = { outlet: windowRead, fromScene: fromScene.selected, sameCellLater: sameCellLater.selected,
    earlierWindow, sharedPointSelected: true, retainedWindow: true, invalidStationPreservedViewport: true,
    overviewRestored: true, returnedToCooling: true }

  const visualGoalStatus = page.getByTestId('air-visual-goal')
  const setFrame = (caseId) => read('review_blast_air', {
    mode: 'return-air', pollutant: 'co', caseId, seconds: 420, chartView: 'time',
  })
  const originalFrame = await setFrame('baseline')
  assert(originalFrame.ok)
  const originalPose = await sectionPose()
  const originalSection = await readSection()
  const shellWindow = () => page.evaluate(() => {
    const { shell } = window.beforeHandoff
    return { alpha: shell.color.alpha, opaque: shell.customShader?.translucencyMode === window.Cesium.CustomShaderTranslucencyMode.OPAQUE,
      corners: shell.clippingPolygons?.get(0).positions.map(point => [point.x, point.y, point.z]) }
  })
  const originalWindow = await shellWindow()
  const rockLayers = () => page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { primitives } = viewerService.require().scene
    return Array.from({ length: primitives.length }, (_, i) => primitives.get(i)).filter(layer =>
      layer instanceof window.Cesium.PrimitiveCollection && layer.length === 2 &&
      layer.get(0).appearance?.material?.type === 'ExcavationCutawayRock').map(layer => ({
        visible: layer.show, original: layer === window.handoffRockLayer,
        halvesShown: [0, 1].filter(index => layer.get(index).show).length,
      }))
  })
  const assertVisualTunnel = async visual => {
    assert(visual.section.start < visual.range.start && visual.section.end > visual.range.end)
    assert.notEqual(visual.section.rockVisible, false)
    const context = await readSection()
    assert(context.sameShell && context.shellShown && context.basePlanesRetained && !context.rockVisible)
    assert.equal(context.localWindows, 1)
    const rocks = await rockLayers()
    assert.equal(rocks.length, 2)
    assert(rocks.some(rock => rock.visible && !rock.original && rock.halvesShown === 1))
    assert(rocks.some(rock => !rock.visible && rock.original))
    const window = await shellWindow()
    assert.equal(window.alpha, 1)
    assert.equal(window.opaque, true)
    assert.notDeepEqual(window.corners, originalWindow.corners)
    return { ...context, ...window, rocks }
  }
  const originalChart = page.locator('[data-ventilation-owner="ventilation.return-air-comparison"]')
  assert.match(await chat('核对送风布置'), /送风布置.*风筒出口和掌子面/)
  assert.match(await visualGoalStatus.innerText(), /送风布置/)
  const supplyVisual = await read('review_blast_air', { mode: 'inspect', visualGoal: 'supply-layout' })
  assert.equal(supplyVisual.visual.strategy, 'equipment-and-outlet')
  assert(supplyVisual.visual.after.every(anchor => anchor.inView), JSON.stringify(supplyVisual.visual))
  assert.equal(supplyVisual.visual.reframed, false)
  const supplyTunnel = await assertVisualTunnel(supplyVisual.visual)
  assert.equal(await charts.filter({ visible: true }).count(), 2)
  await page.screenshot({ path: output + '/visual-goal-supply-layout.png' })
  await page.evaluate(async range => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { chainageService } = await import('/src/platform/coordinates/ChainageService.ts')
    const { fitTaskCameraToViewport } = await import('/src/platform/tasks/TaskViewport.ts')
    const { captureReviewCamera } = await import('/src/platform/tasks/ConstructionReviewScene.ts')
    const viewer = viewerService.require()
    const C = window.Cesium
    window.restoreSupplyDetail = captureReviewCamera(viewer)
    const outline = [range.start, range.end].flatMap(at => {
      const station = chainageService.positionAt(at)
      return [0, 10].map(height => C.Cartesian3.fromDegrees(station.longitude, station.latitude, station.height + height))
    })
    const sphere = C.BoundingSphere.fromPoints(outline)
    const station = chainageService.positionWithHeadingAt((range.start + range.end) / 2)
    viewer.camera.viewBoundingSphere(sphere, new C.HeadingPitchRange(station.heading + 1.1, -.28, sphere.radius * 3.5))
    viewer.camera.lookAtTransform(C.Matrix4.IDENTITY)
    fitTaskCameraToViewport(viewer, sphere, outline)
  }, supplyVisual.visual.range)
  await page.waitForTimeout(250)
  await page.screenshot({ path: output + '/visual-goal-supply-detail.png' })
  await page.evaluate(() => window.restoreSupplyDetail())
  assert.match(await chat('判读当前回风浓度影响范围'), /420 秒、40 m³\/s 的超参考线采样区/)
  assert.match(await visualGoalStatus.innerText(), /回风浓度/)
  const impact = await read('review_blast_air', { mode: 'inspect', visualGoal: 'concentration-impact' })
  const visualBoundaryCount = () => page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    return viewerService.require().entities.values.filter(entity => entity.name === '回风判读区段边界').length
  })
  assert.equal(await visualBoundaryCount(), 2)
  await page.waitForFunction(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const viewer = viewerService.require()
    const markers = viewer.entities.values.filter(entity => entity.name === '回风判读区段边界')
    return markers.length === 2 && markers.every(marker => marker.label.show?.getValue(viewer.clock.currentTime) !== false)
  })
  assert.equal(impact.visual.strategy, 'above-reference-segment')
  assert.equal(impact.visual.reading.chartView, 'profile')
  assert.equal(impact.taskId, finalScene.taskId)
  assert(impact.visual.after.every(anchor => anchor.inView), JSON.stringify(impact.visual))
  assert.match(await originalChart.getAttribute('data-air-reading'), /CO · t=420 s.*40 m³\/s/)
  assert.equal(impact.visual.reading.chainage, originalFrame.state.chainage)
  const impactTunnel = await assertVisualTunnel(impact.visual)
  assert.notDeepEqual(impactTunnel.corners, supplyTunnel.corners)
  await page.screenshot({ path: output + '/visual-goal-concentration.png' })
  assert.match(await chat('恢复通风判读前画面'), /已恢复通风判读前的机位与图层/)
  await visualGoalStatus.waitFor({ state: 'detached' })
  assert.equal(await visualBoundaryCount(), 0)
  assert((await sectionPose()).every((value, i) => Math.abs(value - originalPose[i]) < 1e-7))
  assert.equal((await read('review_blast_air', { mode: 'inspect' })).state.chartView, 'time')
  assert.deepEqual(await readSection(), originalSection)
  assert.deepEqual(await shellWindow(), originalWindow)
  assert.deepEqual(await rockLayers(), [{ visible: true, original: true, halvesShown: 1 }])
  assert((await setFrame('increased')).ok)
  const noAboveReference = await read('review_blast_air', { mode: 'inspect', visualGoal: 'concentration-impact' })
  assert.equal(noAboveReference.visual.strategy, 'sample-profile')
  assert.equal(noAboveReference.visual.reading.seconds, 420)
  assert.equal(noAboveReference.visual.reading.caseId, 'increased')
  assert.equal(noAboveReference.visual.reading.aboveReferenceM.length, 0)
  assert.equal(await visualBoundaryCount(), 2)
  const fullTunnel = await assertVisualTunnel(noAboveReference.visual)
  assert.equal(await charts.filter({ visible: true }).count(), 2)
  assert.equal((await read('review_blast_air', { mode: 'inspect', visualGoal: 'restore' })).visual.restored, true)
  assert.equal(await visualBoundaryCount(), 0)
  assert.deepEqual(await shellWindow(), originalWindow)
  assert.deepEqual(await rockLayers(), [{ visible: true, original: true, halvesShown: 1 }])
  report.visualGoals = { supply: supplyVisual.visual, impact: impact.visual, noAboveReference: noAboveReference.visual,
    supplyTunnel, impactTunnel, fullTunnel, restoredCameraAndChart: true }

  await chat('复位当前任务场景，释放本次任务模型并恢复主场景。')
  await panel.waitFor({ state: 'detached' })
  assert.equal(await charts.count(), 0)
  const released = await page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    const { getActiveJetFan, getActiveAxialFan, getActiveAxialFanDuct } = await import('/src/modules/ventilation/axial-fan-resource.ts')
    const { currentBlastAirReview } = await import('/src/platform/tasks/BlastAirReview.ts')
    const { screenSpaceEventRegistry } = await import('/src/platform/input/ScreenSpaceEventRegistry.ts')
    const view = viewerService.require()
    return { sameCanvas: view.canvas === window.beforeHandoff.canvas,
      airGone: !currentBlastAirReview(window.beforeHandoff.taskId),
      windGone: window.windLayer.isDestroyed(),
      rockGone: window.handoffRockLayer.isDestroyed(),
      localAirGone: window.localAirPoints.isDestroyed() && !screenSpaceEventRegistry.get('task.local-air-window-pick'),
      fanModelsGone: !getActiveJetFan() && !getActiveAxialFan() && !getActiveAxialFanDuct(),
      airPickHandlersGone: !screenSpaceEventRegistry.get('task.return-air-pick') && !screenSpaceEventRegistry.get('task.cooling-comparison-pick'),
      objectsGone: view.entities.values.every(entity => !['出渣计划路线', '冷水机组', '架空送风筒示意'].includes(entity.name)),
    }
  })
  const residency = await page.evaluate(async () => {
    const { getLoadedTunnelSegmentIndices, getVisibleTunnelSegmentIndices, getTunnelGlbSegment } = await import('/src/utils/Common/DrawLine.ts')
    return { loaded: getLoadedTunnelSegmentIndices(), visible: getVisibleTunnelSegmentIndices(),
      same: window.residentTunnelModels.every((model, index) => model === getTunnelGlbSegment(index)) }
  })
  assert(residency.same && residency.loaded.length === 17 && residency.visible.length === 17)
  assert.equal(tunnelRequests.size, 17)
  assert([...tunnelRequests.values()].every(count => count === 1))
  report.residentTunnel = residency
  assert(Object.values(released).every(Boolean), JSON.stringify(released))
  report.released = released
  if (process.env.ACCEPTANCE_FINAL_FAILURE === '1') {
    const source = '**/data/ventilation/yk4000-cooling-comparison.json'
    const windSource = '**/data/ventilation/cfd_arrows.json'
    await page.route(source, route => route.fulfill({ json: { schema: 1, frames: [] } }))
    await page.route(windSource, route => route.fulfill({ json: { meta: {}, x: [] } }))
    await chat('仅启动。请做 YK4+000 爆后排烟与出渣交接复盘。')
    await chat('查看排烟与监测')
    const partial = await chat('查看出渣交接')
    assert.match(partial, /制冷对照未就绪/)
    assert.match(partial, /稳态 CFD 风场未就绪/)
    assert.equal(await windLegend.count(), 0)
    assert.equal(await panel.getAttribute('data-stage'), 'handoff')
    assert.equal(await charts.filter({ visible: true }).count(), 2)
    assert(await page.locator('[data-ventilation-owner="ventilation.blast-thermal-review"]').isVisible())
    assert(await page.locator('[data-ventilation-owner="ventilation.return-air-comparison"]').isVisible())
    await page.unroute(source)
    assert.match(await chat('查看制冷对照'), /24\.21 °C/)
    assert.equal(await panel.getAttribute('data-stage'), 'handoff')
    assert.equal(await charts.count(), 4)
    assert(await page.locator('[data-ventilation-owner="ventilation.cooling-comparison"]').isVisible())
    await page.unroute(windSource)
    assert.match(await chat('查看稳态 CFD 风场'), /已定位稳态 CFD 风场/)
    assert(await windLegend.isVisible())
    assert.equal(await panel.getAttribute('data-stage'), 'handoff')
    await chat('复位当前任务场景，释放本次任务模型并恢复主场景。')
    await panel.waitFor({ state: 'detached' })
    report.partialRecovery = { fallbackCharts: 2, recoveredInHandoff: true, windRecoveredInHandoff: true, warning: partial }
  }
  assert.deepEqual(report.pageErrors, [])
  assert.equal(await page.locator('.cesium-widget-errorPanel').count(), 0)
  report.passed = true
} catch (error) {
  report.failure = String(error.stack ?? error)
  throw error
} finally {
  await writeFile(output + '/report.json', JSON.stringify(report, null, 2))
  await browser.close()
}
