import { roundMoney } from "@/lib/currency-settings"

/** PPN pembelian pada Nota Penerimaan Barang (bukan PPN penjualan POS). */
export type GrPurchaseTaxMode = "none" | "include" | "exclude"

export type GrPurchaseTaxTotals = {
  /** Σ qty diterima × harga modal (nilai list). */
  lineGross: number
  /** Dasar Pengenaan Pajak (DPP). */
  dpp: number
  /** Nilai PPN. */
  taxAmount: number
  /** Nilai akhir dokumen (untuk tagihan / total bayar). */
  total: number
  mode: GrPurchaseTaxMode
  ratePercent: number
}

export const GR_PURCHASE_TAX_MODES: {
  value: GrPurchaseTaxMode
  label: string
  hint: string
}[] = [
  {
    value: "none",
    label: "Tanpa PPN",
    hint: "Total = jumlah harga modal × qty diterima",
  },
  {
    value: "exclude",
    label: "Exclude (DPP + PPN)",
    hint: "Harga modal adalah DPP; PPN ditambahkan di akhir",
  },
  {
    value: "include",
    label: "Include (termasuk PPN)",
    hint: "Harga modal sudah termasuk PPN; DPP dihitung mundur",
  },
]

export function isGrPurchaseTaxMode(value: unknown): value is GrPurchaseTaxMode {
  return value === "none" || value === "include" || value === "exclude"
}

export function clampPurchaseTaxRate(value: number): number {
  if (!Number.isFinite(value)) return 11
  return Math.min(100, Math.max(0, value))
}

/**
 * #222: cost per unit that belongs in inventory.
 * - Non-PKP: PPN cannot be credited, so it is part of the acquisition cost
 *   (exclude → unit cost + PPN; include → unit cost as entered).
 * - PKP: PPN is credited as PPN Masukan, so inventory holds the DPP
 *   (include → unit cost ÷ (1 + rate); exclude → unit cost as entered).
 */
export function inventoryUnitCost(
  unitCost: number,
  mode: GrPurchaseTaxMode | string | null | undefined,
  ratePercent: number | null | undefined,
  pkp: boolean,
): number {
  const cost = Math.max(0, Number(unitCost) || 0)
  if (!isGrPurchaseTaxMode(mode) || mode === "none") return cost
  const rate = clampPurchaseTaxRate(Number(ratePercent) || 0) / 100
  if (rate <= 0) return cost
  const cents = (v: number) => Math.round(v * 100) / 100
  if (mode === "include") return pkp ? cents(cost / (1 + rate)) : cost
  return pkp ? cost : cents(cost * (1 + rate))
}

/**
 * #222: PPN Masukan inside a GR bill of `billAmount` (PKP only). When the bill amount was typed
 * explicitly and differs from the line total, the PPN share of the lines is applied to it.
 */
export function grCreditableVat(
  input: { lines: Array<{ receivedQty?: number; unitCost?: number }>; mode?: GrPurchaseTaxMode | string | null; ratePercent?: number | null },
  billAmount: number,
  pkp: boolean,
): number {
  if (!pkp || billAmount <= 0) return 0
  const totals = computeGrPurchaseTaxTotals(input)
  if (totals.taxAmount <= 0 || totals.total <= 0) return 0
  if (Math.abs(totals.total - billAmount) < 0.005) return totals.taxAmount
  return roundMoney((billAmount * totals.taxAmount) / totals.total)
}

/**
 * Hitung ringkasan PPN pembelian dari baris penerimaan.
 * - none: tax=0, total=lineGross
 * - exclude: lineGross = DPP; tax = DPP × rate; total = DPP + tax
 * - include: lineGross = harga termasuk PPN; DPP = gross/(1+rate); tax = gross−DPP; total = gross
 */
export function computeGrPurchaseTaxTotals(input: {
  lines: Array<{ receivedQty?: number; unitCost?: number }>
  mode?: GrPurchaseTaxMode | string | null
  ratePercent?: number | null
}): GrPurchaseTaxTotals {
  const mode = isGrPurchaseTaxMode(input.mode) ? input.mode : "none"
  const ratePercent =
    mode === "none" ? 0 : clampPurchaseTaxRate(Number(input.ratePercent) || 0)

  let lineGross = 0
  for (const line of input.lines) {
    const qty = Math.max(0, Number(line.receivedQty) || 0)
    const cost = Math.max(0, Number(line.unitCost) || 0)
    lineGross += qty * cost
  }
  lineGross = roundMoney(lineGross)

  if (mode === "none" || ratePercent <= 0 || lineGross <= 0) {
    return {
      lineGross,
      dpp: lineGross,
      taxAmount: 0,
      total: lineGross,
      mode: mode === "none" ? "none" : mode,
      ratePercent: mode === "none" ? 0 : ratePercent,
    }
  }

  if (mode === "include") {
    const dpp = roundMoney(lineGross / (1 + ratePercent / 100))
    const taxAmount = roundMoney(lineGross - dpp)
    return {
      lineGross,
      dpp,
      taxAmount,
      total: lineGross,
      mode,
      ratePercent,
    }
  }

  // exclude
  const dpp = lineGross
  const taxAmount = roundMoney(dpp * (ratePercent / 100))
  return {
    lineGross,
    dpp,
    taxAmount,
    total: roundMoney(dpp + taxAmount),
    mode,
    ratePercent,
  }
}
