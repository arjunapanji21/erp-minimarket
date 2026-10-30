/**
 * Bridge POS → Kas & Bank + Buku Besar.
 * - Kas masuk/keluar laci → deposit/withdrawal akun kas POS
 * - Penjualan → deposit ke akun metode bayar (dari master Kas & Bank)
 * - Jurnal GL otomatis via akun sistem (ensure-on-use)
 */

import {
  loadCashBankStore,
  persistCashBankStore,
  recordDeposit,
  recordWithdrawal,
  type CashBankAccount,
  type CashBankStore,
} from "@/lib/cash-bank-store"
import { loadCurrencySettings } from "@/lib/currency-settings"
import { businessDate } from "@/lib/business-day"
import {
  postPosCashInToGl,
  postPosCashOutToGl,
  postPosRefundToGl,
  postPosSaleToGl,
} from "@/lib/ops-gl-bridge"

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

/** Akun aktif untuk tombol metode bayar POS. */
export function listPosPaymentOptions(): PosPaymentOption[] {
  ensurePosDrawerAccount()
  const store = loadCashBankStore()
  const active = store.accounts.filter((a) => a.status === "active")
  if (active.length === 0) {
    const drawer = ensurePosDrawerAccount()
    return [
      {
        accountId: drawer.id,
        label: drawer.name,
        kind: "cash",
        currency: drawer.currency,
      },
    ]
  }
  // Kas dulu, lalu bank — urut nama.
  return [...active]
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
  const account = ensurePosDrawerAccount()
  const err = persistOk(
    recordDeposit(loadCashBankStore(), {
      accountId: account.id,
      amount: input.amount,
      memo: `POS kas masuk · ${input.reason} · ${input.shiftId} · ${input.movementId}`,
      date: today(),
    }),
  )
  if (err) return { ok: false, error: err }
  const gl = postPosCashInToGl({
    movementId: input.movementId,
    amount: input.amount,
    reason: input.reason,
  })
  if (!gl.ok) return { ok: false, error: `Kas & Bank OK; GL gagal: ${gl.error}` }
  return { ok: true }
}

export function postPosCashOutToLedger(input: {
  amount: number
  reason: string
  movementId: string
  shiftId: string
}): { ok: true } | { ok: false; error: string } {
  const account = ensurePosDrawerAccount()
  const err = persistOk(
    recordWithdrawal(loadCashBankStore(), {
      accountId: account.id,
      amount: input.amount,
      memo: `POS kas keluar · ${input.reason} · ${input.shiftId} · ${input.movementId}`,
      date: today(),
      allowOverdraft: true,
    }),
  )
  if (err) return { ok: false, error: err }
  const gl = postPosCashOutToGl({
    movementId: input.movementId,
    amount: input.amount,
    reason: input.reason,
  })
  if (!gl.ok) return { ok: false, error: `Kas & Bank OK; GL gagal: ${gl.error}` }
  return { ok: true }
}

/** Setoran hasil penjualan ke akun metode bayar + jurnal GL. */
export function postPosSaleToLedger(input: {
  accountId: string
  amount: number
  saleNo: string
  paymentLabel: string
}): { ok: true } | { ok: false; error: string } {
  const err = persistOk(
    recordDeposit(loadCashBankStore(), {
      accountId: input.accountId,
      amount: input.amount,
      memo: `POS penjualan ${input.saleNo} · ${input.paymentLabel}`,
      date: today(),
    }),
  )
  if (err) return { ok: false, error: err }
  const kind = paymentMethodKindFromAccount(input.accountId)
  const gl = postPosSaleToGl({
    saleNo: input.saleNo,
    amount: input.amount,
    paymentKind: kind,
  })
  if (!gl.ok) return { ok: false, error: `Kas & Bank OK; GL gagal: ${gl.error}` }
  return { ok: true }
}

/** Tarik balik setoran saat void/refund tunai (best-effort) + jurnal GL. */
export function postPosRefundToLedger(input: {
  accountId: string
  amount: number
  saleNo: string
}): { ok: true } | { ok: false; error: string } {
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
  const kind = paymentMethodKindFromAccount(input.accountId)
  const gl = postPosRefundToGl({
    saleNo: input.saleNo,
    amount: input.amount,
    paymentKind: kind,
  })
  if (!gl.ok) return { ok: false, error: `Kas & Bank OK; GL gagal: ${gl.error}` }
  return { ok: true }
}
