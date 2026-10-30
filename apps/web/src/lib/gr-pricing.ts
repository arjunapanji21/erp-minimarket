/**
 * Harga modal / margin / harga jual pada baris GRN (pola erp-master, tanpa PPN).
 *
 * - Harga modal → COGS (valuation) per satuan dasar saat posting
 * - Harga jual → update Item Master (POS memakai sellPrice)
 * - Margin % ↔ harga jual (dua arah), basis harga modal
 */

export function marginFromCostAndSell(unitCost: number, sellPrice: number): number {
  const cost = Math.max(0, Number(unitCost) || 0)
  const sell = Math.max(0, Number(sellPrice) || 0)
  if (cost <= 0 || sell <= 0) return 0
  return Math.min(9999.99, ((sell - cost) / cost) * 100)
}

export function sellFromCostAndMargin(unitCost: number, marginPercent: number): number {
  const cost = Math.max(0, Number(unitCost) || 0)
  const margin = Number(marginPercent) || 0
  if (cost <= 0) return 0
  return Math.max(0, cost * (1 + margin / 100))
}

export function parseMoneyInput(raw: string): number {
  const cleaned = raw.replace(/\s/g, "").replace(/,/g, ".")
  const n = Number(cleaned)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

export function parseMarginInput(raw: string): number {
  const cleaned = raw.replace(/\s/g, "").replace(/%/g, "").replace(/,/g, ".")
  const n = Number(cleaned)
  if (!Number.isFinite(n)) return 0
  return Math.min(9999.99, Math.max(-99.99, n))
}

export function formatMoneyInput(value: number): string {
  if (!Number.isFinite(value) || value === 0) return ""
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100)
}

export function formatMarginInput(value: number): string {
  if (!Number.isFinite(value) || value === 0) return ""
  const rounded = Math.round(value * 100) / 100
  return String(rounded)
}
