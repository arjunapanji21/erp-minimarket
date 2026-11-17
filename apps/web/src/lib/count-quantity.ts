/**
 * #192: a counted quantity is written to local inventory as counted (fractional units such as
 * kg/liter keep up to 3 decimals) — it must match the delta the master applies, never be floored.
 */
export function countedToQuantity(countedQty: number): number {
  if (!Number.isFinite(countedQty)) return 0
  return Math.max(0, Math.round(countedQty * 1000) / 1000)
}
