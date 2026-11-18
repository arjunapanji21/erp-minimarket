/**
 * Payroll — frontend/localStorage only.
 *
 * Route is under Human Resources (`/hr/payroll`, HR module), so the key
 * follows the module convention: `starter.hr.payroll`. One atomic store
 * holds payroll runs (with snapshot lines) and per-employee salary configs.
 *
 * Sources consumed at Generate time (snapshotted into lines, never live):
 *   - Employees master (`starter.employees`) — no salary fields there, so
 *     base salary + default allowances live in `salaryConfigs` here.
 *   - Timesheets (`starter.projects.timesheets`) — APPROVED overtime hours
 *     via `getApprovedHoursByEmployee` for the run month.
 *   - Attendance & Leaves (`starter.hr.attendance-leaves`) — approved
 *     Unpaid leave working days (deducted) + Absent days (informational).
 *
 * Money math (#220 — see `pph21-ter.ts` for the tax sources):
 *   overtimeRate        = (baseSalary / OT_DIVISOR) × OT_MULTIPLIER
 *                         (OT_DIVISOR = 173, flat 1.5× — simplification applied to every OT hour)
 *   dailyRate           = baseSalary / WORKING_DAYS_PER_MONTH (21)
 *   unpaidLeaveDeduct.  = unpaidLeaveDays × dailyRate
 *   BPJS wage base      = baseSalary (gaji pokok; fixed allowances are not added)
 *   BPJS employee       = Kesehatan 1% × min(base, Rp12jt) + JHT 2% × base + JP 1% × min(base, JP cap)
 *   BPJS employer       = Kesehatan 4% × min(base, Rp12jt) + JHT 3.7% + JKK (risk rate) + JKM 0.3%
 *                         + JP 2% × min(base, JP cap)
 *   PPh 21              = Jan–Nov: TER bulanan (PP 58/2023) × tax bruto, where tax bruto = gross −
 *                         unpaid leave + employer JKK + JKM + BPJS Kesehatan (PMK 168/2023 Pasal 5(3));
 *                         December: annual Pasal 17 on PKP minus PPh 21 withheld Jan–Nov
 *                         (over-withholding refunded on the December payslip).
 * Rates: BPJS Ketenagakerjaan article "Berapa Besaran Iuran JHT, JKK, JKM, JP dan JKP?" (17 Dec 2025):
 * JHT 2% + 3.7%, JKK 0.24–1.74% (PP 6/2025), JKM 0.3%, JP 1% + 2%. JP wage cap Rp10.547.400 from
 * March 2025 (BPJS Ketenagakerjaan letter B/91/022025); the cap changes every year, so it is a
 * payroll setting. BPJS Kesehatan PPU 1% + 4%, wage cap Rp12.000.000 (Perpres 64/2020).
 * All money math flows through `computePayrollLine` — the single source.
 */
import { roundMoney } from "@/lib/currency-settings"
import { isSeedBlank } from "@/lib/seed-profile"
import {
  annualPph21,
  isPtkpStatus,
  terMonthlyRate,
  type PtkpStatus,
} from "@/lib/pph21-ter"

import { syncStorageKeyToNest } from "@/lib/business-collections"
import {
  workingDaysBetween,
  type AttendanceRecord,
  type LeaveRequest,
} from "@/lib/attendance-store"

export const PAYROLL_STORAGE_KEY = "starter.hr.payroll"
export const PAYROLL_UPDATED_EVENT = "starter:payroll-updated"

export const WORKING_DAYS_PER_MONTH = 21
export const OT_DIVISOR = 173
export const OT_MULTIPLIER = 1.5
export const BPJS_KESEHATAN_RATE = 0.01
export const BPJS_KESEHATAN_CAP = 12_000_000
export const BPJS_JHT_RATE = 0.02
export const BPJS_JP_RATE = 0.01
export const EMPLOYER_BPJS_KESEHATAN_RATE = 0.04
export const EMPLOYER_JHT_RATE = 0.037
export const EMPLOYER_JP_RATE = 0.02
export const EMPLOYER_JKM_RATE = 0.003
/** JKK risk groups (PP 6/2025): 0.24 / 0.54 / 0.89 / 1.27 / 1.74 %. Retail is usually the lowest. */
export const JKK_RATE_OPTIONS = [0.0024, 0.0054, 0.0089, 0.0127, 0.0174] as const
export const DEFAULT_JKK_RATE = 0.0024
/** JP wage cap from March 2025 (BPJS Ketenagakerjaan B/91/022025) — update yearly in settings. */
export const DEFAULT_JP_WAGE_CAP = 10_547_400
export const DEFAULT_PTKP_STATUS: PtkpStatus = "TK/0"

export type PayrollSettings = {
  /** JKK contribution rate for the company's risk group (fraction). */
  jkkRate: number
  /** Maximum monthly wage used for the JP contribution. */
  jpWageCap: number
  /** #226: where net pay leaves from when a run is marked paid. */
  paidFromKind: "cash" | "bank"
}

export const DEFAULT_PAYROLL_SETTINGS: PayrollSettings = {
  jkkRate: DEFAULT_JKK_RATE,
  jpWageCap: DEFAULT_JP_WAGE_CAP,
  paidFromKind: "cash",
}

export function normalizePayrollSettings(raw: Partial<PayrollSettings> | undefined): PayrollSettings {
  const jkk = Number(raw?.jkkRate)
  const cap = Number(raw?.jpWageCap)
  return {
    jkkRate: Number.isFinite(jkk) && jkk >= 0 && jkk <= 0.05 ? jkk : DEFAULT_JKK_RATE,
    jpWageCap: Number.isFinite(cap) && cap > 0 ? Math.round(cap) : DEFAULT_JP_WAGE_CAP,
    paidFromKind: raw?.paidFromKind === "bank" ? "bank" : "cash",
  }
}

export type PayrollRunStatus = "draft" | "approved" | "paid" | "cancelled"

export type SalaryConfig = {
  employeeId: string
  baseSalary: number
  transportAllowance: number
  mealAllowance: number
  otherAllowance: number
  /** PTKP status at the start of the tax year (decides the TER category and annual PTKP). */
  ptkpStatus: PtkpStatus
}

/** Year-to-date figures before this period (only needed for the December recalculation). */
export type PayrollTaxYtd = {
  bruto: number
  taxWithheld: number
  pensionContributions: number
  months: number
}

export type PayrollLine = {
  id: string
  employeeId: string
  employeeName: string
  department: string
  title: string
  baseSalary: number
  transportAllowance: number
  mealAllowance: number
  otherAllowance: number
  overtimeHours: number
  overtimeRate: number
  overtimePay: number
  bonus: number
  absentDays: number
  unpaidLeaveDays: number
  tax: number
  bpjsKesehatan: number
  bpjsJht: number
  bpjsJp: number
  bpjsEmployee: number
  unpaidLeaveDeduction: number
  otherDeduction: number
  gross: number
  totalDeductions: number
  net: number
  ptkpStatus: PtkpStatus
  /** PPh 21 base: gross − unpaid leave + employer JKK, JKM and BPJS Kesehatan. */
  taxBruto: number
  /** TER rate applied (fraction); null when the December annual recalculation was used. */
  terRate: number | null
  /** PPh 21 over-withheld earlier in the year and paid back on this payslip (December only). */
  taxRefund: number
  /** Employer-paid BPJS (Kesehatan 4%, JHT 3.7%, JKK, JKM, JP 2%) — a company expense. */
  employerContributions: number
  /** Snapshot of the year-to-date figures used for December. */
  taxYtd?: PayrollTaxYtd
}

export type PayrollRun = {
  id: string
  number: string
  /** "YYYY-MM" */
  period: string
  payDate: string
  status: PayrollRunStatus
  lines: PayrollLine[]
  createdAt: string
  updatedAt: string
  paidAt?: string
}

export type PayrollStore = {
  runs: PayrollRun[]
  salaryConfigs: SalaryConfig[]
  settings?: PayrollSettings
}

export const PAYROLL_RUN_STATUSES: { label: string; value: PayrollRunStatus }[] = [
  { label: "Draft", value: "draft" },
  { label: "Disetujui", value: "approved" },
  { label: "Lunas", value: "paid" },
  { label: "Dibatalkan", value: "cancelled" },
]

export function payrollRunStatusLabel(s: PayrollRunStatus): string {
  return PAYROLL_RUN_STATUSES.find((x) => x.value === s)?.label ?? s
}

/* ------------------------------------------------------------------ */
/* Period / date helpers                                               */
/* ------------------------------------------------------------------ */

export function currentPeriod(today = new Date()): string {
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`
}
export function shiftPeriod(period: string, months: number): string {
  const [y, m] = period.split("-").map(Number)
  const d = new Date(y || 2000, (m || 1) - 1 + months, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`
}
export function periodLabel(period: string): string {
  const d = new Date(`${period}-01T12:00:00`)
  return Number.isNaN(d.getTime())
    ? period
    : d.toLocaleDateString(undefined, { month: "long", year: "numeric" })
}
export function periodRange(period: string): { from: string; to: string } {
  const [y, m] = period.split("-").map(Number)
  const last = new Date(y || 2000, m || 1, 0).getDate()
  return { from: `${period}-01`, to: `${period}-${String(last).padStart(2, "0")}` }
}

/* ------------------------------------------------------------------ */
/* Money math — single source of truth                                 */
/* ------------------------------------------------------------------ */

export type PayrollLineInput = {
  employeeId: string
  employeeName: string
  department: string
  title: string
  baseSalary: number
  transportAllowance: number
  mealAllowance: number
  otherAllowance: number
  overtimeHours: number
  bonus: number
  absentDays: number
  unpaidLeaveDays: number
  otherDeduction: number
  ptkpStatus?: PtkpStatus
  /** "YYYY-MM" — December switches to the annual recalculation. */
  period?: string
  settings?: PayrollSettings
  taxYtd?: PayrollTaxYtd
}

const money = (v: number) => Math.max(0, roundMoney(Number.isFinite(v) ? v : 0))
const hours = (v: number) => Math.max(0, Math.round((Number(v) || 0) * 10) / 10)

function isDecember(period: string | undefined): boolean {
  return /^\d{4}-12$/.test(period ?? "")
}

export function computePayrollLine(input: PayrollLineInput): Omit<PayrollLine, "id"> {
  const baseSalary = money(input.baseSalary)
  const transportAllowance = money(input.transportAllowance)
  const mealAllowance = money(input.mealAllowance)
  const otherAllowance = money(input.otherAllowance)
  const overtimeHours = hours(input.overtimeHours)
  const overtimeRate = money((baseSalary / OT_DIVISOR) * OT_MULTIPLIER)
  const overtimePay = money(overtimeHours * overtimeRate)
  const bonus = money(input.bonus)
  const unpaidLeaveDays = Math.max(0, Math.round(Number(input.unpaidLeaveDays) || 0))
  const dailyRate = baseSalary / WORKING_DAYS_PER_MONTH
  const unpaidLeaveDeduction = money(unpaidLeaveDays * dailyRate)

  const gross = money(
    baseSalary + transportAllowance + mealAllowance + otherAllowance + overtimePay + bonus,
  )
  const settings = input.settings ?? DEFAULT_PAYROLL_SETTINGS
  const ptkpStatus = input.ptkpStatus ?? DEFAULT_PTKP_STATUS
  const kesehatanBase = Math.min(baseSalary, BPJS_KESEHATAN_CAP)
  const jpBase = Math.min(baseSalary, settings.jpWageCap)
  const bpjsKesehatan = money(kesehatanBase * BPJS_KESEHATAN_RATE)
  const bpjsJht = money(baseSalary * BPJS_JHT_RATE)
  const bpjsJp = money(jpBase * BPJS_JP_RATE)
  const bpjsEmployee = money(bpjsKesehatan + bpjsJht + bpjsJp)
  const employerKesehatan = money(kesehatanBase * EMPLOYER_BPJS_KESEHATAN_RATE)
  const employerJkk = money(baseSalary * settings.jkkRate)
  const employerJkm = money(baseSalary * EMPLOYER_JKM_RATE)
  const employerContributions = money(
    employerKesehatan + employerJkk + employerJkm
      + money(baseSalary * EMPLOYER_JHT_RATE) + money(jpBase * EMPLOYER_JP_RATE),
  )
  const taxBruto = money(gross - unpaidLeaveDeduction + employerJkk + employerJkm + employerKesehatan)

  let tax: number
  let taxRefund = 0
  let terRate: number | null = null
  const taxYtd = isDecember(input.period) ? input.taxYtd ?? { bruto: 0, taxWithheld: 0, pensionContributions: 0, months: 0 } : undefined
  if (taxYtd) {
    const annual = annualPph21({
      annualBruto: taxYtd.bruto + taxBruto,
      months: taxYtd.months + 1,
      pensionContributions: taxYtd.pensionContributions + bpjsJht + bpjsJp,
      status: ptkpStatus,
    })
    const diff = annual.tax - taxYtd.taxWithheld
    tax = money(Math.max(0, diff))
    taxRefund = money(Math.max(0, -diff))
  } else {
    terRate = terMonthlyRate(taxBruto, ptkpStatus)
    tax = money(taxBruto * terRate)
  }

  const otherDeduction = money(input.otherDeduction)
  const totalDeductions = money(tax + bpjsEmployee + unpaidLeaveDeduction + otherDeduction)

  return {
    employeeId: input.employeeId,
    employeeName: input.employeeName,
    department: input.department,
    title: input.title,
    baseSalary,
    transportAllowance,
    mealAllowance,
    otherAllowance,
    overtimeHours,
    overtimeRate,
    overtimePay,
    bonus,
    absentDays: Math.max(0, Math.round(Number(input.absentDays) || 0)),
    unpaidLeaveDays,
    tax,
    bpjsKesehatan,
    bpjsJht,
    bpjsJp,
    bpjsEmployee,
    unpaidLeaveDeduction,
    otherDeduction,
    gross,
    totalDeductions,
    net: money(gross - totalDeductions + taxRefund),
    ptkpStatus,
    taxBruto,
    terRate,
    taxRefund,
    employerContributions,
    ...(taxYtd ? { taxYtd } : {}),
  }
}

export function runTotals(run: Pick<PayrollRun, "lines">) {
  return {
    employees: run.lines.length,
    gross: money(run.lines.reduce((s, l) => s + l.gross, 0)),
    totalDeductions: money(run.lines.reduce((s, l) => s + l.totalDeductions, 0)),
    net: money(run.lines.reduce((s, l) => s + l.net, 0)),
    overtimePay: money(run.lines.reduce((s, l) => s + l.overtimePay, 0)),
    overtimeHours: Math.round(run.lines.reduce((s, l) => s + l.overtimeHours, 0) * 10) / 10,
  }
}

/* ------------------------------------------------------------------ */
/* Attendance / Leaves consumption (pure)                              */
/* ------------------------------------------------------------------ */

/** Approved Unpaid leave working days intersecting the period (Mon–Fri). */
export function unpaidLeaveDaysInPeriod(
  leaves: LeaveRequest[],
  employeeId: string,
  period: string,
): number {
  const { from, to } = periodRange(period)
  let days = 0
  for (const leave of leaves) {
    if (leave.employeeId !== employeeId) continue
    if (leave.status !== "approved" || leave.leaveType !== "unpaid") continue
    const start = leave.startDate < from ? from : leave.startDate
    const end = leave.endDate > to ? to : leave.endDate
    if (end >= start) days += workingDaysBetween(start, end)
  }
  return days
}

/** Absent attendance days in the period — informational only, never auto-deducted. */
export function absentDaysInPeriod(
  attendance: AttendanceRecord[],
  employeeId: string,
  period: string,
): number {
  return attendance.filter(
    (r) => r.employeeId === employeeId && r.status === "absent" && r.date.startsWith(period),
  ).length
}

/* ------------------------------------------------------------------ */
/**
 * #219: amounts for the payroll journal. Expense = wages actually earned (gross minus unpaid-leave
 * deduction); net pay is what leaves the cash/bank account; the rest is withheld (tax, BPJS, other).
 */
export function payrollJournalAmounts(run: Pick<PayrollRun, "lines">): { expense: number; net: number } {
  let expense = 0
  let net = 0
  for (const line of run.lines) {
    // #220: employer-paid BPJS is part of the employment cost and is owed to BPJS (accrued).
    expense += line.gross - line.unpaidLeaveDeduction + (line.employerContributions || 0)
    net += line.net
  }
  return { expense: money(expense), net: money(net) }
}

/**
 * #220: year-to-date PPh 21 figures for an employee before `period` (same calendar year),
 * from non-cancelled runs. Used for the December annual recalculation.
 */
export function taxYearToDate(
  runs: PayrollRun[],
  employeeId: string,
  period: string,
  excludeRunId?: string,
): PayrollTaxYtd {
  const year = period.slice(0, 4)
  const ytd: PayrollTaxYtd = { bruto: 0, taxWithheld: 0, pensionContributions: 0, months: 0 }
  for (const run of runs) {
    if (run.id === excludeRunId || run.status === "cancelled") continue
    if (run.period.slice(0, 4) !== year || run.period >= period) continue
    for (const line of run.lines) {
      if (line.employeeId !== employeeId) continue
      ytd.bruto += line.taxBruto || line.gross - line.unpaidLeaveDeduction
      ytd.taxWithheld += line.tax - (line.taxRefund || 0)
      ytd.pensionContributions += line.bpjsJht + (line.bpjsJp || 0)
      ytd.months += 1
    }
  }
  return {
    bruto: money(ytd.bruto),
    taxWithheld: roundMoney(ytd.taxWithheld),
    pensionContributions: money(ytd.pensionContributions),
    months: ytd.months,
  }
}

/* Salary configs                                                      */
/* ------------------------------------------------------------------ */

export function salaryConfigFor(
  configs: SalaryConfig[],
  employeeId: string,
): SalaryConfig {
  return (
    configs.find((c) => c.employeeId === employeeId) ?? {
      employeeId,
      baseSalary: 0,
      transportAllowance: 0,
      mealAllowance: 0,
      otherAllowance: 0,
      ptkpStatus: DEFAULT_PTKP_STATUS,
    }
  )
}

export function upsertSalaryConfig(
  store: PayrollStore,
  input: SalaryConfig,
): PayrollStore {
  const config: SalaryConfig = {
    employeeId: input.employeeId,
    baseSalary: money(input.baseSalary),
    transportAllowance: money(input.transportAllowance),
    mealAllowance: money(input.mealAllowance),
    otherAllowance: money(input.otherAllowance),
    ptkpStatus: isPtkpStatus(input.ptkpStatus) ? input.ptkpStatus : DEFAULT_PTKP_STATUS,
  }
  const exists = store.salaryConfigs.some((c) => c.employeeId === input.employeeId)
  return {
    ...store,
    salaryConfigs: exists
      ? store.salaryConfigs.map((c) => (c.employeeId === input.employeeId ? config : c))
      : [...store.salaryConfigs, config],
  }
}

/* ------------------------------------------------------------------ */
/* Run generation + lifecycle                                          */
/* ------------------------------------------------------------------ */

function nowIso(): string {
  return new Date().toISOString()
}
function createId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

export function nextRunNumber(runs: PayrollRun[]): string {
  const max = runs.reduce((acc, r) => {
    const n = Number(/^PAY-(\d+)$/.exec(r.number)?.[1] ?? 0)
    return Math.max(acc, n)
  }, 1000)
  return `PAY-${max + 1}`
}

export type BuildLineSources = {
  overtimeHoursByEmployee: Map<string, number>
  unpaidLeaveDaysByEmployee: Map<string, number>
  absentDaysByEmployee: Map<string, number>
}

export type BuildLineContext = {
  period: string
  settings?: PayrollSettings
  /** Existing runs — needed for the December year-to-date recalculation. */
  runs?: PayrollRun[]
}

/** Snapshot lines for the given (active) employees from configs + sources. */
export function buildPayrollLines(
  employees: { id: string; name: string; department: string; title: string }[],
  configs: SalaryConfig[],
  sources: BuildLineSources,
  context?: BuildLineContext,
): PayrollLine[] {
  return employees.map((emp) => {
    const config = salaryConfigFor(configs, emp.id)
    return {
      id: createId("pline"),
      ...computePayrollLine({
        employeeId: emp.id,
        employeeName: emp.name,
        department: emp.department,
        title: emp.title,
        baseSalary: config.baseSalary,
        transportAllowance: config.transportAllowance,
        mealAllowance: config.mealAllowance,
        otherAllowance: config.otherAllowance,
        overtimeHours: sources.overtimeHoursByEmployee.get(emp.id) ?? 0,
        bonus: 0,
        absentDays: sources.absentDaysByEmployee.get(emp.id) ?? 0,
        unpaidLeaveDays: sources.unpaidLeaveDaysByEmployee.get(emp.id) ?? 0,
        otherDeduction: 0,
        ptkpStatus: config.ptkpStatus,
        period: context?.period,
        settings: context?.settings,
        taxYtd: context ? taxYearToDate(context.runs ?? [], emp.id, context.period) : undefined,
      }),
    }
  })
}

export function createPayrollRun(
  store: PayrollStore,
  input: { period: string; payDate: string; lines: PayrollLine[] },
): PayrollStore | { error: string } {
  if (!/^\d{4}-\d{2}$/.test(input.period)) return { error: "Pick a payroll period month" }
  if (!input.payDate) return { error: "Pick a pay date" }
  if (input.lines.length === 0) return { error: "No active employees to pay — add employees first" }
  const duplicate = store.runs.some(
    (r) => r.period === input.period && r.status !== "cancelled",
  )
  if (duplicate) {
    return { error: `A non-cancelled run already exists for ${periodLabel(input.period)} — open it instead` }
  }
  const run: PayrollRun = {
    id: createId("payrun"),
    number: nextRunNumber(store.runs),
    period: input.period,
    payDate: input.payDate.slice(0, 10),
    status: "draft",
    lines: input.lines,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
  return { ...store, runs: [run, ...store.runs] }
}

export type PayrollLineEdits = Pick<
  PayrollLineInput,
  | "baseSalary" | "transportAllowance" | "mealAllowance" | "otherAllowance"
  | "overtimeHours" | "bonus" | "unpaidLeaveDays" | "otherDeduction"
>

export function updatePayrollLine(
  store: PayrollStore,
  runId: string,
  lineId: string,
  edits: PayrollLineEdits,
): PayrollStore | { error: string } {
  const run = store.runs.find((r) => r.id === runId)
  if (!run) return { error: "Payroll run not found" }
  if (run.status !== "draft") return { error: "Only draft runs can be edited — approved / paid runs are locked" }
  const line = run.lines.find((l) => l.id === lineId)
  if (!line) return { error: "Payslip line not found" }
  const recomputed = computePayrollLine({
    employeeId: line.employeeId,
    employeeName: line.employeeName,
    department: line.department,
    title: line.title,
    absentDays: line.absentDays,
    ptkpStatus: line.ptkpStatus,
    period: run.period,
    settings: normalizePayrollSettings(store.settings),
    taxYtd: taxYearToDate(store.runs, line.employeeId, run.period, run.id),
    ...edits,
  })
  return {
    ...store,
    runs: store.runs.map((r) =>
      r.id === runId
        ? { ...r, updatedAt: nowIso(), lines: r.lines.map((l) => (l.id === lineId ? { ...recomputed, id: l.id } : l)) }
        : r,
    ),
  }
}

function transitionRun(
  store: PayrollStore,
  runId: string,
  from: PayrollRunStatus[],
  to: PayrollRunStatus,
  patch?: Partial<PayrollRun>,
): PayrollStore | { error: string } {
  const run = store.runs.find((r) => r.id === runId)
  if (!run) return { error: "Payroll run not found" }
  if (!from.includes(run.status)) {
    return {
      error: `Only ${from.map(payrollRunStatusLabel).join(" / ")} runs can move to ${payrollRunStatusLabel(to)}`,
    }
  }
  return {
    ...store,
    runs: store.runs.map((r) =>
      r.id === runId ? { ...r, ...patch, status: to, updatedAt: nowIso() } : r,
    ),
  }
}

/** Draft → Approved (locks lines). */
export function approvePayrollRun(store: PayrollStore, runId: string) {
  return transitionRun(store, runId, ["draft"], "approved")
}
/** Approved → Draft (unlocks lines again). */
export function reopenPayrollRun(store: PayrollStore, runId: string) {
  return transitionRun(store, runId, ["approved"], "draft")
}
/** Approved → Paid (terminal). Does NOT post to Cash & Bank — record that separately. */
export function payPayrollRun(store: PayrollStore, runId: string) {
  return transitionRun(store, runId, ["approved"], "paid", { paidAt: nowIso() })
}
/** Draft / Approved → Cancelled. Paid runs can never be cancelled. */
export function cancelPayrollRun(store: PayrollStore, runId: string) {
  return transitionRun(store, runId, ["draft", "approved"], "cancelled")
}
export function deletePayrollRun(store: PayrollStore, runId: string): PayrollStore | { error: string } {
  const run = store.runs.find((r) => r.id === runId)
  if (!run) return { error: "Payroll run not found" }
  if (run.status !== "draft" && run.status !== "cancelled") {
    return { error: "Only draft or cancelled runs can be deleted" }
  }
  return { ...store, runs: store.runs.filter((r) => r.id !== runId) }
}

/* ------------------------------------------------------------------ */
/* Seed                                                                */
/* ------------------------------------------------------------------ */

type SeedEmployee = { id: string; name: string; department: string; title: string }

const SEED_EMPLOYEES: SeedEmployee[] = [
  { id: "emp_eddie", name: "Eddie Lake", department: "Operations", title: "Operations Director" },
  { id: "emp_jamik", name: "Jamik Tashpulatov", department: "Engineering", title: "Engineering Lead" },
  { id: "emp_demo", name: "Demo User", department: "Sales", title: "Account Manager" },
  { id: "emp_priya", name: "Priya Nair", department: "Warehouse", title: "Shift Supervisor" },
  { id: "emp_carlos", name: "Carlos Mendes", department: "Finance", title: "AP Specialist" },
  { id: "emp_hana", name: "Hana Wijaya", department: "Human Resources", title: "HR Generalist" },
  { id: "emp_alex", name: "Alex Rivera", department: "Sales", title: "Retail Associate" },
]

function seedConfigs(): SalaryConfig[] {
  const cfg = (
    employeeId: string, baseSalary: number, transportAllowance: number, mealAllowance: number, otherAllowance = 0,
  ): SalaryConfig => ({ employeeId, baseSalary, transportAllowance, mealAllowance, otherAllowance, ptkpStatus: DEFAULT_PTKP_STATUS })
  // Varied by title seniority — demo figures (see simplified-math header).
  return [
    cfg("emp_eddie", 22_000_000, 1_000_000, 750_000, 1_500_000),
    cfg("emp_jamik", 20_000_000, 800_000, 600_000, 1_000_000),
    cfg("emp_demo", 9_000_000, 600_000, 500_000),
    cfg("emp_priya", 8_500_000, 700_000, 550_000),
    cfg("emp_carlos", 7_500_000, 500_000, 450_000),
    cfg("emp_hana", 6_500_000, 400_000, 400_000),
    cfg("emp_alex", 5_500_000, 450_000, 400_000),
  ]
}

function seedLines(
  period: string,
  configs: SalaryConfig[],
  variants: Record<string, { overtimeHours: number; bonus?: number; unpaidLeaveDays?: number; absentDays?: number }>,
): PayrollLine[] {
  // Active master employees only (Carlos is on leave, Hana is a contractor).
  const active = SEED_EMPLOYEES.filter((e) => ["emp_eddie", "emp_jamik", "emp_demo", "emp_priya", "emp_alex"].includes(e.id))
  return active.map((emp, i) => {
    const config = salaryConfigFor(configs, emp.id)
    const v = variants[emp.id] ?? { overtimeHours: 0 }
    return {
      id: `pline_seed_${String(i + 1).padStart(2, "0")}`,
      ...computePayrollLine({
        employeeId: emp.id, employeeName: emp.name, department: emp.department, title: emp.title,
        baseSalary: config.baseSalary, transportAllowance: config.transportAllowance,
        mealAllowance: config.mealAllowance, otherAllowance: config.otherAllowance,
        overtimeHours: v.overtimeHours, bonus: v.bonus ?? 0,
        absentDays: v.absentDays ?? 0, unpaidLeaveDays: v.unpaidLeaveDays ?? 0, otherDeduction: 0,
        ptkpStatus: config.ptkpStatus, period,
      }),
    }
  })
}

export function createSeedPayrollStore(): PayrollStore  {
  if (isSeedBlank()) return { runs: [], salaryConfigs: [] }
  const configs = seedConfigs()
  const ts = "2026-01-01T09:00:00.000Z"
  const prev = shiftPeriod(currentPeriod(), -1)
  const current = currentPeriod()
  // Static snapshot lines (hand-set OT 4–10h) — seed timesheets are relative
  // to "last week", so deriving OT at seed time would usually yield ~0.
  const paidRun: PayrollRun = {
    id: "payrun_seed_01", number: "PAY-1001", period: prev,
    payDate: `${prev}-25`, status: "paid", paidAt: ts, createdAt: ts, updatedAt: ts,
    lines: seedLines(prev, configs, {
      emp_eddie: { overtimeHours: 10, bonus: 500_000 },
      emp_jamik: { overtimeHours: 8 },
      emp_demo: { overtimeHours: 4, bonus: 250_000 },
      emp_priya: { overtimeHours: 9, unpaidLeaveDays: 1, absentDays: 1 },
      emp_alex: { overtimeHours: 5 },
    }),
  }
  const draftRun: PayrollRun = {
    id: "payrun_seed_02", number: "PAY-1002", period: current,
    payDate: `${current}-25`, status: "draft", createdAt: ts, updatedAt: ts,
    lines: seedLines(current, configs, {
      emp_eddie: { overtimeHours: 6 },
      emp_jamik: { overtimeHours: 5 },
      emp_demo: { overtimeHours: 2 },
      emp_priya: { overtimeHours: 7, absentDays: 1 },
      emp_alex: { overtimeHours: 3 },
    }),
  }
  // Re-number seed line ids per run so they stay unique across runs.
  draftRun.lines = draftRun.lines.map((l, i) => ({ ...l, id: `pline_seed_cur_${String(i + 1).padStart(2, "0")}` }))
  return { runs: [draftRun, paidRun], salaryConfigs: configs, settings: { ...DEFAULT_PAYROLL_SETTINGS } }
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

function isRunStatus(v: unknown): v is PayrollRunStatus {
  return PAYROLL_RUN_STATUSES.some((s) => s.value === v)
}

function normalizeConfig(raw: Partial<SalaryConfig>): SalaryConfig | null {
  if (!raw.employeeId) return null
  return {
    employeeId: String(raw.employeeId),
    baseSalary: money(Number(raw.baseSalary) || 0),
    transportAllowance: money(Number(raw.transportAllowance) || 0),
    mealAllowance: money(Number(raw.mealAllowance) || 0),
    otherAllowance: money(Number(raw.otherAllowance) || 0),
    ptkpStatus: isPtkpStatus(raw.ptkpStatus) ? raw.ptkpStatus : DEFAULT_PTKP_STATUS,
  }
}

function normalizeTaxYtd(raw: unknown): PayrollTaxYtd | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const r = raw as Partial<PayrollTaxYtd>
  return {
    bruto: Number(r.bruto) || 0,
    taxWithheld: Number(r.taxWithheld) || 0,
    pensionContributions: Number(r.pensionContributions) || 0,
    months: Number(r.months) || 0,
  }
}

const num0 = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)

/**
 * #220: approved / paid / cancelled lines are final — keep their stored amounts instead of
 * recomputing with today's formula (otherwise a rule change would rewrite paid payslips and
 * no longer match the posted journal). Older lines simply get the new fields defaulted.
 */
function keepStoredLine(raw: Partial<PayrollLine> & { id: string }): PayrollLine {
  const gross = num0(raw.gross)
  const unpaidLeaveDeduction = num0(raw.unpaidLeaveDeduction)
  return {
    id: raw.id,
    employeeId: String(raw.employeeId),
    employeeName: String(raw.employeeName || "Unknown employee"),
    department: String(raw.department || ""),
    title: String(raw.title || ""),
    baseSalary: num0(raw.baseSalary),
    transportAllowance: num0(raw.transportAllowance),
    mealAllowance: num0(raw.mealAllowance),
    otherAllowance: num0(raw.otherAllowance),
    overtimeHours: num0(raw.overtimeHours),
    overtimeRate: num0(raw.overtimeRate),
    overtimePay: num0(raw.overtimePay),
    bonus: num0(raw.bonus),
    absentDays: num0(raw.absentDays),
    unpaidLeaveDays: num0(raw.unpaidLeaveDays),
    tax: num0(raw.tax),
    bpjsKesehatan: num0(raw.bpjsKesehatan),
    bpjsJht: num0(raw.bpjsJht),
    bpjsJp: num0(raw.bpjsJp),
    bpjsEmployee: num0(raw.bpjsEmployee),
    unpaidLeaveDeduction,
    otherDeduction: num0(raw.otherDeduction),
    gross,
    totalDeductions: num0(raw.totalDeductions),
    net: num0(raw.net),
    ptkpStatus: isPtkpStatus(raw.ptkpStatus) ? raw.ptkpStatus : DEFAULT_PTKP_STATUS,
    taxBruto: raw.taxBruto === undefined ? gross - unpaidLeaveDeduction : num0(raw.taxBruto),
    terRate: raw.terRate === null || raw.terRate === undefined ? null : num0(raw.terRate),
    taxRefund: num0(raw.taxRefund),
    employerContributions: num0(raw.employerContributions),
    ...(raw.taxYtd ? { taxYtd: normalizeTaxYtd(raw.taxYtd) } : {}),
  }
}

function normalizeLine(
  raw: Partial<PayrollLine> & { id: string },
  run: { status: PayrollRunStatus; period: string },
  settings: PayrollSettings,
): PayrollLine | null {
  if (!raw.id || !raw.employeeId) return null
  const locked = run.status !== "draft" && Number.isFinite(Number(raw.net)) && raw.net !== undefined
  if (locked) return keepStoredLine(raw)
  // Draft: recompute derived money from stored inputs so math stays single-source.
  const computed = computePayrollLine({
    employeeId: String(raw.employeeId),
    employeeName: String(raw.employeeName || "Unknown employee"),
    department: String(raw.department || ""),
    title: String(raw.title || ""),
    baseSalary: Number(raw.baseSalary) || 0,
    transportAllowance: Number(raw.transportAllowance) || 0,
    mealAllowance: Number(raw.mealAllowance) || 0,
    otherAllowance: Number(raw.otherAllowance) || 0,
    overtimeHours: Number(raw.overtimeHours) || 0,
    bonus: Number(raw.bonus) || 0,
    absentDays: Number(raw.absentDays) || 0,
    unpaidLeaveDays: Number(raw.unpaidLeaveDays) || 0,
    otherDeduction: Number(raw.otherDeduction) || 0,
    ptkpStatus: isPtkpStatus(raw.ptkpStatus) ? raw.ptkpStatus : DEFAULT_PTKP_STATUS,
    period: run.period,
    settings,
    taxYtd: normalizeTaxYtd(raw.taxYtd),
  })
  return { ...computed, id: raw.id }
}

function normalizeRun(raw: Partial<PayrollRun> & { id: string }, settings: PayrollSettings): PayrollRun | null {
  if (!raw.id || !raw.period) return null
  const period = String(raw.period).slice(0, 7)
  const status: PayrollRunStatus = isRunStatus(raw.status) ? raw.status : "draft"
  return {
    id: raw.id,
    number: String(raw.number || "PAY-1001"),
    period,
    payDate: String(raw.payDate || `${period}-25`).slice(0, 10),
    status,
    lines: Array.isArray(raw.lines)
      ? raw.lines
          .map((l) => normalizeLine(l as Partial<PayrollLine> & { id: string }, { status, period }, settings))
          .filter((l): l is PayrollLine => Boolean(l))
      : [],
    createdAt: String(raw.createdAt || nowIso()),
    updatedAt: String(raw.updatedAt || nowIso()),
    paidAt: raw.paidAt ? String(raw.paidAt) : undefined,
  }
}

/** #220: company-level BPJS settings (JKK risk rate, JP wage cap). Drafts recompute on save. */
export function updatePayrollSettings(store: PayrollStore, input: Partial<PayrollSettings>): PayrollStore {
  const settings = normalizePayrollSettings({ ...normalizePayrollSettings(store.settings), ...input })
  return {
    ...store,
    settings,
    runs: store.runs.map((run) =>
      run.status !== "draft"
        ? run
        : { ...run, lines: run.lines.map((l) => normalizeLine(l, run, settings) ?? l) },
    ),
  }
}

/** Phase 5: simpan ~2 tahun run gaji lokal (plus draft terbaru). */
export const PAYROLL_RUN_RETENTION = 36

export function persistPayrollStore(store: PayrollStore): boolean {
  try {
    const runs =
      store.runs.length > PAYROLL_RUN_RETENTION
        ? [...store.runs]
            .sort((a, b) => b.period.localeCompare(a.period) || b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, PAYROLL_RUN_RETENTION)
        : store.runs
    const trimmed = { ...store, runs }
    localStorage.setItem(PAYROLL_STORAGE_KEY, JSON.stringify(trimmed))
    syncStorageKeyToNest(PAYROLL_STORAGE_KEY, trimmed)
  } catch { return false }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PAYROLL_UPDATED_EVENT))
  return true
}

export function loadPayrollStore(): PayrollStore {
  try {
    const raw = localStorage.getItem(PAYROLL_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { runs: [], salaryConfigs: [] }
      const seed = createSeedPayrollStore(); persistPayrollStore(seed); return seed
    }
    const parsed = JSON.parse(raw) as Partial<PayrollStore>
    const settings = normalizePayrollSettings(parsed.settings)
    const runs = Array.isArray(parsed.runs)
      ? parsed.runs.map((r) => normalizeRun(r as Partial<PayrollRun> & { id: string }, settings)).filter((r): r is PayrollRun => Boolean(r))
      : []
    const salaryConfigs = Array.isArray(parsed.salaryConfigs)
      ? parsed.salaryConfigs.map(normalizeConfig).filter((c): c is SalaryConfig => Boolean(c))
      : []
    if (runs.length === 0 && salaryConfigs.length === 0) {
      if (isSeedBlank()) return { runs: [], salaryConfigs: [] }
      const seed = createSeedPayrollStore(); persistPayrollStore(seed); return seed
    }
    return { runs, salaryConfigs, settings }
  } catch {
    if (isSeedBlank()) return { runs: [], salaryConfigs: [] }
    const seed = createSeedPayrollStore(); persistPayrollStore(seed); return seed
  }
}
