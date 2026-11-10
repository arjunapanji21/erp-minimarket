/**
 * Bridge aksi keuangan owner (dashboard / Kas & Bank) → mutasi kas + GL + audit.
 * Tidak membuat buku kas ketiga; reuse cash-bank-store + budgeting-store.
 */

import { recordAudit } from "@/lib/audit-store"
import {
  createExpense,
  loadBudgetingStore,
  markExpensePaid,
  persistBudgetingStore,
  type ExpenseCategory,
  type ExpenseInput,
} from "@/lib/budgeting-store"
import {
  loadCashBankStore,
  persistCashBankStore,
  recordTransfer,
  recordWithdrawal,
  type CashBankAccount,
  type CashBankStore,
} from "@/lib/cash-bank-store"
import { businessDate } from "@/lib/business-day"
import {
  postCashTransferToGl,
  postExpensePaidToGl,
} from "@/lib/ops-gl-bridge"

function persistCash(next: CashBankStore | { error: string }): string | null {
  if ("error" in next) return next.error
  persistCashBankStore(next)
  return null
}

function findAccount(
  accounts: CashBankAccount[],
  idOrName: string,
): CashBankAccount | undefined {
  const needle = idOrName.trim().toLowerCase()
  if (!needle) return undefined
  return (
    accounts.find((a) => a.id === idOrName) ||
    accounts.find((a) => a.name.trim().toLowerCase() === needle)
  )
}

/** Transfer antar rekening + jurnal GL seimbang + audit. */
export function transferBetweenAccounts(input: {
  fromAccountId: string
  toAccountId: string
  amount: number
  memo: string
  date?: string
}): { ok: true } | { ok: false; error: string } {
  const before = loadCashBankStore()
  const result = recordTransfer(before, {
    fromAccountId: input.fromAccountId,
    toAccountId: input.toAccountId,
    amount: input.amount,
    memo: input.memo,
    date: input.date,
  })
  const err = persistCash(result)
  if (err) return { ok: false, error: err }
  if ("error" in result) return { ok: false, error: result.error }

  const from = result.accounts.find((a) => a.id === input.fromAccountId)
  const to = result.accounts.find((a) => a.id === input.toAccountId)
  const outMovement = result.movements.find(
    (m) =>
      m.type === "transfer_out" &&
      m.accountId === input.fromAccountId &&
      m.counterpartyAccountId === input.toAccountId,
  )
  if (!from || !to || !outMovement) {
    return { ok: false, error: "Transfer tersimpan tetapi jejak mutasi tidak lengkap" }
  }

  const gl = postCashTransferToGl({
    transferOutMovementId: outMovement.id,
    amount: outMovement.amount,
    fromKind: from.type,
    toKind: to.type,
    memo: input.memo,
    date: outMovement.date,
  })
  if (!gl.ok) {
    return { ok: false, error: `Kas & Bank OK; GL gagal: ${gl.error}` }
  }

  recordAudit({
    action: "update",
    module: "Finance & Accounting",
    entity: `Transfer ${from.name} → ${to.name}`,
    details: `${outMovement.amount} · ${input.memo.trim() || "Transfer"} · ${outMovement.id}`,
  })
  return { ok: true }
}

/**
 * Catat pengeluaran cepat owner: buat expense → paid + withdrawal kas + GL.
 * Anggaran kategori memakai status Paid di budgeting-store (tanpa dobel hitung kas).
 */
export function recordOwnerExpensePaid(input: {
  title: string
  category: ExpenseCategory
  amount: number
  accountId: string
  vendor?: string
  submittedBy: string
  date?: string
  notes?: string
}): { ok: true; expenseId: string } | { ok: false; error: string } {
  const cash = loadCashBankStore()
  const account = findAccount(cash.accounts, input.accountId)
  if (!account) return { ok: false, error: "Akun kas/bank tidak ditemukan" }
  if (account.status === "closed") return { ok: false, error: "Akun sudah ditutup" }

  const date = (input.date || businessDate(new Date())).slice(0, 10)
  const expenseInput: ExpenseInput = {
    date,
    title: input.title,
    category: input.category,
    amount: input.amount,
    paidFrom: account.name,
    vendor: input.vendor?.trim() || "—",
    submittedBy: input.submittedBy.trim() || "Owner",
    notes: input.notes,
  }

  let budgeting = loadBudgetingStore()
  const created = createExpense(budgeting, expenseInput)
  if ("error" in created) return { ok: false, error: created.error }
  budgeting = created
  const expense = budgeting.expenses[0]
  if (!expense) return { ok: false, error: "Gagal membuat pengeluaran" }

  // Loncat draft→pending→approved via status langsung ke approved lalu paid
  // (alur cepat owner; jejak tetap di store + audit).
  budgeting = {
    ...budgeting,
    expenses: budgeting.expenses.map((e) =>
      e.id === expense.id
        ? { ...e, status: "approved" as const, updatedAt: new Date().toISOString() }
        : e,
    ),
  }

  const withdrawn = recordWithdrawal(cash, {
    accountId: account.id,
    amount: input.amount,
    memo: `Biaya · ${input.title.trim()} · ${expense.id}`,
    date,
  })
  if ("error" in withdrawn) return { ok: false, error: withdrawn.error }
  persistCashBankStore(withdrawn)

  const paid = markExpensePaid(budgeting, expense.id)
  if ("error" in paid) return { ok: false, error: paid.error }
  persistBudgetingStore(paid)

  const gl = postExpensePaidToGl({
    expenseId: expense.id,
    amount: expense.amount,
    paidFromKind: account.type,
    title: expense.title,
    date,
  })
  if (!gl.ok) {
    return { ok: false, error: `Kas & pengeluaran OK; GL gagal: ${gl.error}` }
  }

  recordAudit({
    action: "create",
    module: "Finance & Accounting",
    entity: `Expense ${expense.title}`,
    details: `Paid ${expense.amount} from ${account.name} · ${expense.id}`,
  })
  return { ok: true, expenseId: expense.id }
}

/**
 * Tandai expense existing sebagai paid + withdrawal + GL (halaman Budgeting).
 * Jika akun kas tidak cocok nama, hanya ubah status (perilaku lama) dan kembalikan peringatan.
 */
export function payExistingExpense(input: {
  expenseId: string
  accountId?: string
}): { ok: true; warning?: string } | { ok: false; error: string } {
  const budgeting = loadBudgetingStore()
  const expense = budgeting.expenses.find((e) => e.id === input.expenseId)
  if (!expense) return { ok: false, error: "Pengeluaran tidak ditemukan" }
  if (expense.status !== "approved") {
    return { ok: false, error: "Hanya pengeluaran disetujui yang bisa ditandai dibayar" }
  }

  const cash = loadCashBankStore()
  const account =
    (input.accountId ? findAccount(cash.accounts, input.accountId) : undefined) ||
    findAccount(cash.accounts, expense.paidFrom)

  if (!account) {
    const paidOnly = markExpensePaid(budgeting, expense.id)
    if ("error" in paidOnly) return { ok: false, error: paidOnly.error }
    persistBudgetingStore(paidOnly)
    return {
      ok: true,
      warning:
        "Status dibayar, tetapi akun Kas & Bank tidak cocok — mutasi/GL tidak dibuat. Pilih nama akun yang sama.",
    }
  }

  const withdrawn = recordWithdrawal(cash, {
    accountId: account.id,
    amount: expense.amount,
    memo: `Biaya · ${expense.title} · ${expense.id}`,
    date: expense.date,
  })
  if ("error" in withdrawn) return { ok: false, error: withdrawn.error }
  persistCashBankStore(withdrawn)

  const paid = markExpensePaid(budgeting, expense.id)
  if ("error" in paid) return { ok: false, error: paid.error }
  persistBudgetingStore(paid)

  const gl = postExpensePaidToGl({
    expenseId: expense.id,
    amount: expense.amount,
    paidFromKind: account.type,
    title: expense.title,
    date: expense.date,
  })
  if (!gl.ok) {
    return { ok: false, error: `Kas & pengeluaran OK; GL gagal: ${gl.error}` }
  }

  recordAudit({
    action: "update",
    module: "Finance & Accounting",
    entity: `Expense ${expense.title}`,
    details: `Marked paid ${expense.amount} from ${account.name} · ${expense.id}`,
  })
  return { ok: true }
}
