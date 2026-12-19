"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  BanknoteIcon, CheckCircle2Icon, ClockIcon, DownloadIcon, EllipsisVerticalIcon,
  HourglassIcon, PlusIcon, PrinterIcon, RotateCcwIcon, Trash2Icon, UsersIcon,
  WalletIcon, XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import { CompanyPrintHeader } from "@/components/company-print-header"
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@starter/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import {
  ATTENDANCE_STORAGE_KEY, loadAttendanceStore, type AttendanceLeavesStore,
} from "@/lib/attendance-store"
import { formatMoney } from "@/lib/currency-settings"
import { EMPLOYEES_STORAGE_KEY, loadEmployees, type Employee } from "@/lib/employees-store"
import {
  absentDaysInPeriod, approvePayrollRun, buildPayrollLines, cancelPayrollRun,
  computePayrollLine, currentPeriod, deletePayrollRun, loadPayrollStore, payPayrollRun,
  payrollRunStatusLabel, periodLabel, periodRange, persistPayrollStore, reopenPayrollRun,
  runTotals, salaryConfigFor, unpaidLeaveDaysInPeriod, updatePayrollLine, upsertSalaryConfig,
  createPayrollRun, payrollJournalAmounts, BPJS_KESEHATAN_CAP, OT_DIVISOR, OT_MULTIPLIER, PAYROLL_STORAGE_KEY,
  PAYROLL_UPDATED_EVENT, PAYROLL_RUN_STATUSES, WORKING_DAYS_PER_MONTH, JKK_RATE_OPTIONS,
  normalizePayrollSettings, taxYearToDate, updatePayrollSettings,
  type PayrollLine, type PayrollRun, type PayrollRunStatus, type PayrollStore,
} from "@/lib/payroll-store"
import { PTKP_STATUSES, isPtkpStatus, type PtkpStatus } from "@/lib/pph21-ter"
import {
  getApprovedHoursByEmployee, loadTimesheetStore, TIMESHEET_STORAGE_KEY,
  type TimesheetEntry,
} from "@/lib/timesheet-store"
import { downloadCsv } from "@/lib/valuation-store"
import { businessDate } from "@/lib/business-day"
import { postPayrollRunToGl } from "@/lib/ops-gl-bridge"
import { postCashBankMovement } from "@/lib/cash-bank-posting"
import { RowDetailButton } from "@/components/row-detail-button"

const runHelper = createResourceColumnHelper<PayrollRun>()
const lineHelper = createResourceColumnHelper<PayrollLine>()

type ConfigRow = {
  id: string
  employeeId: string
  employeeName: string
  department: string
  title: string
  status: string
  baseSalary: number
  transportAllowance: number
  mealAllowance: number
  otherAllowance: number
  ptkpStatus: PtkpStatus
  hasConfig: boolean
}
const configHelper = createResourceColumnHelper<ConfigRow>()

type SheetMode = "run" | "line" | "config" | "settings"
type MoneyForm = {
  baseSalary: string; transportAllowance: string; mealAllowance: string; otherAllowance: string
  overtimeHours: string; bonus: string; unpaidLeaveDays: string; otherDeduction: string
}

function fmtDate(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00`)
  return Number.isNaN(d.getTime()) ? dateStr : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
}
function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "?"
}
function pct(rate: number): string {
  return `${(rate * 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`
}
function num(v: string): number { const n = Number(v); return Number.isFinite(n) ? n : 0 }
function moneyNum(v: string): number {
  const n = parseNominalInput(v)
  return Number.isFinite(n) ? n : 0
}

function EmployeeCell({ name, department, title }: { name: string; department: string; title?: string }) {
  return (
    <div className="flex min-w-40 items-center gap-2.5">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-medium text-primary" aria-hidden>{initials(name)}</div>
      <div className="grid min-w-0">
        <span className="truncate font-medium">{name}</span>
        <span className="truncate text-xs text-muted-foreground">{[department, title].filter(Boolean).join(" · ") || "—"}</span>
      </div>
    </div>
  )
}

function RunStatusBadge({ status }: { status: PayrollRunStatus }) {
  const label = payrollRunStatusLabel(status)
  if (status === "paid") return <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"><CheckCircle2Icon className="size-3.5" />{label}</Badge>
  if (status === "approved") return <Badge variant="outline" className="gap-1 border-sky-500/25 bg-sky-500/10 px-1.5 text-sky-700 dark:text-sky-400"><CheckCircle2Icon className="size-3.5" />{label}</Badge>
  if (status === "cancelled") return <Badge variant="outline" className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"><XCircleIcon className="size-3.5" />{label}</Badge>
  return <Badge variant="outline" className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"><HourglassIcon className="size-3.5" />{label}</Badge>
}

/** Print-only payslip — only this root is visible when printing (global print CSS). */
function PayslipPrintDocument({ run, line }: { run: PayrollRun; line: PayrollLine }) {
  const earnings: [string, number][] = [
    ["Base salary", line.baseSalary],
    ["Transport allowance", line.transportAllowance],
    ["Meal allowance", line.mealAllowance],
    ["Other allowance", line.otherAllowance],
    [`Overtime (${line.overtimeHours}h × ${formatMoney(line.overtimeRate)}/h)`, line.overtimePay],
    ["Bonus", line.bonus],
  ]
  const deductions: [string, number][] = [
    [line.terRate === null ? "PPh 21 (annual recalculation, December)" : `PPh 21 (TER ${pct(line.terRate)} × ${formatMoney(line.taxBruto)})`, line.tax],
    [`BPJS Kesehatan (employee 1%)`, line.bpjsKesehatan],
    [`BPJS JHT (employee 2%)`, line.bpjsJht],
    [`BPJS JP (employee 1%)`, line.bpjsJp],
    [`Unpaid leave (${line.unpaidLeaveDays} day${line.unpaidLeaveDays === 1 ? "" : "s"})`, line.unpaidLeaveDeduction],
    ["Other deduction", line.otherDeduction],
  ]
  return (
    <div data-print-root className="hidden print:block">
      <CompanyPrintHeader title="Payslip / Slip Gaji" subtitle={`${run.number} · ${periodLabel(run.period)} · ${payrollRunStatusLabel(run.status)}`} />
      <div className="flex flex-col gap-5 text-sm">
        <div className="flex items-start justify-between gap-6">
          <div>
            <p className="text-xs tracking-wide text-muted-foreground uppercase">Employee</p>
            <p className="text-xl font-semibold">{line.employeeName}</p>
            <p className="text-xs text-muted-foreground">{line.title} · {line.department}</p>
          </div>
          <div className="text-right">
            <p className="text-xs tracking-wide text-muted-foreground uppercase">Payroll Run</p>
            <p className="font-semibold">{run.number}</p>
            <p className="text-xs text-muted-foreground">Period: {periodLabel(run.period)} ({run.period}) · Pay date: {fmtDate(run.payDate)}</p>
            <p className="text-xs text-muted-foreground">Absent days (info): {line.absentDays} · Unpaid leave days: {line.unpaidLeaveDays}</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-6">
          <table className="w-full border-collapse self-start">
            <thead><tr className="border-b-2 text-left text-xs tracking-wide uppercase"><th className="py-2 pr-2">Earnings</th><th className="py-2 text-right">Amount</th></tr></thead>
            <tbody>
              {earnings.map(([label, v]) => (
                <tr key={label} className="border-b"><td className="py-1.5 pr-2">{label}</td><td className="py-1.5 text-right tabular-nums">{formatMoney(v)}</td></tr>
              ))}
              <tr className="font-semibold"><td className="py-2 pr-2">Gross pay</td><td className="py-2 text-right tabular-nums">{formatMoney(line.gross)}</td></tr>
            </tbody>
          </table>
          <table className="w-full border-collapse self-start">
            <thead><tr className="border-b-2 text-left text-xs tracking-wide uppercase"><th className="py-2 pr-2">Deductions</th><th className="py-2 text-right">Amount</th></tr></thead>
            <tbody>
              {deductions.map(([label, v]) => (
                <tr key={label} className="border-b"><td className="py-1.5 pr-2">{label}</td><td className="py-1.5 text-right tabular-nums">−{formatMoney(v)}</td></tr>
              ))}
              <tr className="font-semibold"><td className="py-2 pr-2">Total deductions</td><td className="py-2 text-right tabular-nums">−{formatMoney(line.totalDeductions)}</td></tr>
              {line.taxRefund > 0 ? <tr><td className="py-1.5 pr-2">PPh 21 over-withheld, refunded</td><td className="py-1.5 text-right tabular-nums">+{formatMoney(line.taxRefund)}</td></tr> : null}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between border-2 border-black/70 px-4 py-3">
          <span className="text-base font-semibold">Net pay (take-home)</span>
          <span className="text-xl font-bold tabular-nums">{formatMoney(line.net)}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          PTKP {line.ptkpStatus}. PPh 21 per PP 58/2023 (TER, Jan–Nov) and Pasal 17 annual recalculation in December; verify with your tax consultant.
          Overtime = (base ÷ {OT_DIVISOR}) × {OT_MULTIPLIER}; unpaid leave = base ÷ {WORKING_DAYS_PER_MONTH} per day. Absent days are informational only.
        </p>
        <div className="mt-6 flex items-end justify-between gap-6 text-xs text-muted-foreground">
          <div className="w-56 text-center"><div className="mb-10 border-b" /><p>Prepared by HR / Payroll</p></div>
          <div className="w-56 text-center"><div className="mb-10 border-b" /><p>Employee acknowledgement — {line.employeeName}</p></div>
        </div>
      </div>
    </div>
  )
}

function emptyMoneyForm(): MoneyForm {
  return { baseSalary: "", transportAllowance: "", mealAllowance: "", otherAllowance: "", overtimeHours: "", bonus: "", unpaidLeaveDays: "", otherDeduction: "" }
}

export function PayrollPage() {
  const [store, setStore] = useState<PayrollStore>({ runs: [], salaryConfigs: [] })
  const [employees, setEmployees] = useState<Employee[]>([])
  const [timesheets, setTimesheets] = useState<TimesheetEntry[]>([])
  const [attendanceStore, setAttendanceStore] = useState<AttendanceLeavesStore>({ attendance: [], leaves: [], entitlements: [] })
  const [activeTab, setActiveTab] = useState("runs")
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)

  const [runQuery, setRunQuery] = useState("")
  const [runStatusFilters, setRunStatusFilters] = useState<string[]>([])
  const [lineQuery, setLineQuery] = useState("")
  const [configQuery, setConfigQuery] = useState("")

  const [sheetOpen, setSheetOpen] = useState(false)
  const [sheetMode, setSheetMode] = useState<SheetMode>("run")
  const [editingLineId, setEditingLineId] = useState<string | null>(null)
  const [editingConfigEmployeeId, setEditingConfigEmployeeId] = useState<string | null>(null)
  const [runForm, setRunForm] = useState(() => ({ period: currentPeriod(), payDate: `${currentPeriod()}-25` }))
  const [moneyForm, setMoneyForm] = useState<MoneyForm>(emptyMoneyForm)
  const [ptkpForm, setPtkpForm] = useState<PtkpStatus>("TK/0")
  const [settingsForm, setSettingsForm] = useState<{ jkkRate: string; jpWageCap: string; paidFromKind: "cash" | "bank" }>({ jkkRate: String(JKK_RATE_OPTIONS[0]), jpWageCap: "", paidFromKind: "cash" })
  const payrollSettings = useMemo(() => normalizePayrollSettings(store.settings), [store.settings])
  const [printing, setPrinting] = useState<{ run: PayrollRun; line: PayrollLine } | null>(null)

  function reloadSources() {
    setEmployees(loadEmployees())
    try { setTimesheets(loadTimesheetStore().entries) } catch { setTimesheets([]) }
    try { setAttendanceStore(loadAttendanceStore()) } catch { setAttendanceStore({ attendance: [], leaves: [], entitlements: [] }) }
  }

  useEffect(() => {
    const loaded = loadPayrollStore()
    setStore(loaded)
    setSelectedRunId((prev) => prev ?? loaded.runs.find((r) => r.period === currentPeriod())?.id ?? loaded.runs[0]?.id ?? null)
    reloadSources()
  }, [])
  useEffect(() => {
    const reload = () => { setStore(loadPayrollStore()); reloadSources() }
    const onStorage = (e: StorageEvent) => {
      if ([PAYROLL_STORAGE_KEY, EMPLOYEES_STORAGE_KEY, TIMESHEET_STORAGE_KEY, ATTENDANCE_STORAGE_KEY].includes(e.key ?? "") || e.key === null) reload()
    }
    window.addEventListener("storage", onStorage)
    window.addEventListener(PAYROLL_UPDATED_EVENT, reload)
    return () => { window.removeEventListener("storage", onStorage); window.removeEventListener(PAYROLL_UPDATED_EVENT, reload) }
  }, [])

  const sortedRuns = useMemo(
    () => [...store.runs].sort((a, b) => b.period.localeCompare(a.period) || b.createdAt.localeCompare(a.createdAt)),
    [store.runs],
  )
  const selectedRun = useMemo(
    () => sortedRuns.find((r) => r.id === selectedRunId) ?? sortedRuns[0] ?? null,
    [sortedRuns, selectedRunId],
  )
  const selectedTotals = useMemo(() => (selectedRun ? runTotals(selectedRun) : null), [selectedRun])

  /* ---------------- Summary cards (reference run) ---------------- */
  const referenceRun = useMemo(() => {
    const live = sortedRuns.filter((r) => r.status !== "cancelled")
    return live.find((r) => r.period === currentPeriod()) ?? live[0] ?? null
  }, [sortedRuns])
  const referenceTotals = useMemo(() => (referenceRun ? runTotals(referenceRun) : null), [referenceRun])
  const draftRuns = useMemo(() => store.runs.filter((r) => r.status === "draft"), [store.runs])
  const draftNet = draftRuns.reduce((s, r) => s + runTotals(r).net, 0)
  const summaryCards = [
    {
      label: referenceRun ? `Total Net Payroll — ${periodLabel(referenceRun.period)}` : "Total Net Payroll",
      value: referenceTotals ? formatMoney(referenceTotals.net) : "—",
      hint: referenceRun ? `${referenceRun.number} · ${payrollRunStatusLabel(referenceRun.status)} · pay date ${fmtDate(referenceRun.payDate)}` : "Generate a run to start",
      icon: BanknoteIcon,
    },
    {
      label: "Employees in Run", value: referenceTotals ? String(referenceTotals.employees) : "—",
      hint: referenceRun ? `gross ${referenceTotals ? formatMoney(referenceTotals.gross) : "—"} · deductions ${referenceTotals ? formatMoney(referenceTotals.totalDeductions) : "—"}` : "no run selected",
      icon: UsersIcon,
    },
    {
      label: "Total Overtime Pay", value: referenceTotals ? formatMoney(referenceTotals.overtimePay) : "—",
      hint: referenceTotals ? `${referenceTotals.overtimeHours} approved OT hour${referenceTotals.overtimeHours === 1 ? "" : "s"} in ${referenceRun?.number ?? "run"}` : "approved timesheet OT only",
      icon: ClockIcon,
    },
    {
      label: "Pending (Draft Runs)", value: String(draftRuns.length),
      hint: draftRuns.length ? `${formatMoney(draftNet)} net waiting for approval` : "no draft runs waiting",
      icon: HourglassIcon,
    },
  ]

  /* ---------------- Filtering ---------------- */
  const runQueryFiltered = useMemo(() => {
    const q = runQuery.trim().toLowerCase()
    if (!q) return sortedRuns
    return sortedRuns.filter((r) => [r.number, r.period, periodLabel(r.period), payrollRunStatusLabel(r.status), r.payDate].join(" ").toLowerCase().includes(q))
  }, [sortedRuns, runQuery])
  const runStatusFacets = useMemo(() => computeFacetCounts(runQueryFiltered, (r) => r.status), [runQueryFiltered])
  const filteredRuns = useMemo(
    () => runQueryFiltered.filter((r) => runStatusFilters.length === 0 || runStatusFilters.includes(r.status)),
    [runQueryFiltered, runStatusFilters],
  )
  const filteredLines = useMemo(() => {
    const lines = selectedRun?.lines ?? []
    const q = lineQuery.trim().toLowerCase()
    if (!q) return lines
    return lines.filter((l) => [l.employeeName, l.department, l.title].join(" ").toLowerCase().includes(q))
  }, [selectedRun, lineQuery])
  const configRows: ConfigRow[] = useMemo(
    () => employees
      .filter((e) => e.status !== "terminated")
      .map((e) => {
        const c = salaryConfigFor(store.salaryConfigs, e.id)
        return {
          id: e.id, employeeId: e.id, employeeName: e.name, department: e.department, title: e.title,
          status: e.status, baseSalary: c.baseSalary, transportAllowance: c.transportAllowance,
          mealAllowance: c.mealAllowance, otherAllowance: c.otherAllowance, ptkpStatus: c.ptkpStatus,
          hasConfig: store.salaryConfigs.some((x) => x.employeeId === e.id),
        }
      })
      .sort((a, b) => a.employeeName.localeCompare(b.employeeName)),
    [employees, store.salaryConfigs],
  )
  const filteredConfigs = useMemo(() => {
    const q = configQuery.trim().toLowerCase()
    if (!q) return configRows
    return configRows.filter((r) => `${r.employeeName} ${r.department} ${r.title}`.toLowerCase().includes(q))
  }, [configRows, configQuery])

  /* ---------------- Generate preview (for the chosen period) ---------------- */
  const activeEmployees = useMemo(() => employees.filter((e) => e.status === "active"), [employees])
  const generatePreview = useMemo(() => {
    const range = periodRange(runForm.period || currentPeriod())
    let approved: ReturnType<typeof getApprovedHoursByEmployee> = []
    try { approved = getApprovedHoursByEmployee(timesheets, range) } catch { approved = [] }
    const otHours = approved.reduce((s, r) => s + r.overtimeHours, 0)
    const unpaid = activeEmployees.reduce((s, e) => s + unpaidLeaveDaysInPeriod(attendanceStore.leaves, e.id, runForm.period), 0)
    return { employees: activeEmployees.length, otHours: Math.round(otHours * 10) / 10, unpaidDays: unpaid }
  }, [timesheets, attendanceStore, runForm.period, activeEmployees])

  /* ---------------- Mutations ---------------- */
  function commit(next: PayrollStore, success?: string) {
    setStore(next)
    if (!persistPayrollStore(next)) toast.error("Could not save — storage may be full")
    else if (success) toast.success(success)
  }
  function apply(result: PayrollStore | { error: string }, ok: string): boolean {
    if ("error" in result) { toast.error(result.error); return false }
    commit(result, ok); return true
  }

  /** #219: marking a run paid also books Beban Gaji / Kas / withholdings in the GL. */
  function payRun(run: PayrollRun) {
    const done = apply(payPayrollRun(store, run.id), `${run.number} marked as paid`)
    if (!done) return
    const { expense, net } = payrollJournalAmounts(run) // includes employer BPJS (#220)
    const gl = postPayrollRunToGl({
      runNumber: run.number,
      expense,
      netPaid: net,
      paidFromKind: payrollSettings.paidFromKind,
      date: run.payDate,
    })
    if (!gl.ok) toast.error(`Marked paid, but the GL journal failed: ${gl.error}`)
    // #226: the net pay also leaves the Kas & Bank account.
    const cb = postCashBankMovement({
      kind: payrollSettings.paidFromKind, direction: "out", amount: net,
      ref: `PAYROLL ${run.number}`, memo: `Gaji ${run.number} · ${periodLabel(run.period)}`, date: run.payDate,
    })
    if (!cb.ok) toast.message(cb.error)
  }

  function resetSheet() {
    setEditingLineId(null); setEditingConfigEmployeeId(null); setSheetMode("run"); setMoneyForm(emptyMoneyForm())
  }
  function onSheetOpenChange(open: boolean) { setSheetOpen(open); if (!open) resetSheet() }
  function openCreateRun() {
    const period = currentPeriod()
    setSheetMode("run"); setRunForm({ period, payDate: `${period}-25` }); setSheetOpen(true)
  }
  function viewRun(run: PayrollRun) { setSelectedRunId(run.id); setActiveTab("detail") }
  async function onPrintPayslip(run: PayrollRun, line: PayrollLine) {
    if (sheetOpen) onSheetOpenChange(false)
    const { flushSync } = await import("react-dom")
    const { printPrintRootAfterPaint } = await import("@/lib/browser-print")
    flushSync(() => setPrinting({ run, line }))
    toast.message("Opening print preview…", { description: `${line.employeeName} — ${run.number} payslip.` })
    const result = await printPrintRootAfterPaint({
      title: `Payslip ${run.number}`,
      getRoot: () => document.querySelector("[data-print-root]"),
    })
    if (!result.ok) {
      toast.error(result.error)
      setPrinting(null)
    } else if (result.mode !== "same-window") {
      window.setTimeout(() => setPrinting(null), 800)
    }
  }

  const editingLine = editingLineId && selectedRun ? selectedRun.lines.find((l) => l.id === editingLineId) ?? null : null
  const editingConfigRow = editingConfigEmployeeId ? configRows.find((r) => r.employeeId === editingConfigEmployeeId) ?? null : null

  const linePreview = useMemo(() => {
    if (sheetMode !== "line" || !editingLine) return null
    return computePayrollLine({
      employeeId: editingLine.employeeId, employeeName: editingLine.employeeName,
      department: editingLine.department, title: editingLine.title, absentDays: editingLine.absentDays,
      ptkpStatus: editingLine.ptkpStatus, period: selectedRun?.period, settings: payrollSettings,
      taxYtd: selectedRun ? taxYearToDate(store.runs, editingLine.employeeId, selectedRun.period, selectedRun.id) : undefined,
      baseSalary: moneyNum(moneyForm.baseSalary), transportAllowance: moneyNum(moneyForm.transportAllowance),
      mealAllowance: moneyNum(moneyForm.mealAllowance), otherAllowance: moneyNum(moneyForm.otherAllowance),
      overtimeHours: num(moneyForm.overtimeHours), bonus: moneyNum(moneyForm.bonus),
      unpaidLeaveDays: num(moneyForm.unpaidLeaveDays), otherDeduction: moneyNum(moneyForm.otherDeduction),
    })
  }, [sheetMode, editingLine, moneyForm, selectedRun, payrollSettings, store.runs])

  function openEditLine(line: PayrollLine) {
    setSheetMode("line"); setEditingLineId(line.id)
    setMoneyForm({
      baseSalary: formatNominalDisplay(line.baseSalary), transportAllowance: formatNominalDisplay(line.transportAllowance),
      mealAllowance: formatNominalDisplay(line.mealAllowance), otherAllowance: formatNominalDisplay(line.otherAllowance),
      overtimeHours: String(line.overtimeHours), bonus: formatNominalDisplay(line.bonus),
      unpaidLeaveDays: String(line.unpaidLeaveDays), otherDeduction: formatNominalDisplay(line.otherDeduction),
    })
    setSheetOpen(true)
  }
  function openEditConfig(row: ConfigRow) {
    setSheetMode("config"); setEditingConfigEmployeeId(row.employeeId)
    setMoneyForm({
      ...emptyMoneyForm(),
      baseSalary: formatNominalDisplay(row.baseSalary), transportAllowance: formatNominalDisplay(row.transportAllowance),
      mealAllowance: formatNominalDisplay(row.mealAllowance), otherAllowance: formatNominalDisplay(row.otherAllowance),
    })
    setPtkpForm(row.ptkpStatus)
    setSheetOpen(true)
  }
  function openSettings() {
    setSheetMode("settings")
    setSettingsForm({ jkkRate: String(payrollSettings.jkkRate), jpWageCap: formatNominalDisplay(payrollSettings.jpWageCap), paidFromKind: payrollSettings.paidFromKind })
    setSheetOpen(true)
  }

  function onSave(e: FormEvent) {
    e.preventDefault()
    if (sheetMode === "run") {
      const period = runForm.period
      const range = periodRange(period)
      let approved: ReturnType<typeof getApprovedHoursByEmployee> = []
      try { approved = getApprovedHoursByEmployee(timesheets, range) } catch { approved = [] }
      const lines = buildPayrollLines(activeEmployees, store.salaryConfigs, {
        overtimeHoursByEmployee: new Map(approved.map((r) => [r.employeeId, r.overtimeHours])),
        unpaidLeaveDaysByEmployee: new Map(activeEmployees.map((emp) => [emp.id, unpaidLeaveDaysInPeriod(attendanceStore.leaves, emp.id, period)])),
        absentDaysByEmployee: new Map(activeEmployees.map((emp) => [emp.id, absentDaysInPeriod(attendanceStore.attendance, emp.id, period)])),
      }, { period, settings: payrollSettings, runs: store.runs })
      const result = createPayrollRun(store, { period, payDate: runForm.payDate, lines })
      if ("error" in result) { toast.error(result.error); return }
      commit(result, `Payroll run generated for ${periodLabel(period)} — ${lines.length} payslip${lines.length === 1 ? "" : "s"}`)
      const created = result.runs[0]
      if (created) { setSelectedRunId(created.id); setActiveTab("detail") }
      onSheetOpenChange(false)
      return
    }
    if (sheetMode === "line") {
      if (!selectedRun || !editingLineId) return
      const ok = apply(updatePayrollLine(store, selectedRun.id, editingLineId, {
        baseSalary: moneyNum(moneyForm.baseSalary), transportAllowance: moneyNum(moneyForm.transportAllowance),
        mealAllowance: moneyNum(moneyForm.mealAllowance), otherAllowance: moneyNum(moneyForm.otherAllowance),
        overtimeHours: num(moneyForm.overtimeHours), bonus: moneyNum(moneyForm.bonus),
        unpaidLeaveDays: num(moneyForm.unpaidLeaveDays), otherDeduction: moneyNum(moneyForm.otherDeduction),
      }), "Payslip line recalculated")
      if (ok) onSheetOpenChange(false)
      return
    }
    if (sheetMode === "settings") {
      const cap = moneyNum(settingsForm.jpWageCap)
      if (cap <= 0) { toast.error("Enter the JP wage cap from the current BPJS Ketenagakerjaan notice"); return }
      commit(updatePayrollSettings(store, { jkkRate: Number(settingsForm.jkkRate), jpWageCap: cap, paidFromKind: settingsForm.paidFromKind }), "Payroll settings saved — draft runs recalculated")
      onSheetOpenChange(false)
      return
    }
    if (!editingConfigEmployeeId) return
    commit(upsertSalaryConfig(store, {
      employeeId: editingConfigEmployeeId,
      baseSalary: moneyNum(moneyForm.baseSalary), transportAllowance: moneyNum(moneyForm.transportAllowance),
      mealAllowance: moneyNum(moneyForm.mealAllowance), otherAllowance: moneyNum(moneyForm.otherAllowance),
      ptkpStatus: ptkpForm,
    }), "Salary config saved — applies to the next generated run")
    onSheetOpenChange(false)
  }

  function onBulkDeleteRuns(ids: string[]) {
    let next = store; let removed = 0
    for (const id of ids) { const r = deletePayrollRun(next, id); if ("error" in r) continue; next = r; removed += 1 }
    if (removed === 0) { toast.error("Only draft or cancelled runs can be deleted"); return }
    commit(next, `Removed ${removed} run${removed > 1 ? "s" : ""}`)
  }

  function onExportCsv() {
    const stamp = businessDate(new Date())
    if (activeTab === "detail") {
      if (!selectedRun) { toast.error("Select a payroll run first"); return }
      downloadCsv(`payroll-${selectedRun.number}-${stamp}.csv`,
        ["Run", "Periode", "Karyawan", "Departemen", "Jabatan", "PTKP", "Gaji Pokok", "Tunjangan Transport", "Tunjangan Makan", "Tunjangan Lain", "Jam Lembur", "Tarif Lembur", "Upah Lembur", "Bonus", "Bruto", "Bruto PPh 21", "Tarif TER", "PPh 21", "Restitusi PPh 21", "BPJS Kesehatan", "BPJS JHT", "BPJS JP", "Iuran BPJS Perusahaan", "Hari Cuti Tanpa Gaji", "Potongan Cuti Tanpa Gaji", "Potongan Lain", "Total Potongan", "Gaji Bersih", "Hari Absen (info)"],
        filteredLines.map((l) => [selectedRun.number, selectedRun.period, l.employeeName, l.department, l.title, l.ptkpStatus, l.baseSalary, l.transportAllowance, l.mealAllowance, l.otherAllowance, l.overtimeHours, l.overtimeRate, l.overtimePay, l.bonus, l.gross, l.taxBruto, l.terRate === null ? "Pasal 17 (Desember)" : pct(l.terRate), l.tax, l.taxRefund, l.bpjsKesehatan, l.bpjsJht, l.bpjsJp, l.employerContributions, l.unpaidLeaveDays, l.unpaidLeaveDeduction, l.otherDeduction, l.totalDeductions, l.net, l.absentDays]),
        { title: `Penggajian — Slip Gaji ${selectedRun.number} (${periodLabel(selectedRun.period)})` })
      toast.success(`Exported ${filteredLines.length} payslip line${filteredLines.length === 1 ? "" : "s"}`)
      return
    }
    if (activeTab === "config") {
      downloadCsv(`salary-config-${stamp}.csv`,
        ["Karyawan", "Departemen", "Jabatan", "Status", "PTKP", "Gaji Pokok", "Tunjangan Transport", "Tunjangan Makan", "Tunjangan Lain"],
        filteredConfigs.map((r) => [r.employeeName, r.department, r.title, r.status, r.ptkpStatus, r.baseSalary, r.transportAllowance, r.mealAllowance, r.otherAllowance]),
        { title: "Penggajian — Konfigurasi Gaji" })
      toast.success(`Exported ${filteredConfigs.length} salary config row${filteredConfigs.length === 1 ? "" : "s"}`)
      return
    }
    downloadCsv(`payroll-runs-${stamp}.csv`,
      ["Nomor", "Periode", "Tanggal Bayar", "Status", "Jumlah Karyawan", "Bruto", "Potongan", "Bersih"],
      filteredRuns.map((r) => { const t = runTotals(r); return [r.number, r.period, r.payDate, payrollRunStatusLabel(r.status), t.employees, t.gross, t.totalDeductions, t.net] }),
      { title: "Penggajian — Run Penggajian" })
    toast.success(`Exported ${filteredRuns.length} payroll run${filteredRuns.length === 1 ? "" : "s"}`)
  }

  /* ---------------- Columns ---------------- */
  const runColumns = useMemo(() => runHelper.columns([
    ...resourceBaseColumns<PayrollRun>(),
    runHelper.accessor("number", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Run" />,
      cell: ({ row }) => (
        <div className="grid">
          <RowDetailButton className="font-medium" onOpen={() => viewRun(row.original)}>{row.original.number}</RowDetailButton>
          <span className="text-xs text-muted-foreground">{periodLabel(row.original.period)}</span>
        </div>
      ),
    }),
    runHelper.accessor("period", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Period" />,
      cell: ({ row }) => <span className="tabular-nums">{row.original.period}</span>,
    }),
    runHelper.accessor("payDate", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Pay Date" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{fmtDate(row.original.payDate)}</span>,
    }),
    runHelper.accessor("status", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />,
      cell: ({ row }) => <RunStatusBadge status={row.original.status} />,
    }),
    runHelper.display({
      id: "employees", header: ({ column }) => <ResourceColumnHeader column={column} title="Employees" />,
      cell: ({ row }) => <span className="tabular-nums">{runTotals(row.original).employees}</span>,
    }),
    runHelper.display({
      id: "net", header: ({ column }) => <ResourceColumnHeader column={column} title="Net Payroll" />,
      cell: ({ row }) => {
        const t = runTotals(row.original)
        return (
          <div className="grid">
            <span className="font-medium tabular-nums">{formatMoney(t.net)}</span>
            <span className="text-xs tabular-nums text-muted-foreground">gross {formatMoney(t.gross)}</span>
          </div>
        )
      },
    }),
    runHelper.display({
      id: "actions",
      cell: ({ row }) => {
        const run = row.original
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}><EllipsisVerticalIcon /><span className="sr-only">Open menu</span></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={() => viewRun(run)}>View payslips</DropdownMenuItem>
              {run.status === "draft" ? <DropdownMenuItem onClick={() => apply(approvePayrollRun(store, run.id), `${run.number} approved — lines locked`)}><CheckCircle2Icon className="size-3.5" />Approve</DropdownMenuItem> : null}
              {run.status === "approved" ? <DropdownMenuItem onClick={() => { setSelectedRunId(run.id); payRun(run) }}><WalletIcon className="size-3.5" />Mark as Paid</DropdownMenuItem> : null}
              {run.status === "approved" ? <DropdownMenuItem onClick={() => apply(reopenPayrollRun(store, run.id), `${run.number} reopened as draft`)}><RotateCcwIcon className="size-3.5" />Reopen as draft</DropdownMenuItem> : null}
              {run.status === "draft" || run.status === "approved" ? <DropdownMenuItem onClick={() => apply(cancelPayrollRun(store, run.id), `${run.number} cancelled`)}><XCircleIcon className="size-3.5" />Cancel run</DropdownMenuItem> : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={run.status !== "draft" && run.status !== "cancelled"} onClick={() => apply(deletePayrollRun(store, run.id), "Payroll run deleted")}><Trash2Icon className="size-3.5" />Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    }),
  ]), [store]) // eslint-disable-line react-hooks/exhaustive-deps

  const lineColumns = useMemo(() => lineHelper.columns([
    ...resourceBaseColumns<PayrollLine>(),
    lineHelper.display({
      id: "employee", header: ({ column }) => <ResourceColumnHeader column={column} title="Employee" />,
      cell: ({ row }) => <EmployeeCell name={row.original.employeeName} department={row.original.department} title={row.original.title} />,
    }),
    lineHelper.accessor("baseSalary", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Base" />,
      cell: ({ row }) => <span className="tabular-nums">{formatMoney(row.original.baseSalary)}</span>,
    }),
    lineHelper.display({
      id: "allowances", header: ({ column }) => <ResourceColumnHeader column={column} title="Allowances" />,
      cell: ({ row }) => {
        const l = row.original
        return <span className="tabular-nums text-muted-foreground">{formatMoney(l.transportAllowance + l.mealAllowance + l.otherAllowance)}</span>
      },
    }),
    lineHelper.display({
      id: "overtime", header: ({ column }) => <ResourceColumnHeader column={column} title="Overtime" />,
      cell: ({ row }) => (
        <div className="grid">
          <span className="tabular-nums">{formatMoney(row.original.overtimePay)}</span>
          <span className="text-xs tabular-nums text-muted-foreground">{row.original.overtimeHours}h approved</span>
        </div>
      ),
    }),
    lineHelper.accessor("gross", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Gross" />,
      cell: ({ row }) => <span className="tabular-nums">{formatMoney(row.original.gross)}</span>,
    }),
    lineHelper.display({
      id: "deductions", header: ({ column }) => <ResourceColumnHeader column={column} title="Deductions" />,
      cell: ({ row }) => (
        <div className="grid">
          <span className="tabular-nums text-muted-foreground">−{formatMoney(row.original.totalDeductions)}</span>
          <span className="text-xs tabular-nums text-muted-foreground">
            PPh 21 {formatMoney(row.original.tax)}{row.original.terRate === null ? " (Dec)" : ` (TER ${pct(row.original.terRate)})`} · BPJS {formatMoney(row.original.bpjsEmployee)}
            {row.original.taxRefund > 0 ? ` · refund +${formatMoney(row.original.taxRefund)}` : ""}
          </span>
        </div>
      ),
    }),
    lineHelper.accessor("net", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Net Pay" />,
      cell: ({ row }) => <span className="font-medium tabular-nums">{formatMoney(row.original.net)}</span>,
    }),
    lineHelper.display({
      id: "attendance", header: ({ column }) => <ResourceColumnHeader column={column} title="Attendance (info)" />,
      cell: ({ row }) => (
        <span className="text-xs tabular-nums text-muted-foreground">
          {row.original.absentDays} absent · {row.original.unpaidLeaveDays} unpaid
          {row.original.unpaidLeaveDeduction > 0 ? ` (−${formatMoney(row.original.unpaidLeaveDeduction)})` : ""}
        </span>
      ),
    }),
    lineHelper.display({
      id: "actions",
      cell: ({ row }) => {
        const line = row.original
        if (!selectedRun) return null
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}><EllipsisVerticalIcon /><span className="sr-only">Open menu</span></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={() => onPrintPayslip(selectedRun, line)}><PrinterIcon className="size-3.5" />Print payslip</DropdownMenuItem>
              {selectedRun.status === "draft" ? <DropdownMenuItem onClick={() => openEditLine(line)}>Edit line</DropdownMenuItem> : null}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    }),
  ]), [selectedRun]) // eslint-disable-line react-hooks/exhaustive-deps

  const configColumns = useMemo(() => configHelper.columns([
    ...resourceBaseColumns<ConfigRow>(),
    configHelper.display({
      id: "employee", header: ({ column }) => <ResourceColumnHeader column={column} title="Employee" />,
      cell: ({ row }) => <EmployeeCell name={row.original.employeeName} department={row.original.department} title={row.original.title} />,
    }),
    configHelper.accessor("baseSalary", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Base Salary" />,
      cell: ({ row }) => row.original.hasConfig
        ? <span className="font-medium tabular-nums">{formatMoney(row.original.baseSalary)}</span>
        : <span className="text-muted-foreground">Not set</span>,
    }),
    configHelper.display({
      id: "defaults", header: ({ column }) => <ResourceColumnHeader column={column} title="Default Allowances" />,
      cell: ({ row }) => (
        <span className="text-xs tabular-nums text-muted-foreground">
          transport {formatMoney(row.original.transportAllowance)} · meal {formatMoney(row.original.mealAllowance)} · other {formatMoney(row.original.otherAllowance)}
        </span>
      ),
    }),
    configHelper.accessor("ptkpStatus", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="PTKP" />,
      cell: ({ row }) => <span className="tabular-nums">{row.original.ptkpStatus}</span>,
    }),
    configHelper.accessor("status", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Employment" />,
      cell: ({ row }) => <span className="text-muted-foreground capitalize">{row.original.status.replace("_", " ")}</span>,
    }),
    configHelper.display({
      id: "actions",
      cell: ({ row }) => <Button type="button" variant="outline" size="sm" onClick={() => openEditConfig(row.original)}>Edit Salary</Button>,
    }),
  ]), []) // eslint-disable-line react-hooks/exhaustive-deps

  const sheetTitle = sheetMode === "run" ? "Generate Payroll Run"
    : sheetMode === "line" ? "Edit Payslip Line"
    : sheetMode === "settings" ? "Payroll Settings"
    : "Edit Salary Config"
  const sheetDescription = sheetMode === "run"
    ? "Snapshots base salary + allowances from Salary Config, approved overtime from Timesheets, and approved unpaid leave from Attendance & Leaves for the period month."
    : sheetMode === "line"
      ? "Draft runs only. Every change is recalculated instantly with the same formula used at generation."
      : sheetMode === "settings"
        ? "Company-wide BPJS Ketenagakerjaan parameters. Draft runs are recalculated; approved and paid runs keep their amounts."
        : "Used as the starting point for the next generated run. Existing run lines are snapshots and do not change."

  const moneyField = (id: string, label: string, key: keyof MoneyForm, hint?: string) => (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{label}</Label>
      <AmountInput id={id} className="min-w-0"
        value={moneyForm[key]} onValueChange={(value) => setMoneyForm((p) => ({ ...p, [key]: value }))} />
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  )
  const qtyField = (id: string, label: string, key: keyof MoneyForm, hint?: string) => (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="number" min={0} step="any" inputMode="decimal" className="min-w-0"
        value={moneyForm[key]} onChange={(e) => setMoneyForm((p) => ({ ...p, [key]: e.target.value }))} />
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">Payroll</h2>
              <p className="text-sm text-muted-foreground">Monthly salary runs and payslips — base pay from Salary Config, approved overtime from Timesheets, unpaid leave from Attendance &amp; Leaves. Offline in localStorage.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={onExportCsv}><DownloadIcon />Export CSV</Button>
              {activeTab !== "config" ? (
                <Button size="sm" onClick={openCreateRun}><PlusIcon />Generate Run</Button>
              ) : null}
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
              <TabsTrigger value="runs">Payroll Runs<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{filteredRuns.length}</Badge></TabsTrigger>
              <TabsTrigger value="detail">Payslips / Run Detail<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{filteredLines.length}</Badge></TabsTrigger>
              <TabsTrigger value="config">Salary Config<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{filteredConfigs.length}</Badge></TabsTrigger>
            </TabsList>

            <TabsContent value="runs" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">Draft → Approved (lines lock) → Paid. Paid is final and cannot be cancelled. Click View payslips to open a run.</p>
                <ResourceDataTable
                  data={filteredRuns} dateFilter={DATE_FILTERS.payrollRun} columns={runColumns}
                  searchValue={runQuery} onSearchChange={setRunQuery}
                  searchPlaceholder="Search run number, period, status…"
                  batchEntityName="run" onBatchDelete={onBulkDeleteRuns}
                  addLabel="Generate Run" onAddClick={openCreateRun}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter title="Status" options={PAYROLL_RUN_STATUSES} value={runStatusFilters} onValueChange={setRunStatusFilters} facets={runStatusFacets} />
                      {runQuery.trim() || runStatusFilters.length ? <DataTableToolbarReset onReset={() => { setRunQuery(""); setRunStatusFilters([]) }} /> : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>

            <TabsContent value="detail" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                {!selectedRun ? (
                  <div className="rounded-lg border border-dashed p-8 text-center">
                    <p className="font-medium">No payroll run yet</p>
                    <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">Select a run from Payroll Runs, or generate the first run for this month — lines are built from Salary Config, approved Timesheet overtime, and approved unpaid leave.</p>
                    <Button size="sm" className="mt-4" onClick={openCreateRun}><PlusIcon />Generate Run</Button>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
                      <div className="grid min-w-0">
                        <span className="font-medium">{selectedRun.number} · {periodLabel(selectedRun.period)}</span>
                        <span className="text-xs text-muted-foreground">Pay date {fmtDate(selectedRun.payDate)}{selectedRun.paidAt ? ` · paid ${fmtDate(selectedRun.paidAt.slice(0, 10))}` : ""}</span>
                      </div>
                      <RunStatusBadge status={selectedRun.status} />
                      {selectedTotals ? (
                        <span className="text-sm tabular-nums text-muted-foreground">
                          {selectedTotals.employees} employees · gross {formatMoney(selectedTotals.gross)} · net <span className="font-medium text-foreground">{formatMoney(selectedTotals.net)}</span>
                        </span>
                      ) : null}
                      <div className="ms-auto flex flex-wrap gap-2">
                        {selectedRun.status === "draft" ? <Button size="sm" onClick={() => apply(approvePayrollRun(store, selectedRun.id), `${selectedRun.number} approved — lines locked`)}><CheckCircle2Icon />Approve</Button> : null}
                        {selectedRun.status === "approved" ? <Button size="sm" variant="outline" onClick={() => apply(reopenPayrollRun(store, selectedRun.id), `${selectedRun.number} reopened as draft`)}><RotateCcwIcon />Reopen</Button> : null}
                        {selectedRun.status === "approved" ? <Button size="sm" onClick={() => payRun(selectedRun)}><WalletIcon />Mark as Paid</Button> : null}
                        {selectedRun.status === "draft" || selectedRun.status === "approved" ? <Button size="sm" variant="outline" className="text-destructive" onClick={() => apply(cancelPayrollRun(store, selectedRun.id), `${selectedRun.number} cancelled`)}><XCircleIcon />Cancel</Button> : null}
                      </div>
                    </div>
                    {selectedRun.status === "paid" ? (
                      <p className="text-xs text-muted-foreground">This run is paid. Marking Paid booked the salary expense, employer BPJS, net pay and withholdings in the General Ledger and the net pay as an outflow in Cash &amp; Bank (source set in Payroll settings).</p>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        {selectedRun.status === "draft"
                          ? "Draft lines are editable — adjust allowances, bonus, overtime hours, or deductions per employee, then Approve to lock."
                          : "Lines are locked. Print a payslip per employee from the row menu."}
                      </p>
                    )}
                    <ResourceDataTable
                      data={filteredLines} columns={lineColumns}
                      searchValue={lineQuery} onSearchChange={setLineQuery}
                      searchPlaceholder="Search employee…"
                      showToolbarAddButton={false}
                    />
                  </>
                )}
              </div>
            </TabsContent>

            <TabsContent value="config" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm">
                  <span className="text-muted-foreground">BPJS: JKK {pct(payrollSettings.jkkRate)} · JKM 0.3% · JP cap {formatMoney(payrollSettings.jpWageCap)}/month</span>
                  <Button type="button" variant="outline" size="sm" className="ms-auto" onClick={openSettings}>Payroll settings</Button>
                </div>
                <p className="text-sm text-muted-foreground">
                  Employees have no salary field in the Employee Directory, so base salary, default allowances and PTKP status live here.
                  Only <span className="font-medium text-foreground">Active</span> employees are included when a run is generated; config changes apply to the next run only.
                </p>
                <ResourceDataTable
                  data={filteredConfigs} columns={configColumns}
                  searchValue={configQuery} onSearchChange={setConfigQuery}
                  searchPlaceholder="Search employee…"
                  showToolbarAddButton={false}
                />
              </div>
            </TabsContent>
          </Tabs>

          <p className="text-xs text-muted-foreground">
            PPh 21: TER bulanan PP 58/2023 (Jan–Nov) on gross + employer JKK/JKM/BPJS Kesehatan, December = annual Pasal 17 recalculation (PMK 168/2023) — confirm with your tax consultant.
            Employee BPJS: Kesehatan 1% of base (capped at {formatMoney(BPJS_KESEHATAN_CAP)}) + JHT 2% + JP 1% (capped at {formatMoney(payrollSettings.jpWageCap)}).
            Overtime = (base ÷ {OT_DIVISOR}) × {OT_MULTIPLIER} per approved hour; unpaid leave deduction = base ÷ {WORKING_DAYS_PER_MONTH} working days × approved unpaid days;
            absent days are shown for information only. Stored in localStorage ({PAYROLL_STORAGE_KEY}).
          </p>
        </div>
      </ShellMainContent>

      {printing ? <PayslipPrintDocument run={printing.run} line={printing.line} /> : null}

      <CreateSheet
        open={sheetOpen} onOpenChange={onSheetOpenChange}
        title={sheetTitle} description={sheetDescription}
        footer={
          <CreateSheetSubmit form="payroll-form"><PlusIcon />
            {sheetMode === "run" ? "Generate lines" : sheetMode === "line" ? "Save & recalculate" : sheetMode === "settings" ? "Save settings" : "Save salary config"}
          </CreateSheetSubmit>
        }
      >
        {sheetMode === "run" ? (
          <form id="payroll-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
            <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="pay-period">Period (month)</Label>
                <Input id="pay-period" type="month" className="min-w-0" value={runForm.period}
                  onChange={(e) => { const period = e.target.value; setRunForm({ period, payDate: period ? `${period}-25` : "" }) }} />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="pay-date">Pay date</Label>
                <Input id="pay-date" type="date" className="min-w-0" value={runForm.payDate} onChange={(e) => setRunForm((p) => ({ ...p, payDate: e.target.value }))} />
              </div>
            </div>
            <div className="grid gap-1 rounded-lg border p-3 text-sm">
              <span className="font-medium">{periodLabel(runForm.period || currentPeriod())} preview</span>
              <span className="text-muted-foreground">{generatePreview.employees} active employee{generatePreview.employees === 1 ? "" : "s"} will get a payslip line.</span>
              <span className="text-muted-foreground">{generatePreview.otHours} approved overtime hour{generatePreview.otHours === 1 ? "" : "s"} from Timesheets · {generatePreview.unpaidDays} approved unpaid leave day{generatePreview.unpaidDays === 1 ? "" : "s"} will be deducted.</span>
              <span className="text-xs text-muted-foreground">Employees without a salary config start at 0 — set them in Salary Config first if needed.</span>
            </div>
          </form>
        ) : sheetMode === "line" ? (
          <form id="payroll-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
            {editingLine ? (
              <div className="grid gap-1 rounded-lg border p-3 text-sm">
                <span className="font-medium">{editingLine.employeeName}</span>
                <span className="text-muted-foreground">{editingLine.title} · {editingLine.department} · {editingLine.absentDays} absent day{editingLine.absentDays === 1 ? "" : "s"} (info only)</span>
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
              {moneyField("pay-line-base", "Base salary", "baseSalary")}
              {qtyField("pay-line-ot", "Overtime hours", "overtimeHours", `Rate auto: base ÷ ${OT_DIVISOR} × ${OT_MULTIPLIER}`)}
              {moneyField("pay-line-transport", "Transport allowance", "transportAllowance")}
              {moneyField("pay-line-meal", "Meal allowance", "mealAllowance")}
              {moneyField("pay-line-other-allow", "Other allowance", "otherAllowance")}
              {moneyField("pay-line-bonus", "Bonus", "bonus")}
              {qtyField("pay-line-unpaid", "Unpaid leave days", "unpaidLeaveDays", `Deducts base ÷ ${WORKING_DAYS_PER_MONTH} per day`)}
              {moneyField("pay-line-other-ded", "Other deduction", "otherDeduction")}
            </div>
            {linePreview ? (
              <div className="grid gap-1 rounded-lg border bg-muted/30 p-3 text-sm tabular-nums">
                <div className="flex justify-between"><span className="text-muted-foreground">Overtime pay</span><span>{formatMoney(linePreview.overtimePay)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Gross</span><span>{formatMoney(linePreview.gross)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">PPh 21 {linePreview.terRate === null ? "(December recalculation)" : `(TER ${pct(linePreview.terRate)})`} + BPJS</span><span>−{formatMoney(linePreview.tax + linePreview.bpjsEmployee)}</span></div>
                {linePreview.taxRefund > 0 ? <div className="flex justify-between"><span className="text-muted-foreground">PPh 21 refund</span><span>+{formatMoney(linePreview.taxRefund)}</span></div> : null}
                <div className="flex justify-between"><span className="text-muted-foreground">Unpaid leave + other deductions</span><span>−{formatMoney(linePreview.unpaidLeaveDeduction + linePreview.otherDeduction)}</span></div>
                <div className="flex justify-between border-t pt-1.5 font-semibold"><span>Net pay</span><span>{formatMoney(linePreview.net)}</span></div>
              </div>
            ) : null}
          </form>
        ) : sheetMode === "settings" ? (
          <form id="payroll-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="pay-set-jkk">JKK rate (work-accident risk group)</Label>
              <Select value={settingsForm.jkkRate} onValueChange={(v) => setSettingsForm((p) => ({ ...p, jkkRate: v }))}>
                <SelectTrigger id="pay-set-jkk" className="min-w-0"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {JKK_RATE_OPTIONS.map((r) => <SelectItem key={r} value={String(r)}>{pct(r)}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">PP 6/2025: 0.24% (very low risk) to 1.74% (very high). Use the rate on your BPJS Ketenagakerjaan registration.</p>
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="pay-set-jp">JP wage cap per month</Label>
              <AmountInput id="pay-set-jp" className="min-w-0" value={settingsForm.jpWageCap} onValueChange={(v) => setSettingsForm((p) => ({ ...p, jpWageCap: v }))} />
              <p className="text-xs text-muted-foreground">Adjusted every March by BPJS Ketenagakerjaan (Rp10.547.400 from March 2025). Update it when the new notice is published.</p>
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="pay-set-source">Pay salaries from</Label>
              <Select value={settingsForm.paidFromKind} onValueChange={(v) => setSettingsForm((p) => ({ ...p, paidFromKind: v === "bank" ? "bank" : "cash" }))}>
                <SelectTrigger id="pay-set-source" className="min-w-0"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Kas (tunai)</SelectItem>
                  <SelectItem value="bank">Bank (transfer)</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Used when a run is marked Paid: GL Kas/Bank and the Kas &amp; Bank module are credited with the net pay.</p>
            </div>
          </form>
        ) : (
          <form id="payroll-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
            {editingConfigRow ? (
              <div className="grid gap-1 rounded-lg border p-3 text-sm">
                <span className="font-medium">{editingConfigRow.employeeName}</span>
                <span className="text-muted-foreground">{editingConfigRow.title} · {editingConfigRow.department}</span>
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
              {moneyField("pay-cfg-base", "Base salary", "baseSalary")}
              {moneyField("pay-cfg-transport", "Transport allowance", "transportAllowance")}
              {moneyField("pay-cfg-meal", "Meal allowance", "mealAllowance")}
              {moneyField("pay-cfg-other", "Other allowance", "otherAllowance")}
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="pay-cfg-ptkp">PTKP status</Label>
                <Select value={ptkpForm} onValueChange={(v) => { if (isPtkpStatus(v)) setPtkpForm(v) }}>
                  <SelectTrigger id="pay-cfg-ptkp" className="min-w-0"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PTKP_STATUSES.map((st) => <SelectItem key={st} value={st}>{st}</SelectItem>)}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">TK = single, K = married; /n = dependents (max 3). Status at 1 January.</p>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">These defaults are copied into each new run as a snapshot — later edits never change existing payslips.</p>
          </form>
        )}
      </CreateSheet>
    </div>
  )
}
