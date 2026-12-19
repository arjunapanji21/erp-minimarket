"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  BanknoteIcon, CheckCircle2Icon, DownloadIcon, EllipsisVerticalIcon, FileTextIcon,
  HourglassIcon, LockIcon, PiggyBankIcon, PlusIcon, ReceiptIcon, RotateCcwIcon,
  SendIcon, Trash2Icon, WalletIcon, XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import { CreateSheet, CreateSheetSubmit } from "@/components/create-sheet"
import { computeFacetCounts, DataTableFacetedFilter } from "@/components/data-table-faceted-filter"
import { DataTableToolbarReset } from "@/components/data-table-toolbar-reset"
import {
  createResourceColumnHelper, ResourceColumnHeader, ResourceDataTable, resourceBaseColumns,
} from "@/components/resource-data-table"
import { DATE_FILTERS } from "@/lib/list-date-filters"
import { ShellMainContent } from "@/components/shell-main-content"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
import {
  AmountInput,
  formatNominalDisplay,
  parseNominalInput,
} from "@/components/amount-input"
import { Label } from "@starter/ui/label"
import { Progress } from "@starter/ui/progress"
import { SearchableSelect } from "@/components/searchable-select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { Textarea } from "@starter/ui/textarea"
import { loadCashBankStore, type CashBankAccount } from "@/lib/cash-bank-store"
import { loadEmployees } from "@/lib/employees-store"
import {
  BUDGET_STATUSES, BUDGETING_STORAGE_KEY, BUDGETING_UPDATED_EVENT, EXPENSE_CATEGORIES,
  EXPENSE_STATUSES, PAID_FROM_FALLBACKS,
  actualForCategory, approveExpense, budgetStatusLabel, budgetSummary, budgetVsActual,
  canApproveExpense, canDeleteExpense, canEditBudget, canEditExpense, canMarkPaidExpense,
  canReopenExpense, canSubmitExpense, createBudget, createExpense, currentPeriod,
  deleteBudget, deleteExpense, expenseStatusLabel, formatBudgetMoney, loadBudgetingStore,
  periodLabel, periodOf, persistBudgetingStore, rejectExpense, reopenExpense,
  setBudgetStatus, sortBudgetsNewestFirst, sortExpensesNewestFirst, submitExpense,
  updateBudget, updateExpense, usagePct,
  type Budget, type BudgetVsActualRow, type BudgetingStore, type Expense, type ExpenseCategory,
} from "@/lib/budgeting-store"
import { payExistingExpense } from "@/lib/owner-finance-bridge"
import { downloadCsv } from "@/lib/valuation-store"
import { cn } from "@/lib/utils"
import { businessDate } from "@/lib/business-day"

const budgetColumnHelper = createResourceColumnHelper<BudgetRow>()
const expenseColumnHelper = createResourceColumnHelper<Expense>()
const reportColumnHelper = createResourceColumnHelper<ReportRow>()

type BudgetRow = Budget & { actual: number }
type ReportRow = BudgetVsActualRow & { isTotal?: boolean }

function todayStr(): string { return businessDate(new Date()) }
function fmtPct(v: number): string { return `${Number.isInteger(v) ? String(v) : v.toFixed(1)}%` }

function usageTone(usage: number, budget: number, actual: number): "normal" | "amber" | "red" {
  if (actual > budget) return "red"
  if (usage >= 75) return "amber"
  return "normal"
}

function UsageBar({ budget, actual, className }: { budget: number; actual: number; className?: string }) {
  const usage = usagePct(budget, actual)
  const tone = usageTone(usage, budget, actual)
  return (
    <div className={cn("flex min-w-32 max-w-44 items-center gap-2", className)}>
      <Progress
        value={Math.min(100, Math.max(0, usage))}
        className={cn(
          "h-1.5 flex-1",
          tone === "amber" && "[&>*]:bg-amber-500",
          tone === "red" && "[&>*]:bg-destructive",
        )}
        aria-label={`${fmtPct(usage)} of budget used`}
      />
      <span className={cn(
        "w-12 shrink-0 text-right text-xs tabular-nums",
        tone === "red" ? "font-medium text-destructive" : tone === "amber" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground",
      )}>{fmtPct(usage)}</span>
      {actual > budget ? <Badge variant="outline" className="shrink-0 border-destructive/30 bg-destructive/10 px-1.5 text-[10px] text-destructive">Over Budget</Badge> : null}
    </div>
  )
}

function BudgetStatusBadge({ status }: { status: Budget["status"] }) {
  if (status === "closed")
    return <Badge variant="outline" className="gap-1 px-1.5 text-muted-foreground"><LockIcon className="size-3.5" />{budgetStatusLabel(status)}</Badge>
  return <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"><CheckCircle2Icon className="size-3.5" />{budgetStatusLabel(status)}</Badge>
}

function ExpenseStatusBadge({ status }: { status: Expense["status"] }) {
  if (status === "paid")
    return <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"><CheckCircle2Icon className="size-3.5" />{expenseStatusLabel(status)}</Badge>
  if (status === "approved")
    return <Badge variant="outline" className="gap-1 border-sky-500/25 bg-sky-500/10 px-1.5 text-sky-700 dark:text-sky-400"><CheckCircle2Icon className="size-3.5" />{expenseStatusLabel(status)}</Badge>
  if (status === "rejected")
    return <Badge variant="outline" className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"><XCircleIcon className="size-3.5" />{expenseStatusLabel(status)}</Badge>
  if (status === "pending")
    return <Badge variant="outline" className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"><HourglassIcon className="size-3.5" />{expenseStatusLabel(status)}</Badge>
  return <Badge variant="secondary" className="gap-1 px-1.5"><FileTextIcon className="size-3.5" />{expenseStatusLabel(status)}</Badge>
}

type BudgetForm = { category: string; period: string; amount: string; notes: string }
type ExpenseForm = {
  date: string; title: string; category: string; amount: string; paidFrom: string
  vendor: string; submittedBy: string; receiptNote: string; notes: string
}

const emptyBudgetForm = (): BudgetForm => ({ category: EXPENSE_CATEGORIES[0], period: currentPeriod(), amount: "", notes: "" })
const emptyExpenseForm = (paidFrom = ""): ExpenseForm => ({
  date: todayStr(), title: "", category: EXPENSE_CATEGORIES[0], amount: "", paidFrom,
  vendor: "", submittedBy: "", receiptNote: "", notes: "",
})

export function BudgetingExpensePage() {
  const [store, setStore] = useState<BudgetingStore>({ budgets: [], expenses: [] })
  const [accounts, setAccounts] = useState<CashBankAccount[]>([])
  const [employeeNames, setEmployeeNames] = useState<string[]>([])
  const [activeTab, setActiveTab] = useState("budgets")

  const [budgetQuery, setBudgetQuery] = useState("")
  const [budgetPeriodFilters, setBudgetPeriodFilters] = useState<string[]>([])
  const [budgetStatusFilters, setBudgetStatusFilters] = useState<string[]>([])
  const [expenseQuery, setExpenseQuery] = useState("")
  const [expenseStatusFilters, setExpenseStatusFilters] = useState<string[]>([])
  const [expenseCategoryFilters, setExpenseCategoryFilters] = useState<string[]>([])
  const [expensePeriodFilters, setExpensePeriodFilters] = useState<string[]>([])
  const [reportPeriod, setReportPeriod] = useState(currentPeriod())

  const [budgetSheetOpen, setBudgetSheetOpen] = useState(false)
  const [editingBudgetId, setEditingBudgetId] = useState<string | null>(null)
  const [budgetForm, setBudgetForm] = useState<BudgetForm>(() => emptyBudgetForm())
  const [expenseSheetOpen, setExpenseSheetOpen] = useState(false)
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null)
  const [expenseForm, setExpenseForm] = useState<ExpenseForm>(() => emptyExpenseForm())

  useEffect(() => {
    setStore(loadBudgetingStore())
    try { setAccounts(loadCashBankStore().accounts) } catch { setAccounts([]) }
    try { setEmployeeNames(loadEmployees().filter((e) => e.status !== "terminated").map((e) => e.name)) } catch { setEmployeeNames([]) }
  }, [])
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === BUDGETING_STORAGE_KEY || e.key === null) setStore(loadBudgetingStore())
    }
    const onLocal = () => setStore(loadBudgetingStore())
    window.addEventListener("storage", onStorage)
    window.addEventListener(BUDGETING_UPDATED_EVENT, onLocal)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener(BUDGETING_UPDATED_EVENT, onLocal)
    }
  }, [])

  const paidFromOptions = useMemo(() => {
    const names = accounts.filter((a) => a.status !== "closed").map((a) => a.name)
    const base = names.length > 0 ? names : [...PAID_FROM_FALLBACKS]
    return expenseForm.paidFrom && !base.includes(expenseForm.paidFrom) ? [expenseForm.paidFrom, ...base] : base
  }, [accounts, expenseForm.paidFrom])

  const thisPeriod = currentPeriod()
  const summary = useMemo(() => budgetSummary(store.budgets, store.expenses, thisPeriod), [store.budgets, store.expenses, thisPeriod])

  const budgetRows = useMemo<BudgetRow[]>(
    () => sortBudgetsNewestFirst(store.budgets).map((b) => ({ ...b, actual: actualForCategory(store.expenses, b.category, b.period) })),
    [store],
  )
  const sortedExpenses = useMemo(() => sortExpensesNewestFirst(store.expenses), [store.expenses])

  const budgetPeriodOptions = useMemo(
    () => [...new Set(store.budgets.map((b) => b.period))].sort().reverse().map((p) => ({ label: periodLabel(p), value: p })),
    [store.budgets],
  )
  const expensePeriodOptions = useMemo(
    () => [...new Set(store.expenses.map((e) => periodOf(e.date)))].sort().reverse().map((p) => ({ label: periodLabel(p), value: p })),
    [store.expenses],
  )

  const budgetQueryFiltered = useMemo(() => {
    const q = budgetQuery.trim().toLowerCase()
    if (!q) return budgetRows
    return budgetRows.filter((b) => [b.category, b.period, periodLabel(b.period), budgetStatusLabel(b.status), b.notes ?? ""].join(" ").toLowerCase().includes(q))
  }, [budgetRows, budgetQuery])
  const budgetStatusFacets = useMemo(() => computeFacetCounts(budgetQueryFiltered, (b) => b.status), [budgetQueryFiltered])
  const budgetPeriodFacets = useMemo(() => computeFacetCounts(budgetQueryFiltered, (b) => b.period), [budgetQueryFiltered])
  const filteredBudgets = useMemo(
    () => budgetQueryFiltered.filter((b) =>
      (budgetStatusFilters.length === 0 || budgetStatusFilters.includes(b.status)) &&
      (budgetPeriodFilters.length === 0 || budgetPeriodFilters.includes(b.period))),
    [budgetQueryFiltered, budgetStatusFilters, budgetPeriodFilters],
  )
  const budgetsFiltered = budgetQuery.trim().length > 0 || budgetStatusFilters.length > 0 || budgetPeriodFilters.length > 0

  const expenseQueryFiltered = useMemo(() => {
    const q = expenseQuery.trim().toLowerCase()
    if (!q) return sortedExpenses
    return sortedExpenses.filter((e) => [
      e.title, e.category, e.vendor, e.submittedBy, e.paidFrom, expenseStatusLabel(e.status), e.receiptNote ?? "",
    ].join(" ").toLowerCase().includes(q))
  }, [sortedExpenses, expenseQuery])
  const expenseStatusFacets = useMemo(() => computeFacetCounts(expenseQueryFiltered, (e) => e.status), [expenseQueryFiltered])
  const expenseCategoryFacets = useMemo(() => computeFacetCounts(expenseQueryFiltered, (e) => e.category), [expenseQueryFiltered])
  const expensePeriodFacets = useMemo(() => computeFacetCounts(expenseQueryFiltered, (e) => periodOf(e.date)), [expenseQueryFiltered])
  const filteredExpenses = useMemo(
    () => expenseQueryFiltered.filter((e) =>
      (expenseStatusFilters.length === 0 || expenseStatusFilters.includes(e.status)) &&
      (expenseCategoryFilters.length === 0 || expenseCategoryFilters.includes(e.category)) &&
      (expensePeriodFilters.length === 0 || expensePeriodFilters.includes(periodOf(e.date)))),
    [expenseQueryFiltered, expenseStatusFilters, expenseCategoryFilters, expensePeriodFilters],
  )
  const expensesFiltered = expenseQuery.trim().length > 0 || expenseStatusFilters.length > 0 || expenseCategoryFilters.length > 0 || expensePeriodFilters.length > 0

  const reportRows = useMemo<ReportRow[]>(() => {
    const rows = budgetVsActual(store.budgets, store.expenses, reportPeriod)
    if (rows.length === 0) return rows
    const totalBudget = rows.reduce((s, r) => s + r.budget, 0)
    const totalActual = rows.reduce((s, r) => s + r.actual, 0)
    return [...rows, {
      id: "__total", category: "Total" as unknown as ExpenseCategory,
      budget: totalBudget, actual: totalActual, remaining: totalBudget - totalActual,
      usage: usagePct(totalBudget, totalActual), overBudget: totalActual > totalBudget, isTotal: true,
    }]
  }, [store, reportPeriod])
  const reportData = useMemo(() => reportRows.filter((r) => !r.isTotal), [reportRows])

  const editingBudget = editingBudgetId ? store.budgets.find((b) => b.id === editingBudgetId) ?? null : null
  const budgetReadOnly = Boolean(editingBudget && !canEditBudget(editingBudget))
  const editingExpense = editingExpenseId ? store.expenses.find((e) => e.id === editingExpenseId) ?? null : null
  const expenseReadOnly = Boolean(editingExpense && !canEditExpense(editingExpense))

  function commit(next: BudgetingStore, success?: string) {
    setStore(next)
    if (!persistBudgetingStore(next)) toast.error("Could not save — storage may be full")
    else if (success) toast.success(success)
  }
  function apply(result: BudgetingStore | { error: string }, ok: string): boolean {
    if ("error" in result) { toast.error(result.error); return false }
    commit(result, ok); return true
  }
  function markPaid(expenseId: string) {
    const result = payExistingExpense({ expenseId })
    if (!result.ok) {
      toast.error(result.error)
      return
    }
    setStore(loadBudgetingStore())
    if (result.warning) toast.message(result.warning)
    else toast.success("Expense marked as paid")
  }
  function refreshSources() {
    try { setAccounts(loadCashBankStore().accounts) } catch { /* keep current */ }
    try { setEmployeeNames(loadEmployees().filter((e) => e.status !== "terminated").map((e) => e.name)) } catch { /* keep current */ }
  }

  /* ------------------------------ budget sheet ------------------------------ */
  function openCreateBudget() { setEditingBudgetId(null); setBudgetForm(emptyBudgetForm()); setBudgetSheetOpen(true) }
  function openEditBudget(b: Budget) {
    setEditingBudgetId(b.id)
    setBudgetForm({ category: b.category, period: b.period, amount: formatNominalDisplay(b.amount), notes: b.notes ?? "" })
    setBudgetSheetOpen(true)
  }
  function onBudgetSheetChange(open: boolean) { setBudgetSheetOpen(open); if (!open) { setEditingBudgetId(null); setBudgetForm(emptyBudgetForm()) } }
  function onSaveBudget(e: FormEvent) {
    e.preventDefault()
    if (budgetReadOnly) { toast.error("Closed budgets are locked — reopen to edit"); return }
    const input = { category: budgetForm.category as ExpenseCategory, period: budgetForm.period, amount: parseNominalInput(budgetForm.amount) || 0, notes: budgetForm.notes }
    const ok = editingBudgetId
      ? apply(updateBudget(store, editingBudgetId, input), "Budget updated")
      : apply(createBudget(store, input), "Budget created")
    if (ok) onBudgetSheetChange(false)
  }
  function onBulkDeleteBudgets(ids: string[]) {
    let next = store, removed = 0
    for (const id of ids) { const r = deleteBudget(next, id); if ("error" in r) continue; next = r; removed += 1 }
    if (removed === 0) { toast.error("Closed budgets are locked and cannot be deleted"); return }
    commit(next, `Removed ${removed} budget${removed > 1 ? "s" : ""}`)
  }

  /* ------------------------------ expense sheet ------------------------------ */
  function defaultPaidFrom(): string {
    const names = accounts.filter((a) => a.status !== "closed").map((a) => a.name)
    return names[0] ?? PAID_FROM_FALLBACKS[0]
  }
  function openCreateExpense() { refreshSources(); setEditingExpenseId(null); setExpenseForm(emptyExpenseForm(defaultPaidFrom())); setExpenseSheetOpen(true) }
  function openEditExpense(x: Expense) {
    refreshSources(); setEditingExpenseId(x.id)
    setExpenseForm({
      date: x.date, title: x.title, category: x.category, amount: formatNominalDisplay(x.amount), paidFrom: x.paidFrom,
      vendor: x.vendor, submittedBy: x.submittedBy, receiptNote: x.receiptNote ?? "", notes: x.notes ?? "",
    })
    setExpenseSheetOpen(true)
  }
  function onExpenseSheetChange(open: boolean) { setExpenseSheetOpen(open); if (!open) { setEditingExpenseId(null); setExpenseForm(emptyExpenseForm()) } }
  function onSaveExpense(e: FormEvent) {
    e.preventDefault()
    if (expenseReadOnly) { toast.error("This expense can no longer be edited"); return }
    const input = {
      date: expenseForm.date, title: expenseForm.title, category: expenseForm.category as ExpenseCategory,
      amount: parseNominalInput(expenseForm.amount) || 0, paidFrom: expenseForm.paidFrom, vendor: expenseForm.vendor,
      submittedBy: expenseForm.submittedBy, receiptNote: expenseForm.receiptNote, notes: expenseForm.notes,
    }
    const ok = editingExpenseId
      ? apply(updateExpense(store, editingExpenseId, input), "Expense updated")
      : apply(createExpense(store, input), "Expense created as draft")
    if (ok) onExpenseSheetChange(false)
  }
  function onBulkDeleteExpenses(ids: string[]) {
    let next = store, removed = 0
    for (const id of ids) { const r = deleteExpense(next, id); if ("error" in r) continue; next = r; removed += 1 }
    if (removed === 0) { toast.error("Only draft / rejected expenses can be deleted"); return }
    commit(next, `Removed ${removed} expense${removed > 1 ? "s" : ""}`)
  }

  /* --------------------------------- export --------------------------------- */
  function onExportCsv() {
    const stamp = todayStr()
    if (activeTab === "expenses") {
      downloadCsv(`budgeting-expenses-${stamp}.csv`,
        ["Date", "Title", "Category", "Amount", "Paid From", "Vendor / Payee", "Submitted By", "Status", "Receipt Note", "Counts as Actual"],
        sortedExpenses.map((x) => [x.date, x.title, x.category, x.amount, x.paidFrom, x.vendor, x.submittedBy, expenseStatusLabel(x.status), x.receiptNote ?? "", x.status === "approved" || x.status === "paid" ? "Yes" : "No"]),
        { title: "Budgeting & Expense — Expenses" })
      toast.success(`Exported all ${sortedExpenses.length} expenses`)
      return
    }
    if (activeTab === "report") {
      downloadCsv(`budget-vs-actual-${reportPeriod}.csv`,
        ["Period", "Category", "Budget", "Actual", "Remaining", "Usage %"],
        [...reportData.map((r) => [periodLabel(reportPeriod), r.category, r.budget, r.actual, r.remaining, r.usage.toFixed(1)]),
         [periodLabel(reportPeriod), "Total", reportRows.find((r) => r.isTotal)?.budget ?? 0, reportRows.find((r) => r.isTotal)?.actual ?? 0, reportRows.find((r) => r.isTotal)?.remaining ?? 0, (reportRows.find((r) => r.isTotal)?.usage ?? 0).toFixed(1)]],
        { title: `Budget vs Actual — ${periodLabel(reportPeriod)}` })
      toast.success(`Exported budget vs actual for ${periodLabel(reportPeriod)}`)
      return
    }
    downloadCsv(`budgeting-budgets-${stamp}.csv`,
      ["Category", "Period", "Budget", "Actual (Approved/Paid)", "Remaining", "Usage %", "Status", "Notes"],
      budgetRows.map((b) => [b.category, periodLabel(b.period), b.amount, b.actual, b.amount - b.actual, usagePct(b.amount, b.actual).toFixed(1), budgetStatusLabel(b.status), b.notes ?? ""]),
      { title: "Budgeting & Expense — Budgets" })
    toast.success(`Exported all ${budgetRows.length} budgets`)
  }

  /* --------------------------------- columns --------------------------------- */
  const budgetColumns = useMemo(() => budgetColumnHelper.columns([
    ...resourceBaseColumns<BudgetRow>(),
    budgetColumnHelper.accessor("category", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Category" />,
      cell: ({ row }) => <button type="button" className="text-left font-medium hover:underline" onClick={() => openEditBudget(row.original)}>{row.original.category}</button>,
    }),
    budgetColumnHelper.accessor("period", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Period" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{periodLabel(row.original.period)}</span>,
    }),
    budgetColumnHelper.accessor("amount", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Budget" />,
      cell: ({ row }) => <span className="tabular-nums font-medium">{formatBudgetMoney(row.original.amount)}</span>,
    }),
    budgetColumnHelper.accessor("actual", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Actual" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{formatBudgetMoney(row.original.actual)}</span>,
    }),
    budgetColumnHelper.display({
      id: "remaining", header: ({ column }) => <ResourceColumnHeader column={column} title="Remaining" />,
      cell: ({ row }) => {
        const remaining = row.original.amount - row.original.actual
        return <span className={cn("tabular-nums", remaining < 0 ? "font-medium text-destructive" : "text-muted-foreground")}>{formatBudgetMoney(remaining)}</span>
      },
    }),
    budgetColumnHelper.display({
      id: "usage", header: ({ column }) => <ResourceColumnHeader column={column} title="Usage" />,
      cell: ({ row }) => <UsageBar budget={row.original.amount} actual={row.original.actual} />,
    }),
    budgetColumnHelper.accessor("status", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />,
      cell: ({ row }) => <BudgetStatusBadge status={row.original.status} />,
    }),
    budgetColumnHelper.display({
      id: "actions",
      cell: ({ row }) => {
        const b = row.original
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}><EllipsisVerticalIcon /><span className="sr-only">Open menu</span></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={() => openEditBudget(b)}>{canEditBudget(b) ? "Edit" : "View details"}</DropdownMenuItem>
              {b.status === "active"
                ? <DropdownMenuItem onClick={() => apply(setBudgetStatus(store, b.id, "closed"), "Budget closed")}><LockIcon className="size-3.5" />Close Budget</DropdownMenuItem>
                : <DropdownMenuItem onClick={() => apply(setBudgetStatus(store, b.id, "active"), "Budget reopened")}><RotateCcwIcon className="size-3.5" />Reopen Budget</DropdownMenuItem>}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={!canEditBudget(b)} onClick={() => { if (apply(deleteBudget(store, b.id), "Budget deleted") && editingBudgetId === b.id) onBudgetSheetChange(false) }}>Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    }),
  ]), [store, editingBudgetId]) // eslint-disable-line react-hooks/exhaustive-deps

  const expenseColumns = useMemo(() => expenseColumnHelper.columns([
    ...resourceBaseColumns<Expense>(),
    expenseColumnHelper.accessor("date", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Date" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.date}</span>,
    }),
    expenseColumnHelper.accessor("title", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Expense" />,
      cell: ({ row }) => (
        <div className="grid min-w-44">
          <button type="button" className="truncate text-left font-medium hover:underline" onClick={() => openEditExpense(row.original)}>{row.original.title}</button>
          <span className="truncate text-xs text-muted-foreground">{row.original.vendor || "—"}</span>
        </div>
      ),
    }),
    expenseColumnHelper.accessor("category", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Category" />,
      cell: ({ row }) => <span className="text-muted-foreground">{row.original.category}</span>,
    }),
    expenseColumnHelper.accessor("amount", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Amount" />,
      cell: ({ row }) => <span className="tabular-nums font-medium">{formatBudgetMoney(row.original.amount)}</span>,
    }),
    expenseColumnHelper.accessor("paidFrom", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Paid From" />,
      cell: ({ row }) => <span className="text-muted-foreground">{row.original.paidFrom}</span>,
    }),
    expenseColumnHelper.accessor("submittedBy", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Submitted By" />,
      cell: ({ row }) => <span className="text-muted-foreground">{row.original.submittedBy || "—"}</span>,
    }),
    expenseColumnHelper.accessor("status", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />,
      cell: ({ row }) => <ExpenseStatusBadge status={row.original.status} />,
    }),
    expenseColumnHelper.display({
      id: "actions",
      cell: ({ row }) => {
        const x = row.original
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}><EllipsisVerticalIcon /><span className="sr-only">Open menu</span></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={() => openEditExpense(x)}>{canEditExpense(x) ? "Edit" : "View details"}</DropdownMenuItem>
              {canSubmitExpense(x) ? <DropdownMenuItem onClick={() => apply(submitExpense(store, x.id), "Expense submitted for approval")}><SendIcon className="size-3.5" />Submit for Approval</DropdownMenuItem> : null}
              {canApproveExpense(x) ? <DropdownMenuItem onClick={() => apply(approveExpense(store, x.id), "Expense approved")}><CheckCircle2Icon className="size-3.5" />Approve</DropdownMenuItem> : null}
              {canApproveExpense(x) ? <DropdownMenuItem onClick={() => apply(rejectExpense(store, x.id), "Expense rejected")}><XCircleIcon className="size-3.5" />Reject</DropdownMenuItem> : null}
              {canMarkPaidExpense(x) ? <DropdownMenuItem onClick={() => markPaid(x.id)}><WalletIcon className="size-3.5" />Mark Paid</DropdownMenuItem> : null}
              {canReopenExpense(x) ? <DropdownMenuItem onClick={() => apply(reopenExpense(store, x.id), "Expense reopened as draft")}><RotateCcwIcon className="size-3.5" />Reopen</DropdownMenuItem> : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={!canDeleteExpense(x)} onClick={() => { if (apply(deleteExpense(store, x.id), "Expense deleted") && editingExpenseId === x.id) onExpenseSheetChange(false) }}>Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    }),
  ]), [store, editingExpenseId, accounts, employeeNames]) // eslint-disable-line react-hooks/exhaustive-deps

  const reportColumns = useMemo(() => reportColumnHelper.columns([
    reportColumnHelper.accessor("category", {
      header: "Category",
      cell: ({ row }) => <span className={cn(row.original.isTotal ? "font-semibold" : "font-medium")}>{row.original.isTotal ? "Total" : row.original.category}</span>,
    }),
    reportColumnHelper.accessor("budget", {
      header: "Budget",
      cell: ({ row }) => <span className={cn("tabular-nums", row.original.isTotal && "font-semibold")}>{formatBudgetMoney(row.original.budget)}</span>,
    }),
    reportColumnHelper.accessor("actual", {
      header: "Actual",
      cell: ({ row }) => <span className={cn("tabular-nums text-muted-foreground", row.original.isTotal && "font-semibold text-foreground")}>{formatBudgetMoney(row.original.actual)}</span>,
    }),
    reportColumnHelper.accessor("remaining", {
      header: "Remaining",
      cell: ({ row }) => <span className={cn("tabular-nums", row.original.remaining < 0 ? "font-medium text-destructive" : "text-muted-foreground", row.original.isTotal && "font-semibold")}>{formatBudgetMoney(row.original.remaining)}</span>,
    }),
    reportColumnHelper.display({
      id: "usage", header: "Usage",
      cell: ({ row }) => row.original.isTotal
        ? <span className="tabular-nums font-semibold">{fmtPct(row.original.usage)}</span>
        : <UsageBar budget={row.original.budget} actual={row.original.actual} />,
    }),
  ]), [])

  const summaryCards = [
    { label: `Total Budget — ${periodLabel(thisPeriod)}`, value: formatBudgetMoney(summary.totalBudget), hint: "active + closed budgets this month", icon: PiggyBankIcon },
    { label: "Actual Spent", value: formatBudgetMoney(summary.totalActual), hint: "approved + paid expenses only", icon: ReceiptIcon },
    { label: "Remaining", value: formatBudgetMoney(summary.remaining), hint: summary.overBudgetCount > 0 ? `${summary.overBudgetCount} categor${summary.overBudgetCount === 1 ? "y" : "ies"} over budget` : "no categories over budget", icon: WalletIcon },
    { label: "Pending Approvals", value: String(summary.pendingApprovals), hint: "expenses awaiting approval", icon: HourglassIcon },
  ]

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">Budgeting & Expense</h2>
              <p className="text-sm text-muted-foreground">Monthly budgets by category, expense approvals, and budget-vs-actual reporting — offline in localStorage.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={onExportCsv}><DownloadIcon />Export CSV</Button>
              {activeTab === "budgets" ? <Button size="sm" onClick={openCreateBudget}><PlusIcon />New Budget</Button> : null}
              {activeTab === "expenses" ? <Button size="sm" onClick={openCreateExpense}><PlusIcon />New Expense</Button> : null}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @4xl/main:grid-cols-4">
            {summaryCards.map((card) => (
              <Card key={card.label}>
                <CardHeader className="pb-2"><CardDescription className="flex items-center gap-1.5"><card.icon className="size-3.5" />{card.label}</CardDescription><CardTitle className="text-2xl tabular-nums">{card.value}</CardTitle></CardHeader>
                <CardContent><p className="text-sm text-muted-foreground">{card.hint}</p></CardContent>
              </Card>
            ))}
          </div>

          <Tabs value={activeTab} onValueChange={setActiveTab} className="min-w-0">
            <TabsList variant="line" className="w-full justify-start">
              <TabsTrigger value="budgets">Budgets<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{filteredBudgets.length}</Badge></TabsTrigger>
              <TabsTrigger value="expenses">Expenses<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{filteredExpenses.length}</Badge></TabsTrigger>
              <TabsTrigger value="report">Budget vs Actual<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{reportData.length}</Badge></TabsTrigger>
            </TabsList>

            <TabsContent value="budgets" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">One budget per category per month. Actuals come from approved / paid expenses in the same category and month; closed budgets are locked.</p>
                <ResourceDataTable
                  data={filteredBudgets} columns={budgetColumns}
                  searchValue={budgetQuery} onSearchChange={setBudgetQuery}
                  searchPlaceholder="Search category, period, status…"
                  batchEntityName="budget" onBatchDelete={onBulkDeleteBudgets}
                  addLabel="New Budget" onAddClick={openCreateBudget}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter title="Period" options={budgetPeriodOptions} value={budgetPeriodFilters} onValueChange={setBudgetPeriodFilters} facets={budgetPeriodFacets} />
                      <DataTableFacetedFilter title="Status" options={BUDGET_STATUSES} value={budgetStatusFilters} onValueChange={setBudgetStatusFilters} facets={budgetStatusFacets} />
                      {budgetsFiltered ? <DataTableToolbarReset onReset={() => { setBudgetQuery(""); setBudgetPeriodFilters([]); setBudgetStatusFilters([]) }} /> : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>

            <TabsContent value="expenses" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">Draft → Pending → Approved → Paid. Only approved and paid expenses count toward budget actuals.</p>
                <ResourceDataTable
                  data={filteredExpenses} dateFilter={DATE_FILTERS.budgetExpense} columns={expenseColumns}
                  searchValue={expenseQuery} onSearchChange={setExpenseQuery}
                  searchPlaceholder="Search expense, vendor, category, submitter…"
                  batchEntityName="expense" onBatchDelete={onBulkDeleteExpenses}
                  addLabel="New Expense" onAddClick={openCreateExpense}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter title="Status" options={EXPENSE_STATUSES} value={expenseStatusFilters} onValueChange={setExpenseStatusFilters} facets={expenseStatusFacets} />
                      <DataTableFacetedFilter title="Category" options={EXPENSE_CATEGORIES.map((c) => ({ label: c, value: c }))} value={expenseCategoryFilters} onValueChange={setExpenseCategoryFilters} facets={expenseCategoryFacets} />
                      <DataTableFacetedFilter title="Period" options={expensePeriodOptions} value={expensePeriodFilters} onValueChange={setExpensePeriodFilters} facets={expensePeriodFacets} />
                      {expensesFiltered ? <DataTableToolbarReset onReset={() => { setExpenseQuery(""); setExpenseStatusFilters([]); setExpenseCategoryFilters([]); setExpensePeriodFilters([]) }} /> : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>

            <TabsContent value="report" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="grid gap-1.5">
                    <Label htmlFor="report-period">Period</Label>
                    <Input id="report-period" type="month" className="w-44" value={reportPeriod} onChange={(e) => { if (e.target.value) setReportPeriod(e.target.value) }} />
                  </div>
                  <p className="pb-2 text-sm text-muted-foreground">
                    {reportData.length > 0 ? `${reportData.length} categor${reportData.length === 1 ? "y" : "ies"} with a budget or actual spend in ${periodLabel(reportPeriod)}.` : `No budgets or approved / paid expenses in ${periodLabel(reportPeriod)}.`}
                  </p>
                </div>
                <ResourceDataTable data={reportRows} columns={reportColumns} getRowId={(r) => r.id} />
              </div>
            </TabsContent>
          </Tabs>

          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <BanknoteIcon className="mt-0.5 size-3.5 shrink-0" />
            Actuals are derived from this page&apos;s approved / paid expenses by category and month — Cash &amp; Bank movements have no category field, so they are not double-counted here. Stored in localStorage ({BUDGETING_STORAGE_KEY}).
          </p>
        </div>
      </ShellMainContent>

      {/* Budget sheet */}
      <CreateSheet
        open={budgetSheetOpen} onOpenChange={onBudgetSheetChange}
        title={editingBudgetId ? (budgetReadOnly ? "View Budget" : "Edit Budget") : "New Budget"}
        description={budgetReadOnly ? "Closed budgets are locked — reopen the budget to make changes." : "Set a monthly budget for one category. Only one budget per category per month."}
        footer={budgetReadOnly ? (
          <Button type="button" variant="outline" className="w-full" onClick={() => onBudgetSheetChange(false)}>Close</Button>
        ) : (
          <CreateSheetSubmit form="budget-form"><PlusIcon />{editingBudgetId ? "Save changes" : "Create Budget"}</CreateSheetSubmit>
        )}
      >
        <form id="budget-form" className="grid min-w-0 gap-4" onSubmit={onSaveBudget}>
          {editingBudget ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{editingBudget.category} · {periodLabel(editingBudget.period)}</span>
              <BudgetStatusBadge status={editingBudget.status} />
            </div>
          ) : null}
          <div className="grid min-w-0 gap-2">
            <Label>Category</Label>
            <SearchableSelect
              value={budgetForm.category}
              onValueChange={(v) => setBudgetForm((p) => ({ ...p, category: v }))}
              disabled={budgetReadOnly}
              className="w-full min-w-0"
              placeholder="Select category"
              searchPlaceholder="Cari kategori…"
              options={EXPENSE_CATEGORIES.map((c) => ({ value: c, label: c }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="budget-period">Period</Label>
              <Input id="budget-period" type="month" className="min-w-0" value={budgetForm.period} onChange={(e) => setBudgetForm((p) => ({ ...p, period: e.target.value }))} disabled={budgetReadOnly} />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="budget-amount">Budget Amount</Label>
              <AmountInput id="budget-amount" className="min-w-0" value={budgetForm.amount} onValueChange={(amount) => setBudgetForm((p) => ({ ...p, amount }))} placeholder="0" disabled={budgetReadOnly} />
            </div>
          </div>
          {editingBudget ? (
            <UsageBar budget={editingBudget.amount} actual={actualForCategory(store.expenses, editingBudget.category, editingBudget.period)} />
          ) : null}
          <div className="grid min-w-0 gap-2">
            <Label htmlFor="budget-notes">Notes</Label>
            <Textarea id="budget-notes" className="max-h-24 min-w-0 resize-y overflow-y-auto" value={budgetForm.notes} onChange={(e) => setBudgetForm((p) => ({ ...p, notes: e.target.value }))} placeholder="Optional notes" rows={2} disabled={budgetReadOnly} />
          </div>
          {editingBudget && !budgetReadOnly ? (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              <Button type="button" variant="outline" size="sm" onClick={() => apply(setBudgetStatus(store, editingBudget.id, "closed"), "Budget closed")}><LockIcon />Close Budget</Button>
              <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={() => { if (apply(deleteBudget(store, editingBudget.id), "Budget deleted")) onBudgetSheetChange(false) }}><Trash2Icon />Delete</Button>
            </div>
          ) : null}
          {editingBudget?.status === "closed" ? (
            <div className="border-t pt-3">
              <Button type="button" variant="outline" size="sm" onClick={() => apply(setBudgetStatus(store, editingBudget.id, "active"), "Budget reopened")}><RotateCcwIcon />Reopen Budget</Button>
            </div>
          ) : null}
        </form>
      </CreateSheet>

      {/* Expense sheet */}
      <CreateSheet
        open={expenseSheetOpen} onOpenChange={onExpenseSheetChange}
        title={editingExpenseId ? (expenseReadOnly ? "View Expense" : "Edit Expense") : "New Expense"}
        description={expenseReadOnly ? "Approved, paid, and rejected expenses are read-only — reopen to make changes." : "Record an expense, submit it for approval, then mark it paid. Approved / paid expenses count toward budget actuals."}
        footer={expenseReadOnly ? (
          <Button type="button" variant="outline" className="w-full" onClick={() => onExpenseSheetChange(false)}>Close</Button>
        ) : (
          <CreateSheetSubmit form="expense-form"><PlusIcon />{editingExpenseId ? "Save changes" : "Create Expense"}</CreateSheetSubmit>
        )}
      >
        <form id="expense-form" className="grid min-w-0 gap-4" onSubmit={onSaveExpense}>
          {editingExpense ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{editingExpense.title}</span>
              <ExpenseStatusBadge status={editingExpense.status} />
            </div>
          ) : null}
          <div className="grid min-w-0 gap-2">
            <Label htmlFor="expense-title">Title</Label>
            <Input id="expense-title" className="min-w-0" value={expenseForm.title} onChange={(e) => setExpenseForm((p) => ({ ...p, title: e.target.value }))} placeholder="e.g. Warehouse rent — monthly" disabled={expenseReadOnly} />
          </div>
          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="expense-date">Date</Label>
              <Input id="expense-date" type="date" className="min-w-0" value={expenseForm.date} onChange={(e) => setExpenseForm((p) => ({ ...p, date: e.target.value }))} disabled={expenseReadOnly} />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="expense-amount">Amount</Label>
              <AmountInput id="expense-amount" className="min-w-0" value={expenseForm.amount} onValueChange={(amount) => setExpenseForm((p) => ({ ...p, amount }))} placeholder="0" disabled={expenseReadOnly} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label>Category</Label>
              <SearchableSelect
                value={expenseForm.category}
                onValueChange={(v) => setExpenseForm((p) => ({ ...p, category: v }))}
                disabled={expenseReadOnly}
                className="w-full min-w-0"
                placeholder="Select category"
                searchPlaceholder="Cari kategori…"
                options={EXPENSE_CATEGORIES.map((c) => ({ value: c, label: c }))}
              />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label>Paid From</Label>
              <SearchableSelect
                value={expenseForm.paidFrom || undefined}
                onValueChange={(v) => setExpenseForm((p) => ({ ...p, paidFrom: v }))}
                disabled={expenseReadOnly}
                className="w-full min-w-0"
                placeholder="Select account"
                searchPlaceholder="Cari akun…"
                options={paidFromOptions.map((name) => ({ value: name, label: name }))}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="expense-vendor">Vendor / Payee</Label>
              <Input id="expense-vendor" className="min-w-0" value={expenseForm.vendor} onChange={(e) => setExpenseForm((p) => ({ ...p, vendor: e.target.value }))} placeholder="e.g. Harbor Supplies" disabled={expenseReadOnly} />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="expense-submitter">Submitted By</Label>
              <Input id="expense-submitter" className="min-w-0" list="budgeting-employees" value={expenseForm.submittedBy} onChange={(e) => setExpenseForm((p) => ({ ...p, submittedBy: e.target.value }))} placeholder="Employee name" disabled={expenseReadOnly} />
              <datalist id="budgeting-employees">{employeeNames.map((name) => <option key={name} value={name} />)}</datalist>
            </div>
          </div>
          <div className="grid min-w-0 gap-2">
            <Label htmlFor="expense-receipt">Receipt Note</Label>
            <Input id="expense-receipt" className="min-w-0" value={expenseForm.receiptNote} onChange={(e) => setExpenseForm((p) => ({ ...p, receiptNote: e.target.value }))} placeholder="e.g. Invoice INV-2210 attached" disabled={expenseReadOnly} />
          </div>
          <div className="grid min-w-0 gap-2">
            <Label htmlFor="expense-notes">Notes</Label>
            <Textarea id="expense-notes" className="max-h-24 min-w-0 resize-y overflow-y-auto" value={expenseForm.notes} onChange={(e) => setExpenseForm((p) => ({ ...p, notes: e.target.value }))} placeholder="Optional notes" rows={2} disabled={expenseReadOnly} />
          </div>
          {editingExpense ? (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              {canSubmitExpense(editingExpense) ? <Button type="button" variant="outline" size="sm" onClick={() => apply(submitExpense(store, editingExpense.id), "Expense submitted for approval")}><SendIcon />Submit</Button> : null}
              {canApproveExpense(editingExpense) ? <Button type="button" variant="outline" size="sm" onClick={() => apply(approveExpense(store, editingExpense.id), "Expense approved")}><CheckCircle2Icon />Approve</Button> : null}
              {canApproveExpense(editingExpense) ? <Button type="button" variant="outline" size="sm" onClick={() => apply(rejectExpense(store, editingExpense.id), "Expense rejected")}><XCircleIcon />Reject</Button> : null}
              {canMarkPaidExpense(editingExpense) ? <Button type="button" variant="outline" size="sm" onClick={() => markPaid(editingExpense.id)}><WalletIcon />Mark Paid</Button> : null}
              {canReopenExpense(editingExpense) ? <Button type="button" variant="outline" size="sm" onClick={() => apply(reopenExpense(store, editingExpense.id), "Expense reopened as draft")}><RotateCcwIcon />Reopen</Button> : null}
              {canDeleteExpense(editingExpense) ? <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={() => { if (apply(deleteExpense(store, editingExpense.id), "Expense deleted")) onExpenseSheetChange(false) }}><Trash2Icon />Delete</Button> : null}
            </div>
          ) : null}
        </form>
      </CreateSheet>
    </div>
  )
}
