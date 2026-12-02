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

/** Explicit display operations within a review use the current validated scene. */
export function resolveReviewFollowUp(message: string, active?: ConstructionReviewSelection): ReviewFollowUp | undefined {
  if (!active || active.assemblyOnly) return
  const text = message.normalize('NFKC').trim()
  if (!/^(?:请|帮我)?\s*(?:看|查看|回看|切|换|定位|剖切|恢复全段|只读|仅查询|查一下)/.test(text) ||
      /不执行|不切换|先别|暂不|不要|不用|无需|方案|如何|为什么|新工点|重建|整个隧道/.test(text)) return
  const stage = constructionReviews[active.kind].steps[active.stepIndex]?.key
  const locations = findMainCenterlineMileageLabels(text)
  if (locations.length > 1) return
  const site = locations.length === 1 ? chainageService.toCanonicalChainage(locations[0]) : undefined
  const readOnly = /只读|仅查询/.test(text)
  const locate = /定位|聚焦/.test(text)
  if (stage === 'reveal') {
    const layer = geologyLayers.find(([pattern]) => pattern.test(text))?.[1]
    if (readOnly) return layer || /围岩|断面|里程|图层/.test(text) ? { name: 'review_geology_transect', input: {} } : undefined
    const width = /(?<![+.\d])(\d+(?:\.\d+)?)\s*(?:米|m)(?![A-Za-z])/i.exec(text)
    const windowM = /恢复全段/.test(text) ? 0 : /断面附近|剖切/.test(text) ? (width ? Number(width[1]) : 6) : undefined
    if (layer || windowM !== undefined || (site !== undefined && /观察断面|里程|定位/.test(text))) {
      return { name: 'review_geology_transect', input: { layer, station: site, locate, windowM } }
    }
  }
  if (stage === 'response') {
    const view = /纵向|纵剖/.test(text) ? 'longitudinal' : /断面/.test(text) ? 'section' : undefined
    const point = /右拱脚/.test(text) ? 'springline' : /拱顶/.test(text) ? 'crown' : undefined
    const phase = /中台阶.{0,4}(?:挖后|开挖后)/.test(text) ? 'middle-excavated'
      : /上台阶.{0,5}初支后/.test(text) ? 'upper-support' : undefined
    const scheme = /ZZ-IVb|220\s*(?:mm|毫米)/i.test(text) ? 'ivb-arch'
      : /ZZ-Va|260\s*(?:mm|毫米)/i.test(text) ? 'va-arch' : undefined
    if (readOnly) return /应力|沉降|响应|喷层|厚度/.test(text) ? { name: 'review_bench_response', input: {} } : undefined
    if (site === undefined && (phase || view || point || (scheme && /喷层|算例|厚度/.test(text)))) {
      return { name: 'review_bench_response', input: { phase, scheme, point, locate: view ?? (locate && point ? 'section' : undefined) } }
    }
  }
  if (stage === 'ventilation') {
    const time = text.match(/(\d+(?:\.\d+)?)\s*(秒|分钟|min(?:utes?)?|s(?:ec(?:onds?)?)?)(?![A-Za-z])/i)
    const seconds = time ? Number(time[1]) * (/分钟|min/i.test(time[2]) ? 60 : 1) : undefined
    const pollutant = /NO2|二氧化氮/i.test(text) ? 'no2' : /呼尘|粉尘/.test(text) ? 'dust' : /\bCO\b|一氧化碳/i.test(text) ? 'co' : undefined
    const mode = /制冷对照|通风与制冷|风筒出口/.test(text) ? 'cooling' : /热场|温度与制冷站/.test(text) ? 'temperature'
      : /回风|风量对照|NO2|二氧化氮|粉尘/i.test(text) ? 'return-air' : pollutant === 'co' ? 'co' : undefined
    if (readOnly) return mode || /排烟|通风|CO|温度|制冷|浓度/i.test(text)
      ? { name: 'review_blast_air', input: { mode: 'inspect' } } : undefined
    if (mode && (site === undefined || mode === 'cooling' || mode === 'return-air')) {
      return { name: 'review_blast_air', input: { mode, seconds, chainage: site,
        pollutant: mode === 'return-air' ? pollutant : undefined, locate,
        target: /风筒出口/.test(text) ? 'duct' : /峰值/.test(text) ? 'peak' : /制冷站/.test(text) ? 'device' : 'reading' } }
    }
  }
  if (stage === 'handoff' && /车辆|装载机|自卸车|两车|出渣/.test(text)) {
    const event = /采样/.test(text) ? 'sampling' : /启风/.test(text) ? 'fan-start' : /起爆/.test(text) ? 'blast'
      : /交接/.test(text) ? 'handoff' : undefined
    if (site === undefined) return { name: 'review_mucking_dispatch', input: readOnly ? {} : { event, locate } }
  }
}
