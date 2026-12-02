export const BENCH_RESPONSE_URL = '/data/rock/yk2250-bench-response.json'
export const benchResponseStages = ['upper-support', 'middle-excavated'] as const
export const benchResponseSchemes = ['ivb-arch', 'va-arch'] as const
export type BenchResponseStage = typeof benchResponseStages[number]
export type BenchResponseScheme = typeof benchResponseSchemes[number]
type Pair = [number, number]
type ResponseStage = {
  id: BenchResponseStage
  removed: number[]
  sigmaZMPa: (number | null)[]
  crownSettlementMm: number
  rightSpringlineRockSigmaZMPa: number
}
type ThicknessScheme = {
  id: BenchResponseScheme
  template: string
  thicknessMm: number
  source: string
  stages: [ResponseStage, ResponseStage]
}
export type BenchResponseData = {
  kind: 'illustrative-plane-strain'
  schema: 2
  mileage: number
  scenario: string
  bounds: [number, number, number, number]
  stressRangeMPa: Pair
  benchElevations: Pair
  outline: Pair[]
  points: Pair[]
  elements: [number, number, number][]
  regions: number[]
  crown: Pair
  springline: { center: Pair; radiusM: number }
  schemes: [ThicknessScheme, ThicknessScheme]
  meshChecks: { sensitivity: {
    scheme: BenchResponseScheme
    stage: BenchResponseStage
    crownSettlementAbsoluteDiffMm: number
    rightSpringlineSigmaZAbsoluteDiffMPa: number
  }[] }
}

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const point = (p: unknown): p is Pair => Array.isArray(p) && p.length === 2 && p.every(finite)
export function parseBenchResponse(raw: unknown, station: number) {
  const data = raw as BenchResponseData
  if (data?.schema !== 2 || data.kind !== 'illustrative-plane-strain' || data.mileage !== station || !data.scenario ||
      !Array.isArray(data.bounds) || data.bounds.length !== 4 || !data.bounds.every(finite) ||
      data.bounds[0] >= data.bounds[1] || data.bounds[2] >= data.bounds[3] ||
      !point(data.stressRangeMPa) || data.stressRangeMPa[0] >= data.stressRangeMPa[1] ||
      !point(data.benchElevations) || data.benchElevations[0] >= data.benchElevations[1] ||
      !Array.isArray(data.outline) || data.outline.length < 8 || !data.outline.every(point) ||
      !Array.isArray(data.points) || !data.points.length || !data.points.every(point) ||
      !Array.isArray(data.elements) || !data.elements.length || !data.elements.every(e => Array.isArray(e) &&
        new Set(e).size === 3 && e.length === 3 && e.every(i => Number.isInteger(i) && i >= 0 && i < data.points.length)) ||
      !Array.isArray(data.regions) || data.regions.length !== data.elements.length || !data.regions.every(r => [1, 2, 3, 4].includes(r)) ||
      !point(data.crown) || !point(data.springline?.center) || !(data.springline.radiusM > 0) ||
      !Array.isArray(data.schemes) || data.schemes.length !== benchResponseSchemes.length ||
      !data.schemes.every((scheme, index) => scheme?.id === benchResponseSchemes[index] && scheme.template &&
        typeof scheme.source === 'string' && scheme.source.startsWith('/support-modeler/outputs/') &&
        finite(scheme.thicknessMm) && scheme.thicknessMm > 0 &&
        Array.isArray(scheme.stages) && scheme.stages.length === benchResponseStages.length &&
        scheme.stages.every((step, i) => step?.id === benchResponseStages[i] && finite(step.crownSettlementMm) &&
          finite(step.rightSpringlineRockSigmaZMPa) && Array.isArray(step.removed) &&
          step.removed.join(',') === (i === 0 ? '1' : '1,2') &&
          Array.isArray(step.sigmaZMPa) && step.sigmaZMPa.length === data.elements.length &&
          step.sigmaZMPa.every((stress, j) => step.removed.includes(data.regions[j]) ? stress === null : finite(stress)))) ||
      !Array.isArray(data.meshChecks?.sensitivity) || data.meshChecks.sensitivity.length !== 4 ||
      !data.meshChecks.sensitivity.every(entry => finite(entry.crownSettlementAbsoluteDiffMm) && finite(entry.rightSpringlineSigmaZAbsoluteDiffMPa))) {
    throw Error('施工步断面计算的坐标、单元或应力数据未通过校验')
  }
  return data
}

export const stressPalette = [
  '#52298a', '#4244ae', '#3562c9', '#357dd7', '#509adb', '#77b7da', '#b0d7df',
  '#e4ede2', '#ead69e', '#efa762', '#da7040', '#a73942',
]
export function stressColorIndex(value: number, range: readonly [number, number]) {
  return Math.max(0, Math.min(stressPalette.length - 1,
    Math.floor((value - range[0]) / (range[1] - range[0]) * stressPalette.length)))
}
