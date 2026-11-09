/**
 * Subset akun Kas & Bank untuk metode bayar POS (#58).
 * Disinkron master→slave tanpa membawa mutasi/saldo penuh (`cash_bank`).
 */
import { syncStorageKeyToNest } from "@/lib/business-collections"
import type { CashBankAccount, CashBankAccountStatus, CashBankAccountType } from "@/lib/cash-bank-store"
import type { CurrencyCode } from "@/lib/currency-settings"

export const POS_PAYMENT_ACCOUNTS_KEY = "starter.pos.payment-accounts"
export const POS_PAYMENT_ACCOUNTS_EVENT = "starter:pos-payment-accounts"

export type PosPaymentAccountRow = {
  id: string
  name: string
  type: CashBankAccountType
  currency: CurrencyCode
  status: CashBankAccountStatus
}

function normalizeRow(raw: unknown): PosPaymentAccountRow | null {
  if (!raw || typeof raw !== "object") return null
  const row = raw as Record<string, unknown>
  const id = typeof row.id === "string" ? row.id.trim() : ""
  const name = typeof row.name === "string" ? row.name.trim() : ""
  if (!id || !name) return null
  const type = row.type === "bank" ? "bank" : "cash"
  const status =
    row.status === "inactive" || row.status === "closed" ? row.status : "active"
  const currency =
    typeof row.currency === "string" && row.currency.trim()
      ? (row.currency.trim().toUpperCase() as CurrencyCode)
      : ("IDR" as CurrencyCode)
  return { id, name, type, currency, status }
}

export function loadPosPaymentAccounts(): PosPaymentAccountRow[] {
  try {
    const raw = localStorage.getItem(POS_PAYMENT_ACCOUNTS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .map(normalizeRow)
      .filter((row): row is PosPaymentAccountRow => Boolean(row))
  } catch {
    return []
  }
}

/** Tulis + push Nest (hanya berhasil dari PC master). */
export function persistPosPaymentAccounts(accounts: CashBankAccount[]): PosPaymentAccountRow[] {
  const next: PosPaymentAccountRow[] = accounts
    .map((account) =>
      normalizeRow({
        id: account.id,
        name: account.name,
        type: account.type,
        currency: account.currency,
        status: account.status,
      }),
    )
    .filter((row): row is PosPaymentAccountRow => Boolean(row))
  try {
    localStorage.setItem(POS_PAYMENT_ACCOUNTS_KEY, JSON.stringify(next))
    syncStorageKeyToNest(POS_PAYMENT_ACCOUNTS_KEY, next)
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(POS_PAYMENT_ACCOUNTS_EVENT))
    }
  } catch {
    /* storage full */
  }
  return next
}

export function activePosPaymentAccounts(
  rows: PosPaymentAccountRow[] = loadPosPaymentAccounts(),
): PosPaymentAccountRow[] {
  return rows.filter((row) => row.status === "active")
}
