import { chromium } from 'playwright-core'

const progress = { requests: [], responses: [], errors: [], taskId: null, database: null }
const watchdog = setTimeout(() => {
  console.error('Browser verification exceeded the overall time limit', JSON.stringify(progress))
  process.exit(124)
}, Number(process.env.BROWSER_TIMEOUT_MS || 150_000))
watchdog.unref()

const appUrl = process.env.BROWSER_APP_URL || 'http://localhost:5173'
const apiPort = process.env.BROWSER_API_PORT || '3000'
const scenario = process.env.BROWSER_SCENARIO || 'hardness-support'
const scenarios = {
  'hardness-support': '在 YK1+346 同屏展示 TSP 围岩坚硬度和新模块 ZZ-Va 支护组合',
  'construction-task': 'YK1+346 即将进行初期支护施工交底，请把岩体坚硬程度和新模块支护布置放到同一场景查看',
  'modeler-support': '在 YK1+346 主场景展示新支护模块的 ZZ-Va 支护组合',
  'alternating-support': '在 YK1+346 附近 50 米交替装配 ZZ-Va 和 Z-PM 支护，查看施工段的支护布置',
  'support-handover': 'YK1+346 初期支护施工交底，需要核对前后 50 米连续作业段内两种已接入断面的衔接布置',
  'design-grade': '在 YK1+346 展示设计围岩等级模型',
  'steel-frame': '在 YK1+346 只展示新模块 ZZ-IVa 支护断面',
  tem: '在 YK2+244 展示瞬变电磁视电阻率模型',
  co: 'YK1+346 爆破后通风复核，需要查看 CO 扩散分析结果',
  'vent-flow': 'YK4+000 正在进行隧道通风检查。请在主场景保留该段隧道，装配稳态风场，展示 CFD 计算点、风向矢量、流线和动态粒子，并把视角定位到风场中部。',
  'vent-support': '请构建 YK4+000 的施工通风场景，同屏展示目标段隧道、稳态风场和 ZZ-Va 支护断面，方便检查风流与支护的空间关系。',
  'vent-blast': 'YK4+000 爆破后通风复核，请同屏展示右洞稳态风场、爆后点云和炮孔，检查它们的空间关系。',
  'blast-cloud': 'YK1+346 爆破后复核，请展示爆后点云和炮孔布置',
  'tsp-vp': 'YK2+244 超前地质预报交底，请查看前方岩体纵波速度 Vp 分布',
  'tem-water': 'YK2+244 掌子面富水风险研判，请查看瞬变电磁富水解释结果',
  integrity: '在 YK2+244 展示 TSP 围岩完整度模型',
  'fusion-grade': '在 YK2+244 展示物探融合围岩等级模型',
  'missing-mileage': '展示围岩完整度模型',
  'plan-only': '先给我 YK1+346 的新模块 ZZ-Va 支护组合展示计划，不执行',
}
if (!scenarios[scenario]) throw new Error(`Unknown browser scenario: ${scenario}`)
const apiUrl = new URL(appUrl)
apiUrl.port = apiPort
const health = await fetch(new URL('/api/ai-agent/health', apiUrl)).then(response => response.json())
if (health.provider !== 'deepseek' || !health.hasApiKey) {
  throw new Error('Browser verification requires the isolated DeepSeek backend')
}

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})

try {
  // The contract check exercises dispatch and persistence; software WebGL at
  // full desktop resolution adds a large unrelated ray-marching load.
  const page = await browser.newPage({ viewport: {
    width: Number(process.env.BROWSER_WIDTH || 1100),
    height: Number(process.env.BROWSER_HEIGHT || 720),
  }, deviceScaleFactor: 1 })
  const errors = []
  const chatStatuses = []
  let taskRunsCreated = 0
  let createdTaskId = null
  let databasePollStarted = false
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') {
      errors.push(message.text())
      progress.errors.push(message.text().slice(0, 200))
    }
  })
  page.on('response', response => {
    if (response.url().includes('/api/ai-agent/chat')) chatStatuses.push(response.status())
    if (/ai-agent\/chat|task-snapshots|tsp_actual|geophysical_tem/.test(response.url())) {
      progress.responses.push({ status: response.status(), path: new URL(response.url()).pathname })
    }
  })
  page.on('request', request => {
    if (/ai-agent\/chat|task-snapshots|tsp_actual|geophysical_tem/.test(request.url())) {
      progress.requests.push(new URL(request.url()).pathname)
    }
    if (request.method() === 'POST' && request.url().endsWith('/api/ai-agent/task-runs')) {
      taskRunsCreated++
      createdTaskId = request.postDataJSON()?.task?.taskId ?? null
      progress.taskId = createdTaskId
      if (createdTaskId && !databasePollStarted) {
        databasePollStarted = true
        const endpoint = new URL(`/api/ai-agent/task-runs/${encodeURIComponent(createdTaskId)}/snapshots`, apiUrl)
        const poll = async () => {
          try {
            const response = await fetch(endpoint)
            if (response.ok) {
              const snapshots = await response.json()
              const latest = snapshots.at(-1)
              if (latest) progress.database = {
                status: latest.workflow_state?.status,
                completed: latest.workflow_state?.completed,
                total: latest.workflow_state?.total,
                loaded: latest.resources?.filter(item => item.status === 'loaded').length,
              }
            }
          } catch (error) {
            progress.database = { error: String(error) }
          }
          if (progress.database?.status !== 'completed') {
            const timer = setTimeout(poll, 2000)
            timer.unref()
          }
        }
        poll()
      }
    }
  })
  await page.route(`${appUrl}/api/**`, route => {
    const url = new URL(route.request().url())
    url.port = apiPort
    return route.continue({ url: url.toString() })
  })

  await page.goto(appUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
  try {
    if (!(await page.locator('.agent-input').isVisible())) {
      await page.locator('.agent-fab').click({ timeout: 15_000 })
    }
  } catch (error) {
    console.error('Agent entry unavailable', JSON.stringify({ errors, body: (await page.locator('body').innerText()).slice(0, 800) }))
    throw error
  }
  const repliesBefore = await page.locator('.agent-messages .msg-row.assistant .msg-bubble').count()
  await page.locator('.agent-input').fill(scenarios[scenario])
  await page.locator('.send-btn').click()
  let timedOut = false
  try {
    await page.waitForFunction(({ currentScenario, repliesBefore }) => {
      const replies = [...document.querySelectorAll('.agent-messages .msg-row.assistant .msg-bubble')]
        .map(el => el.textContent ?? '')
      if (replies.length <= repliesBefore) return false
      if (replies.slice(repliesBefore).some(text => /场景装配未完成|加载超时|执行失败/.test(text))) return true
      if (currentScenario === 'missing-mileage') return replies.slice(repliesBefore).some(text => /里程|YK/.test(text))
      if (currentScenario === 'plan-only') return replies.slice(repliesBefore).some(text => /计划|方案|步骤/.test(text))
      const mileage = document.querySelector('.agent-assembly-info h2')?.textContent?.trim()
      const resources = [...document.querySelectorAll('.agent-assembly-info li')].map(el => el.textContent ?? '')
      if (currentScenario === 'tem') return mileage === 'YK2+244' && resources.some(text => text.includes('TEM'))
      if (currentScenario === 'co') return mileage === 'YK1+346' && resources.some(text => text.includes('CO'))
      if (['vent-flow', 'vent-support', 'vent-blast'].includes(currentScenario)) return mileage === 'YK4+000' && resources.some(text => text.includes('流线'))
      if (currentScenario === 'blast-cloud') return mileage === 'YK1+346' && resources.some(text => text.includes('点云'))
      if (currentScenario === 'tsp-vp') return mileage === 'YK2+244' && resources.some(text => text.includes('Vp'))
      if (currentScenario === 'tem-water') return mileage === 'YK2+244' && resources.some(text => text.includes('富水'))
      if (currentScenario === 'integrity') return mileage === 'YK2+244' && resources.some(text => text.includes('完整度'))
      if (currentScenario === 'fusion-grade') return mileage === 'YK2+244' && resources.some(text => text.includes('融合'))
      if (currentScenario === 'design-grade') return mileage === 'YK1+346' && resources.some(text => text.includes('设计'))
      if (currentScenario === 'steel-frame') return mileage === 'YK1+346' && resources.some(text => text.includes('ZZ-IVa'))
      if (currentScenario === 'modeler-support') return mileage === 'YK1+346' && resources.some(text => text.includes('ZZ-Va'))
      if (currentScenario === 'alternating-support' || currentScenario === 'support-handover') return mileage === 'YK1+346' && resources.some(text => text.includes('ZZ-Va / Z-PM'))
      return mileage === 'YK1+346' && resources.length >= 2
    }, { currentScenario: scenario, repliesBefore }, { timeout: 180_000 })
  } catch {
    timedOut = true
  }
  if (scenario === 'missing-mileage' || scenario === 'plan-only') {
    await page.locator('.msg-bubble.streaming').waitFor({ state: 'hidden', timeout: 15_000 })
  }
  if ((scenario === 'modeler-support' && process.env.WAIT_TUNNEL_READY === '1') || ['alternating-support', 'support-handover'].includes(scenario)) {
    await page.waitForFunction(async () => {
      const { getVisibleTunnelSegmentIndices } = await import('/src/utils/Common/DrawLine.ts')
      const indices = getVisibleTunnelSegmentIndices()
      return indices.length === 1 && indices[0] === 0
    }, null, { timeout: 90_000 }).catch(() => {})
  }
  if (['alternating-support', 'support-handover'].includes(scenario)) {
    await page.waitForFunction(async () => {
      const { resourceRegistry } = await import('/src/platform/resources/ResourceRegistry.ts')
      const { getTunnelGlbSegment } = await import('/src/utils/Common/DrawLine.ts')
      const support = resourceRegistry.get('support.alternating-zz-va-z-pm')?.getEnhanceTargets?.()[0]?.object
      return !!support?.ready && !!getTunnelGlbSegment(0)?.ready
    }, null, { timeout: 90_000 })
  }
  const snapshot = await page.evaluate(() => {
    return {
      assemblyMileage: document.querySelector('.agent-assembly-info h2')?.textContent?.trim() ?? null,
      assemblyResources: [...document.querySelectorAll('.agent-assembly-info li')].map(el => el.textContent?.trim()),
      assemblyInfoText: document.querySelector('.agent-assembly-info')?.textContent?.trim() ?? null,
      assemblyBottomText: document.querySelector('.agent-assembly-bottom')?.textContent?.trim() ?? null,
      assistantMessages: [...document.querySelectorAll('.agent-messages .msg-row.assistant .msg-bubble')].map(el => el.textContent?.trim()),
      chatText: document.querySelector('.agent-messages')?.textContent?.slice(-1500) ?? null,
      toolStatus: document.querySelector('.tool-status')?.textContent?.trim() ?? null,
      viewerInstanceId: document.querySelector('[data-viewer-instance-id]')?.getAttribute('data-viewer-instance-id') ?? null,
      cesiumCanvasCount: document.querySelectorAll('.cesium-widget canvas').length,
      volumeOverlay: (() => {
        const host = document.querySelector('#volume-container')
        const canvas = document.querySelector('#volume-canvas')
        const rect = host?.getBoundingClientRect()
        return { display: host ? getComputedStyle(host).display : null,
          width: rect?.width ?? 0, height: rect?.height ?? 0,
          canvasWidth: canvas?.width ?? 0, canvasHeight: canvas?.height ?? 0 }
      })(),
    }
  })
  if (['vent-flow', 'vent-support', 'vent-blast'].includes(scenario)) {
    snapshot.flowLayers = await page.evaluate(async () => {
      const { layers } = await import('/src/views/ventilation-module/cesiumVentilation.ts')
      return { cfdPoints: layers.points?.length ?? 0, vectors: layers.arrows?.length ?? 0,
        streamlines: layers.streamlines?.length ?? 0, particles: layers.particles?.length ?? 0,
        leftPointCount: layers.points ? Array.from({ length: layers.points.length }, (_, i) => layers.points.get(i).id)
          .filter(id => id?.tunnel === 'left').length : 0,
        leftParticleCount: layers.particleState.filter(state => state.tube === 'left').length,
        pointsVisible: layers.points?.show ?? false, vectorsVisible: layers.arrows?.show ?? false,
        streamlinesVisible: layers.streamlines?.show ?? false, particlesVisible: layers.particles?.show ?? false }
    })
  }
  if (['modeler-support', 'alternating-support', 'support-handover', 'hardness-support'].includes(scenario)) {
    snapshot.tunnelSegments = await page.evaluate(async () => {
      const viewer = document.querySelector('[data-viewer-instance-id]')
      const focus = viewer?.getAttribute('data-focused-tunnel-segment') ?? null
      const { getVisibleTunnelSegmentIndices } = await import('/src/utils/Common/DrawLine.ts')
      return { loaded: (viewer?.getAttribute('data-loaded-tunnel-segments') ?? '').split(',')
        .filter(Boolean).map(Number), visible: getVisibleTunnelSegmentIndices(), focused: focus === null ? null : Number(focus) }
    })
  }
  if (['alternating-support', 'support-handover'].includes(scenario)) {
    snapshot.spatialInfo = await page.evaluate(async () => {
      const { resourceRegistry } = await import('/src/platform/resources/ResourceRegistry.ts')
      const { getTunnelGlbSegment } = await import('/src/utils/Common/DrawLine.ts')
      const support = resourceRegistry.get('support.alternating-zz-va-z-pm')?.getEnhanceTargets?.()[0]?.object
      const tunnel = getTunnelGlbSegment(0)
      const a = support?.boundingSphere, b = tunnel?.boundingSphere
      return { supportReady: support?.ready ?? false, tunnelReady: tunnel?.ready ?? false,
        supportRadiusM: a?.radius ?? null, tunnelRadiusM: b?.radius ?? null,
        centerDistanceM: a && b ? Math.hypot(a.center.x - b.center.x,
          a.center.y - b.center.y, a.center.z - b.center.z) : null }
    })
  }
  if (process.env.CHECK_VOLUME_PIXELS === '1' && ['tem', 'integrity', 'fusion-grade', 'hardness-support', 'construction-task'].includes(scenario)) {
    snapshot.volumePixels = await page.evaluate(async () => {
      const { default: Previous } = await import('/src/utils/AllPrevious/index.js')
      const renderer = Previous.SVData?.[1]
      if (!renderer?.gl) return { error: 'renderer unavailable' }
      renderer.properties.firstLoop = true
      renderer.draw()
      const { gl, canvas } = renderer
      const width = canvas.width
      const height = canvas.height
      const pixels = new Uint8Array(width * height * 4)
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      let visible = 0
      for (let offset = 0; offset < pixels.length; offset += 4) {
        if (pixels[offset + 3] > 0 && (pixels[offset] || pixels[offset + 1] || pixels[offset + 2])) visible++
      }
      return { width, height, visible, fraction: visible / (width * height), glError: gl.getError() }
    })
  }
  const assemblyExpected = !['missing-mileage', 'plan-only'].includes(scenario)
  const expectedMileage = ['vent-flow', 'vent-support', 'vent-blast'].includes(scenario) ? 'YK4+000'
    : ['hardness-support', 'construction-task', 'design-grade', 'steel-frame', 'modeler-support', 'alternating-support', 'support-handover', 'co', 'blast-cloud'].includes(scenario) ? 'YK1+346' : 'YK2+244'
  let persisted = null
  if (createdTaskId) {
    const endpoint = new URL(`/api/ai-agent/task-runs/${encodeURIComponent(createdTaskId)}/snapshots`, apiUrl)
    for (let attempt = 0; attempt < 20; attempt++) {
      const response = await fetch(endpoint)
      if (response.ok) {
        const snapshots = await response.json()
        const latest = snapshots.at(-1)
        persisted = latest && {
          status: latest.workflow_state?.status,
          eventType: latest.event_type,
          completed: latest.workflow_state?.completed,
          total: latest.workflow_state?.total,
          chainageFrame: latest.workflow_state?.chainageFrame,
          loadedIds: latest.resources?.filter(item => item.status === 'loaded').map(item => item.id) ?? [],
          assetPaths: latest.data_versions?.map(item => item.locator) ?? [],
        }
        if (persisted?.status === 'completed' || (!assemblyExpected && persisted?.status === 'ready')) break
      }
      await new Promise(resolve => setTimeout(resolve, 500))
    }
  }
  if (process.env.CHECK_VENT_FRAME === '1') {
    snapshot.ventilationFrameIsolation = await page.evaluate(async () => {
      const { layers } = await import('/src/views/ventilation-module/cesiumVentilation.ts')
      const { captureVentilationFrame, setVentilationCombinedPlacement } = await import('/src/views/ventilation-module/spatialFrame.ts')
      const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
      const { resourceManager } = await import('/src/platform/resources/ResourceManager.ts')
      const previousField = layers.points
      const retainedTask = chainage => ({ taskId: 'retained-frame-check', taskType: 'scene-exploration',
        description: 'retained placement check', tunnelId: 'YK', targetTypes: ['ventilation'],
        chainageRange: { start: chainage, end: chainage } })
      let rejected = false
      try { await resourceManager.update(['ventilation.steady-cfd'], retainedTask(4200)) }
      catch (error) { rejected = error.message.includes('仅支持 YK3+900～YK4+100') }
      if (!rejected || layers.points !== previousField) throw new Error('Invalid retained task modified the field')
      await resourceManager.update(['ventilation.steady-cfd'], retainedTask(4000))
      const frame = captureVentilationFrame()
      const viewer = viewerService.current
      if (!viewer || layers.particleState.length !== 180) throw new Error('Field is not ready')
      const staticPoint = layers.points.get(0).position.clone()
      try {
        setVentilationCombinedPlacement(false)
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => { remove(); reject(new Error('No rendered frame')) }, 15000)
          const remove = viewer.scene.postRender.addEventListener(() => { clearTimeout(timeout); remove(); resolve() })
          viewer.scene.requestRender()
        })
        let maxLateralErrorM = 0
        for (const particle of layers.particleState) {
          const local = frame.toLocal(particle.point.position)
          maxLateralErrorM = Math.max(maxLateralErrorM, Math.hypot(local.x - particle.localX, local.y - particle.localY))
          if (local.z < 3804.999 || local.z > 4005.001) throw new Error('Particle escaped field interval')
        }
        if (maxLateralErrorM > 0.00001 || !staticPoint.equals(layers.points.get(0).position)) {
          throw new Error('Field placement changed with the global mode')
        }
        return { particles: layers.particleState.length, maxLateralErrorM, staticPointUnchanged: true,
          retainedOutOfRangeRejected: rejected, validTaskResumed: true }
      } finally {
        setVentilationCombinedPlacement(true)
        viewer.scene.requestRender()
      }
    })
  }
  if (process.env.CHECK_BLAST_LAYERS === '1') {
    const readLayers = () => page.evaluate(async () => {
      const { getBlastModel } = await import('/src/views/tunnel-module/blast.ts')
      const model = getBlastModel()
      return { holes: model.getNode('holes').show, pointcloud: model.getNode('pointcloud').show }
    })
    const holes = page.getByTestId('blast-holes-toggle')
    const cloud = page.getByTestId('blast-cloud-toggle')
    const initial = await readLayers()
    if (initial.holes || !initial.pointcloud) throw new Error('Combined scene must default to cloud only')
    await holes.check()
    const both = await readLayers()
    await cloud.uncheck()
    const holesOnly = await readLayers()
    await holes.uncheck()
    const neither = await readLayers()
    await cloud.check()
    const cloudOnly = await readLayers()
    if (!both.holes || !both.pointcloud || !holesOnly.holes || holesOnly.pointcloud ||
        neither.holes || neither.pointcloud || cloudOnly.holes || !cloudOnly.pointcloud) {
      throw new Error('Blast node controls are not independent')
    }
    snapshot.blastLayerControls = { initial, both, holesOnly, neither, cloudOnly }
  }
  if (process.env.CHECK_BLAST_LIFECYCLE === '1') {
    snapshot.blastLifecycle = await page.evaluate(async () => {
      const { blastEffectResource: resource } = await import('/src/modules/blast/resources.ts')
      const { getBlastModel } = await import('/src/views/tunnel-module/blast.ts')
      const { segmentModelMatrix, BLAST_SEGMENT_INDEX } = await import('/src/views/tunnel-module/tunnel.ts')
      const model = getBlastModel()
      if (!model?.ready) throw new Error('Blast model is not ready')
      const matrix = () => Array.from({ length: 16 }, (_, i) => model.modelMatrix[i])
      const task = chainage => ({ taskId: 'browser-placement-check', taskType: 'scene-exploration',
        description: 'placement regression', tunnelId: 'YK', targetTypes: ['blast'],
        chainageRange: { start: chainage, end: chainage } })
      const different = (a, b) => a.some((value, i) => Math.abs(value - b[i]) > 1e-7)
      const original = Array.from({ length: 16 }, (_, i) => segmentModelMatrix(BLAST_SEGMENT_INDEX)[i])
      await resource.update(task(4000))
      const first = matrix()
      await resource.update(task(4050))
      const moved = different(first, matrix())
      await resource.update(task(4000))
      const repeatStable = !different(first, matrix())
      await resource.activate(task(1346))
      const restored = !different(original, matrix())
      await resource.update(task(1200))
      const lowerChainageMoved = different(original, matrix())
      await resource.resetTaskPlacement()
      const resetRestored = !different(original, matrix())
      await resource.activate(task(4000))
      const reactivated = !different(first, matrix())
      if (![moved, repeatStable, restored, lowerChainageMoved, resetRestored, reactivated].every(Boolean)) {
        throw new Error('Blast placement lifecycle regression')
      }
      return { moved, repeatStable, restored, lowerChainageMoved, resetRestored, reactivated,
        reusedSameModel: getBlastModel() === model }
    })
  }
  if (process.env.CHECK_TOPIC_ROUTES === '1') {
    const waitInPage = async (predicate, timeoutMs = 90000) => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        if (await page.evaluate(predicate)) return
        await new Promise(resolve => setTimeout(resolve, 250))
      }
      const state = await page.evaluate(async () => {
        const { resourceManager } = await import('/src/platform/resources/ResourceManager.ts')
        return { path: location.pathname, text: document.body.innerText.slice(0, 600),
          resources: resourceManager.listStates().filter(state => state.status !== 'idle') }
      })
      throw new Error(`Topic route did not reach its expected resource state: ${JSON.stringify(state)}`)
    }
    const navigate = path => page.evaluate(async path => {
      const { default: router } = await import('/src/router/index.ts')
      await router.push(path)
    }, path)
    await navigate('/ventilation-twin')
    await waitInPage(async () => {
      const { layers } = await import('/src/views/ventilation-module/cesiumVentilation.ts')
      return layers.model?.ready === true && layers.points?.length === 6786
    })
    const directVentFocus = await page.locator('.location-status b').innerText()
    if (directVentFocus !== 'K3+905') throw new Error(`Vent topic focus inherited combined frame: ${directVentFocus}`)
    await navigate('/blast-twin?view=front')
    await waitInPage(async () => {
      const { getBlastModel } = await import('/src/views/tunnel-module/blast.ts')
      return getBlastModel()?.ready === true && !!document.querySelector('.tm-root')
    })
    const blast = await page.evaluate(async () => {
      const { getBlastModel } = await import('/src/views/tunnel-module/blast.ts')
      const { segmentModelMatrix, BLAST_SEGMENT_INDEX } = await import('/src/views/tunnel-module/tunnel.ts')
      const model = getBlastModel(), base = segmentModelMatrix(BLAST_SEGMENT_INDEX)
      if (!model) {
        const { resourceManager } = await import('/src/platform/resources/ResourceManager.ts')
        throw new Error(`Missing blast after topic transition: ${JSON.stringify(resourceManager.listStates())}; page=${document.body.innerText.slice(0, 800)}`)
      }
      return { holes: model.getNode('holes').show, cloud: model.getNode('pointcloud').show,
        originalPlacement: Array.from({ length: 16 }, (_, i) => Math.abs(model.modelMatrix[i] - base[i]) < 1e-7).every(Boolean) }
    })
    if (!blast.holes || !blast.cloud || !blast.originalPlacement) throw new Error(`Blast topic inherited task state: ${JSON.stringify(blast)}`)
    await navigate('/ventilation-twin')
    await waitInPage(async () => {
      const { layers } = await import('/src/views/ventilation-module/cesiumVentilation.ts')
      return layers.model?.ready === true && layers.points?.length === 6786
    })
    const ventilation = await page.evaluate(async () => {
      const { layers } = await import('/src/views/ventilation-module/cesiumVentilation.ts')
      return { modelReady: layers.model.ready, points: layers.points.length, particles: layers.particleState.length }
    })
    await navigate('/')
    await waitInPage(async () => {
      const { resourceManager } = await import('/src/platform/resources/ResourceManager.ts')
      return resourceManager.getState('common.tunnel').status === 'loaded' &&
        ['blast.effect', 'ventilation.scene', 'ventilation.steady-cfd'].every(id => resourceManager.getState(id).status === 'idle')
    })
    snapshot.topicRoutes = { directVentFocusCorrect: true, blast, ventilation, returnedHome: true }
  }
  const result = { scenario, ...snapshot, timedOut, chatStatuses, taskRunsCreated, createdTaskId,
    persisted, errors: errors.slice(0, 15) }
  if (process.env.SCREENSHOT_PATH) {
    try {
      await page.locator('.tunnel-loading-overlay').waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {})
      await page.screenshot({ path: process.env.SCREENSHOT_PATH, timeout: 60_000 })
    } catch (error) {
      console.error('Optional screenshot unavailable:', error.message)
    }
  }
  console.log(JSON.stringify(result))
  const failures = []
  if (timedOut) failures.push('页面未在时限内给出目标结果')
  if (snapshot.assistantMessages.slice(repliesBefore)
    .some(text => /场景装配未完成|加载超时|执行失败/.test(text))) failures.push('平台报告装配失败')
  if (errors.length) failures.push(`页面错误 ${errors.length} 条`)
  if (!chatStatuses.length || chatStatuses.some(status => status !== 200)) failures.push('模型接口未全部返回 200')
  if (assemblyExpected) {
    if (snapshot.assemblyMileage !== expectedMileage) failures.push('目标里程不正确')
    if (taskRunsCreated !== 1) failures.push(`期望创建 1 条任务运行记录，实际 ${taskRunsCreated}`)
    if (['hardness-support', 'construction-task'].includes(scenario) &&
        (!snapshot.assemblyResources.some(text => /TSP|坚硬度/.test(text)) ||
         !snapshot.assemblyResources.some(text => /支护/.test(text)))) failures.push('TSP 坚硬度或支护资源未显示')
    if (scenario === 'tem' && !snapshot.assemblyResources.some(text => /TEM|电阻率/.test(text))) failures.push('TEM 资源未显示')
    if (scenario === 'co' && !snapshot.assemblyResources.some(text => /CO/.test(text))) failures.push('CO 资源未显示')
    if (['vent-flow', 'vent-support', 'vent-blast'].includes(scenario) && (!snapshot.flowLayers?.cfdPoints || !snapshot.flowLayers?.vectors ||
      !snapshot.flowLayers?.streamlines || !snapshot.flowLayers?.particles ||
      !snapshot.flowLayers?.pointsVisible || !snapshot.flowLayers?.vectorsVisible ||
      !snapshot.flowLayers?.streamlinesVisible || !snapshot.flowLayers?.particlesVisible)) {
      failures.push('CFD 点云、风向矢量、流线或动态粒子未生成或不可见')
    }
    if (['vent-flow', 'vent-support', 'vent-blast'].includes(scenario) &&
        (snapshot.flowLayers?.cfdPoints !== 3340 || snapshot.flowLayers?.vectors !== 96 ||
         snapshot.flowLayers?.streamlines !== 6 || snapshot.flowLayers?.leftPointCount !== 0 ||
         snapshot.flowLayers?.leftParticleCount !== 0)) failures.push('组合场景未仅保留右洞风场')
    if (scenario === 'tsp-vp' && !snapshot.assemblyResources.some(text => /Vp/.test(text))) failures.push('TSP Vp 资源未显示')
    if (scenario === 'tem-water' && !snapshot.assemblyResources.some(text => /富水/.test(text))) failures.push('TEM 富水资源未显示')
    if (scenario === 'integrity' && !snapshot.assemblyResources.some(text => /完整度/.test(text))) failures.push('TSP 完整度资源未显示')
    if (scenario === 'fusion-grade' && !snapshot.assemblyResources.some(text => /融合/.test(text))) failures.push('融合等级资源未显示')
    if (scenario === 'design-grade' && !snapshot.assemblyResources.some(text => /设计/.test(text))) failures.push('设计分级资源未显示')
    if (scenario === 'steel-frame' && !snapshot.assemblyResources.some(text => /ZZ-IVa/.test(text))) failures.push('新模块 ZZ-IVa 资源未显示')
    if (scenario === 'modeler-support' && !persisted?.loadedIds.includes('support.modeler-zz-va')) failures.push('新支护模块资源未进入任务快照')
    if (['alternating-support', 'support-handover'].includes(scenario) && !persisted?.loadedIds.includes('support.alternating-zz-va-z-pm')) failures.push('交替支护资源未进入任务快照')
    if (['alternating-support', 'support-handover'].includes(scenario) && (!snapshot.spatialInfo?.supportReady || !snapshot.spatialInfo?.tunnelReady)) failures.push('交替支护或目标隧道模型未达到可渲染状态')
    if (['alternating-support', 'support-handover'].includes(scenario) &&
        (!snapshot.assemblyInfoText?.includes('YK1+321') || !snapshot.assemblyInfoText?.includes('YK1+371') ||
         !snapshot.assemblyBottomText?.includes('50 个断面'))) failures.push('二维场景信息缺少实际支护范围或断面数量')
    if (scenario === 'modeler-support' &&
        (snapshot.tunnelSegments?.focused !== 0 || !snapshot.tunnelSegments.loaded.includes(0) ||
          JSON.stringify(snapshot.tunnelSegments.visible) !== '[0]')) {
      failures.push(`目标里程应聚焦 tunnel000，实际 ${JSON.stringify(snapshot.tunnelSegments)}`)
    }
    if (!snapshot.cesiumCanvasCount) failures.push('Cesium 画布不存在')
    if (['hardness-support', 'construction-task', 'tem', 'integrity', 'fusion-grade', 'tsp-vp', 'tem-water'].includes(scenario) &&
        (snapshot.volumeOverlay.display === 'none' || snapshot.volumeOverlay.width <= 0 ||
         snapshot.volumeOverlay.height <= 0 || snapshot.volumeOverlay.canvasWidth <= 0)) {
      failures.push('体数据覆盖层或 WebGL 画布在主界面不可见')
    }
    if (process.env.CHECK_VOLUME_PIXELS === '1' &&
        ['hardness-support', 'construction-task', 'tem', 'integrity', 'fusion-grade'].includes(scenario) &&
        (!snapshot.volumePixels?.visible || snapshot.volumePixels.glError !== 0)) {
      failures.push('体数据 WebGL 画布没有绘出有效像素')
    }
    const required = scenario === 'tem' ? ['rock.tem-resistivity']
      : scenario === 'vent-flow' ? ['ventilation.steady-cfd']
      : scenario === 'vent-support' ? ['ventilation.steady-cfd', 'support.modeler-zz-va']
      : scenario === 'vent-blast' ? ['ventilation.steady-cfd', 'blast.effect']
      : scenario === 'blast-cloud' ? ['blast.effect']
      : scenario === 'tsp-vp' ? ['rock.tsp-vp']
      : scenario === 'tem-water' ? ['rock.tem-water']
      : scenario === 'co' ? ['ventilation.co-analysis']
      : scenario === 'integrity' ? ['rock.tsp-integrity']
      : scenario === 'fusion-grade' ? ['rock.geophysical-grade']
      : scenario === 'design-grade' ? ['rock.design-grade']
      : scenario === 'steel-frame' ? ['support.modeler-zz-iva']
      : scenario === 'modeler-support' ? ['support.modeler-zz-va']
      : ['alternating-support', 'support-handover'].includes(scenario) ? ['support.alternating-zz-va-z-pm']
      : ['rock.tsp-hardness', 'support.modeler-zz-va']
    if (persisted?.status !== 'completed' || persisted?.completed !== persisted?.total || persisted?.chainageFrame !== 'YK') {
      failures.push('数据库未回读到完成的 YK 任务快照')
    }
    if (required.some(id => !persisted?.loadedIds.includes(id))) failures.push('数据库快照缺少实际加载的根资源')
    const sourceFile = scenario === 'tem' ? '/data/geophysical_tem/resistivity_contrast.json'
      : ['vent-flow', 'vent-support', 'vent-blast'].includes(scenario) ? '/data/ventilation/cfd_arrows.json'
      : scenario === 'blast-cloud' ? '/data/blast/blast_effect.glb'
      : scenario === 'tsp-vp' ? '/data/tsp_actual/vp.json'
      : scenario === 'tem-water' ? '/data/geophysical_tem/water.json'
      : scenario === 'co' ? '/data/ventilation/co_transport_results.json'
      : scenario === 'integrity' ? '/data/tsp_actual/integrity.json'
      : scenario === 'fusion-grade' ? '/data/geophysical_grade/fused_rock_grade_2345.json'
      : scenario === 'design-grade' ? null
      : scenario === 'steel-frame' ? '/support-modeler/outputs/multi_support/ZZ-IVa_support_1m.glb'
      : ['hardness-support', 'construction-task'].includes(scenario) ? '/support-modeler/outputs/master_demo/ZZ-Va_support_1m_current.glb'
      : scenario === 'modeler-support' ? '/support-modeler/outputs/master_demo/ZZ-Va_support_1m_current.glb'
      : ['alternating-support', 'support-handover'].includes(scenario) ? '/support-modeler/outputs/master_demo/Z-PM_support_1m_partial.glb'
      : '/data/tsp_actual/hardness.json'
    if (sourceFile && !persisted?.assetPaths.includes(sourceFile)) failures.push('数据库快照缺少源数据指纹')
    if (['alternating-support', 'support-handover'].includes(scenario) &&
        !persisted?.assetPaths.includes('/support-modeler/outputs/master_demo/ZZ-Va_support_1m_current.glb')) {
      failures.push('数据库快照缺少 ZZ-Va 源数据指纹')
    }
  } else {
    const expectedRuns = scenario === 'plan-only' ? 1 : 0
    if (taskRunsCreated !== expectedRuns) failures.push(`期望创建 ${expectedRuns} 条任务运行记录，实际 ${taskRunsCreated}`)
    if (snapshot.assemblyMileage || snapshot.assemblyResources.length) failures.push('澄清或只规划请求意外装配了场景')
    if (scenario === 'plan-only' && !snapshot.assistantMessages.slice(repliesBefore).some(text => /未执行|等待/.test(text))) {
      failures.push('只规划请求没有明确说明未执行')
    }
    if (scenario === 'plan-only' && (persisted?.status !== 'ready' || persisted?.completed !== 0)) {
      failures.push('数据库中的只规划任务不是待执行状态')
    }
  }
  if (failures.length) throw new Error(`${scenario}: ${failures.join('；')}`)
} finally {
  let closeTimedOut = false
  await Promise.race([browser.close(), new Promise(resolve => setTimeout(() => {
    closeTimedOut = true
    resolve()
  }, 5000))])
  if (closeTimedOut) console.warn('Browser close exceeded 5 seconds')
}
