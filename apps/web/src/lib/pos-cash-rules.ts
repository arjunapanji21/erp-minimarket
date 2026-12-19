/**
 * Aturan kas laci (E08/E12) + "Kebijakan & Keamanan Toko" (r8) — cermin aturan master (`PosService`):
 * - ekspektasi kas = modal + penjualan tunai − retur/refund tunai + kas masuk − kas keluar;
 * - DEFAULT LONGGAR: tanpa ambang PIN, tanpa batas per pergerakan (kecuali batas mustahil
 *   Rp 1 miliar), kas keluar melebihi isi laci hanya PERINGATAN, toleransi selisih kosong;
 * - MODE KETAT (diatur owner/admin di master): ambang PIN kas keluar, batas per pergerakan,
 *   blokir kas keluar > isi laci, toleransi selisih kas (di atas → PIN + Inbox),
 *   void hanya di register asal, refund/void wajib approval manager.
 * Modul murni (tanpa React/DOM) agar bisa diuji `scripts/pos-cash-self-check.ts`.
 */

export type StorePolicy = {
  /** null = kas keluar tidak butuh PIN. */
  cashOutApprovalThreshold: number | null
  /** null = tanpa batas toko (tetap ada batas mustahil HARD_MAX_CASH_MOVEMENT). */
  cashMovementMax: number | null
  /** null = selisih kas hanya dicatat (Z-report), tanpa PIN/approval/blokir. */
  cashVarianceTolerance: number | null
  blockCashOutOverDrawer: boolean
  voidStrictOrigin: boolean
  requireApprovalVoidRefund: boolean
  allowNegativeStock: boolean
  /** Rekening bank yang boleh dipilih kasir untuk kas keluar "Setor/transfer" (diatur owner/admin). */
  cashOutTransferAccounts: CashOutTransferAccount[]
}
export type CashOutTransferAccount = { accountId: string; label: string }
/** Nama lama dipertahankan agar pemanggil tidak berubah. */
export type CashLimits = StorePolicy

/** Validasi input dasar: nominal di atas ini pasti salah ketik (tetap ditolak di mode apa pun). */
export const HARD_MAX_CASH_MOVEMENT = 1_000_000_000

/** Format Rupiah untuk pesan galat (tanpa desimal), mis. "Rp 10.000.000". */
export function rupiahText(amount: number): string {
  const n = Math.round(amount)
  return `${n < 0 ? "-" : ""}Rp ${Math.abs(n).toLocaleString("id-ID")}`
}

export const DEFAULT_STORE_POLICY: StorePolicy = {
  cashOutApprovalThreshold: null,
  cashMovementMax: null,
  cashVarianceTolerance: null,
  blockCashOutOverDrawer: false,
  voidStrictOrigin: false,
  requireApprovalVoidRefund: false,
  allowNegativeStock: true,
  cashOutTransferAccounts: [],
}
export const DEFAULT_CASH_LIMITS: CashLimits = DEFAULT_STORE_POLICY

/** Contoh nilai saat owner menekan "Aktifkan semua mode ketat". */
export const STRICT_STORE_POLICY: StorePolicy = {
  cashOutApprovalThreshold: 500_000,
  cashMovementMax: 10_000_000,
  cashVarianceTolerance: 5_000,
  blockCashOutOverDrawer: true,
  voidStrictOrigin: true,
  requireApprovalVoidRefund: true,
  allowNegativeStock: false,
  cashOutTransferAccounts: [],
}

/** Selisih kas perlu PIN supervisor? Hanya bila toleransi diatur dan selisih melewatinya. */
export function varianceNeedsApproval(variance: number | null, policy: Pick<StorePolicy, "cashVarianceTolerance">): boolean {
  if (variance === null || !Number.isFinite(variance)) return false
  if (policy.cashVarianceTolerance === null) return false
  return Math.abs(variance) > policy.cashVarianceTolerance
}

/** "exchange" = tukar barang: nilai retur menjadi potongan nota pengganti (lewat laci, bukan EDC/QR). */
export type RefundMethod = "cash" | "original" | "exchange"

/**
 * Uang retur/refund keluar dari laci? Nota tunai selalu tunai; non-tunai mengikuti pilihan.
 * Tukar barang diselesaikan lewat laci: nota pengganti tunai menerima nilai retur, sehingga laci
 * hanya bergerak sebesar selisih (cermin isCashRefund master).
 */
export function refundIsCash(paymentMethod: string | undefined, refundMethod?: RefundMethod | null): boolean {
  if (refundMethod === "exchange") return true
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

/**
 * Tutup shift tanpa aktivitas kas tapi hitungan = 0 → selisih palsu = −modal.
 * Biasanya kasir mengetik 0 / placeholder, padahal modal masih di laci.
 */
export function isSpuriousZeroCountAgainstOpening(input: {
  openingCash: number
  cashSales: number
  cashRefunds?: number
  cashIn?: number
  cashOut?: number
  countedCash: number | null | undefined
}): boolean {
  const counted = input.countedCash
  if (counted == null || !Number.isFinite(counted) || counted !== 0) return false
  const opening = Number(input.openingCash) || 0
  if (!(opening > 0)) return false
  return (
    (Number(input.cashSales) || 0) === 0 &&
    (Number(input.cashRefunds) || 0) === 0 &&
    (Number(input.cashIn) || 0) === 0 &&
    (Number(input.cashOut) || 0) === 0
  )
}

export type CashMovementCheck =
  | { ok: false; error: string }
  | { ok: true; needsApproval: boolean; warning?: string }

export function evaluateCashMovement(input: {
  kind: "cash-in" | "cash-out"
  amount: number
  drawerCash: number
  limits?: CashLimits
}): CashMovementCheck {
  const limits = input.limits ?? DEFAULT_CASH_LIMITS
  const { amount } = input
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "Nominal pergerakan kas harus lebih dari 0." }
  if (amount > HARD_MAX_CASH_MOVEMENT) {
    return { ok: false, error: `Nominal tidak wajar (di atas ${rupiahText(HARD_MAX_CASH_MOVEMENT)}). Periksa kembali angka yang diketik.` }
  }
  if (limits.cashMovementMax !== null && amount > limits.cashMovementMax) {
    return {
      ok: false,
      error: `Nominal melebihi batas satu pergerakan kas (${rupiahText(limits.cashMovementMax)}). Ubah batas di Pengaturan → Kebijakan & Keamanan Toko bila memang perlu.`,
    }
  }
  if (input.kind === "cash-out") {
    const needsApproval = limits.cashOutApprovalThreshold !== null && amount > limits.cashOutApprovalThreshold
    if (amount > input.drawerCash + 1e-9) {
      const text = `Kas keluar melebihi perkiraan isi laci (${rupiahText(Math.max(0, input.drawerCash))}).`
      if (limits.blockCashOutOverDrawer) return { ok: false, error: text }
      return { ok: true, needsApproval, warning: `${text} Tetap dicatat dan ditandai untuk dicek saat tutup shift.` }
    }
    return { ok: true, needsApproval }
  }
  return { ok: true, needsApproval: false }
}

function nullableAmount(value: unknown, positive: boolean): number | null {
  if (value === null || value === undefined || value === "") return null
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0 || (positive && n <= 0) || n > HARD_MAX_CASH_MOVEMENT) return null
  return n
}

/** Normalisasi kebijakan dari GET /pos/settings; nilai tak dikenal → default longgar. */
export function normalizeStorePolicy(raw: unknown): StorePolicy {
  const r = (raw ?? {}) as Partial<Record<keyof StorePolicy, unknown>>
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d)
  return {
    cashOutApprovalThreshold: nullableAmount(r.cashOutApprovalThreshold, false),
    cashMovementMax: nullableAmount(r.cashMovementMax, true),
    cashVarianceTolerance: nullableAmount(r.cashVarianceTolerance, false),
    blockCashOutOverDrawer: bool(r.blockCashOutOverDrawer, false),
    voidStrictOrigin: bool(r.voidStrictOrigin, false),
    requireApprovalVoidRefund: bool(r.requireApprovalVoidRefund, false),
    allowNegativeStock: bool(r.allowNegativeStock, true),
    cashOutTransferAccounts: normalizeTransferAccounts(r.cashOutTransferAccounts),
  }
}

/** Daftar rekening setoran dari server: buang entri rusak, dedup per accountId. */
export function normalizeTransferAccounts(raw: unknown): CashOutTransferAccount[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: CashOutTransferAccount[] = []
  for (const item of raw) {
    const row = (item ?? {}) as { accountId?: unknown; label?: unknown }
    const accountId = String(row.accountId ?? "").trim()
    if (!accountId || seen.has(accountId)) continue
    seen.add(accountId)
    out.push({ accountId, label: String(row.label ?? "").trim() || accountId })
  }
  return out
}
/** Tujuan setor/transfer dari baris master/outbox; null bila tidak valid. */
export function parseCashOutDestination(raw: unknown): { kind: "bank"; accountId: string; accountLabel: string } | null {
  const r = (raw ?? null) as { kind?: unknown; accountId?: unknown; accountLabel?: unknown } | null
  if (!r || r.kind !== "bank") return null
  const accountId = String(r.accountId ?? "").trim()
  if (!accountId) return null
  return { kind: "bank", accountId, accountLabel: String(r.accountLabel ?? "").trim() || accountId }
}

/** Teks baris laporan untuk kas keluar yang disetor ke rekening: "Transfer ke <rekening>". */
export function transferToLabel(destination: { accountLabel: string }): string {
  return `Transfer ke ${destination.accountLabel}`
}

/**
 * Rincian kas keluar yang disetor ke rekening untuk satu shift (per rekening). Sudah termasuk di
 * total kas keluar; hanya untuk laporan, tidak memengaruhi ekspektasi kas.
 */
export function cashOutTransferBreakdown(
  movements: {
    kind: "cash-in" | "cash-out"
    amount: number
    shiftId: string
    destination?: { accountId: string; accountLabel: string } | null
  }[],
  shiftId: string,
): { accountId: string; label: string; amount: number }[] {
  const byAccount = new Map<string, { accountId: string; label: string; amount: number }>()
  for (const m of movements) {
    if (m.shiftId !== shiftId || m.kind !== "cash-out" || !m.destination?.accountId) continue
    const row = byAccount.get(m.destination.accountId) ?? {
      accountId: m.destination.accountId,
      label: m.destination.accountLabel || m.destination.accountId,
      amount: 0,
    }
    row.amount += Math.abs(Number(m.amount) || 0)
    byAccount.set(m.destination.accountId, row)
  }
  return [...byAccount.values()]
}
export const normalizeCashLimits = normalizeStorePolicy

/**
 * Void/refund/retur nota dari register lain (r8): ditolak selama shift asal masih berjalan;
 * setelah shift asal ditutup boleh dari register mana pun (mode ketat: void tidak lagi boleh).
 */
export function saleActionBlockedReason(input: {
  action: "void" | "refund" | "return"
  saleRegister: string | undefined
  currentRegister: string
  originShiftOpen: boolean
  policy: Pick<StorePolicy, "voidStrictOrigin">
}): string | null {
  const sameRegister = !input.saleRegister || input.saleRegister === input.currentRegister
  if (input.originShiftOpen && !sameRegister) {
    return `Hanya bisa di register asal (${input.saleRegister}) selama shift asal masih berjalan — bisa dari register mana pun setelah shift itu ditutup.`
  }
  if (input.action === "void" && input.policy.voidStrictOrigin && !input.originShiftOpen) {
    return "Mode ketat: void hanya selama shift asal masih berjalan. Gunakan Refund/Retur."
  }
  return null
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
