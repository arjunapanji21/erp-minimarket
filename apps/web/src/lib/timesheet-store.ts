import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
/**
 * Timesheets — frontend/localStorage only.
 *
 * Route lives under Project Management (`/projects/timesheets`), so the key
 * follows the recent module convention (`starter.<module>.<entity>`, cf.
 * `starter.manufacturing.*`, `starter.sales.*`): `starter.projects.timesheets`.
 * The employee master (`starter.employees`) is a flat legacy key, not an
 * `starter.hr.*` convention, so no HR-prefixed key is introduced here.
 *
 * Hours math (single source of truth):
 *   grossMinutes  = end − start            (same-day only; end must be > start)
 *   totalHours    = (gross − breakMinutes) / 60
 *   regularHours  = min(totalHours, 8)
 *   overtimeHours = max(0, totalHours − 8)   (daily OT threshold: 8h)
 *
 * Lifecycle: Draft → Submitted → Approved, Submitted → Rejected (reason
 * required), Approved/Rejected → Draft via Reopen. Approved entries are
 * locked from edit/delete until reopened. Only Approved hours feed Payroll
 * (future) — see `getApprovedHoursByEmployee`.
 */
export const TIMESHEET_STORAGE_KEY = "starter.projects.timesheets"
export const TIMESHEET_UPDATED_EVENT = "starter:timesheet-updated"

export type TimesheetStatus = "draft" | "submitted" | "approved" | "rejected"
export type TimesheetWorkType = "regular" | "overtime" | "remote" | "on_site" | "travel"

export type TimesheetEntry = {
  id: string
  employeeId: string
  /** Snapshots from the employee master at save time. */
  employeeName: string
  department: string
  date: string
  workType: TimesheetWorkType
  /** Project / task — WO number and/or short free text. */
  project?: string
  startTime: string
  endTime: string
  breakMinutes: number
  status: TimesheetStatus
  notes?: string
  rejectReason?: string
  createdAt: string
  updatedAt: string
}

export type TimesheetStore = { entries: TimesheetEntry[] }

export const TIMESHEET_STATUSES: { label: string; value: TimesheetStatus }[] = [
  { label: "Draft", value: "draft" },
  { label: "Submitted", value: "submitted" },
  { label: "Disetujui", value: "approved" },
  { label: "Rejected", value: "rejected" },
]
export const TIMESHEET_WORK_TYPES: { label: string; value: TimesheetWorkType }[] = [
  { label: "Regular", value: "regular" },
  { label: "Overtime", value: "overtime" },
  { label: "Remote", value: "remote" },
  { label: "On-site", value: "on_site" },
  { label: "Travel", value: "travel" },
]

export function timesheetStatusLabel(s: TimesheetStatus): string {
  return TIMESHEET_STATUSES.find((x) => x.value === s)?.label ?? s
}
export function workTypeLabel(w: TimesheetWorkType): string {
  return TIMESHEET_WORK_TYPES.find((x) => x.value === w)?.label ?? w
}

/* ------------------------------------------------------------------ */
/* Hours + week helpers                                                */
/* ------------------------------------------------------------------ */

export const OVERTIME_THRESHOLD_HOURS = 8

export function timeToMinutes(time: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim())
  if (!m) return null
  const h = Number(m[1]); const min = Number(m[2])
  if (h < 0 || h > 23 || min < 0 || min > 59) return null
  return h * 60 + min
}

/** Total / regular / overtime hours for one entry (negative-safe). */
export function entryHours(e: Pick<TimesheetEntry, "startTime" | "endTime" | "breakMinutes">): {
  total: number; regular: number; overtime: number
} {
  const start = timeToMinutes(e.startTime); const end = timeToMinutes(e.endTime)
  if (start === null || end === null || end <= start) return { total: 0, regular: 0, overtime: 0 }
  const total = Math.max(0, (end - start - Math.max(0, e.breakMinutes || 0)) / 60)
  return {
    total,
    regular: Math.min(total, OVERTIME_THRESHOLD_HOURS),
    overtime: Math.max(0, total - OVERTIME_THRESHOLD_HOURS),
  }
}

export function parseLocalDate(dateStr: string): Date {
  return new Date(`${dateStr.slice(0, 10)}T12:00:00`)
}
export function toDateStr(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
export function addDays(dateStr: string, days: number): string {
  const d = parseLocalDate(dateStr); d.setDate(d.getDate() + days); return toDateStr(d)
}
/** Monday (local) of the week containing `dateStr`. */
export function weekStartOf(dateStr: string): string {
  const d = parseLocalDate(dateStr)
  const diff = (d.getDay() + 6) % 7 // Mon=0 … Sun=6
  d.setDate(d.getDate() - diff)
  return toDateStr(d)
}
export function todayStr(): string { return toDateStr(new Date()) }
export function formatHours(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1).replace(/\.0$/, "")
}

/* ------------------------------------------------------------------ */
/* Aggregations (derived — never stored separately)                    */
/* ------------------------------------------------------------------ */

export type WeeklySummaryRow = {
  id: string
  employeeId: string
  employeeName: string
  department: string
  weekStart: string
  weekEnd: string
  regularHours: number
  overtimeHours: number
  totalHours: number
  entriesCount: number
  approvedCount: number
}

export function summarizeWeekly(entries: TimesheetEntry[]): WeeklySummaryRow[] {
  const map = new Map<string, WeeklySummaryRow>()
  for (const e of entries) {
    const weekStart = weekStartOf(e.date)
    const key = `${e.employeeId}_${weekStart}`
    const row = map.get(key) ?? {
      id: key, employeeId: e.employeeId, employeeName: e.employeeName, department: e.department,
      weekStart, weekEnd: addDays(weekStart, 6),
      regularHours: 0, overtimeHours: 0, totalHours: 0, entriesCount: 0, approvedCount: 0,
    }
    const h = entryHours(e)
    row.regularHours += h.regular; row.overtimeHours += h.overtime; row.totalHours += h.total
    row.entriesCount += 1
    if (e.status === "approved") row.approvedCount += 1
    map.set(key, row)
  }
  return [...map.values()].sort(
    (a, b) => b.weekStart.localeCompare(a.weekStart) || b.totalHours - a.totalHours || a.employeeName.localeCompare(b.employeeName),
  )
}

export type ApprovedHoursByEmployee = {
  employeeId: string
  employeeName: string
  department: string
  regularHours: number
  overtimeHours: number
  totalHours: number
  entriesCount: number
}

/**
 * Payroll link (future consumer): APPROVED hours only, within an inclusive
 * date period. Pure — Payroll will read this when it becomes a real page.
 */
export function getApprovedHoursByEmployee(
  entries: TimesheetEntry[],
  period: { from: string; to: string },
): ApprovedHoursByEmployee[] {
  const map = new Map<string, ApprovedHoursByEmployee>()
  for (const e of entries) {
    if (e.status !== "approved") continue
    if (e.date < period.from || e.date > period.to) continue
    const row = map.get(e.employeeId) ?? {
      employeeId: e.employeeId, employeeName: e.employeeName, department: e.department,
      regularHours: 0, overtimeHours: 0, totalHours: 0, entriesCount: 0,
    }
    const h = entryHours(e)
    row.regularHours += h.regular; row.overtimeHours += h.overtime; row.totalHours += h.total
    row.entriesCount += 1
    map.set(e.employeeId, row)
  }
  return [...map.values()].sort((a, b) => b.totalHours - a.totalHours || a.employeeName.localeCompare(b.employeeName))
}

export type TimesheetPeriodSummary = {
  totalHours: number
  overtimeHours: number
  pendingApproval: number
  employeesLogged: number
}
export function summarizeWeek(entries: TimesheetEntry[], weekStart: string): TimesheetPeriodSummary {
  const inWeek = entries.filter((e) => weekStartOf(e.date) === weekStart)
  let totalHours = 0; let overtimeHours = 0
  const employees = new Set<string>()
  for (const e of inWeek) {
    const h = entryHours(e); totalHours += h.total; overtimeHours += h.overtime; employees.add(e.employeeId)
  }
  return {
    totalHours, overtimeHours,
    pendingApproval: inWeek.filter((e) => e.status === "submitted").length,
    employeesLogged: employees.size,
  }
}

/* ------------------------------------------------------------------ */
/* Lifecycle guards                                                    */
/* ------------------------------------------------------------------ */

export function canEditTimesheet(e: Pick<TimesheetEntry, "status">): boolean {
  return e.status === "draft" || e.status === "rejected"
}
export function canDeleteTimesheet(e: Pick<TimesheetEntry, "status">): boolean {
  return e.status === "draft" || e.status === "rejected"
}
export function canSubmitTimesheet(e: Pick<TimesheetEntry, "status">): boolean {
  return e.status === "draft" || e.status === "rejected"
}

/* ------------------------------------------------------------------ */
/* Seed (relative to today so "this week" is always populated)         */
/* ------------------------------------------------------------------ */

function nowIso(): string { return new Date().toISOString() }
function createId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

export function createSeedTimesheetStore(): TimesheetStore  {
  if (isSeedBlank()) return { entries: [] }
  const monday = weekStartOf(todayStr())
  const lastMonday = addDays(monday, -7)
  const at = (base: string, offset: number) => addDays(base, offset)
  const ts = "2026-01-01T09:00:00.000Z"
  type Seed = Omit<TimesheetEntry, "id" | "createdAt" | "updatedAt">
  const seeds: Seed[] = [
    // Last week — mostly approved (feeds Payroll)
    { employeeId: "emp_eddie", employeeName: "Eddie Lake", department: "Operations", date: at(lastMonday, 0), workType: "on_site", project: "WO-1001", startTime: "08:00", endTime: "17:00", breakMinutes: 60, status: "approved" },
    { employeeId: "emp_eddie", employeeName: "Eddie Lake", department: "Operations", date: at(lastMonday, 1), workType: "overtime", project: "WO-1001", startTime: "08:00", endTime: "18:30", breakMinutes: 60, status: "approved", notes: "Stayed late to close the mug gift-set run." },
    { employeeId: "emp_jamik", employeeName: "Jamik Tashpulatov", department: "Engineering", date: at(lastMonday, 0), workType: "remote", project: "Platform maintenance", startTime: "09:00", endTime: "17:30", breakMinutes: 30, status: "approved" },
    { employeeId: "emp_jamik", employeeName: "Jamik Tashpulatov", department: "Engineering", date: at(lastMonday, 2), workType: "on_site", project: "WO-1002", startTime: "08:00", endTime: "19:00", breakMinutes: 60, status: "approved" },
    { employeeId: "emp_priya", employeeName: "Priya Nair", department: "Warehouse", date: at(lastMonday, 0), workType: "on_site", project: "Warehouse cycle count", startTime: "06:00", endTime: "14:30", breakMinutes: 30, status: "approved" },
    { employeeId: "emp_priya", employeeName: "Priya Nair", department: "Warehouse", date: at(lastMonday, 3), workType: "overtime", project: "Inbound receiving", startTime: "06:00", endTime: "16:00", breakMinutes: 30, status: "approved" },
    { employeeId: "emp_demo", employeeName: "Demo User", department: "Sales", date: at(lastMonday, 1), workType: "regular", project: "Client visits", startTime: "09:00", endTime: "17:00", breakMinutes: 60, status: "approved" },
    { employeeId: "emp_hana", employeeName: "Hana Wijaya", department: "Human Resources", date: at(lastMonday, 4), workType: "remote", project: "Recruitment screening", startTime: "09:00", endTime: "13:00", breakMinutes: 0, status: "approved" },
    // This week — pending approval, one draft, one rejected
    { employeeId: "emp_eddie", employeeName: "Eddie Lake", department: "Operations", date: at(monday, 0), workType: "on_site", project: "WO-1003", startTime: "08:00", endTime: "17:30", breakMinutes: 60, status: "submitted" },
    { employeeId: "emp_jamik", employeeName: "Jamik Tashpulatov", department: "Engineering", date: at(monday, 0), workType: "remote", project: "Release hardening", startTime: "09:00", endTime: "18:00", breakMinutes: 30, status: "submitted" },
    { employeeId: "emp_priya", employeeName: "Priya Nair", department: "Warehouse", date: at(monday, 0), workType: "on_site", project: "Outbound picking", startTime: "06:00", endTime: "15:00", breakMinutes: 30, status: "submitted" },
    { employeeId: "emp_alex", employeeName: "Alex Rivera", department: "Sales", date: at(monday, 0), workType: "on_site", project: "Store opening shift", startTime: "10:00", endTime: "19:00", breakMinutes: 60, status: "submitted" },
    { employeeId: "emp_demo", employeeName: "Demo User", department: "Sales", date: at(monday, 1), workType: "travel", project: "Customer onboarding visit", startTime: "09:00", endTime: "12:30", breakMinutes: 0, status: "draft" },
    { employeeId: "emp_hana", employeeName: "Hana Wijaya", department: "Human Resources", date: at(monday, 1), workType: "remote", project: "Policy review", startTime: "09:00", endTime: "17:00", breakMinutes: 60, status: "rejected", rejectReason: "Hours overlap an approved leave day — please correct and resubmit." },
  ]
  return {
    entries: seeds.map((s, i) => ({
      ...s, id: `ts_seed_${String(i + 1).padStart(2, "0")}`, createdAt: ts, updatedAt: ts,
    })),
  }
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

function isStatus(v: unknown): v is TimesheetStatus {
  return v === "draft" || v === "submitted" || v === "approved" || v === "rejected"
}
function isWorkType(v: unknown): v is TimesheetWorkType {
  return v === "regular" || v === "overtime" || v === "remote" || v === "on_site" || v === "travel"
}

function normalizeEntry(raw: Partial<TimesheetEntry> & { id: string }): TimesheetEntry | null {
  if (!raw.id || !raw.employeeId || !raw.date) return null
  return {
    id: raw.id,
    employeeId: String(raw.employeeId),
    employeeName: String(raw.employeeName || "Unknown employee"),
    department: String(raw.department || ""),
    date: String(raw.date).slice(0, 10),
    workType: isWorkType(raw.workType) ? raw.workType : "regular",
    project: raw.project ? String(raw.project) : undefined,
    startTime: String(raw.startTime || "08:00"),
    endTime: String(raw.endTime || "17:00"),
    breakMinutes: Math.max(0, Number(raw.breakMinutes) || 0),
    status: isStatus(raw.status) ? raw.status : "draft",
    notes: raw.notes ? String(raw.notes) : undefined,
    rejectReason: raw.rejectReason ? String(raw.rejectReason) : undefined,
    createdAt: String(raw.createdAt || nowIso()),
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

/** Phase 5: retensi entri timesheet lokal. */
export const TIMESHEET_RETENTION = 2_000

export function persistTimesheetStore(store: TimesheetStore): boolean {
  try {
    const entries =
      store.entries.length > TIMESHEET_RETENTION
        ? [...store.entries]
            .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, TIMESHEET_RETENTION)
        : store.entries
    const trimmed = { entries }
    localStorage.setItem(TIMESHEET_STORAGE_KEY, JSON.stringify(trimmed))
    syncStorageKeyToNest(TIMESHEET_STORAGE_KEY, trimmed)
  } catch { return false }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(TIMESHEET_UPDATED_EVENT))
  return true
}

export function loadTimesheetStore(): TimesheetStore {
  try {
    const raw = localStorage.getItem(TIMESHEET_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { entries: [] }
      const seed = createSeedTimesheetStore(); persistTimesheetStore(seed); return seed
    }
    const parsed = JSON.parse(raw) as Partial<TimesheetStore>
    const entries = Array.isArray(parsed.entries)
      ? parsed.entries.map((r) => normalizeEntry(r as Partial<TimesheetEntry> & { id: string })).filter((e): e is TimesheetEntry => Boolean(e))
      : []
    if (entries.length === 0) {
      if (isSeedBlank()) return { entries: [] }
      const seed = createSeedTimesheetStore(); persistTimesheetStore(seed); return seed
    }
    return { entries }
  } catch {
    if (isSeedBlank()) return { entries: [] }
    const seed = createSeedTimesheetStore(); persistTimesheetStore(seed); return seed
  }
}

/* ------------------------------------------------------------------ */
/* CRUD + approval workflow                                            */
/* ------------------------------------------------------------------ */

export type TimesheetInput = {
  employeeId: string
  employeeName: string
  department: string
  date: string
  workType: TimesheetWorkType
  project?: string
  startTime: string
  endTime: string
  breakMinutes: number
  notes?: string
}

export function validateTimesheetInput(input: TimesheetInput): string | null {
  if (!input.employeeId) return "Select an employee"
  if (!input.date) return "Select a date"
  const start = timeToMinutes(input.startTime); const end = timeToMinutes(input.endTime)
  if (start === null) return "Enter a valid start time"
  if (end === null) return "Enter a valid end time"
  if (end <= start) return "End time must be after start time — overnight shifts are not supported yet"
  const gross = end - start
  if (gross > 24 * 60) return "A single entry cannot exceed 24 hours"
  if (!Number.isFinite(input.breakMinutes) || input.breakMinutes < 0) return "Break cannot be negative"
  if (input.breakMinutes >= gross) return "Break must be shorter than the shift"
  return null
}

function toFields(input: TimesheetInput) {
  return {
    employeeId: input.employeeId,
    employeeName: input.employeeName.trim(),
    department: input.department.trim(),
    date: input.date.slice(0, 10),
    workType: input.workType,
    project: input.project?.trim() || undefined,
    startTime: input.startTime,
    endTime: input.endTime,
    breakMinutes: Math.max(0, Math.round(input.breakMinutes || 0)),
    notes: input.notes?.trim() || undefined,
  }
}

export function createTimesheet(store: TimesheetStore, input: TimesheetInput): TimesheetStore | { error: string } {
  const error = validateTimesheetInput(input)
  if (error) return { error }
  const entry: TimesheetEntry = {
    id: createId("ts"), ...toFields(input), status: "draft", createdAt: nowIso(), updatedAt: nowIso(),
  }
  return { entries: [entry, ...store.entries] }
}

export function updateTimesheet(store: TimesheetStore, id: string, input: TimesheetInput): TimesheetStore | { error: string } {
  const existing = store.entries.find((e) => e.id === id)
  if (!existing) return { error: "Timesheet entry not found" }
  if (!canEditTimesheet(existing)) return { error: "Only draft or rejected entries can be edited — reopen it first" }
  const error = validateTimesheetInput(input)
  if (error) return { error }
  return { entries: store.entries.map((e) => (e.id === id ? { ...e, ...toFields(input), updatedAt: nowIso() } : e)) }
}

export function deleteTimesheet(store: TimesheetStore, id: string): TimesheetStore | { error: string } {
  const existing = store.entries.find((e) => e.id === id)
  if (!existing) return { error: "Timesheet entry not found" }
  if (!canDeleteTimesheet(existing)) return { error: "Only draft or rejected entries can be deleted — approved entries are protected" }
  return { entries: store.entries.filter((e) => e.id !== id) }
}

function transition(
  store: TimesheetStore, id: string, from: TimesheetStatus[], to: TimesheetStatus, patch?: Partial<TimesheetEntry>,
): TimesheetStore | { error: string } {
  const existing = store.entries.find((e) => e.id === id)
  if (!existing) return { error: "Timesheet entry not found" }
  if (!from.includes(existing.status)) {
    return { error: `Only ${from.map(timesheetStatusLabel).join(" / ")} entries can move to ${timesheetStatusLabel(to)}` }
  }
  return {
    entries: store.entries.map((e) => (e.id === id ? { ...e, ...patch, status: to, updatedAt: nowIso() } : e)),
  }
}

/** Draft/Rejected → Submitted (clears any previous reject reason). */
export function submitTimesheet(store: TimesheetStore, id: string): TimesheetStore | { error: string } {
  return transition(store, id, ["draft", "rejected"], "submitted", { rejectReason: undefined })
}
/** Submitted → Approved. Approved hours become eligible for Payroll. */
export function approveTimesheet(store: TimesheetStore, id: string): TimesheetStore | { error: string } {
  return transition(store, id, ["submitted"], "approved", { rejectReason: undefined })
}
/** Submitted → Rejected; a short reason is required. */
export function rejectTimesheet(store: TimesheetStore, id: string, reason: string): TimesheetStore | { error: string } {
  const trimmed = reason.trim()
  if (!trimmed) return { error: "Add a short reason so the employee knows what to fix" }
  return transition(store, id, ["submitted"], "rejected", { rejectReason: trimmed })
}
/** Approved/Rejected → Draft (unlocks editing). */
export function reopenTimesheet(store: TimesheetStore, id: string): TimesheetStore | { error: string } {
  return transition(store, id, ["approved", "rejected"], "draft", { rejectReason: undefined })
}
