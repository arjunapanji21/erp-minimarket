import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
/**
 * Attendance & Leaves — frontend/localStorage only.
 *
 * Route is under Human Resources (`/hr/attendance`, HR module), so the key
 * follows the module convention: `starter.hr.attendance-leaves`. One atomic
 * store holds attendance records, leave requests, and annual-entitlement
 * overrides. The employee master stays in `starter.employees` and is never
 * duplicated as a master here — records only snapshot name/department.
 *
 * Attendance is a *day status* (Present/Late/…). Timesheets
 * (`starter.projects.timesheets`) are project hours — separate concern.
 * Payroll (future) will consume both.
 *
 * Leave approval side effect: approving a leave auto-creates Attendance
 * "On Leave" rows for each working day in range (store calendar, #225) that has
 * no attendance row yet (existing rows are skipped, never overwritten).
 */
export const ATTENDANCE_STORAGE_KEY = "starter.hr.attendance-leaves"
export const ATTENDANCE_UPDATED_EVENT = "starter:attendance-updated"

export const WORK_START = "09:00"
export const DEFAULT_ANNUAL_ENTITLEMENT = 12

export type AttendanceStatus =
  | "present" | "late" | "absent" | "on_leave" | "holiday" | "weekend_off"
export type AttendanceSource = "manual" | "import" | "device"
export type LeaveType =
  | "annual" | "sick" | "unpaid" | "maternity" | "paternity" | "emergency"
export type LeaveStatus = "pending" | "approved" | "rejected" | "cancelled"

/** GPS + selfie bukti clock-in/out (modul HR geofence). */
export type AttendanceClockProof = {
  lat: number
  lng: number
  accuracyM: number
  geofenceId?: string
  geofenceName?: string
  /** JPEG data URL (compressed); optional if selfie not required. */
  selfieDataUrl?: string
}

export type AttendanceRecord = {
  id: string
  employeeId: string
  employeeName: string
  department: string
  date: string
  status: AttendanceStatus
  /** "HH:mm"; only for present/late, otherwise undefined. */
  checkIn?: string
  checkOut?: string
  source: AttendanceSource
  note?: string
  checkInProof?: AttendanceClockProof
  checkOutProof?: AttendanceClockProof
  createdAt: string
  updatedAt: string
}

export type LeaveRequest = {
  id: string
  employeeId: string
  employeeName: string
  department: string
  leaveType: LeaveType
  startDate: string
  endDate: string
  reason?: string
  status: LeaveStatus
  /** Approver note / reject reason. */
  approverNote?: string
  createdAt: string
  updatedAt: string
}

export type LeaveEntitlement = {
  employeeId: string
  annualEntitlement: number
}

/**
 * #225: store working calendar. `workDays` uses JS weekday numbers (0 = Sunday … 6 = Saturday);
 * `holidays` are YYYY-MM-DD dates (national holidays / cuti bersama, edited by the owner each
 * year — not hard-coded because the SKB list changes yearly).
 */
export type WorkCalendar = {
  workDays: number[]
  holidays: string[]
}

export const DEFAULT_WORK_CALENDAR: WorkCalendar = { workDays: [1, 2, 3, 4, 5], holidays: [] }

export type AttendanceLeavesStore = {
  attendance: AttendanceRecord[]
  leaves: LeaveRequest[]
  entitlements: LeaveEntitlement[]
  calendar?: WorkCalendar
}

export function normalizeWorkCalendar(raw: Partial<WorkCalendar> | undefined): WorkCalendar {
  const workDays = Array.isArray(raw?.workDays)
    ? [...new Set(raw.workDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
    : DEFAULT_WORK_CALENDAR.workDays
  const holidays = Array.isArray(raw?.holidays)
    ? [...new Set(raw.holidays.map((d) => String(d).slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort()
    : []
  return { workDays: workDays.length > 0 ? workDays : DEFAULT_WORK_CALENDAR.workDays, holidays }
}

/**
 * Calendar used by the date helpers below when none is passed explicitly — refreshed whenever
 * the attendance store is loaded or saved, so payroll / balances follow the owner's settings.
 */
let activeCalendar: WorkCalendar = DEFAULT_WORK_CALENDAR
export function setActiveWorkCalendar(calendar: WorkCalendar | undefined): void {
  activeCalendar = normalizeWorkCalendar(calendar)
}

export const ATTENDANCE_STATUSES: { label: string; value: AttendanceStatus }[] = [
  { label: "Present", value: "present" },
  { label: "Late", value: "late" },
  { label: "Absent", value: "absent" },
  { label: "On Leave", value: "on_leave" },
  { label: "Holiday", value: "holiday" },
  { label: "Weekend-Off", value: "weekend_off" },
]
export const ATTENDANCE_SOURCES: { label: string; value: AttendanceSource }[] = [
  { label: "Manual", value: "manual" },
  { label: "Import", value: "import" },
  { label: "Device", value: "device" },
]
export const LEAVE_TYPES: { label: string; value: LeaveType }[] = [
  { label: "Annual", value: "annual" },
  { label: "Sick", value: "sick" },
  { label: "Unpaid", value: "unpaid" },
  { label: "Maternity", value: "maternity" },
  { label: "Paternity", value: "paternity" },
  { label: "Emergency / Other", value: "emergency" },
]
export const LEAVE_STATUSES: { label: string; value: LeaveStatus }[] = [
  { label: "Pending", value: "pending" },
  { label: "Disetujui", value: "approved" },
  { label: "Rejected", value: "rejected" },
  { label: "Dibatalkan", value: "cancelled" },
]

export function attendanceStatusLabel(s: AttendanceStatus): string {
  return ATTENDANCE_STATUSES.find((x) => x.value === s)?.label ?? s
}
export function attendanceSourceLabel(s: AttendanceSource): string {
  return ATTENDANCE_SOURCES.find((x) => x.value === s)?.label ?? s
}
export function leaveTypeLabel(t: LeaveType): string {
  return LEAVE_TYPES.find((x) => x.value === t)?.label ?? t
}
export function leaveStatusLabel(s: LeaveStatus): string {
  return LEAVE_STATUSES.find((x) => x.value === s)?.label ?? s
}

/* ------------------------------------------------------------------ */
/* Date / working-day / late helpers (pure)                            */
/* ------------------------------------------------------------------ */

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
export function todayStr(): string { return toDateStr(new Date()) }

export function timeToMinutes(time: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim())
  if (!m) return null
  const h = Number(m[1]); const min = Number(m[2])
  if (h < 0 || h > 23 || min < 0 || min > 59) return null
  return h * 60 + min
}

/** Minutes after WORK_START; > 0 means late. Null when no valid check-in. */
export function lateMinutesFor(
  checkIn: string | undefined,
  status?: AttendanceStatus,
): number | null {
  if (!checkIn) return null
  if (status && status !== "present" && status !== "late") return null
  const start = timeToMinutes(WORK_START); const actual = timeToMinutes(checkIn)
  if (start === null || actual === null) return null
  return Math.max(0, actual - start)
}
export function isLateCheckIn(checkIn: string | undefined): boolean {
  return (lateMinutesFor(checkIn) ?? 0) > 0
}
export function isWorkingDay(dateStr: string, calendar: WorkCalendar = activeCalendar): boolean {
  const day = parseLocalDate(dateStr).getDay() // 0 Sun … 6 Sat
  if (!calendar.workDays.includes(day)) return false
  return !calendar.holidays.includes(dateStr.slice(0, 10))
}
/** Inclusive working-day count between start and end (0 when end < start). */
export function workingDaysBetween(start: string, end: string, calendar: WorkCalendar = activeCalendar): number {
  if (!start || !end || end < start) return 0
  let count = 0
  for (let d = start; d <= end; d = addDays(d, 1)) if (isWorkingDay(d, calendar)) count += 1
  return count
}
/** Inclusive calendar-day count (0 when end < start). */
export function calendarDaysBetween(start: string, end: string): number {
  if (!start || !end || end < start) return 0
  const ms = parseLocalDate(end).getTime() - parseLocalDate(start).getTime()
  return Math.round(ms / 86_400_000) + 1
}
/** Working-day date strings in an inclusive range (used by approve → attendance). */
export function workingDatesBetween(start: string, end: string): string[] {
  const out: string[] = []
  if (!start || !end || end < start) return out
  for (let d = start; d <= end; d = addDays(d, 1)) if (isWorkingDay(d)) out.push(d)
  return out
}
/** #225: working days of a leave that fall inside `year` (a leave can span New Year). */
export function workingDaysInYear(leave: Pick<LeaveRequest, "startDate" | "endDate">, year: number): number {
  const from = `${year}-01-01`
  const to = `${year}-12-31`
  const start = leave.startDate < from ? from : leave.startDate
  const end = leave.endDate > to ? to : leave.endDate
  return workingDaysBetween(start, end)
}
export function leaveDays(leave: Pick<LeaveRequest, "startDate" | "endDate">): {
  calendar: number; working: number
} {
  return {
    calendar: calendarDaysBetween(leave.startDate, leave.endDate),
    working: workingDaysBetween(leave.startDate, leave.endDate),
  }
}

/* ------------------------------------------------------------------ */
/* Aggregations (derived — never stored separately)                    */
/* ------------------------------------------------------------------ */

export type AttendanceDaySummary = {
  date: string | null
  present: number
  late: number
  absent: number
  onLeave: number
  recorded: number
}
export function latestAttendanceDate(attendance: AttendanceRecord[]): string | null {
  if (attendance.length === 0) return null
  return attendance.reduce((max, r) => (r.date > max ? r.date : max), attendance[0]!.date)
}
export function attendanceDaySummary(attendance: AttendanceRecord[]): AttendanceDaySummary {
  const date = latestAttendanceDate(attendance)
  const rows = date ? attendance.filter((r) => r.date === date) : []
  return {
    date,
    present: rows.filter((r) => r.status === "present").length,
    late: rows.filter((r) => r.status === "late").length,
    absent: rows.filter((r) => r.status === "absent").length,
    onLeave: rows.filter((r) => r.status === "on_leave").length,
    recorded: rows.length,
  }
}
/** Approved leave covering `date` (defaults to today) — distinct employees. */
export function onLeaveNow(leaves: LeaveRequest[], date = todayStr()): LeaveRequest[] {
  return leaves.filter(
    (l) => l.status === "approved" && l.startDate <= date && l.endDate >= date,
  )
}
/** Present+Late over counted records (excl. Holiday / Weekend-Off) for YYYY-MM. */
export function attendanceRateThisMonth(attendance: AttendanceRecord[], month = todayStr().slice(0, 7)): number | null {
  const rows = attendance.filter(
    (r) => r.date.startsWith(month) && r.status !== "holiday" && r.status !== "weekend_off",
  )
  if (rows.length === 0) return null
  const attended = rows.filter((r) => r.status === "present" || r.status === "late").length
  return Math.round((attended / rows.length) * 100)
}

export type LeaveBalance = {
  entitlement: number
  hasOverride: boolean
  /** Approved Annual working days in the year. */
  used: number
  /** Pending Annual working days in the year. */
  pending: number
  remaining: number
  /** Approved Sick working days in the year (not deducted from annual). */
  sickTaken: number
}
export function entitlementFor(entitlements: LeaveEntitlement[], employeeId: string): number {
  return entitlements.find((e) => e.employeeId === employeeId)?.annualEntitlement
    ?? DEFAULT_ANNUAL_ENTITLEMENT
}
export function leaveBalanceFor(
  leaves: LeaveRequest[],
  entitlements: LeaveEntitlement[],
  employeeId: string,
  year = Number(todayStr().slice(0, 4)),
): LeaveBalance {
  // #225: count only the days that fall in `year` (a leave over New Year is split).
  const inYear = leaves.filter(
    (l) => l.employeeId === employeeId
      && Number(l.startDate.slice(0, 4)) <= year && Number(l.endDate.slice(0, 4)) >= year,
  )
  const working = (l: LeaveRequest) => workingDaysInYear(l, year)
  const used = inYear
    .filter((l) => l.leaveType === "annual" && l.status === "approved")
    .reduce((sum, l) => sum + working(l), 0)
  const pending = inYear
    .filter((l) => l.leaveType === "annual" && l.status === "pending")
    .reduce((sum, l) => sum + working(l), 0)
  const sickTaken = inYear
    .filter((l) => l.leaveType === "sick" && l.status === "approved")
    .reduce((sum, l) => sum + working(l), 0)
  const entitlement = entitlementFor(entitlements, employeeId)
  return {
    entitlement,
    hasOverride: entitlements.some((e) => e.employeeId === employeeId),
    used, pending, remaining: entitlement - used, sickTaken,
  }
}

export type LeaveBalanceRow = LeaveBalance & {
  id: string
  employeeId: string
  employeeName: string
  department: string
}
export function summarizeLeaveBalances(
  employees: { id: string; name: string; department: string }[],
  leaves: LeaveRequest[],
  entitlements: LeaveEntitlement[],
  year = Number(todayStr().slice(0, 4)),
): LeaveBalanceRow[] {
  return employees
    .map((emp) => ({
      id: emp.id, employeeId: emp.id, employeeName: emp.name, department: emp.department,
      ...leaveBalanceFor(leaves, entitlements, emp.id, year),
    }))
    .sort((a, b) => a.remaining - b.remaining || a.employeeName.localeCompare(b.employeeName))
}

/* ------------------------------------------------------------------ */
/* Seed (relative to today so "today" is always populated)             */
/* ------------------------------------------------------------------ */

function nowIso(): string { return new Date().toISOString() }
function createId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

export function createSeedAttendanceStore(): AttendanceLeavesStore  {
  if (isSeedBlank()) return { attendance: [], leaves: [], entitlements: [] }
  const today = todayStr()
  const yesterday = addDays(today, -1)
  const ts = "2026-01-01T09:00:00.000Z"
  type AttSeed = Omit<AttendanceRecord, "id" | "createdAt" | "updatedAt">
  type LeaveSeed = Omit<LeaveRequest, "id" | "createdAt" | "updatedAt">
  const attendanceSeeds: AttSeed[] = [
    // Today
    { employeeId: "emp_eddie", employeeName: "Eddie Lake", department: "Operations", date: today, status: "present", checkIn: "08:55", checkOut: "17:05", source: "device" },
    { employeeId: "emp_jamik", employeeName: "Jamik Tashpulatov", department: "Engineering", date: today, status: "late", checkIn: "09:22", checkOut: "17:30", source: "device", note: "Traffic on the ring road." },
    { employeeId: "emp_demo", employeeName: "Demo User", department: "Sales", date: today, status: "present", checkIn: "08:48", checkOut: "17:00", source: "manual" },
    { employeeId: "emp_priya", employeeName: "Priya Nair", department: "Warehouse", date: today, status: "present", checkIn: "08:52", checkOut: "16:45", source: "device" },
    { employeeId: "emp_carlos", employeeName: "Carlos Mendes", department: "Finance", date: today, status: "on_leave", source: "manual", note: "Approved annual leave." },
    { employeeId: "emp_hana", employeeName: "Hana Wijaya", department: "Human Resources", date: today, status: "present", checkIn: "08:59", checkOut: "13:00", source: "import" },
    { employeeId: "emp_alex", employeeName: "Alex Rivera", department: "Sales", date: today, status: "absent", source: "manual", note: "No check-in recorded." },
    // Yesterday
    { employeeId: "emp_eddie", employeeName: "Eddie Lake", department: "Operations", date: yesterday, status: "present", checkIn: "08:50", checkOut: "17:10", source: "device" },
    { employeeId: "emp_jamik", employeeName: "Jamik Tashpulatov", department: "Engineering", date: yesterday, status: "present", checkIn: "08:57", checkOut: "17:25", source: "device" },
    { employeeId: "emp_demo", employeeName: "Demo User", department: "Sales", date: yesterday, status: "late", checkIn: "09:18", checkOut: "17:02", source: "manual" },
    { employeeId: "emp_priya", employeeName: "Priya Nair", department: "Warehouse", date: yesterday, status: "present", checkIn: "08:45", checkOut: "16:50", source: "device" },
    { employeeId: "emp_carlos", employeeName: "Carlos Mendes", department: "Finance", date: yesterday, status: "on_leave", source: "manual", note: "Approved annual leave." },
    { employeeId: "emp_hana", employeeName: "Hana Wijaya", department: "Human Resources", date: yesterday, status: "present", checkIn: "09:00", checkOut: "13:05", source: "import" },
    { employeeId: "emp_alex", employeeName: "Alex Rivera", department: "Sales", date: yesterday, status: "present", checkIn: "08:54", checkOut: "17:00", source: "device" },
  ]
  const leaveSeeds: LeaveSeed[] = [
    { employeeId: "emp_carlos", employeeName: "Carlos Mendes", department: "Finance", leaveType: "annual", startDate: yesterday, endDate: addDays(today, 2), reason: "Family trip.", status: "approved", approverNote: "Approved — handover done." },
    { employeeId: "emp_priya", employeeName: "Priya Nair", department: "Warehouse", leaveType: "sick", startDate: addDays(today, -10), endDate: addDays(today, -9), reason: "Flu — medical certificate attached offline.", status: "approved", approverNote: "Get well soon." },
    { employeeId: "emp_eddie", employeeName: "Eddie Lake", department: "Operations", leaveType: "annual", startDate: addDays(today, 7), endDate: addDays(today, 11), reason: "Year-end family leave.", status: "pending" },
    { employeeId: "emp_hana", employeeName: "Hana Wijaya", department: "Human Resources", leaveType: "sick", startDate: addDays(today, 1), endDate: addDays(today, 1), reason: "Medical appointment and rest.", status: "pending" },
    { employeeId: "emp_alex", employeeName: "Alex Rivera", department: "Sales", leaveType: "annual", startDate: addDays(today, -20), endDate: addDays(today, -18), reason: "Personal trip.", status: "rejected", approverNote: "Store opening week — please pick dates after the launch." },
  ]
  return {
    attendance: attendanceSeeds.map((s, i) => ({
      ...s, id: `att_seed_${String(i + 1).padStart(2, "0")}`, createdAt: ts, updatedAt: ts,
    })),
    leaves: leaveSeeds.map((s, i) => ({
      ...s, id: `leave_seed_${String(i + 1).padStart(2, "0")}`, createdAt: ts, updatedAt: ts,
    })),
    // Senior override; everyone else falls back to DEFAULT_ANNUAL_ENTITLEMENT.
    entitlements: [{ employeeId: "emp_eddie", annualEntitlement: 15 }],
  }
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

function isAttendanceStatus(v: unknown): v is AttendanceStatus {
  return ATTENDANCE_STATUSES.some((s) => s.value === v)
}
function isAttendanceSource(v: unknown): v is AttendanceSource {
  return ATTENDANCE_SOURCES.some((s) => s.value === v)
}
function isLeaveType(v: unknown): v is LeaveType {
  return LEAVE_TYPES.some((t) => t.value === v)
}
function isLeaveStatus(v: unknown): v is LeaveStatus {
  return LEAVE_STATUSES.some((s) => s.value === v)
}

function normalizeProof(raw: unknown): AttendanceClockProof | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const o = raw as Partial<AttendanceClockProof>
  const lat = Number(o.lat)
  const lng = Number(o.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined
  return {
    lat,
    lng,
    accuracyM: Math.max(0, Math.round(Number(o.accuracyM) || 0)),
    geofenceId: o.geofenceId ? String(o.geofenceId) : undefined,
    geofenceName: o.geofenceName ? String(o.geofenceName) : undefined,
    selfieDataUrl:
      typeof o.selfieDataUrl === "string" && o.selfieDataUrl.startsWith("data:image/")
        ? o.selfieDataUrl
        : undefined,
  }
}

function normalizeAttendance(raw: Partial<AttendanceRecord> & { id: string }): AttendanceRecord | null {
  if (!raw.id || !raw.employeeId || !raw.date) return null
  const status = isAttendanceStatus(raw.status) ? raw.status : "present"
  const timed = status === "present" || status === "late"
  return {
    id: raw.id,
    employeeId: String(raw.employeeId),
    employeeName: String(raw.employeeName || "Unknown employee"),
    department: String(raw.department || ""),
    date: String(raw.date).slice(0, 10),
    status,
    checkIn: timed && raw.checkIn ? String(raw.checkIn) : undefined,
    checkOut: timed && raw.checkOut ? String(raw.checkOut) : undefined,
    source: isAttendanceSource(raw.source) ? raw.source : "manual",
    note: raw.note ? String(raw.note) : undefined,
    checkInProof: normalizeProof(raw.checkInProof),
    checkOutProof: normalizeProof(raw.checkOutProof),
    createdAt: String(raw.createdAt || nowIso()),
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}
function normalizeLeave(raw: Partial<LeaveRequest> & { id: string }): LeaveRequest | null {
  if (!raw.id || !raw.employeeId || !raw.startDate || !raw.endDate) return null
  return {
    id: raw.id,
    employeeId: String(raw.employeeId),
    employeeName: String(raw.employeeName || "Unknown employee"),
    department: String(raw.department || ""),
    leaveType: isLeaveType(raw.leaveType) ? raw.leaveType : "annual",
    startDate: String(raw.startDate).slice(0, 10),
    endDate: String(raw.endDate).slice(0, 10),
    reason: raw.reason ? String(raw.reason) : undefined,
    status: isLeaveStatus(raw.status) ? raw.status : "pending",
    approverNote: raw.approverNote ? String(raw.approverNote) : undefined,
    createdAt: String(raw.createdAt || nowIso()),
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}
function normalizeEntitlement(raw: Partial<LeaveEntitlement>): LeaveEntitlement | null {
  if (!raw.employeeId) return null
  const days = Math.round(Number(raw.annualEntitlement))
  if (!Number.isFinite(days) || days < 0) return null
  return { employeeId: String(raw.employeeId), annualEntitlement: days }
}

/** Phase 5: retensi lokal absensi / cuti agar blob HR tidak tumbuh tanpa batas. */
export const ATTENDANCE_RETENTION = 2_500
export const LEAVE_RETENTION = 800

function trimAttendanceStore(store: AttendanceLeavesStore): AttendanceLeavesStore {
  const attendance =
    store.attendance.length > ATTENDANCE_RETENTION
      ? [...store.attendance]
          .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, ATTENDANCE_RETENTION)
      : store.attendance
  const leaves =
    store.leaves.length > LEAVE_RETENTION
      ? [...store.leaves]
          .sort((a, b) => b.startDate.localeCompare(a.startDate) || b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, LEAVE_RETENTION)
      : store.leaves
  return { ...store, attendance, leaves }
}

export function persistAttendanceStore(store: AttendanceLeavesStore): boolean {
  try {
    const trimmed = trimAttendanceStore(store)
    setActiveWorkCalendar(store.calendar)
    localStorage.setItem(ATTENDANCE_STORAGE_KEY, JSON.stringify(trimmed))
    syncStorageKeyToNest(ATTENDANCE_STORAGE_KEY, trimmed)
  } catch { return false }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ATTENDANCE_UPDATED_EVENT))
  return true
}

export function loadAttendanceStore(): AttendanceLeavesStore {
  try {
    const raw = localStorage.getItem(ATTENDANCE_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { attendance: [], leaves: [], entitlements: [] }
      const seed = createSeedAttendanceStore(); persistAttendanceStore(seed); return seed
    }
    const parsed = JSON.parse(raw) as Partial<AttendanceLeavesStore>
    const attendance = Array.isArray(parsed.attendance)
      ? parsed.attendance.map((r) => normalizeAttendance(r as Partial<AttendanceRecord> & { id: string })).filter((r): r is AttendanceRecord => Boolean(r))
      : []
    const leaves = Array.isArray(parsed.leaves)
      ? parsed.leaves.map((r) => normalizeLeave(r as Partial<LeaveRequest> & { id: string })).filter((r): r is LeaveRequest => Boolean(r))
      : []
    const entitlements = Array.isArray(parsed.entitlements)
      ? parsed.entitlements.map(normalizeEntitlement).filter((r): r is LeaveEntitlement => Boolean(r))
      : []
    const calendar = normalizeWorkCalendar(parsed.calendar)
    setActiveWorkCalendar(calendar)
    if (attendance.length === 0 && leaves.length === 0 && !parsed.calendar) {
      if (isSeedBlank()) return { attendance: [], leaves: [], entitlements: [] }
      const seed = createSeedAttendanceStore(); persistAttendanceStore(seed); return seed
    }
    return { attendance, leaves, entitlements, calendar }
  } catch {
    if (isSeedBlank()) return { attendance: [], leaves: [], entitlements: [] }
    const seed = createSeedAttendanceStore(); persistAttendanceStore(seed); return seed
  }
}

/* ------------------------------------------------------------------ */
/* Attendance CRUD                                                     */
/* ------------------------------------------------------------------ */

export type AttendanceInput = {
  employeeId: string
  employeeName: string
  department: string
  date: string
  status: AttendanceStatus
  checkIn?: string
  checkOut?: string
  source: AttendanceSource
  note?: string
}

export function validateAttendanceInput(
  input: AttendanceInput,
  attendance: AttendanceRecord[],
  excludeId?: string,
): string | null {
  if (!input.employeeId) return "Select an employee"
  if (!input.date) return "Select a date"
  const duplicate = attendance.some(
    (r) => r.employeeId === input.employeeId && r.date === input.date.slice(0, 10) && r.id !== excludeId,
  )
  if (duplicate) return "This employee already has an attendance record on that date"
  if (input.status === "present" || input.status === "late") {
    const inMin = input.checkIn ? timeToMinutes(input.checkIn) : null
    const outMin = input.checkOut ? timeToMinutes(input.checkOut) : null
    if (inMin === null) return "Enter a check-in time for Present / Late"
    if (outMin === null) return "Enter a check-out time for Present / Late"
    if (outMin <= inMin) return "Check-out must be after check-in"
  }
  return null
}

function toAttendanceFields(input: AttendanceInput) {
  const timed = input.status === "present" || input.status === "late"
  return {
    employeeId: input.employeeId,
    employeeName: input.employeeName.trim(),
    department: input.department.trim(),
    date: input.date.slice(0, 10),
    status: input.status,
    checkIn: timed ? input.checkIn || undefined : undefined,
    checkOut: timed ? input.checkOut || undefined : undefined,
    source: input.source,
    note: input.note?.trim() || undefined,
  }
}

export function createAttendance(
  store: AttendanceLeavesStore, input: AttendanceInput,
): AttendanceLeavesStore | { error: string } {
  const error = validateAttendanceInput(input, store.attendance)
  if (error) return { error }
  const record: AttendanceRecord = {
    id: createId("att"), ...toAttendanceFields(input), createdAt: nowIso(), updatedAt: nowIso(),
  }
  return { ...store, attendance: [record, ...store.attendance] }
}

export function updateAttendance(
  store: AttendanceLeavesStore, id: string, input: AttendanceInput,
): AttendanceLeavesStore | { error: string } {
  if (!store.attendance.some((r) => r.id === id)) return { error: "Attendance record not found" }
  const error = validateAttendanceInput(input, store.attendance, id)
  if (error) return { error }
  return {
    ...store,
    attendance: store.attendance.map((r) => (r.id === id ? { ...r, ...toAttendanceFields(input), updatedAt: nowIso() } : r)),
  }
}

export function deleteAttendance(
  store: AttendanceLeavesStore, id: string,
): AttendanceLeavesStore | { error: string } {
  if (!store.attendance.some((r) => r.id === id)) return { error: "Attendance record not found" }
  return { ...store, attendance: store.attendance.filter((r) => r.id !== id) }
}

function nowHm(): string {
  const d = new Date()
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
}

/**
 * Clock-in / clock-out via geofence + optional selfie (source = device).
 * Clock-in may leave checkOut empty until clock-out.
 */
export function clockAttendance(
  store: AttendanceLeavesStore,
  input: {
    mode: "in" | "out"
    employeeId: string
    employeeName: string
    department: string
    workStart?: string
    proof: AttendanceClockProof
    date?: string
  },
): AttendanceLeavesStore | { error: string } {
  const date = (input.date ?? todayStr()).slice(0, 10)
  const hm = nowHm()
  const existing = store.attendance.find(
    (r) => r.employeeId === input.employeeId && r.date === date,
  )

  if (input.mode === "in") {
    if (existing?.checkIn) {
      return { error: "Already clocked in today" }
    }
    if (existing && (existing.status === "on_leave" || existing.status === "holiday" || existing.status === "weekend_off")) {
      return { error: "Cannot clock in — day already marked as leave/holiday" }
    }
    if (existing && existing.status !== "absent") {
      return { error: "An attendance record already exists for today" }
    }
    const workStart = input.workStart || WORK_START
    const startMin = timeToMinutes(workStart)
    const actualMin = timeToMinutes(hm)
    const lateMin =
      startMin !== null && actualMin !== null ? Math.max(0, actualMin - startMin) : 0
    const status: AttendanceStatus = lateMin > 0 ? "late" : "present"
    const record: AttendanceRecord = {
      id: existing?.id ?? createId("att"),
      employeeId: input.employeeId,
      employeeName: input.employeeName.trim(),
      department: input.department.trim(),
      date,
      status,
      checkIn: hm,
      checkOut: undefined,
      source: "device",
      note: status === "late" ? `Clock-in late (+${lateMin}m)` : undefined,
      checkInProof: input.proof,
      createdAt: existing?.createdAt ?? nowIso(),
      updatedAt: nowIso(),
    }
    const attendance = existing
      ? store.attendance.map((r) => (r.id === existing.id ? record : r))
      : [record, ...store.attendance]
    return { ...store, attendance }
  }

  if (!existing?.checkIn) {
    return { error: "Clock in first before clocking out" }
  }
  if (existing.checkOut) {
    return { error: "Already clocked out today" }
  }
  const inMin = timeToMinutes(existing.checkIn)
  const outMin = timeToMinutes(hm)
  if (inMin !== null && outMin !== null && outMin <= inMin) {
    return { error: "Check-out must be after check-in" }
  }
  return {
    ...store,
    attendance: store.attendance.map((r) =>
      r.id === existing.id
        ? {
            ...r,
            checkOut: hm,
            checkOutProof: input.proof,
            updatedAt: nowIso(),
          }
        : r,
    ),
  }
}

export function todayAttendanceForEmployee(
  attendance: AttendanceRecord[],
  employeeId: string,
  date = todayStr(),
): AttendanceRecord | undefined {
  return attendance.find((r) => r.employeeId === employeeId && r.date === date)
}

/**
 * "Generate Today": creates Present drafts (09:00–17:00, Manual) for every
 * active employee with no record yet on `date`. Duplicates are skipped.
 */
export function generateTodayAttendance(
  store: AttendanceLeavesStore,
  employees: { id: string; name: string; department: string; status: string }[],
  date = todayStr(),
): { store: AttendanceLeavesStore; created: number; skipped: number } {
  const created: AttendanceRecord[] = []
  let skipped = 0
  for (const emp of employees) {
    if (emp.status !== "active") continue
    if (store.attendance.some((r) => r.employeeId === emp.id && r.date === date)) {
      skipped += 1
      continue
    }
    created.push({
      id: createId("att"), employeeId: emp.id, employeeName: emp.name, department: emp.department,
      date, status: "present", checkIn: WORK_START, checkOut: "17:00", source: "manual",
      createdAt: nowIso(), updatedAt: nowIso(),
    })
  }
  if (created.length === 0) return { store, created: 0, skipped }
  return { store: { ...store, attendance: [...created, ...store.attendance] }, created: created.length, skipped }
}

/* ------------------------------------------------------------------ */
/* Leave CRUD + approval workflow                                      */
/* ------------------------------------------------------------------ */

export type LeaveInput = {
  employeeId: string
  employeeName: string
  department: string
  leaveType: LeaveType
  startDate: string
  endDate: string
  reason?: string
}

export function leavesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && aEnd >= bStart
}

export function validateLeaveInput(
  input: LeaveInput,
  leaves: LeaveRequest[],
  excludeId?: string,
): string | null {
  if (!input.employeeId) return "Select an employee"
  if (!input.startDate) return "Select a start date"
  if (!input.endDate) return "Select an end date"
  if (input.endDate < input.startDate) return "End date must be on or after the start date"
  const conflict = leaves.find(
    (l) => l.employeeId === input.employeeId && l.id !== excludeId
      && (l.status === "pending" || l.status === "approved")
      && leavesOverlap(input.startDate, input.endDate, l.startDate, l.endDate),
  )
  if (conflict) {
    return `Overlaps an existing ${leaveStatusLabel(conflict.status).toLowerCase()} ${leaveTypeLabel(conflict.leaveType)} leave (${conflict.startDate} – ${conflict.endDate})`
  }
  return null
}

function toLeaveFields(input: LeaveInput) {
  return {
    employeeId: input.employeeId,
    employeeName: input.employeeName.trim(),
    department: input.department.trim(),
    leaveType: input.leaveType,
    startDate: input.startDate.slice(0, 10),
    endDate: input.endDate.slice(0, 10),
    reason: input.reason?.trim() || undefined,
  }
}

export function canEditLeave(l: Pick<LeaveRequest, "status">): boolean {
  return l.status === "pending"
}
export function canDeleteLeave(l: Pick<LeaveRequest, "status">): boolean {
  return l.status !== "approved"
}

export function createLeave(
  store: AttendanceLeavesStore, input: LeaveInput,
): AttendanceLeavesStore | { error: string } {
  const error = validateLeaveInput(input, store.leaves)
  if (error) return { error }
  const leave: LeaveRequest = {
    id: createId("leave"), ...toLeaveFields(input), status: "pending", createdAt: nowIso(), updatedAt: nowIso(),
  }
  return { ...store, leaves: [leave, ...store.leaves] }
}

export function updateLeave(
  store: AttendanceLeavesStore, id: string, input: LeaveInput,
): AttendanceLeavesStore | { error: string } {
  const existing = store.leaves.find((l) => l.id === id)
  if (!existing) return { error: "Leave request not found" }
  if (!canEditLeave(existing)) return { error: "Only pending requests can be edited — reopen it first" }
  const error = validateLeaveInput(input, store.leaves, id)
  if (error) return { error }
  return {
    ...store,
    leaves: store.leaves.map((l) => (l.id === id ? { ...l, ...toLeaveFields(input), updatedAt: nowIso() } : l)),
  }
}

export function deleteLeave(
  store: AttendanceLeavesStore, id: string,
): AttendanceLeavesStore | { error: string } {
  const existing = store.leaves.find((l) => l.id === id)
  if (!existing) return { error: "Leave request not found" }
  if (!canDeleteLeave(existing)) return { error: "Approved leave cannot be deleted — its attendance days are already marked" }
  return { ...store, leaves: store.leaves.filter((l) => l.id !== id) }
}

function transitionLeave(
  store: AttendanceLeavesStore, id: string,
  from: LeaveStatus[], to: LeaveStatus, patch?: Partial<LeaveRequest>,
): AttendanceLeavesStore | { error: string } {
  const existing = store.leaves.find((l) => l.id === id)
  if (!existing) return { error: "Leave request not found" }
  if (!from.includes(existing.status)) {
    return { error: `Only ${from.map(leaveStatusLabel).join(" / ")} requests can move to ${leaveStatusLabel(to)}` }
  }
  return {
    ...store,
    leaves: store.leaves.map((l) => (l.id === id ? { ...l, ...patch, status: to, updatedAt: nowIso() } : l)),
  }
}

/**
 * Pending → Approved, plus the attendance integration: one On Leave row per
 * working day in range when none exists yet. Existing rows (e.g. a Present
 * check-in) are skipped and counted, never overwritten.
 */
export function approveLeave(
  store: AttendanceLeavesStore, id: string,
): {
  store: AttendanceLeavesStore
  createdAttendance: number
  skippedAttendance: number
  /** #225: annual-leave days beyond the remaining entitlement (warning only, not blocked). */
  overEntitlementDays: number
} | { error: string } {
  const leave = store.leaves.find((l) => l.id === id)
  if (!leave) return { error: "Leave request not found" }
  if (leave.status !== "pending") return { error: "Only pending requests can be approved" }
  let overEntitlementDays = 0
  if (leave.leaveType === "annual") {
    const firstYear = Number(leave.startDate.slice(0, 4))
    const lastYear = Number(leave.endDate.slice(0, 4))
    for (let year = firstYear; year <= lastYear; year++) {
      const balance = leaveBalanceFor(store.leaves, store.entitlements, leave.employeeId, year)
      const need = workingDaysInYear(leave, year)
      overEntitlementDays += Math.max(0, need - Math.max(0, balance.remaining))
    }
  }
  const next = transitionLeave(store, id, ["pending"], "approved", { approverNote: undefined })
  if ("error" in next) return next
  const additions: AttendanceRecord[] = []
  let skipped = 0
  for (const date of workingDatesBetween(leave.startDate, leave.endDate)) {
    if (next.attendance.some((r) => r.employeeId === leave.employeeId && r.date === date)) {
      skipped += 1
      continue
    }
    additions.push({
      id: createId("att"), employeeId: leave.employeeId, employeeName: leave.employeeName,
      department: leave.department, date, status: "on_leave", source: "manual",
      note: `Approved ${leaveTypeLabel(leave.leaveType).toLowerCase()} leave.`,
      createdAt: nowIso(), updatedAt: nowIso(),
    })
  }
  return {
    store: { ...next, attendance: [...additions, ...next.attendance] },
    createdAttendance: additions.length,
    skippedAttendance: skipped,
    overEntitlementDays,
  }
}

/** #225: replace the working calendar (work weekdays + holidays). */
export function setWorkCalendar(
  store: AttendanceLeavesStore, calendar: Partial<WorkCalendar>,
): AttendanceLeavesStore | { error: string } {
  if (Array.isArray(calendar.workDays) && calendar.workDays.length === 0) {
    return { error: "Pick at least one working day" }
  }
  const bad = (calendar.holidays ?? []).find((d) => !/^\d{4}-\d{2}-\d{2}$/.test(String(d).trim()))
  if (bad) return { error: `Invalid holiday date: ${bad} (use YYYY-MM-DD)` }
  return { ...store, calendar: normalizeWorkCalendar({ ...normalizeWorkCalendar(store.calendar), ...calendar }) }
}

/** Pending → Rejected; a short reason is required. */
export function rejectLeave(
  store: AttendanceLeavesStore, id: string, reason: string,
): AttendanceLeavesStore | { error: string } {
  const trimmed = reason.trim()
  if (!trimmed) return { error: "Add a short reason so the employee knows what to fix" }
  return transitionLeave(store, id, ["pending"], "rejected", { approverNote: trimmed })
}
/** Pending → Cancelled (employee withdraws their own request). */
export function cancelLeave(
  store: AttendanceLeavesStore, id: string,
): AttendanceLeavesStore | { error: string } {
  return transitionLeave(store, id, ["pending"], "cancelled", { approverNote: undefined })
}
/** Rejected/Cancelled → Pending again. */
export function reopenLeave(
  store: AttendanceLeavesStore, id: string,
): AttendanceLeavesStore | { error: string } {
  return transitionLeave(store, id, ["rejected", "cancelled"], "pending", { approverNote: undefined })
}

/* ------------------------------------------------------------------ */
/* Entitlements                                                        */
/* ------------------------------------------------------------------ */

export function setAnnualEntitlement(
  store: AttendanceLeavesStore, employeeId: string, days: number,
): AttendanceLeavesStore | { error: string } {
  if (!employeeId) return { error: "Select an employee" }
  if (!Number.isFinite(days) || days < 0 || days > 60 || Math.round(days) !== days) {
    return { error: "Entitlement must be a whole number between 0 and 60 days" }
  }
  const rest = store.entitlements.filter((e) => e.employeeId !== employeeId)
  // Storing the default explicitly is harmless; keep the override list clean.
  const entitlements = days === DEFAULT_ANNUAL_ENTITLEMENT
    ? rest
    : [...rest, { employeeId, annualEntitlement: days }]
  return { ...store, entitlements }
}
