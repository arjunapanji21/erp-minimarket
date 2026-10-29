import { formatMoney, roundMoney } from "@/lib/currency-settings"
import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { businessDate } from "@/lib/business-day"


/**
 * Budgeting & Expense — frontend/localStorage only (Project Management module).
 *
 * Single key holding budgets + expenses atomically (movement-store pattern).
 *
 * Actual-derivation decision: Cash & Bank movements carry no category field
 * (free-text memos only) and the GL expense accounts are too narrow to map
 * cleanly, so actuals derive from THIS store's own expenses — only
 * Approved / Paid expenses count, matched by category + expense month.
 * The expense categories below are therefore the shared taxonomy.
 */
export const BUDGETING_STORAGE_KEY = "starter.projects.budgeting"
export const BUDGETING_UPDATED_EVENT = "budgeting-updated"

export const EXPENSE_CATEGORIES = [
  "Rent",
  "Utilities",
  "Salaries/Payroll",
  "Marketing",
  "Inventory/Purchases",
  "Transport/Travel",
  "Office Supplies",
  "Software/Subscriptions",
  "Maintenance",
  "Other",
] as const
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]

export type BudgetStatus = "active" | "closed"
export type ExpenseStatus = "draft" | "pending" | "approved" | "rejected" | "paid"

export type Budget = {
  id: string
  category: ExpenseCategory
  /** YYYY-MM */
  period: string
  amount: number
  status: BudgetStatus
  notes?: string
  updatedAt: string
}

export type Expense = {
  id: string
  /** YYYY-MM-DD */
  date: string
  title: string
  category: ExpenseCategory
  amount: number
  /** Cash/Bank account name, or Cash / Bank / Other fallback. */
  paidFrom: string
  vendor: string
  submittedBy: string
  status: ExpenseStatus
  receiptNote?: string
  notes?: string
  updatedAt: string
}

export type BudgetingStore = {
  budgets: Budget[]
  expenses: Expense[]
}

export const BUDGET_STATUSES: { label: string; value: BudgetStatus }[] = [
  { label: "Active", value: "active" },
  { label: "Closed", value: "closed" },
]

export const EXPENSE_STATUSES: { label: string; value: ExpenseStatus }[] = [
  { label: "Draft", value: "draft" },
  { label: "Pending", value: "pending" },
  { label: "Disetujui", value: "approved" },
  { label: "Rejected", value: "rejected" },
  { label: "Lunas", value: "paid" },
]

export const PAID_FROM_FALLBACKS = ["Cash", "Bank", "Other"] as const

export function budgetStatusLabel(s: BudgetStatus): string {
  return BUDGET_STATUSES.find((i) => i.value === s)?.label ?? s
}
export function expenseStatusLabel(s: ExpenseStatus): string {
  return EXPENSE_STATUSES.find((i) => i.value === s)?.label ?? s
}

/** Currency formatting consistent with the finance pages (workspace settings). */
export function formatBudgetMoney(amount: number): string {
  return formatMoney(amount)
}

function today(): string {
  return businessDate(new Date())
}
function nowIso(): string {
  return new Date().toISOString()
}
function createId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

/** YYYY-MM for a date string (or today when omitted). */
export function periodOf(dateStr?: string): string {
  return (dateStr || today()).slice(0, 7)
}
export function currentPeriod(reference = new Date()): string {
  return `${reference.getFullYear()}-${String(reference.getMonth() + 1).padStart(2, "0")}`
}
export function periodLabel(period: string): string {
  const d = new Date(`${period.slice(0, 7)}-02T12:00:00`)
  if (Number.isNaN(d.getTime())) return period
  return d.toLocaleDateString(undefined, { month: "long", year: "numeric" })
}
export function isValidPeriod(period: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(period)
}
function isCategory(v: unknown): v is ExpenseCategory {
  return typeof v === "string" && (EXPENSE_CATEGORIES as readonly string[]).includes(v)
}
function isBudgetStatus(v: unknown): v is BudgetStatus {
  return v === "active" || v === "closed"
}
function isExpenseStatus(v: unknown): v is ExpenseStatus {
  return v === "draft" || v === "pending" || v === "approved" || v === "rejected" || v === "paid"
}

/** Only Approved / Paid expenses count as actual spend. */
export function isCountedExpense(e: Pick<Expense, "status">): boolean {
  return e.status === "approved" || e.status === "paid"
}

/** Approved/Paid expenses, optionally limited to one YYYY-MM period. */
export function getApprovedActuals(expenses: Expense[], period?: string): Expense[] {
  return expenses.filter(
    (e) => isCountedExpense(e) && (!period || periodOf(e.date) === period),
  )
}

/** Actual spend per category for a period (Approved/Paid only). */
export function actualByCategory(expenses: Expense[], period: string): Map<ExpenseCategory, number> {
  const map = new Map<ExpenseCategory, number>()
  for (const e of getApprovedActuals(expenses, period)) {
    map.set(e.category, roundMoney((map.get(e.category) ?? 0) + e.amount))
  }
  return map
}

export function actualForCategory(expenses: Expense[], category: ExpenseCategory, period: string): number {
  return actualByCategory(expenses, period).get(category) ?? 0
}

/** Usage % of budget; 0 budget with spend counts as fully used (100+ shown via over-budget). */
export function usagePct(budget: number, actual: number): number {
  if (budget <= 0) return actual > 0 ? 100 : 0
  return (actual / budget) * 100
}

export type BudgetVsActualRow = {
  id: string
  category: ExpenseCategory
  budget: number
  actual: number
  remaining: number
  usage: number
  overBudget: boolean
}

/** One row per category that has a budget or actual spend in the period. */
export function budgetVsActual(
  budgets: Budget[],
  expenses: Expense[],
  period: string,
): BudgetVsActualRow[] {
  const actuals = actualByCategory(expenses, period)
  const budgetByCat = new Map<ExpenseCategory, number>()
  for (const b of budgets) {
    if (b.period === period) budgetByCat.set(b.category, roundMoney((budgetByCat.get(b.category) ?? 0) + b.amount))
  }
  const categories = new Set<ExpenseCategory>([...budgetByCat.keys(), ...actuals.keys()])
  return EXPENSE_CATEGORIES.filter((c) => categories.has(c)).map((category) => {
    const budget = budgetByCat.get(category) ?? 0
    const actual = actuals.get(category) ?? 0
    const usage = usagePct(budget, actual)
    return {
      id: category,
      category,
      budget,
      actual,
      remaining: roundMoney(budget - actual),
      usage,
      overBudget: actual > budget && budget >= 0 && (budget > 0 || actual > 0),
    }
  })
}

export type BudgetSummary = {
  period: string
  totalBudget: number
  totalActual: number
  remaining: number
  overBudgetCount: number
  pendingApprovals: number
}

export function budgetSummary(budgets: Budget[], expenses: Expense[], period: string): BudgetSummary {
  const rows = budgetVsActual(budgets, expenses, period)
  const totalBudget = roundMoney(rows.reduce((s, r) => s + r.budget, 0))
  const totalActual = roundMoney(rows.reduce((s, r) => s + r.actual, 0))
  return {
    period,
    totalBudget,
    totalActual,
    remaining: roundMoney(totalBudget - totalActual),
    overBudgetCount: rows.filter((r) => r.budget > 0 && r.actual > r.budget).length,
    pendingApprovals: expenses.filter((e) => e.status === "pending").length,
  }
}

/* ------------------------------- seeds ------------------------------- */

function shiftedPeriod(offsetMonths: number): string {
  const now = new Date()
  const d = new Date(now.getFullYear(), now.getMonth() + offsetMonths, 1)
  return currentPeriod(d)
}
function dateIn(period: string, day: number): string {
  return `${period}-${String(day).padStart(2, "0")}`
}

export function createSeedBudgetingStore(): BudgetingStore  {
  if (isSeedBlank()) return { budgets: [], expenses: [] }
  const cur = shiftedPeriod(0)
  const prev = shiftedPeriod(-1)
  const budget = (
    id: string, category: ExpenseCategory, period: string, amount: number, status: BudgetStatus = "active", notes?: string,
  ): Budget => ({ id, category, period, amount, status, notes, updatedAt: `${dateIn(period, 1)}T09:00:00.000Z` })
  const expense = (
    id: string, date: string, title: string, category: ExpenseCategory, amount: number,
    paidFrom: string, vendor: string, submittedBy: string, status: ExpenseStatus, receiptNote?: string,
  ): Expense => ({ id, date, title, category, amount, paidFrom, vendor, submittedBy, status, receiptNote, updatedAt: `${date}T10:00:00.000Z` })

  const budgets: Budget[] = [
    budget("bud_seed_rent", "Rent", cur, 2500),
    budget("bud_seed_util", "Utilities", cur, 600),
    budget("bud_seed_sal", "Salaries/Payroll", cur, 12000),
    budget("bud_seed_mkt", "Marketing", cur, 1500, "active", "Campaign month — watch spend."),
    budget("bud_seed_inv", "Inventory/Purchases", cur, 6000),
    budget("bud_seed_trv", "Transport/Travel", cur, 800),
    budget("bud_seed_soft", "Software/Subscriptions", cur, 500),
    budget("bud_seed_prev_rent", "Rent", prev, 2500, "closed"),
    budget("bud_seed_prev_sal", "Salaries/Payroll", prev, 11500, "closed"),
    budget("bud_seed_prev_mkt", "Marketing", prev, 1200, "closed"),
    budget("bud_seed_prev_inv", "Inventory/Purchases", prev, 5500, "closed"),
  ]

  const expenses: Expense[] = [
    expense("exp_seed_01", dateIn(cur, 2), "Warehouse rent — monthly", "Rent", 2500, "Chase Operating", "Harbor Property Group", "Eddie Lake", "paid", "Invoice INV-2210"),
    expense("exp_seed_02", dateIn(cur, 5), "Electricity & water bill", "Utilities", 420, "Chase Operating", "City Utilities", "Jamik Tashpulatov", "paid", "Receipt attached"),
    expense("exp_seed_03", dateIn(cur, 8), "Payroll — first half", "Salaries/Payroll", 11800, "Chase Operating", "Payroll", "Eddie Lake", "paid"),
    expense("exp_seed_04", dateIn(cur, 9), "Social media ads", "Marketing", 950, "Chase Operating", "Meta Ads", "Alicia Chen", "approved", "Campaign receipt Oct-A"),
    expense("exp_seed_05", dateIn(cur, 12), "Influencer collaboration", "Marketing", 800, "Chase Operating", "Creator Studio", "Alicia Chen", "approved", "Contract + invoice"),
    expense("exp_seed_06", dateIn(cur, 11), "Restock — beverages & supplies", "Inventory/Purchases", 3400, "Chase Operating", "Harbor Supplies", "Warehouse Admin", "approved", "PO-linked delivery note"),
    expense("exp_seed_07", dateIn(cur, 13), "Fuel — delivery fleet", "Transport/Travel", 260, "Operations Cash", "City Fuel Station", "Jamik Tashpulatov", "paid", "Fuel receipts bundle"),
    expense("exp_seed_08", dateIn(cur, 14), "SaaS subscriptions", "Software/Subscriptions", 390, "Chase Operating", "Cloud Tools Inc.", "Eddie Lake", "paid", "Card receipt"),
    expense("exp_seed_09", dateIn(cur, 16), "Printer paper & toner", "Office Supplies", 120, "Petty Cash — Front desk", "OfficeMart", "Alicia Chen", "pending"),
    expense("exp_seed_10", dateIn(cur, 17), "Campaign design assets", "Marketing", 300, "Chase Operating", "Freelance Designer", "Alicia Chen", "pending"),
    expense("exp_seed_11", dateIn(cur, 18), "Taxi — client visit", "Transport/Travel", 85, "Cash", "City Taxi", "Jamik Tashpulatov", "draft"),
    expense("exp_seed_12", dateIn(cur, 15), "Office snacks restock", "Office Supplies", 95, "Petty Cash — Front desk", "Corner Store", "Alicia Chen", "rejected", "No receipt provided"),
    expense("exp_seed_13", dateIn(prev, 3), "Warehouse rent — monthly", "Rent", 2500, "Chase Operating", "Harbor Property Group", "Eddie Lake", "paid", "Invoice INV-2140"),
    expense("exp_seed_14", dateIn(prev, 10), "Payroll — monthly", "Salaries/Payroll", 11200, "Chase Operating", "Payroll", "Eddie Lake", "paid"),
    expense("exp_seed_15", dateIn(prev, 19), "Social media ads", "Marketing", 900, "Chase Operating", "Meta Ads", "Alicia Chen", "approved", "Campaign receipt Sep-A"),
  ]

  return { budgets, expenses }
}

/* ---------------------------- persistence ---------------------------- */

function normalizeBudget(raw: Partial<Budget> & { id: string }): Budget | null {
  if (!raw.id || !isCategory(raw.category) || !isValidPeriod(String(raw.period ?? ""))) return null
  const amount = roundMoney(Number(raw.amount) || 0)
  if (amount <= 0) return null
  return {
    id: raw.id,
    category: raw.category,
    period: String(raw.period),
    amount,
    status: isBudgetStatus(raw.status) ? raw.status : "active",
    notes: raw.notes ? String(raw.notes).trim() : undefined,
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

function normalizeExpense(raw: Partial<Expense> & { id: string }): Expense | null {
  if (!raw.id || !isCategory(raw.category) || !String(raw.title ?? "").trim()) return null
  const amount = roundMoney(Number(raw.amount) || 0)
  if (amount <= 0) return null
  return {
    id: raw.id,
    date: String(raw.date || today()).slice(0, 10),
    title: String(raw.title).trim(),
    category: raw.category,
    amount,
    paidFrom: String(raw.paidFrom || "Cash").trim() || "Cash",
    vendor: String(raw.vendor || "").trim(),
    submittedBy: String(raw.submittedBy || "").trim(),
    status: isExpenseStatus(raw.status) ? raw.status : "draft",
    receiptNote: raw.receiptNote ? String(raw.receiptNote).trim() : undefined,
    notes: raw.notes ? String(raw.notes).trim() : undefined,
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

export function persistBudgetingStore(store: BudgetingStore): boolean {
  try {
    localStorage.setItem(BUDGETING_STORAGE_KEY, JSON.stringify(store))
    syncStorageKeyToNest(BUDGETING_STORAGE_KEY, store)
  } catch {
    return false
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(BUDGETING_UPDATED_EVENT))
  return true
}

export function loadBudgetingStore(): BudgetingStore {
  try {
    const raw = localStorage.getItem(BUDGETING_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { budgets: [], expenses: [] }
      const seed = createSeedBudgetingStore()
      persistBudgetingStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<BudgetingStore>
    const budgets = Array.isArray(parsed.budgets)
      ? parsed.budgets.map((r) => normalizeBudget(r as Partial<Budget> & { id: string })).filter((b): b is Budget => Boolean(b))
      : []
    const expenses = Array.isArray(parsed.expenses)
      ? parsed.expenses.map((r) => normalizeExpense(r as Partial<Expense> & { id: string })).filter((e): e is Expense => Boolean(e))
      : []
    if (budgets.length === 0 && expenses.length === 0) {
      if (isSeedBlank()) return { budgets: [], expenses: [] }
      const seed = createSeedBudgetingStore()
      persistBudgetingStore(seed)
      return seed
    }
    return { budgets, expenses }
  } catch {
    if (isSeedBlank()) return { budgets: [], expenses: [] }
    const seed = createSeedBudgetingStore()
    persistBudgetingStore(seed)
    return seed
  }
}

export function sortBudgetsNewestFirst(budgets: Budget[]): Budget[] {
  return [...budgets].sort((a, b) => b.period.localeCompare(a.period) || a.category.localeCompare(b.category))
}
export function sortExpensesNewestFirst(expenses: Expense[]): Expense[] {
  return [...expenses].sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt))
}

/* ------------------------------ budgets ------------------------------ */

export type BudgetInput = { category: ExpenseCategory; period: string; amount: number; notes?: string }

function validateBudget(store: BudgetingStore, input: BudgetInput, excludeId?: string): string | null {
  if (!isCategory(input.category)) return "Select a category"
  if (!isValidPeriod(input.period)) return "Select a budget month"
  if (!Number.isFinite(input.amount) || input.amount <= 0) return "Budget amount must be greater than zero"
  if (store.budgets.some((b) => b.id !== excludeId && b.category === input.category && b.period === input.period))
    return `A budget for ${input.category} in ${periodLabel(input.period)} already exists`
  return null
}

export function createBudget(store: BudgetingStore, input: BudgetInput): BudgetingStore | { error: string } {
  const error = validateBudget(store, input)
  if (error) return { error }
  const budget: Budget = {
    id: createId("bud"),
    category: input.category,
    period: input.period,
    amount: roundMoney(input.amount),
    status: "active",
    notes: input.notes?.trim() || undefined,
    updatedAt: nowIso(),
  }
  return { ...store, budgets: [budget, ...store.budgets] }
}

export function updateBudget(store: BudgetingStore, id: string, input: BudgetInput): BudgetingStore | { error: string } {
  const existing = store.budgets.find((b) => b.id === id)
  if (!existing) return { error: "Budget not found" }
  if (existing.status === "closed") return { error: "Closed budgets are locked — reopen to edit" }
  const error = validateBudget(store, input, id)
  if (error) return { error }
  return {
    ...store,
    budgets: store.budgets.map((b) =>
      b.id === id ? { ...b, category: input.category, period: input.period, amount: roundMoney(input.amount), notes: input.notes?.trim() || undefined, updatedAt: nowIso() } : b,
    ),
  }
}

export function setBudgetStatus(store: BudgetingStore, id: string, status: BudgetStatus): BudgetingStore | { error: string } {
  if (!store.budgets.some((b) => b.id === id)) return { error: "Budget not found" }
  return { ...store, budgets: store.budgets.map((b) => (b.id === id ? { ...b, status, updatedAt: nowIso() } : b)) }
}

export function deleteBudget(store: BudgetingStore, id: string): BudgetingStore | { error: string } {
  const existing = store.budgets.find((b) => b.id === id)
  if (!existing) return { error: "Budget not found" }
  if (existing.status === "closed") return { error: "Closed budgets are locked — reopen to delete" }
  return { ...store, budgets: store.budgets.filter((b) => b.id !== id) }
}

export function canEditBudget(b: Budget): boolean {
  return b.status === "active"
}

/* ------------------------------ expenses ------------------------------ */

export type ExpenseInput = {
  date: string
  title: string
  category: ExpenseCategory
  amount: number
  paidFrom: string
  vendor: string
  submittedBy: string
  receiptNote?: string
  notes?: string
}

function validateExpense(input: ExpenseInput): string | null {
  if (!input.title.trim()) return "Expense title is required"
  if (!isCategory(input.category)) return "Select a category"
  if (!input.date) return "Select a date"
  if (!Number.isFinite(input.amount) || input.amount <= 0) return "Amount must be greater than zero"
  if (!input.paidFrom.trim()) return "Select where it was paid from"
  return null
}

export function createExpense(store: BudgetingStore, input: ExpenseInput): BudgetingStore | { error: string } {
  const error = validateExpense(input)
  if (error) return { error }
  const expense: Expense = {
    id: createId("exp"),
    date: input.date.slice(0, 10),
    title: input.title.trim(),
    category: input.category,
    amount: roundMoney(input.amount),
    paidFrom: input.paidFrom.trim(),
    vendor: input.vendor.trim(),
    submittedBy: input.submittedBy.trim(),
    status: "draft",
    receiptNote: input.receiptNote?.trim() || undefined,
    notes: input.notes?.trim() || undefined,
    updatedAt: nowIso(),
  }
  return { ...store, expenses: [expense, ...store.expenses] }
}

export function updateExpense(store: BudgetingStore, id: string, input: ExpenseInput): BudgetingStore | { error: string } {
  const existing = store.expenses.find((e) => e.id === id)
  if (!existing) return { error: "Expense not found" }
  if (!canEditExpense(existing)) return { error: `A ${expenseStatusLabel(existing.status).toLowerCase()} expense cannot be edited` }
  const error = validateExpense(input)
  if (error) return { error }
  return {
    ...store,
    expenses: store.expenses.map((e) =>
      e.id === id
        ? { ...e, date: input.date.slice(0, 10), title: input.title.trim(), category: input.category, amount: roundMoney(input.amount), paidFrom: input.paidFrom.trim(), vendor: input.vendor.trim(), submittedBy: input.submittedBy.trim(), receiptNote: input.receiptNote?.trim() || undefined, notes: input.notes?.trim() || undefined, updatedAt: nowIso() }
        : e,
    ),
  }
}

export function deleteExpense(store: BudgetingStore, id: string): BudgetingStore | { error: string } {
  const existing = store.expenses.find((e) => e.id === id)
  if (!existing) return { error: "Expense not found" }
  if (!canDeleteExpense(existing)) return { error: `A ${expenseStatusLabel(existing.status).toLowerCase()} expense cannot be deleted` }
  return { ...store, expenses: store.expenses.filter((e) => e.id !== id) }
}

function transition(store: BudgetingStore, id: string, from: ExpenseStatus[], to: ExpenseStatus, verb: string): BudgetingStore | { error: string } {
  const existing = store.expenses.find((e) => e.id === id)
  if (!existing) return { error: "Expense not found" }
  if (!from.includes(existing.status))
    return { error: `Only ${from.map((s) => expenseStatusLabel(s).toLowerCase()).join(" / ")} expenses can be ${verb}` }
  return { ...store, expenses: store.expenses.map((e) => (e.id === id ? { ...e, status: to, updatedAt: nowIso() } : e)) }
}

/** draft → pending */
export function submitExpense(store: BudgetingStore, id: string) {
  return transition(store, id, ["draft"], "pending", "submitted")
}
/** pending → approved */
export function approveExpense(store: BudgetingStore, id: string) {
  return transition(store, id, ["pending"], "approved", "approved")
}
/** pending → rejected */
export function rejectExpense(store: BudgetingStore, id: string) {
  return transition(store, id, ["pending"], "rejected", "rejected")
}
/** approved → paid */
export function markExpensePaid(store: BudgetingStore, id: string) {
  return transition(store, id, ["approved"], "paid", "marked paid")
}
/** pending / approved / rejected → draft */
export function reopenExpense(store: BudgetingStore, id: string) {
  return transition(store, id, ["pending", "approved", "rejected"], "draft", "reopened")
}

export function canEditExpense(e: Expense): boolean {
  return e.status === "draft" || e.status === "pending"
}
export function canDeleteExpense(e: Expense): boolean {
  return e.status === "draft" || e.status === "rejected"
}
export function canSubmitExpense(e: Expense): boolean {
  return e.status === "draft"
}
export function canApproveExpense(e: Expense): boolean {
  return e.status === "pending"
}
export function canMarkPaidExpense(e: Expense): boolean {
  return e.status === "approved"
}
export function canReopenExpense(e: Expense): boolean {
  return e.status === "pending" || e.status === "approved" || e.status === "rejected"
}
