import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const output = process.env.ACCEPTANCE_OUTPUT_DIR ?? 'docs/verification/2026-12-19-excavation'
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  args: ['--enable-webgl', '--use-gl=angle', '--use-angle=d3d11'] })
const report = { errors: [], passed: false }
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', error => report.errors.push(error.message))
const shots = async name => {
  await page.waitForTimeout(600)
  await page.screenshot({ path: output + '/' + name + '.png' })
}
const messages = page.locator('.agent-messages .msg-row.assistant .msg-bubble')
async function send(text, preset = false) {
  const i = await messages.count()
  if (preset) await page.getByTestId('review-preset-' + text).click()
  else {
    await page.locator('.agent-input').fill(text)
    await page.locator('.agent-input').press('Enter')
  }
  await page.waitForFunction(i => !!document.querySelectorAll('.agent-messages .msg-row.assistant .msg-bubble')[i]?.textContent?.trim(), i, { timeout: 150000 })
  return messages.nth(i).innerText()
}
try {
  await page.goto(process.env.BROWSER_APP_URL ?? 'http://127.0.0.1:5173', { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelector('[data-loaded-tunnel-segments]')
    ?.getAttribute('data-loaded-tunnel-segments')?.split(',').filter(Boolean).length === 17, undefined, { timeout: 180000 })
  await page.locator('.agent-fab').click()
  const dust = page.getByTestId('mucking-dust')
  report.air = await send('blast-handoff', true)
  await shots('haul')
  assert.match(report.air, /装渣扬尘/)
  assert.match(await dust.innerText(), /停装外运/)
  report.loading = await send('查看装渣二次扬尘第45秒，风量40 m³/s')
  await shots('loading')
  assert.match(report.loading, /40 m³\/s/)
  const plot = page.locator('[data-ventilation-owner="ventilation.mucking-dust"]')
  assert.match(await plot.getAttribute('data-air-reading'), /3994|3\+994/)
  report.higherFlow = await send('查看装渣二次扬尘第45秒，风量70 m³/s')
  assert.match(await dust.innerText(), /70 m³\/s/)
  assert.match(report.higherFlow, /1\.14 mg/)
  report.restore = await send('恢复通风判读前画面')
  assert.equal(await plot.count(), 0)
  assert.equal(await dust.count(), 0)
  report.space = await send('分析 YK2+244 爆后开挖成型与初期支护施工空间。把扫描岩壁和钢拱架放在一起，剖开重点位置。')
  await shots('space')
  assert.match(report.space, /5 榀，1 榀有可比/)
  assert.equal(await page.locator('[data-ventilation-enhancement="chart"]').count(), 0)
  const selection = page.getByTestId('scan-reading')
  assert.match(await selection.innerText(), /左拱肩/)
  await page.getByRole('button', { name: '第1榀拱顶', exact: true }).click()
  assert.match(await selection.innerText(), /拱顶/)
  report.missing = await send('查看第5榀拱顶')
  assert.match(report.missing, /扫描范围外/)
  assert.match(await selection.innerText(), /拱顶/)
  report.section = await send('正视开挖轮廓')
  await shots('section')
  assert.match(report.section, /0\.5 m 取样/)
  report.design = await send('查看开挖轮廓整体')
  await shots('design')
  assert.match(report.design, /设计轮廓/)
  report.va = await send('换成 ZZ-Va')
  await shots('va')
  assert.match(report.va, /10 榀/)
  report.reset = await send('复位当前任务场景，释放本次任务模型并恢复主场景。')
  assert.equal(await page.getByTestId('scan-space').count(), 0)
  const leftovers = await page.evaluate(async () => {
    const { viewerService } = await import('/src/platform/viewer/ViewerService.ts')
    return viewerService.require().entities.values.filter(e =>
      /演练路线扬尘增量|扬尘增量读数|装配径向差|原钢架外缘采样|扫描岩壁采样|示意设计轮廓/.test(e.name)).length
  })
  assert.equal(leftovers, 0)
  assert.deepEqual(report.errors, [])
  report.passed = true
} catch (error) {
  report.error = String(error.stack ?? error)
  await shots('error')
  throw error
} finally {
  await writeFile(output + '/report.json', JSON.stringify(report, null, 2))
  await browser.close()
}
