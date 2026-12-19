import { chainageService, findMainCenterlineMileageLabels } from '@/platform/coordinates/ChainageService'
import { constructionReviews, type ConstructionReviewSelection } from '@/platform/tasks/ConstructionReview'

type ReviewFollowUp = { name: string; input: Record<string, unknown> }

const geologyLayers = [
  [/融合.{0,3}(围岩|分级|等级)/, 'rock.geophysical-grade'],
  [/TEM.{0,8}(异常体|网格)/i, 'rock.tem-anomaly-model'],
  [/TEM.{0,8}(低阻|富水)/i, 'rock.tem-water'],
  [/TEM.{0,8}(原值|绝对电阻率)/i, 'rock.tem-resistivity-absolute'],
  [/TEM.{0,8}电阻率/i, 'rock.tem-resistivity'],
  [/坚硬度/, 'rock.tsp-hardness'],
  [/完整度|完整性/, 'rock.tsp-integrity'],
  [/波速比|Vp\s*\/\s*Vs/i, 'rock.tsp-ratio'],
  [/纵波速度|\bVp\b/i, 'rock.tsp-vp'],
  [/横波速度|\bVs\b/i, 'rock.tsp-vs'],
  [/TSP.{0,8}异常/i, 'rock.tsp-anomaly'],
] as const
export const isGeologySideSectionText = (text: string) => !/隧道(?:洞壁)?侧剖|洞壁.*剖切/.test(text) &&
  /侧剖|纵剖|(?:侧面|纵向)剖切/.test(text)

const airTime = /(\d+(?:\.\d+)?)\s*(秒|分钟|min(?:utes?)?|s(?:ec(?:onds?)?)?)(?![A-Za-z])/i
const airFlow = /(?<!\d)(40|70)\s*(?:m3\s*\/\s*s|立方米\s*(?:\/|每)秒)/i
function airSeconds(text: string) {
  const time = text.match(airTime)
  return time ? Number(time[1]) * (/分钟|min/i.test(time[2]) ? 60 : 1) : undefined
}

export function requestedReturnAirFrame(message: string) {
  const clauses = message.normalize('NFKC').split(/[。！？；，!?;,\n]/)
  const seconds = clauses.filter(clause => /回风|\bCO\b|气体|粉尘|浓度|NO2/i.test(clause))
    .map(airSeconds).find(time => time !== undefined)
  const flows = new Set(clauses.filter(clause => /回风|风量|风速|工况|\bCO\b/i.test(clause))
    .flatMap(clause => [...clause.matchAll(new RegExp(airFlow, 'gi'))].map(match => match[1])))
  return { seconds, caseId: flows.size !== 1 ? undefined : flows.has('70') ? 'increased' : 'baseline' }
}

/** Explicit display operations within a review use the current validated scene. */
export function resolveReviewFollowUp(message: string, active?: ConstructionReviewSelection): ReviewFollowUp | undefined {
  if (!active || active.assemblyOnly) return
  const text = message.normalize('NFKC').trim()
  const stage = constructionReviews[active.kind].steps[active.stepIndex]?.key
  if (active.kind === 'excavation-space' && /^(?:请|帮我)?(?:看|查看|切到|切回|回看|定位|突出|正视|斜视|剖开|显示|比较)/.test(text) &&
    !findMainCenterlineMileageLabels(text).length && !/ZZ-|支护方案|切换工点/.test(text)) {
    const sector = text.match(/(?:左|右)(?:边墙|拱肩|拱腰)|拱顶/)?.[0]
    const ordinal = text.match(/第\s*(\d+)\s*(榀|个?断面)/)
    const reference = /设计轮廓|开挖轮廓|开挖偏差|连续断面|超欠挖/.test(text) || ordinal?.[2]?.includes('断面') ? 'design'
      : /钢架|钢拱架|榀位/.test(text) || ordinal?.[2] === '榀' ? 'frame' : undefined
    const view = /正视|横剖|剖开|正面/.test(text) ? 'section' : /整体|全景|斜视/.test(text) ? 'overview' : undefined
    if (sector || reference || view || /当前断面|当前读数/.test(text)) return { name: 'review_scan_space',
      input: { reference, sector, index: ordinal ? Number(ordinal[1]) : undefined, view } }
  }
  if (stage === 'handoff') {
    if (/装渣.{0,12}(扬尘|粉尘)|二次扬尘|停装外运|扬尘增量/.test(text) &&
      !/不要|取消|恢复|为什么|如何计算|只读|仅查询/.test(text) && !findMainCenterlineMileageLabels(text).length) {
      const flows = [...text.matchAll(new RegExp(airFlow, 'gi'))]
      if (flows.length > 1 || [...text.matchAll(new RegExp(airTime, 'gi'))].length > 1) return
      const flow = flows[0]?.[1]
      if (/\d\s*m3\s*\//i.test(text) && !flow) return
      return { name: 'review_blast_air', input: { mode: 'inspect', visualGoal: 'mucking-dust',
        seconds: airSeconds(text) ?? (/停装外运/.test(text) ? 75 : undefined),
        caseId: flow === '70' ? 'increased' : flow === '40' ? 'baseline' : undefined } }
    }
    const hideRock = /^(?:先)?(?:隐藏|不要(?:显示)?)围岩(?:模型)?[。.]?$/.test(text)
    const onlyTunnel = /^(?:请)?\s*(?:只看|只查看|只显示|单独查看)隧道(?:洞壁)?(?:侧剖|纵剖)[。.]?$/.test(text)
    if (hideRock || onlyTunnel) {
      return { name: 'review_blast_air', input: { mode: 'inspect', target: 'tunnel-section', section: 'tunnel-only', locate: onlyTunnel } }
    }
    if (/^(?:加上|显示|恢复显示)围岩(?:模型)?[。.]?$/.test(text)) {
      return { name: 'review_blast_air', input: { mode: 'inspect', target: 'tunnel-section', section: 'open', locate: false } }
    }
    const goal = /^(?:请)?\s*(?:核对|查看|看清)送风布置[。！!]?$/.test(text) ? 'supply-layout'
      : /^(?:请)?\s*(?:判读|查看|核对)(?:当前)?回风浓度影响范围[。！!]?$/.test(text) ? 'concentration-impact'
      : /^(?:请)?\s*(?:判读|核对|查看)(?:当前)?风流覆盖(?:情况)?[。！!]?$/.test(text) ? 'wind-coverage'
      : /^(?:请)?\s*(?:判读|核对|查看)(?:当前)?(?:热场分布|温度分布)[。！!]?$/.test(text) ? 'thermal-distribution'
      : /^(?:请)?\s*(?:判读|核对)(?:当前)?制冷效果[。！!]?$/.test(text) ? 'cooling-effect'
      : /^(?:请)?\s*(?:判读|核对)出渣路线与(?:CO|回风浓度)(?:影响区|影响范围)?[。！!]?$/i.test(text) ? 'dispatch-route'
      : /^恢复通风判读前(?:的)?画面[。！!]?$/.test(text) ? 'restore' : undefined
    if (goal) return { name: 'review_blast_air', input: { mode: 'inspect', visualGoal: goal } }
  }
  const geologySide = stage === 'reveal' && isGeologySideSectionText(text)
  const shortSideRequest = geologySide && /^(?:TSP\s*)?(?:围岩)?(?:完整度|坚硬度)(?:模型)?(?:的)?(?:侧剖|纵剖)[呢吗？?]?$/.test(text)
  const explicitAction = /^(?:请|帮我)?\s*(?:看|查看|回看|比较|切|换|定位|剖切|打开|开启|关闭|恢复完整洞壁|恢复全段|恢复施工步应力|环绕|三维环绕|慢速环绕|停止环绕|恢复环绕前|清除(?:断面)?选点|取消(?:断面)?选点|只读|仅查询|查一下|暂停|继续播放|播放)/.test(text)
  if (!(explicitAction || shortSideRequest) || /不执行|不切换|先别|暂不|不要|不用|无需|方案|如何|为什么|新工点|重建|整个隧道/.test(text)) return
  const locations = findMainCenterlineMileageLabels(text)
  if (locations.length > 1) return
  const site = locations.length === 1 ? chainageService.toCanonicalChainage(locations[0]) : undefined
  const readOnly = /只读|仅查询/.test(text)
  const locate = /定位|聚焦/.test(text)
  const orbit = /恢复环绕前/.test(text) ? 'restore' : /停止环绕/.test(text) ? 'stop' : /环绕/.test(text) ? 'start' : undefined
  if (stage === 'reveal') {
    const layer = geologyLayers.find(([pattern]) => pattern.test(text))?.[1]
    if (readOnly) return layer || /围岩|断面|里程|图层/.test(text) || geologySide ? { name: 'review_geology_transect', input: {} } : undefined
    if (orbit && (geologySide || orbit !== 'start')) {
      return { name: 'review_geology_transect', input: orbit === 'start'
        ? { layer, station: site, sideSection: 'open', orbit } : { orbit } }
    }
    if (geologySide) {
      return { name: 'review_geology_transect', input: { layer, station: site, sideSection: /关闭|恢复/.test(text) ? 'restore' : 'open' } }
    }
    const width = /(?<![+.\d])(\d+(?:\.\d+)?)\s*(?:米|m)(?![A-Za-z])/i.exec(text)
    const windowM = /恢复全段/.test(text) ? 0 : /断面附近|剖切/.test(text) ? (width ? Number(width[1]) : 6) : undefined
    if (layer || windowM !== undefined || (site !== undefined && /观察断面|里程|定位/.test(text))) {
      return { name: 'review_geology_transect', input: { layer, station: site, locate, windowM } }
    }
  }
  if (stage === 'response') {
    const view = /纵向|纵剖/.test(text) ? 'longitudinal' : /断面/.test(text) ? 'section' : undefined
    const stressView = /施工步应力|单步应力|恢复.{0,4}应力图/.test(text) ? 'phase' : /应力变化|应力差值|[Δδ]σz/i.test(text) ? 'change' : undefined
    const point = /右拱脚/.test(text) ? 'springline' : /拱顶/.test(text) ? 'crown' : undefined
    const phase = /中台阶.{0,4}(?:挖后|开挖后)/.test(text) ? 'middle-excavated'
      : /上台阶.{0,5}初支后/.test(text) ? 'upper-support' : undefined
    const scheme = /ZZ-IVb|220\s*(?:mm|毫米)/i.test(text) ? 'ivb-arch'
      : /ZZ-Va|260\s*(?:mm|毫米)/i.test(text) ? 'va-arch' : undefined
    if (readOnly) return /应力|沉降|响应|喷层|厚度|单元/.test(text) ? { name: 'review_bench_response', input: {} } : undefined
    if (site === undefined || site === 2250) {
      if (/^(?:请|帮我)?\s*(?:清除|取消)(?:断面)?选点/.test(text)) return { name: 'review_bench_response', input: { clearCell: true } }
      if (/查.{0,5}(?:现选|选中|当前)单元/.test(text)) return { name: 'review_bench_response', input: {} }
    }
    if ((site === undefined || site === 2250) && (stressView || orbit || phase || view || point || (scheme && /喷层|算例|厚度/.test(text)))) {
      return { name: 'review_bench_response', input: { phase: stressView === 'change' ? undefined : phase, scheme, point, orbit, stressView,
        locate: orbit ? undefined : view ?? (locate && point ? 'section' : undefined) } }
    }
  }
  if (stage === 'handoff') {
    const localWindAndHeat = /局部风温|风温窗口/.test(text) ||
      (/风速|风场/.test(text) && /温度|热场/.test(text) && (site !== undefined || /风筒出口|出风口/.test(text)))
    if (localWindAndHeat || (site !== undefined && /温度场|热场|温度断面/.test(text) && !/制冷对照|通风与制冷/.test(text))) {
      return { name: 'review_blast_air', input: { mode: readOnly ? 'inspect' : 'local-air-window', target: 'local-air-window',
        seconds: readOnly ? undefined : airSeconds(text), chainage: readOnly ? undefined : site, locate: !readOnly,
        ductOutlet: !readOnly && /风筒出口|出风口/.test(text) ? true : undefined } }
    }
    if (site === undefined && /围岩(?:模型|纵剖)|隧道侧剖|隧道纵剖|完整洞壁/.test(text)) {
      const restore = /关闭|恢复完整洞壁/.test(text)
      return { name: 'review_blast_air', input: { mode: 'inspect', target: 'tunnel-section',
        section: readOnly || orbit === 'restore' || orbit === 'stop' ? undefined : restore ? 'restore' : 'open',
        locate: !readOnly && !restore && !orbit, orbit: readOnly ? undefined : orbit } }
    }
    if (/通风.{0,3}(依据|详情|数值)|交接依据|交接数据|完整结果|详细数值/.test(text)) return { name: 'review_mucking_dispatch', input: { detail: true } }
    if (/送风全段|通风全段|整段风筒/.test(text)) return { name: 'review_blast_air', input: { mode: 'inspect', locate: true, target: 'supply-route' } }
    if (/最终场景|交接总览|整体场景/.test(text)) return { name: 'review_blast_air', input: { mode: 'inspect', locate: true, target: 'overview' } }
    if (/^回看排烟(?:与监测)?[。！]?$/.test(text)) return { name: 'review_blast_air', input: { mode: 'return-air', pollutant: 'co' } }
    if ((locate || /^回看爆后断面[。！]?$/.test(text)) && /爆后断面|爆后点云|射流风机/.test(text)) return { name: 'review_blast_air', input: {
      mode: 'inspect', locate: true, target: /射流/.test(text) ? 'jet-fan' : 'blast-cloud',
    } }
    if (locate && !/\d+\s*(?:秒|分钟)|温度|制冷对照/.test(text) && /风筒出口|制冷站/.test(text)) return { name: 'review_blast_air', input: {
      mode: 'inspect', locate: !orbit, orbit, target: /制冷站/.test(text) ? 'device' : 'duct',
    } }
  }
  if (stage === 'ventilation' || stage === 'handoff') {
    if (site === undefined && !readOnly && /温度场|热场/.test(text) && /播放|暂停/.test(text)) {
      return { name: 'review_blast_air', input: {
        mode: 'temperature', target: 'thermal-field',
        thermalMotion: /暂停/.test(text) ? 'pause' : /继续播放/.test(text) ? 'resume' : 'play',
        seconds: /暂停/.test(text) ? undefined : airSeconds(text), locate: !/暂停/.test(text),
      } }
    }
    if (site === undefined && /风场|流场|风向矢量|流线|粒子|CFD\s*(?:风速|采样点|样点|点云)/i.test(text)) {
      if (!readOnly && !/粒子/.test(text) && /风场|流场|流线/.test(text) && /播放|暂停/.test(text)) return { name: 'review_blast_air', input: {
        mode: 'wind-field', target: 'wind-field', windFocus: 'overview',
        windMotion: /暂停/.test(text) ? 'pause' : 'play', locate: !/暂停/.test(text),
      } }
      const motion = !readOnly && /粒子/.test(text) ? (/暂停/.test(text) ? 'pause' : /播放/.test(text) ? 'play' : undefined) : undefined
      const combined = [/流线/, /矢量/, /CFD\s*(?:采样点|样点|点云)/i].filter(pattern => pattern.test(text)).length > 1
      const focus = readOnly || motion || orbit === 'restore' || orbit === 'stop' ? undefined
        : combined ? 'overview' : /粒子/.test(text) ? 'particles' : /流线/.test(text) ? 'streamlines' : /矢量/.test(text) ? 'vectors'
          : /采样点|样点|点云/.test(text) ? 'samples' : 'overview'
      return { name: 'review_blast_air', input: {
        mode: readOnly || orbit === 'restore' || orbit === 'stop' ? 'inspect' : 'wind-field',
        target: 'wind-field', locate: !readOnly && !orbit && !motion, orbit: readOnly ? undefined : orbit,
        windFocus: focus, windMotion: motion,
      } }
    }
    if (!readOnly && /轴流风机|近机风筒|送风机入口/.test(text)) return { name: 'review_blast_air', input: {
      mode: 'inspect', locate: !orbit, orbit, target: 'supply-fan',
    } }
    const seconds = airSeconds(text)
    if (site === undefined && /温度场|热场(?:切片|剖面)/.test(text)) return { name: 'review_blast_air', input: {
      mode: readOnly || orbit === 'restore' || orbit === 'stop' ? 'inspect' : 'temperature',
      target: 'thermal-field', seconds: readOnly ? undefined : seconds, locate: !readOnly && !orbit,
      orbit: readOnly ? undefined : orbit,
    } }
    const flow = text.match(airFlow)
    const caseId = flow ? (flow[1] === '70' ? 'increased' : 'baseline') : undefined
    const pollutant = /NO2|二氧化氮/i.test(text) ? 'no2' : /呼尘|粉尘/.test(text) ? 'dust' : /\bCO\b|一氧化碳/i.test(text) ? 'co' : undefined
    const highZone = /超参考线|超线|高浓度区/.test(text)
    const chartView = /沿程分布|回风.{0,8}沿程|沿程浓度/.test(text) ? 'profile' : /测点时程|回风.{0,8}时程/.test(text) ? 'time' : undefined
    const mode = /制冷对照|通风与制冷|风筒出口/.test(text) ? 'cooling' : /热场|制冷站|出口温度/.test(text) ? 'temperature'
      : caseId || highZone || chartView || /回风|风量对照|NO2|二氧化氮|粉尘/i.test(text) ? 'return-air' : pollutant === 'co' ? 'co' : undefined
    if (readOnly) return mode || /排烟|通风|CO|温度|制冷|浓度/i.test(text)
      ? { name: 'review_blast_air', input: { mode: 'inspect' } } : undefined
    if ((mode || orbit) && (site === undefined || mode === 'cooling' || mode === 'return-air')) {
      return { name: 'review_blast_air', input: { mode: orbit === 'restore' || orbit === 'stop' ? 'inspect' : mode ?? 'inspect', seconds, chainage: site,
        pollutant: mode === 'return-air' ? pollutant ?? (highZone ? 'co' : undefined) : undefined,
        chartView: mode === 'return-air' && orbit !== 'restore' && orbit !== 'stop' ? chartView : undefined,
        caseId: mode === 'return-air' ? caseId : undefined, locate: locate || (mode === 'temperature' && /制冷站/.test(text)), orbit,
        target: /风筒出口/.test(text) ? 'duct' : /制冷站/.test(text) ? 'device'
          : highZone && (!pollutant || pollutant === 'co') ? 'high-zone' : /峰值/.test(text) || highZone ? 'peak' : 'reading' } }
    }
  }
  if (stage === 'handoff' && /车辆|装载机|自卸车|两车|出渣/.test(text)) {
    const event = /采样|待命/.test(text) ? 'sampling' : /启风/.test(text) ? 'fan-start' : /起爆/.test(text) ? 'blast'
      : /交接|装运/.test(text) ? 'handoff' : undefined
    if (site === undefined) return { name: 'review_mucking_dispatch', input: readOnly ? {} : { event, locate, target: /路线/.test(text) ? 'route' : undefined } }
  }
}
