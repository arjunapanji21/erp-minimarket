/**
 * Bridge POS → Kas & Bank + Buku Besar.
 * - Kas masuk/keluar laci → deposit/withdrawal akun kas POS
 * - Penjualan → deposit ke akun metode bayar (dari master Kas & Bank)
 * - Jurnal GL otomatis via akun sistem (ensure-on-use)
 * - Master: reconcileMasterPosSalesToFinance setelah hydrate Nest
 *   (penjualan slave tidak pernah menulis ledger keuangan lokal)
 */

import {
  loadCashBankStore,
  persistCashBankStore,
  recordDeposit,
  recordTransfer,
  recordWithdrawal,
  type CashBankAccount,
  type CashBankStore,
} from "@/lib/cash-bank-store"
import { loadCurrencySettings, roundMoney } from "@/lib/currency-settings"
import { loadTaxSettings } from "@/lib/tax-settings"
import { businessDate } from "@/lib/business-day"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import {
  activePosPaymentAccounts,
  persistPosPaymentAccounts,
} from "@/lib/pos-payment-accounts"
import {
  isPosSalePostedToGl,
  postFifoDeficitCorrectionToGl,
  postPosCashInToGl,
  isGlTagPosted,
  postPosCashOutToGl,
  postPosCashTransferToGl,
  postPosCogsReversalToGl,
  postShiftVarianceToGl,
  postedCogsReturnCents,
  postPosCogsToGl,
  postPosRefundToGl,
  postPosSaleToGl,
} from "@/lib/ops-gl-bridge"
import type { CashOutDestination, PosSaleRecord } from "@/lib/pos-sales-store"
import { saleCostCents } from "@/lib/pos-cogs"

export const POS_DRAWER_ACCOUNT_ID = "cba_pos_drawer"
export const POS_DRAWER_ACCOUNT_REF = "POS-CASH"

export type PosPaymentOption = {
  accountId: string
  label: string
  /** "cash" → tender + kembalian; "bank" → butuh referensi */
  kind: "cash" | "bank"
  currency: string
}

function today(): string {
  return businessDate(new Date())
}

/** Business date of an event timestamp; falls back to today when missing/invalid (#253 A8). */
function eventDate(at: string | null | undefined): string {
  return (at ? businessDate(at) : "") || today()
}

/** Refund/return event time: status change for void/refund, else the master's last update. */
export function posRefundEventAt(sale: Pick<PosSaleRecord, "status" | "statusUpdatedAt" | "updatedAt">): string | undefined {
  if (sale.status === "voided" || sale.status === "refunded") return sale.statusUpdatedAt || sale.updatedAt || undefined
  return sale.updatedAt || undefined
}

function persistOk(next: CashBankStore | { error: string }): string | null {
  if ("error" in next) return next.error
  persistCashBankStore(next)
  return null
}

/** Pastikan ada akun kas laci POS aktif (buat bila belum). */
export function ensurePosDrawerAccount(): CashBankAccount {
  const store = loadCashBankStore()
  const existing =
    store.accounts.find(
      (a) =>
        a.status === "active" &&
        (a.id === POS_DRAWER_ACCOUNT_ID || a.accountRef === POS_DRAWER_ACCOUNT_REF),
    ) ??
    store.accounts.find((a) => a.status === "active" && a.type === "cash")

  if (existing) return existing

  const currency = loadCurrencySettings().code
  const account: CashBankAccount = {
    id: POS_DRAWER_ACCOUNT_ID,
    name: "Kas Laci POS",
    type: "cash",
    currency,
    balance: 0,
    status: "active",
    institution: "POS drawer",
    accountRef: POS_DRAWER_ACCOUNT_REF,
    updatedAt: today(),
  }
  persistCashBankStore({
    accounts: [account, ...store.accounts],
    movements: store.movements,
  })
  return account
}

function optionsFromAccounts(
  accounts: Array<{
    id: string
    name: string
    type: "cash" | "bank"
    currency: CashBankAccount["currency"]
  }>,
): PosPaymentOption[] {
  return [...accounts]
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === "cash" ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    .map((a) => ({
      accountId: a.id,
      label: a.name,
      kind: a.type === "cash" ? ("cash" as const) : ("bank" as const),
      currency: a.currency,
    }))
}

/** Akun aktif untuk tombol metode bayar POS. */
export function listPosPaymentOptions(): PosPaymentOption[] {
  // Prefer subset tersinkron dari master (#58) — slave kasir sering tanpa full cash_bank.
  const synced = activePosPaymentAccounts()
  if (synced.length > 0) return optionsFromAccounts(synced)

  ensurePosDrawerAccount()
  const store = loadCashBankStore()
  const active = store.accounts.filter((a) => a.status === "active")
  // Master upgrade path: publikasikan subset sekali agar slave baru mendapat metode bayar.
  if (!isLanSlaveDevice() && active.length > 0) {
    persistPosPaymentAccounts(store.accounts)
  }
  if (active.length === 0) {
    const drawer = ensurePosDrawerAccount()
    if (!isLanSlaveDevice()) persistPosPaymentAccounts([drawer])
    return [
      {
        accountId: drawer.id,
        label: drawer.name,
        kind: "cash",
        currency: drawer.currency,
      },
    ]
  }
  return optionsFromAccounts(active)
}

export function resolvePosPaymentOption(
  accountId: string | null | undefined,
): PosPaymentOption | null {
  const options = listPosPaymentOptions()
  if (!accountId) return options[0] ?? null
  return options.find((o) => o.accountId === accountId) ?? options[0] ?? null
}

/** Legacy string "cash"|"card"|"qr" → kind untuk shift/Z-report. */
export function paymentMethodKindFromAccount(
  accountId: string | null | undefined,
): "cash" | "bank" {
  const opt = resolvePosPaymentOption(accountId)
  return opt?.kind === "bank" ? "bank" : "cash"
}

/**
 * Map ke string paymentMethod yang dipahami Z-report / refund lama.
 * cash → "cash"; bank → "card" (non-tunai generik).
 */
export function legacyPaymentMethodFromAccount(
  accountId: string | null | undefined,
): "cash" | "card" {
  return paymentMethodKindFromAccount(accountId) === "cash" ? "cash" : "card"
}

export function postPosCashInToLedger(input: {
  amount: number
  reason: string
  movementId: string
  shiftId: string
}): { ok: true } | { ok: false; error: string } {
  // Slave: Nest menyimpan pos_cash_movements; master merekonsiliasi ke Kas & Bank.
  if (isLanSlaveDevice()) return { ok: true }
  return applyPosCashInToLedger(input)
}

export function postPosCashOutToLedger(input: {
  amount: number
  reason: string
  movementId: string
  shiftId: string
  /** Setor/transfer ke rekening bank pemilik (bukan beban). */
  destination?: CashOutDestination | null
}): { ok: true } | { ok: false; error: string } {
  if (isLanSlaveDevice()) return { ok: true }
  return applyPosCashOutToLedger(input)
}

function applyPosCashInToLedger(input: {
  amount: number
  reason: string
  movementId: string
  shiftId: string
  /** Event time of the drawer movement; Kas & Bank + GL use its business date. */
  at?: string
}): { ok: true } | { ok: false; error: string } {
  if (hasPosCashInLedger(input.movementId)) return { ok: true }
  const account = ensurePosDrawerAccount()
  const err = persistOk(
    recordDeposit(loadCashBankStore(), {
      accountId: account.id,
      amount: input.amount,
      memo: `POS kas masuk · ${input.reason} · ${input.shiftId} · ${input.movementId}`,
      date: eventDate(input.at),
    }),
  )
  if (err) return { ok: false, error: err }
  rememberPosCashInLedger(input.movementId)
  const gl = postPosCashInToGl({
    movementId: input.movementId,
    amount: input.amount,
    reason: input.reason,
    date: eventDate(input.at),
  })
  if (!gl.ok) return { ok: false, error: `Kas & Bank OK; GL gagal: ${gl.error}` }
  return { ok: true }
}

function applyPosCashOutToLedger(input: {
  amount: number
  reason: string
  movementId: string
  shiftId: string
  /** Event time of the drawer movement; Kas & Bank + GL use its business date. */
  at?: string
  destination?: CashOutDestination | null
}): { ok: true } | { ok: false; error: string } {
  // Setor/transfer ke rekening → jalur transfer (Dr Bank, Cr Kas); tanpa tujuan → jalur kas keluar lama.
  if (input.destination) return applyPosCashTransferToLedger({ ...input, destination: input.destination })
  if (hasPosCashOutLedger(input.movementId)) return { ok: true }
  const account = ensurePosDrawerAccount()
  const err = persistOk(
    recordWithdrawal(loadCashBankStore(), {
      accountId: account.id,
      amount: input.amount,
      memo: `POS kas keluar · ${input.reason} · ${input.shiftId} · ${input.movementId}`,
      date: eventDate(input.at),
      allowOverdraft: true,
    }),
  )
  if (err) return { ok: false, error: err }
  rememberPosCashOutLedger(input.movementId)
  const gl = postPosCashOutToGl({
    movementId: input.movementId,
    amount: input.amount,
    reason: input.reason,
    date: eventDate(input.at),
  })
  if (!gl.ok) return { ok: false, error: `Kas & Bank OK; GL gagal: ${gl.error}` }
  return { ok: true }
}

/**
 * Kas keluar laci → rekening bank pemilik: transfer laci → bank di Kas & Bank + jurnal Dr Bank, Cr Kas
 * (bukan beban). Kas & Bank dan GL dicek terpisah, jadi percobaan ulang setelah salah satunya gagal
 * hanya melengkapi yang kurang. Tanpa fallback ke beban: bila rekening tujuan tidak ada, gagal jelas.
 */
function applyPosCashTransferToLedger(input: {
  amount: number
  reason: string
  movementId: string
  shiftId: string
  at?: string
  destination: CashOutDestination
}): { ok: true } | { ok: false; error: string } {
  const date = eventDate(input.at)
  const needCash = !hasPosCashTransferLedger(input.movementId) && !hasPosCashOutLedger(input.movementId)
  const glTag = posCashTransferGlTag(input.movementId)
  const destination = loadCashBankStore().accounts.find((a) => a.id === input.destination.accountId)
  if (!destination || destination.status !== "active") {
    return {
      ok: false,
      error: `Rekening tujuan "${input.destination.accountLabel}" tidak ditemukan atau sudah ditutup di Kas & Bank`,
    }
  }
  if (needCash) {
    const drawer = ensurePosDrawerAccount()
    const err = persistOk(
      recordTransfer(loadCashBankStore(), {
        fromAccountId: drawer.id,
        toAccountId: destination.id,
        amount: input.amount,
        memo: `POS setor/transfer · ${input.reason} · ${input.shiftId} · ${input.movementId}`,
        date,
        allowOverdraft: true,
      }),
    )
    if (err) return { ok: false, error: err }
    rememberPosCashTransferLedger(input.movementId)
  }
  if (isGlTagPosted(glTag)) return { ok: true }
  const gl = postPosCashTransferToGl({
    movementId: input.movementId,
    amount: input.amount,
    reason: input.reason,
    destinationKind: destination.type === "bank" ? "bank" : "cash",
    destinationLabel: destination.name,
    date,
  })
  if (!gl.ok) return { ok: false, error: `Kas & Bank OK; GL gagal: ${gl.error}` }
  return { ok: true }
}

/**
 * #222: PPN Keluaran contained in `amount` of a POS sale (whole sale or a refunded part).
 * Only PKP stores split it out; non-PKP stores keep the full amount as Penjualan.
 */
export function posVatPortion(amount: number, sale: { tax?: number; total?: number } | undefined): number {
  if (!sale || !loadTaxSettings().pkp) return 0
  const tax = Math.max(0, Number(sale.tax) || 0)
  const total = Math.max(0, Number(sale.total) || 0)
  if (tax <= 0 || total <= 0 || amount <= 0) return 0
  if (Math.abs(amount - total) < 0.005) return tax
  return roundMoney((amount * tax) / total)
}

/** Setoran hasil penjualan ke akun metode bayar + jurnal GL. */
export function postPosSaleToLedger(input: {
  accountId: string
  amount: number
  saleNo: string
  paymentLabel: string
  /** #222: the sale's PPN/total so a PKP store books PPN Keluaran. `completedAt` sets the journal date. */
  sale?: { tax?: number; total?: number; completedAt?: string }
}): { ok: true } | { ok: false; error: string } {
  // Slave: nota ke Nest; master reconcile mengisi Kas & Bank + sync ke browser.
  if (isLanSlaveDevice()) return { ok: true }
  // Same business date as reconcile: a sale completed after midnight must not land on another day.
  const saleDate = eventDate(input.sale?.completedAt)
  const err = persistOk(
    recordDeposit(loadCashBankStore(), {
      accountId: input.accountId,
      amount: input.amount,
      memo: `POS penjualan ${input.saleNo} · ${input.paymentLabel}`,
      date: saleDate,
    }),
  )
  if (err) return { ok: false, error: err }
  rememberPosSaleCashMovement(input.saleNo)
  const kind = paymentMethodKindFromAccount(input.accountId)
  const gl = postPosSaleToGl({
    saleNo: input.saleNo,
    amount: input.amount,
    paymentKind: kind,
    vatAmount: posVatPortion(input.amount, input.sale),
    date: saleDate,
  })
  if (!gl.ok) return { ok: false, error: `Kas & Bank OK; GL gagal: ${gl.error}` }
  return { ok: true }
}

/** Tarik balik setoran saat void/refund tunai (best-effort) + jurnal GL. */
export function postPosRefundToLedger(input: {
  accountId: string
  amount: number
  saleNo: string
  /** #222: the sale's PPN/total so a PKP store reverses PPN Keluaran proportionally. */
  sale?: { tax?: number; total?: number }
  /** Audit: total refunded for the sale including this one (partial returns). */
  cumulativeAmount?: number
}): { ok: true } | { ok: false; error: string } {
  if (isLanSlaveDevice()) return { ok: true }
  const err = persistOk(
    recordWithdrawal(loadCashBankStore(), {
      accountId: input.accountId,
      amount: input.amount,
      memo: `POS retur/refund ${input.saleNo}`,
      date: today(),
      allowOverdraft: true,
    }),
  )
  if (err) return { ok: false, error: err }
  rememberPosRefundCashMovement(input.saleNo)
  const kind = paymentMethodKindFromAccount(input.accountId)
  const cumulative = input.cumulativeAmount
  const gl = postPosRefundToGl({
    saleNo: input.saleNo,
    amount: input.amount,
    paymentKind: kind,
    vatAmount: posVatPortion(cumulative ?? input.amount, input.sale),
    cumulativeAmount: cumulative,
  })
  if (!gl.ok) return { ok: false, error: `Kas & Bank OK; GL gagal: ${gl.error}` }
  return { ok: true }
}

function posSaleCashNeedle(saleNo: string): string {
  return `POS penjualan ${saleNo}`.toLowerCase()
}

function posRefundCashNeedle(saleNo: string): string {
  return `POS retur/refund ${saleNo}`.toLowerCase()
}

function posCashInNeedle(movementId: string): string {
  return `pos-cash-in:${movementId}`.toLowerCase()
}

function posCashOutNeedle(movementId: string): string {
  return `pos-cash-out:${movementId}`.toLowerCase()
}

function posCashTransferNeedle(movementId: string): string {
  return `pos-cash-trf:${movementId}`.toLowerCase()
}

function posCashTransferGlTag(movementId: string): string {
  return `[POS-CASH-TRF ${movementId}]`
}

/** Index memo kas POS — O(1) idempotency reconcile (Phase 1 perf). */
const CASH_POSTED_NEEDLES_KEY = "starter.finance.cash-posted-needles"
let cashNeedleCache: Set<string> | null = null

function persistCashNeedles(needles: Set<string>) {
  try {
    localStorage.setItem(
      CASH_POSTED_NEEDLES_KEY,
      JSON.stringify({ needles: [...needles] }),
    )
  } catch {
    /* ignore */
  }
}

function rebuildCashNeedles(store: CashBankStore): Set<string> {
  const needles = new Set<string>()
  for (const movement of store.movements) {
    const memo = (movement.memo ?? "").toLowerCase()
    const sale = memo.match(/pos penjualan\s+(\S+)/i)
    if (sale?.[1]) needles.add(posSaleCashNeedle(sale[1]))
    const refund = memo.match(/pos retur\/refund\s+(\S+)/i)
    if (refund?.[1]) needles.add(posRefundCashNeedle(refund[1]))
    const cashIn = memo.match(/pos kas masuk\s+·\s+.*·\s+(\S+)\s*$/i)
    if (cashIn?.[1]) needles.add(posCashInNeedle(cashIn[1]))
    const cashOut = memo.match(/pos kas keluar\s+·\s+.*·\s+(\S+)\s*$/i)
    if (cashOut?.[1]) needles.add(posCashOutNeedle(cashOut[1]))
    // Transfer laci → bank: Kas & Bank menambah " → <bank>" / " ← <laci>" di akhir memo.
    const cashTrf = memo.match(/pos setor\/transfer\s+·\s+.*·\s+(\S+)\s+[→←]/i)
    if (cashTrf?.[1]) needles.add(posCashTransferNeedle(cashTrf[1]))
  }
  persistCashNeedles(needles)
  return needles
}

function loadCashNeedleSet(store?: CashBankStore): Set<string> {
  if (cashNeedleCache) return cashNeedleCache
  try {
    const raw = localStorage.getItem(CASH_POSTED_NEEDLES_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as { needles?: unknown }
      if (Array.isArray(parsed.needles)) {
        cashNeedleCache = new Set(
          parsed.needles.map((n) => String(n).trim().toLowerCase()).filter(Boolean),
        )
        return cashNeedleCache
      }
    }
  } catch {
    /* rebuild */
  }
  cashNeedleCache = rebuildCashNeedles(store ?? loadCashBankStore())
  return cashNeedleCache
}

function markCashNeedle(needle: string) {
  const normalized = needle.trim().toLowerCase()
  if (!normalized) return
  const set = loadCashNeedleSet()
  if (set.has(normalized)) return
  set.add(normalized)
  persistCashNeedles(set)
}

function hasCashNeedle(needle: string): boolean {
  const store = loadCashBankStore()
  const set = loadCashNeedleSet(store)
  if (set.has(needle)) return true
  const found = store.movements.some((m) => (m.memo ?? "").toLowerCase().includes(needle))
  if (found) markCashNeedle(needle)
  return found
}

/** Apakah Kas & Bank sudah punya setoran untuk nota ini (anti-duplikat reconcile). */
export function hasPosSaleCashMovement(saleNo: string): boolean {
  return hasCashNeedle(posSaleCashNeedle(saleNo))
}

export function hasPosRefundCashMovement(saleNo: string): boolean {
  return hasCashNeedle(posRefundCashNeedle(saleNo))
}

/** Total refund withdrawals already recorded in Kas & Bank for a sale (all partial returns). */
export function posRefundCashRecorded(saleNo: string): number {
  const needle = posRefundCashNeedle(saleNo)
  let total = 0
  for (const m of loadCashBankStore().movements) {
    const memo = (m.memo ?? "").toLowerCase()
    if (m.type === "withdrawal" && (memo === needle || memo.startsWith(`${needle} `))) total += Number(m.amount) || 0
  }
  return Math.round(total * 100) / 100
}

/** Dipanggil setelah deposit/withdrawal POS sukses. */
export function rememberPosSaleCashMovement(saleNo: string) {
  markCashNeedle(posSaleCashNeedle(saleNo))
}

export function rememberPosRefundCashMovement(saleNo: string) {
  markCashNeedle(posRefundCashNeedle(saleNo))
}

export function hasPosCashInLedger(movementId: string): boolean {
  return hasCashNeedle(posCashInNeedle(movementId))
}

export function hasPosCashOutLedger(movementId: string): boolean {
  return hasCashNeedle(posCashOutNeedle(movementId))
}

/**
 * Sudah ada transfer laci → bank untuk kas keluar ini? Selain indeks, memo mutasi dipindai
 * (indeks bisa hilang setelah reset cache) agar reconcile tidak memposting dobel.
 */
export function hasPosCashTransferLedger(movementId: string): boolean {
  const needle = posCashTransferNeedle(movementId)
  if (hasCashNeedle(needle)) return true
  const tail = ` · ${movementId} `.toLowerCase()
  const found = loadCashBankStore().movements.some((m) => {
    const memo = (m.memo ?? "").toLowerCase()
    return memo.startsWith("pos setor/transfer") && memo.includes(tail)
  })
  if (found) markCashNeedle(needle)
  return found
}

export function rememberPosCashTransferLedger(movementId: string) {
  markCashNeedle(posCashTransferNeedle(movementId))
}

/** Kas & Bank dan GL sudah lengkap untuk transfer ini (dipakai reconcile; GL dicek terpisah). */
function isPosCashTransferFullyPosted(movementId: string): boolean {
  return (
    (hasPosCashTransferLedger(movementId) || hasPosCashOutLedger(movementId)) &&
    isGlTagPosted(posCashTransferGlTag(movementId))
  )
}

export function rememberPosCashInLedger(movementId: string) {
  markCashNeedle(posCashInNeedle(movementId))
}

export function rememberPosCashOutLedger(movementId: string) {
  markCashNeedle(posCashOutNeedle(movementId))
}

export type PosCashMovementLedgerInput = {
  id: string
  shiftId: string
  kind: "cash-in" | "cash-out" | string
  amount: number
  reason: string
  at?: string
  /** Hanya kas keluar: setor/transfer ke rekening bank (dari master, sudah divalidasi). */
  destination?: CashOutDestination | null
}

/**
 * Master: posting Kas & Bank + GL untuk kas masuk/keluar laci dari Nest (idempotent).
 * Slave kasir tidak menulis ledger keuangan lokal.
 */
export function reconcilePosCashMovementToLedger(
  movement: PosCashMovementLedgerInput,
): { ok: true; posted: boolean } | { ok: false; error: string } {
  if (isLanSlaveDevice()) return { ok: true, posted: false }
  const id = String(movement.id ?? "").trim()
  if (!id) return { ok: false, error: "ID pergerakan kas kosong" }
  const amount = Math.max(0, Number(movement.amount) || 0)
  if (!(amount > 0)) return { ok: true, posted: false }
  const kind = String(movement.kind ?? "").toLowerCase()
  const reason = String(movement.reason ?? "").trim() || "—"
  const shiftId = String(movement.shiftId ?? "").trim() || "—"
  if (kind === "cash-in" || kind === "in") {
    if (hasPosCashInLedger(id)) return { ok: true, posted: false }
    const result = applyPosCashInToLedger({
      amount,
      reason,
      movementId: id,
      shiftId,
      at: movement.at,
    })
    if (!result.ok) return result
    return { ok: true, posted: true }
  }
  if (kind === "cash-out" || kind === "out") {
    const destination = movement.destination?.accountId ? movement.destination : null
    if (destination) {
      if (isPosCashTransferFullyPosted(id)) return { ok: true, posted: false }
    } else if (hasPosCashOutLedger(id)) {
      return { ok: true, posted: false }
    }
    const result = applyPosCashOutToLedger({
      amount,
      reason,
      movementId: id,
      shiftId,
      at: movement.at,
      destination,
    })
    if (!result.ok) return result
    return { ok: true, posted: true }
  }
  return { ok: true, posted: false }
}

/**
 * Audit: a closed shift's cash count difference (master-computed `variance`) adjusts the cash
 * drawer in Kas & Bank and books Beban Selisih Kas in the GL — previously the shortage/overage
 * was only reported, so the drawer balance drifted from the counted cash. Shifts closed with an
 * incomplete ledger are skipped (their variance is not reliable). Master only, idempotent.
 */
export function reconcilePosShiftVarianceToLedger(shift: {
  id?: unknown
  status?: unknown
  variance?: unknown
  closedAt?: unknown
  ledgerIncomplete?: unknown
}): { ok: true; posted: boolean } | { ok: false; error: string } {
  if (isLanSlaveDevice()) return { ok: true, posted: false }
  const id = String(shift.id ?? "").trim()
  if (!id || shift.status !== "closed" || shift.ledgerIncomplete === true) return { ok: true, posted: false }
  const variance = Number(shift.variance)
  if (!Number.isFinite(variance) || Math.abs(variance) < 0.005) return { ok: true, posted: false }
  const date = businessDate(String(shift.closedAt ?? "") || today()) || today()
  let posted = false
  const needle = `pos-shift-var:${id}`.toLowerCase()
  if (!hasCashNeedle(needle)) {
    const option = resolveAccountForHydratedSale({ paymentMethod: "cash" })
    if (!option) return { ok: false, error: "Tidak ada akun Kas & Bank aktif" }
    const memo = `Selisih kas tutup shift ${id} · pos-shift-var:${id}`
    const err = persistOk(
      variance > 0
        ? recordDeposit(loadCashBankStore(), { accountId: option.accountId, amount: variance, memo, date })
        : recordWithdrawal(loadCashBankStore(), { accountId: option.accountId, amount: -variance, memo, date, allowOverdraft: true }),
    )
    if (err) return { ok: false, error: err }
    markCashNeedle(needle)
    posted = true
  }
  const gl = postShiftVarianceToGl({ shiftId: id, variance, date })
  if (!gl.ok) return { ok: false, error: gl.error }
  if (!("skipped" in gl)) posted = true
  return { ok: true, posted }
}

/** Rekonsiliasi batch kas laci Nest → Kas & Bank di master. */
export async function reconcileMasterPosCashMovementsToFinanceAsync(
  movements: PosCashMovementLedgerInput[],
  opts?: { chunkSize?: number },
): Promise<{ processed: number; posted: number; errors: string[] }> {
  if (isLanSlaveDevice()) return { processed: 0, posted: 0, errors: [] }
  const { yieldEvery } = await import("@/lib/heavy-work")
  const chunk = Math.max(10, opts?.chunkSize ?? 40)
  let posted = 0
  const errors: string[] = []
  let i = 0
  for (const movement of movements) {
    if (!movement?.id) continue
    const result = reconcilePosCashMovementToLedger(movement)
    if (!result.ok) errors.push(`${movement.id}: ${result.error}`)
    else if (result.posted) posted += 1
    i += 1
    await yieldEvery(i, chunk)
  }
  return { processed: movements.length, posted, errors }
}

function resolveAccountForHydratedSale(sale: {
  paymentAccountId?: string | null
  paymentMethod?: string
}): PosPaymentOption {
  const byId = resolvePosPaymentOption(sale.paymentAccountId)
  if (sale.paymentAccountId && byId && byId.accountId === sale.paymentAccountId) return byId

  const method = String(sale.paymentMethod ?? "cash").toLowerCase()
  const options = listPosPaymentOptions()
  if (method === "cash" || method === "tunai") {
    return options.find((o) => o.kind === "cash") ?? byId ?? options[0]!
  }
  return options.find((o) => o.kind === "bank") ?? byId ?? options[0]!
}

/**
 * Pastikan satu nota POS sudah tercatat di Kas & Bank + GL (idempotent).
 * Dipakai master saat hydrate penjualan dari Nest (termasuk penjualan slave).
 * Slave tidak menulis ledger keuangan lokal.
 */
export function reconcilePosSaleToLedger(sale: PosSaleRecord):
  | { ok: true; salePosted: boolean; refundPosted: boolean }
  | { ok: false; error: string } {
  if (isLanSlaveDevice()) {
    return { ok: true, salePosted: false, refundPosted: false }
  }

  const amount = Math.max(0, Number(sale.total) || 0)
  if (amount <= 0 && !(Number(sale.returnedAmount) > 0)) {
    return { ok: true, salePosted: false, refundPosted: false }
  }

  const option = resolveAccountForHydratedSale(sale)
  if (!option) return { ok: false, error: "Tidak ada akun Kas & Bank aktif" }

  let salePosted = false
  let refundPosted = false

  // #253: Kas & Bank and the GL journal share the sale's business date (not the reconcile day).
  const saleDate = businessDate(sale.completedAt || today()) || today()
  const needSaleCash = amount > 0 && !hasPosSaleCashMovement(sale.saleNo)
  const needSaleGl = amount > 0 && !isPosSalePostedToGl(sale.saleNo)

  if (needSaleCash || needSaleGl) {
    if (needSaleCash) {
      const err = persistOk(
        recordDeposit(loadCashBankStore(), {
          accountId: option.accountId,
          amount,
          memo: `POS penjualan ${sale.saleNo} · ${option.label}`,
          date: saleDate,
        }),
      )
      if (err) return { ok: false, error: err }
      rememberPosSaleCashMovement(sale.saleNo)
      salePosted = true
    }
    if (needSaleGl) {
      const gl = postPosSaleToGl({
        saleNo: sale.saleNo,
        amount,
        paymentKind: option.kind,
        vatAmount: posVatPortion(amount, sale),
        date: saleDate,
      })
      if (!gl.ok) return { ok: false, error: gl.error }
      salePosted = true
    }
  }

  const refundAmount =
    sale.status === "voided" || sale.status === "refunded"
      ? amount
      : Math.max(0, Number(sale.returnedAmount) || 0)

  if (refundAmount > 0) {
    // Audit: refunds are cumulative (several partial returns of one sale) — post only the part
    // not yet in Kas & Bank / GL instead of skipping once the first return was recorded.
    const cashDone = hasPosRefundCashMovement(sale.saleNo) ? posRefundCashRecorded(sale.saleNo) : 0
    const cashDelta = Math.round((refundAmount - cashDone) * 100) / 100
    if (cashDelta > 0.005) {
      const err = persistOk(
        recordWithdrawal(loadCashBankStore(), {
          accountId: option.accountId,
          amount: cashDelta,
          memo: `POS retur/refund ${sale.saleNo}`,
          date: eventDate(posRefundEventAt(sale)),
          allowOverdraft: true,
        }),
      )
      if (err) return { ok: false, error: err }
      rememberPosRefundCashMovement(sale.saleNo)
      refundPosted = true
    }
    const gl = postPosRefundToGl({
      saleNo: sale.saleNo,
      amount: refundAmount,
      paymentKind: option.kind,
      vatAmount: posVatPortion(refundAmount, sale),
      cumulativeAmount: refundAmount,
      date: eventDate(posRefundEventAt(sale)),
    })
    if (!gl.ok) return { ok: false, error: gl.error }
    if (!("skipped" in gl)) refundPosted = true
  }

  const cogs = reconcilePosCogs(sale)
  if (!cogs.ok) return { ok: false, error: cogs.error }
  if (cogs.posted) salePosted = true

  return { ok: true, salePosted, refundPosted }
}

/**
 * #193: Dr HPP / Cr Persediaan for the sale, and the reversal for returned goods
 * (full void/refund or cumulative partial returns). Idempotent via GL tags.
 */
function reconcilePosCogs(
  sale: PosSaleRecord,
): { ok: true; posted: boolean } | { ok: false; error: string } {
  let posted = false
  const date = businessDate(sale.completedAt || today()) || today()
  const soldCents = saleCostCents(sale, "sold")
  if (soldCents > 0) {
    const r = postPosCogsToGl({ saleNo: sale.saleNo, amount: soldCents / 100, date })
    if (!r.ok) return { ok: false, error: r.error }
    if (!("skipped" in r)) posted = true
  }
  const returnedCents = Math.min(soldCents, saleCostCents(sale, "returned"))
  if (returnedCents > 0) {
    // #226: the GL tags are authoritative; the local map is only a cache (it may be cleared).
    const already = Math.max(lastPostedCogsReturn(sale.saleNo), postedCogsReturnCents(sale.saleNo))
    const delta = returnedCents - already
    if (delta > 0) {
      const r = postPosCogsReversalToGl({
        saleNo: sale.saleNo,
        amount: delta / 100,
        cumulativeCents: returnedCents,
      })
      if (!r.ok) return { ok: false, error: r.error }
      rememberPostedCogsReturn(sale.saleNo, returnedCents)
      if (!("skipped" in r)) posted = true
    }
  }
  // B4 edge case: units put back by a void/refund/return covered another sale's negative stock.
  for (const correction of sale.fifoCorrections ?? []) {
    const r = postFifoDeficitCorrectionToGl({
      ref: sale.saleNo,
      key: correction.key,
      amount: correction.amount,
      date: correction.date || businessDate(sale.statusUpdatedAt || sale.updatedAt || today()) || today(),
      source: "pos-return",
    })
    if (!r.ok) return { ok: false, error: r.error }
    if (!("skipped" in r)) posted = true
  }
  return { ok: true, posted }
}

const COGS_RETURN_KEY = "starter.finance.pos-cogs-returned"

function lastPostedCogsReturn(saleNo: string): number {
  try {
    const raw = localStorage.getItem(COGS_RETURN_KEY)
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {}
    return Number(map[saleNo]) || 0
  } catch {
    return 0
  }
}

function rememberPostedCogsReturn(saleNo: string, cents: number) {
  try {
    const raw = localStorage.getItem(COGS_RETURN_KEY)
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {}
    map[saleNo] = cents
    localStorage.setItem(COGS_RETURN_KEY, JSON.stringify(map))
  } catch {
    /* quota: the cumulative tag still prevents re-posting the same step */
  }
}

/** Rekonsiliasi batch penjualan setelah hydrate di master. */
export function reconcileMasterPosSalesToFinance(sales: PosSaleRecord[]): {
  processed: number
  posted: number
  errors: string[]
} {
  if (isLanSlaveDevice()) return { processed: 0, posted: 0, errors: [] }

  let posted = 0
  const errors: string[] = []
  for (const sale of sales) {
    if (!sale?.saleNo) continue
    const result = reconcilePosSaleToLedger(sale)
    if (!result.ok) {
      errors.push(`${sale.saleNo}: ${result.error}`)
      continue
    }
    if (result.salePosted || result.refundPosted) posted += 1
  }
  return { processed: sales.length, posted, errors }
}

/**
 * Sama seperti reconcileMasterPosSalesToFinance, tetapi yield tiap chunk
 * agar UI tidak freeze saat ratusan/ribuan nota di-hydrate.
 */
export async function reconcileMasterPosSalesToFinanceAsync(
  sales: PosSaleRecord[],
  opts?: { chunkSize?: number },
): Promise<{ processed: number; posted: number; errors: string[] }> {
  if (isLanSlaveDevice()) return { processed: 0, posted: 0, errors: [] }
  const { yieldEvery } = await import("@/lib/heavy-work")
  const chunk = Math.max(10, opts?.chunkSize ?? 40)
  let posted = 0
  const errors: string[] = []
  let i = 0
  for (const sale of sales) {
    if (!sale?.saleNo) continue
    const result = reconcilePosSaleToLedger(sale)
    if (!result.ok) {
      errors.push(`${sale.saleNo}: ${result.error}`)
    } else if (result.salePosted || result.refundPosted) {
      posted += 1
    }
    i += 1
    await yieldEvery(i, chunk)
  }
  return { processed: sales.length, posted, errors }
}
