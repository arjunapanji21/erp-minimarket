/**
 * Owner policy (#253): the moving-average HPP is a pricing HELPER. When a selling price is below it
 * the user is warned (the latest purchase may be much cheaper than the average), but the sale or
 * the price is never blocked: there is no below-cost approval flow, and COGS itself is FIFO.
 * Pure (no I/O) so it can be tested in Node.
 */

/** Average cost for one selling unit (average per base unit × unit factor). */
export function averageCostForUnit(averagePerBase: number, factorToBase: number): number {
  const avg = Number(averagePerBase)
  const f = Number(factorToBase)
  if (!(avg > 0) || !(f > 0)) return 0
  return Math.round(avg * f * 100) / 100
}

/** True when a known, positive selling price is below a known average cost. */
export function isBelowAverageCost(sellPrice: number, averageCost: number): boolean {
  const price = Number(sellPrice)
  const avg = Number(averageCost)
  if (!Number.isFinite(price) || !(price > 0) || !(avg > 0)) return false
  return price + 0.005 < avg
}

/** Warning text (Bahasa Indonesia) or null when the price is not below the average cost. */
export function belowAverageCostWarning(
  sellPrice: number,
  averageCost: number,
  format: (n: number) => string = (n) => n.toLocaleString("id-ID"),
): string | null {
  if (!isBelowAverageCost(sellPrice, averageCost)) return null
  return `Harga jual ${format(sellPrice)} di bawah HPP rata-rata ${format(averageCost)}. Periksa lagi sebelum menjual: HPP rata-rata hanya acuan, HPP yang dibukukan tetap FIFO dari pembelian.`
}
