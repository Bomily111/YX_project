// The TEM and fused atlases share bounds. TEM reverses horizontal axes in its legacy display.
export const temDisplayAnchor = 2244
export const temDisplayX: [number, number] = [-2.797, 58.545]
export const reverseTemDisplay = true
export const temDisplayRange = { start: temDisplayAnchor, end: temDisplayAnchor + temDisplayX[1] }

export function fusedAtlasXToDisplayStation(fraction: number) {
  const [rear, front] = temDisplayX
  return temDisplayAnchor + rear + (front - rear) * fraction
}
