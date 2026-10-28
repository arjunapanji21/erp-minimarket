/**
 * Aturan kas laci (E08/E12) — cermin aturan master (`PosService`):
 * - ekspektasi kas = modal + penjualan tunai − retur/refund tunai + kas masuk − kas keluar;
 * - satu pergerakan kas maks `cashMovementMax`; kas keluar tidak boleh melebihi isi laci;
 * - kas keluar di atas `cashOutApprovalThreshold` wajib PIN supervisor/owner (diverifikasi master).
 * Modul murni (tanpa React/DOM) agar bisa diuji `scripts/pos-cash-self-check.ts`.
 */

export type CashLimits = { cashOutApprovalThreshold: number; cashMovementMax: number }

/** Format Rupiah untuk pesan galat (tanpa desimal), mis. "Rp 10.000.000". */
export function rupiahText(amount: number): string {
  const n = Math.round(amount)
  return `${n < 0 ? "-" : ""}Rp ${Math.abs(n).toLocaleString("id-ID")}`
}

export const DEFAULT_CASH_LIMITS: CashLimits = { cashOutApprovalThreshold: 500_000, cashMovementMax: 10_000_000 }

export type RefundMethod = "cash" | "original"

/** Uang retur/refund keluar dari laci? Nota tunai selalu tunai; non-tunai mengikuti pilihan. */
export function refundIsCash(paymentMethod: string | undefined, refundMethod?: RefundMethod | null): boolean {
  if ((paymentMethod ?? "cash") === "cash") return true
  return refundMethod === "cash"
}

export type DrawerBreakdown = {
  openingCash: number
  cashSales: number
  cashRefunds: number
  cashIn: number
  cashOut: number
  expected: number
}

export function drawerBreakdown(
  shift: {
    id: string
    openingCash: number
    cashSalesTotal: number
    cashRefundTotal?: number
    priorCashIn?: number
    priorCashOut?: number
  },
  movements: { kind: "cash-in" | "cash-out"; amount: number; shiftId: string }[] = [],
): DrawerBreakdown {
  let cashIn = shift.priorCashIn ?? 0
  let cashOut = shift.priorCashOut ?? 0
  for (const m of movements) {
    if (m.shiftId !== shift.id) continue
    if (m.kind === "cash-in") cashIn += m.amount
    else cashOut += m.amount
  }
  const cashRefunds = shift.cashRefundTotal ?? 0
  return {
    openingCash: shift.openingCash,
    cashSales: shift.cashSalesTotal,
    cashRefunds,
    cashIn,
    cashOut,
    expected: shift.openingCash + shift.cashSalesTotal - cashRefunds + cashIn - cashOut,
  }
}

export type CashMovementCheck =
  | { ok: false; error: string }
  | { ok: true; needsApproval: boolean }

export function evaluateCashMovement(input: {
  kind: "cash-in" | "cash-out"
  amount: number
  drawerCash: number
  limits?: CashLimits
}): CashMovementCheck {
  const limits = input.limits ?? DEFAULT_CASH_LIMITS
  const { amount } = input
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "Nominal pergerakan kas harus lebih dari 0." }
  if (amount > limits.cashMovementMax) {
    return {
      ok: false,
      error: `Nominal melebihi batas satu pergerakan kas (${rupiahText(limits.cashMovementMax)}). Ubah batas di PC master bila memang perlu.`,
    }
  }
  if (input.kind === "cash-out") {
    if (amount > input.drawerCash + 1e-9) {
      return {
        ok: false,
        error: `Kas keluar melebihi perkiraan isi laci (${rupiahText(Math.max(0, input.drawerCash))}).`,
      }
    }
    return { ok: true, needsApproval: amount > limits.cashOutApprovalThreshold }
  }
  return { ok: true, needsApproval: false }
}

export function normalizeCashLimits(raw: unknown): CashLimits {
  const r = (raw ?? {}) as Partial<Record<keyof CashLimits, unknown>>
  const t = Number(r.cashOutApprovalThreshold)
  const m = Number(r.cashMovementMax)
  return {
    cashOutApprovalThreshold: Number.isFinite(t) && t >= 0 ? t : DEFAULT_CASH_LIMITS.cashOutApprovalThreshold,
    cashMovementMax: Number.isFinite(m) && m > 0 ? m : DEFAULT_CASH_LIMITS.cashMovementMax,
  }
}

/**
 * Total laci saat shift master dilanjutkan di perangkat ini (storage direset).
 * Ringkasan master sudah memuat kas masuk/keluar yang barusan didorong dari
 * perangkat ini — kurangi yang masih ada di storage lokal agar tidak dobel.
 */
export function adoptedShiftTotals(
  summary: { cashSales: number; cashRefunds: number; cashIn: number; cashOut: number; transactionCount: number },
  localMovements: { kind: "cash-in" | "cash-out"; amount: number; shiftId: string }[],
  shiftId: string,
): { cashSalesTotal: number; cashRefundTotal: number; priorCashIn: number; priorCashOut: number; transactionCount: number } {
  let localIn = 0
  let localOut = 0
  for (const m of localMovements) {
    if (m.shiftId !== shiftId) continue
    if (m.kind === "cash-in") localIn += m.amount
    else localOut += m.amount
  }
  return {
    cashSalesTotal: summary.cashSales,
    cashRefundTotal: summary.cashRefunds,
    priorCashIn: Math.max(0, summary.cashIn - localIn),
    priorCashOut: Math.max(0, summary.cashOut - localOut),
    transactionCount: summary.transactionCount,
  }
}
