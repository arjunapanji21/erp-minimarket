/**
 * Goods receipt (GR) discounts: one per line (percent or a fixed Rp amount for the whole line)
 * plus one final discount on the receipt, applied after the line discounts and before PPN.
 *
 * Inventory cost policy is FIFO actual cost, so the cost that lands in the FIFO layer is the
 * line value net of its own discount AND its pro-rata share of the final discount. The final
 * discount is split across lines by their value after line discounts, in whole cents, with the
 * rounding remainder handed out by largest remainder so the shares sum exactly to the discount.
 *
 * Pure module (no storage): mirrored in backends/api/src/inventory/gr-discount.ts.
 */

export type GrDiscountKind = "percent" | "fixed"

export type GrDiscountFields = {
  /** percent = % of the line/subtotal value; fixed = Rp off the whole line/subtotal. */
  discountKind?: GrDiscountKind
  /** 0 / missing = no discount (old documents). */
  discountValue?: number
}

export type GrDiscountLineInput = GrDiscountFields & {
  receivedQty?: number
  unitCost?: number
}

export type GrDiscountLineResult = {
  /** qty × unit cost. */
  gross: number
  lineDiscount: number
  /** gross − line discount. */
  afterLine: number
  /** This line's share of the final (global) discount. */
  globalShare: number
  /** afterLine − globalShare: what the line really cost. */
  net: number
  /** net ÷ qty (unchanged unit cost when the line carries no discount at all). */
  netUnitCost: number | undefined
}

export type GrDiscountTotals = {
  lines: GrDiscountLineResult[]
  /** Σ gross. */
  subtotal: number
  lineDiscountTotal: number
  /** subtotal − line discounts: base of the final discount. */
  afterLineDiscount: number
  globalDiscount: number
  /** afterLineDiscount − globalDiscount: base of PPN. */
  netTotal: number
}

export const GR_DISCOUNT_KINDS: { value: GrDiscountKind; label: string }[] = [
  { value: "percent", label: "%" },
  { value: "fixed", label: "Rp" },
]

export function isGrDiscountKind(value: unknown): value is GrDiscountKind {
  return value === "percent" || value === "fixed"
}

function cents(value: number): number {
  return Math.round(value * 100) / 100
}

/** Keep only a meaningful discount (kind defaults to percent; 0 / invalid → no fields). */
export function normalizeGrDiscount(kind: unknown, value: unknown): GrDiscountFields {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return {}
  return { discountKind: isGrDiscountKind(kind) ? kind : "percent", discountValue: n }
}

/** Discount amount on `base`: percent is capped at 100, fixed at the base. */
export function grDiscountAmount(base: number, kind: unknown, value: unknown): number {
  const b = Math.max(0, Number(base) || 0)
  const v = Math.max(0, Number(value) || 0)
  if (b <= 0 || v <= 0) return 0
  if (kind === "fixed") return cents(Math.min(v, b))
  return cents((b * Math.min(100, v)) / 100)
}

/**
 * Split `total` over `weights` pro rata in whole cents. Floors each share, then gives the
 * leftover cents to the largest fractional remainders (ties: larger weight, then earlier line).
 * The shares always sum exactly to `total` (capped at Σ weights) and never exceed a weight.
 */
export function allocateProRata(total: number, weights: number[]): number[] {
  const w = weights.map((x) => Math.max(0, Math.round((Number(x) || 0) * 100)))
  const sum = w.reduce((s, x) => s + x, 0)
  const totalCents = Math.min(sum, Math.max(0, Math.round((Number(total) || 0) * 100)))
  if (sum <= 0 || totalCents <= 0) return weights.map(() => 0)
  const exact = w.map((x) => (totalCents * x) / sum)
  const shares = exact.map((x) => Math.floor(x))
  let left = totalCents - shares.reduce((s, x) => s + x, 0)
  const order = exact
    .map((x, i) => ({ i, frac: x - Math.floor(x), weight: w[i]! }))
    .filter((r) => r.weight > 0)
    .sort((a, b) => b.frac - a.frac || b.weight - a.weight || a.i - b.i)
  for (let k = 0; left > 0 && order.length > 0; k = (k + 1) % order.length) {
    const idx = order[k]!.i
    if (shares[idx]! < w[idx]!) {
      shares[idx] = shares[idx]! + 1
      left -= 1
    }
  }
  return shares.map((x) => x / 100)
}

/** Line, discount and net totals of a receipt (discounts before PPN). */
export function computeGrDiscountTotals(input: {
  lines: GrDiscountLineInput[]
  discountKind?: GrDiscountKind | string | null
  discountValue?: number | null
}): GrDiscountTotals {
  const partial = input.lines.map((line) => {
    const qty = Math.max(0, Number(line.receivedQty) || 0)
    const cost = Math.max(0, Number(line.unitCost) || 0)
    const gross = cents(qty * cost)
    const lineDiscount = grDiscountAmount(gross, line.discountKind, line.discountValue)
    return { qty, gross, lineDiscount, afterLine: cents(gross - lineDiscount) }
  })
  const subtotal = cents(partial.reduce((s, l) => s + l.gross, 0))
  const lineDiscountTotal = cents(partial.reduce((s, l) => s + l.lineDiscount, 0))
  const afterLineDiscount = cents(partial.reduce((s, l) => s + l.afterLine, 0))
  const globalDiscount = grDiscountAmount(afterLineDiscount, input.discountKind, input.discountValue)
  const shares = allocateProRata(globalDiscount, partial.map((l) => l.afterLine))
  const lines = partial.map((l, i): GrDiscountLineResult => {
    const globalShare = shares[i] ?? 0
    const net = cents(l.afterLine - globalShare)
    const raw = input.lines[i]!
    const hasCost = raw.unitCost != null && Number.isFinite(Number(raw.unitCost))
    const netUnitCost = !hasCost
      ? undefined
      : l.lineDiscount === 0 && globalShare === 0
        ? Math.max(0, Number(raw.unitCost))
        : l.qty > 0
          ? net / l.qty
          : Math.max(0, Number(raw.unitCost))
    return { gross: l.gross, lineDiscount: l.lineDiscount, afterLine: l.afterLine, globalShare, net, netUnitCost }
  })
  return {
    lines,
    subtotal,
    lineDiscountTotal,
    afterLineDiscount,
    globalDiscount,
    netTotal: cents(afterLineDiscount - globalDiscount),
  }
}

/**
 * The receipt's lines with `unitCost` replaced by the discounted unit cost (line discount +
 * share of the final discount). Feed this to PPN / inventory cost / bill helpers so stock value,
 * FIFO layers, AP and journals all use the same discounted amounts.
 */
export function grNetCostLines<T extends GrDiscountLineInput>(input: {
  lines: T[]
  discountKind?: GrDiscountKind | string | null
  discountValue?: number | null
}): T[] {
  const totals = computeGrDiscountTotals(input)
  if (totals.lineDiscountTotal === 0 && totals.globalDiscount === 0) return input.lines
  return input.lines.map((line, i) => {
    const netUnitCost = totals.lines[i]?.netUnitCost
    return netUnitCost === undefined ? line : { ...line, unitCost: netUnitCost }
  })
}

/** Validation message (Bahasa Indonesia) or null when the discounts are acceptable. */
export function validateGrDiscounts(input: {
  lines: Array<GrDiscountLineInput & { description?: string }>
  discountKind?: GrDiscountKind | string | null
  discountValue?: number | null
}): string | null {
  for (const line of input.lines) {
    const name = line.description?.trim() || "baris"
    if (line.discountValue == null) continue
    const v = Number(line.discountValue)
    if (!Number.isFinite(v) || v < 0) return `Diskon "${name}" tidak boleh negatif`
    if (line.discountKind === "percent" && v > 100) return `Diskon "${name}" maksimal 100%`
    if (line.discountKind === "fixed") {
      const gross = cents(Math.max(0, Number(line.receivedQty) || 0) * Math.max(0, Number(line.unitCost) || 0))
      if (v > gross + 0.005) return `Diskon "${name}" melebihi nilai baris`
    }
  }
  if (input.discountValue != null) {
    const v = Number(input.discountValue)
    if (!Number.isFinite(v) || v < 0) return "Diskon akhir tidak boleh negatif"
    if (input.discountKind === "percent" && v > 100) return "Diskon akhir maksimal 100%"
    if (input.discountKind === "fixed") {
      const { afterLineDiscount } = computeGrDiscountTotals({ lines: input.lines })
      if (v > afterLineDiscount + 0.005) return "Diskon akhir melebihi subtotal setelah diskon baris"
    }
  }
  return null
}
