/**
 * #226: mirror cash/bank journals from AR, AP, payroll and goods receipts in the Kas & Bank
 * module, so its balances follow the same money movements as the GL (previously only POS did).
 * Idempotent: every movement memo carries a `[ref]` that is checked before posting.
 */
import {
  loadCashBankStore,
  persistCashBankStore,
  recordDeposit,
  recordWithdrawal,
  type CashBankAccount,
} from "@/lib/cash-bank-store"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { hasManagerLanSession } from "@/lib/lan-user-session"
import { ensurePosDrawerAccount } from "@/lib/pos-finance-bridge"

export type CashBankKind = "cash" | "bank"

/** First active account of the kind; cash falls back to (and creates) the POS drawer account. */
export function defaultCashBankAccount(kind: CashBankKind): CashBankAccount | null {
  const store = loadCashBankStore()
  const found = store.accounts.find((a) => a.status === "active" && a.type === kind)
  if (found) return found
  return kind === "cash" ? ensurePosDrawerAccount() : null
}

export function hasCashBankMovement(ref: string): boolean {
  const needle = `[${ref}]`.toLowerCase()
  return loadCashBankStore().movements.some((m) => (m.memo ?? "").toLowerCase().includes(needle))
}

export function postCashBankMovement(input: {
  kind: CashBankKind
  direction: "in" | "out"
  amount: number
  /** Unique reference, e.g. `AR-RCPT pay_1` (wrapped in brackets in the memo). */
  ref: string
  memo: string
  date?: string
}): { ok: true; skipped?: string } | { ok: false; error: string } {
  // Cashier PC: only an owner/admin/manager login books cash/bank (e.g. a paid GR); its Kas & Bank
  // rows reach the master like the GR's AP and GL. A kasir login never posts money here.
  if (isLanSlaveDevice() && !hasManagerLanSession()) return { ok: true, skipped: "slave" }
  const amount = Math.abs(Number(input.amount) || 0)
  if (amount <= 0) return { ok: true, skipped: "zero" }
  if (hasCashBankMovement(input.ref)) return { ok: true, skipped: "already posted" }
  const account = defaultCashBankAccount(input.kind)
  if (!account) {
    return { ok: false, error: "Belum ada rekening bank aktif di Kas & Bank — mutasi hanya tercatat di Buku Besar." }
  }
  const store = loadCashBankStore()
  const memo = `[${input.ref}] ${input.memo}`.trim()
  const next = input.direction === "in"
    ? recordDeposit(store, { accountId: account.id, amount, memo, date: input.date })
    : recordWithdrawal(store, { accountId: account.id, amount, memo, date: input.date, allowOverdraft: true })
  if ("error" in next) return { ok: false, error: next.error }
  persistCashBankStore(next)
  return { ok: true }
}
