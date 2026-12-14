/**
 * Retur per baris (B24) — perhitungan murni, cermin aturan master
 * (backends/api/src/pos/pos.service.ts returnSaleLines). Diuji di Node:
 * scripts/pos-returns-self-check.ts.
 */

export type ReturnableLine = {
  productId?: string
  sku: string
  name: string
  quantity: number
  unit?: string
  baseQuantity?: number
  stockDeducted?: number
  unitPrice: number
}

export type ReturnableSale = {
  id: string
  status: string
  subtotal: number
  total: number
  lines: ReturnableLine[]
  returnedQuantities?: number[]
  returnedAmount?: number
}

export type PlannedReturnLine = {
  lineIndex: number
  productId?: string
  sku: string
  name: string
  unit?: string
  quantity: number
  /** Qty dasar yang dikembalikan ke stok (proporsional terhadap yang dipotong). */
  baseQuantity: number
  amount: number
}

export type ReturnPlan =
  | {
      ok: true
      lines: PlannedReturnLine[]
      amount: number
      fully: boolean
      returnedQuantities: number[]
      returnedAmount: number
    }
  | { ok: false; error: string }

function roundTo(value: number, digits: number): number {
  const f = 10 ** Math.max(0, Math.min(4, Math.floor(digits)))
  return Math.round(value * f) / f
}

export function remainingReturnable(sale: ReturnableSale, lineIndex: number): number {
  const sold = Number(sale.lines[lineIndex]?.quantity ?? 0) || 0
  const done = Number(sale.returnedQuantities?.[lineIndex] ?? 0) || 0
  return Math.max(0, sold - done)
}

/** One dated return of a receipt (master `pos_returns` document, copied onto the sale). */
export type SaleReturnEvent = {
  id: string
  at: string
  amount: number
  lines: Array<{ lineIndex: number; quantity: number; amount: number; cost?: number }>
}

export type DatedReturnSale = {
  id: string
  status?: string
  completedAt?: string
  statusUpdatedAt?: string | null
  updatedAt?: string
  total?: number
  returnMode?: string
  returnedQuantities?: number[]
  returnedAmount?: number
  returnEvents?: SaleReturnEvent[]
  lines: ReadonlyArray<{ quantity: number; lineTotal?: number; unitCost?: number }>
}

/**
 * Receipt counts as gross omzet on its own day: completed or refunded later (the refund is a
 * separate deduction on its own day). Only a void cancels the receipt itself.
 */
export function countsAsGrossSale(sale: { status?: string }): boolean {
  return sale.status !== "voided"
}

/**
 * Returns of a receipt, each dated at return time (mirror of master return-day.ts):
 * - line returns from `returnEvents` (written by the master / this PC at return time);
 * - legacy line returns without events: one event for the rest, dated like the refund ledger
 *   (`updatedAt`);
 * - a whole-receipt refund (status refunded, no line returns): one event at `statusUpdatedAt`.
 */
export function saleReturnEvents(sale: DatedReturnSale): SaleReturnEvent[] {
  if (sale.status === "voided") return []
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)
  const fallbackAt = sale.updatedAt || sale.completedAt || ""
  if (sale.status === "refunded" && sale.returnMode !== "lines") {
    return [
      {
        id: `refund-${sale.id}`,
        at: sale.statusUpdatedAt || fallbackAt,
        amount: Math.max(0, num(sale.total) - num(sale.returnedAmount)),
        lines: sale.lines.map((line, lineIndex) => {
          const quantity = Math.max(0, num(line.quantity))
          return { lineIndex, quantity, amount: num(line.lineTotal), cost: quantity * Math.max(0, num(line.unitCost)) }
        }),
      },
    ]
  }
  if (sale.returnMode !== "lines") return []
  const events = (sale.returnEvents ?? []).filter((e) => e && typeof e.at === "string")
  const covered = events.reduce((s, e) => s + num(e.amount), 0)
  const rest = num(sale.returnedAmount) - covered
  if (rest <= 0.005) return events
  // Legacy returns recorded before dated events: the part not covered by an event.
  const legacyLines: SaleReturnEvent["lines"] = []
  sale.lines.forEach((line, lineIndex) => {
    const inEvents = events.reduce(
      (s, e) => s + e.lines.filter((l) => l.lineIndex === lineIndex).reduce((a, l) => a + num(l.quantity), 0),
      0,
    )
    const quantity = Math.max(0, num(sale.returnedQuantities?.[lineIndex]) - inEvents)
    const sold = num(line.quantity)
    if (!(quantity > 0) || !(sold > 0)) return
    legacyLines.push({
      lineIndex,
      quantity,
      amount: (num(line.lineTotal) * quantity) / sold,
      cost: quantity * Math.max(0, num(line.unitCost)),
    })
  })
  return [...events, { id: `legacy-${sale.id}`, at: fallbackAt, amount: rest, lines: legacyLines }]
}

export function isFullyReturned(sale: ReturnableSale): boolean {
  return sale.lines.every((_, i) => remainingReturnable(sale, i) <= 1e-9)
}

/** Hitung retur: qty per baris dibatasi sisa; uang = harga × qty × (total/subtotal). */
export function planSaleReturn(
  sale: ReturnableSale,
  requested: Record<number, number>,
  fractionDigits = 0,
): ReturnPlan {
  if (sale.status !== "completed") return { ok: false, error: `Nota sudah ${sale.status} — tidak bisa diretur` }
  const entries = Object.entries(requested)
    .map(([k, v]) => [Number(k), Number(v)] as const)
    .filter(([, v]) => Number.isFinite(v) && v > 0)
  if (entries.length === 0) return { ok: false, error: "Isi qty retur minimal satu baris" }
  const ratio = sale.subtotal > 0 ? sale.total / sale.subtotal : 0
  const returned = sale.lines.map((_, i) => Number(sale.returnedQuantities?.[i] ?? 0) || 0)
  const next = [...returned]
  const lines: PlannedReturnLine[] = []
  let amount = 0
  for (const [idx, qty] of entries) {
    const line = sale.lines[idx]
    if (!line) return { ok: false, error: `Baris ${idx + 1} tidak ada di nota` }
    const remaining = remainingReturnable(sale, idx)
    if (qty > remaining + 1e-9) {
      return { ok: false, error: `Qty retur ${line.name} (${qty}) melebihi sisa ${remaining}` }
    }
    const sold = Number(line.quantity) || 0
    const deducted = Number(line.stockDeducted ?? line.baseQuantity ?? sold) || 0
    const before = returned[idx]
    const after = before + qty
    next[idx] = after
    const baseQuantity = sold > 0 ? (deducted * after) / sold - (deducted * before) / sold : 0
    const lineAmount = (Number(line.unitPrice) || 0) * qty * ratio
    amount += lineAmount
    lines.push({
      lineIndex: idx,
      productId: line.productId,
      sku: line.sku,
      name: line.name,
      unit: line.unit,
      quantity: qty,
      baseQuantity,
      amount: roundTo(lineAmount, fractionDigits),
    })
  }
  const fully = sale.lines.every((l, i) => next[i] + 1e-9 >= (Number(l.quantity) || 0))
  const prev = Number(sale.returnedAmount ?? 0) || 0
  const finalAmount = fully
    ? roundTo(sale.total - prev, fractionDigits)
    : roundTo(Math.min(amount, sale.total - prev), fractionDigits)
  return {
    ok: true,
    lines,
    amount: finalAmount,
    fully,
    returnedQuantities: next,
    returnedAmount: roundTo(prev + finalAmount, fractionDigits),
  }
}

/**
 * Efek retur ke member loyalitas. Poin yang diperoleh dibalik proporsional
 * terhadap uang yang diretur (kumulatif, dibulatkan ke bawah — tidak pernah
 * melebihi poin transaksi; retur terakhir menutup sisanya). Poin yang ditukar
 * dan kunjungan hanya dikembalikan saat nota diretur penuh (uang retur sudah
 * net setelah potongan poin). Kuota promo/voucher juga dilepas saat penuh.
 */
export function memberReturnEffect(input: {
  total: number
  pointsEarned?: number
  pointsRedeemed?: number
  returnedBefore?: number
  amount: number
  fully: boolean
}): { total: number; pointsEarned: number; pointsRedeemed: number; countVisit: boolean } {
  const earned = Math.max(0, Math.floor(Number(input.pointsEarned) || 0))
  const total = Math.max(0, Number(input.total) || 0)
  const before = Math.max(0, Number(input.returnedBefore) || 0)
  const amount = Math.max(0, Number(input.amount) || 0)
  const reversedAt = (returned: number) =>
    total > 0 ? Math.min(earned, Math.floor((earned * Math.min(returned, total)) / total + 1e-9)) : earned
  const after = input.fully ? earned : reversedAt(before + amount)
  return {
    total: amount,
    pointsEarned: Math.max(0, after - reversedAt(before)),
    pointsRedeemed: input.fully ? Math.max(0, Math.floor(Number(input.pointsRedeemed) || 0)) : 0,
    countVisit: input.fully,
  }
}
