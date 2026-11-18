"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  CalendarDaysIcon, CheckCircle2Icon, ClockIcon, DownloadIcon, EllipsisVerticalIcon,
  HourglassIcon, PalmtreeIcon, PlusIcon, RotateCcwIcon, Trash2Icon, UsersIcon, XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import { CreateSheet, CreateSheetSubmit } from "@/components/create-sheet"
import { computeFacetCounts, DataTableFacetedFilter } from "@/components/data-table-faceted-filter"
import { DataTableToolbarReset } from "@/components/data-table-toolbar-reset"
import {
  createResourceColumnHelper, ResourceColumnHeader, ResourceDataTable, resourceBaseColumns,
} from "@/components/resource-data-table"
import { ShellMainContent } from "@/components/shell-main-content"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@starter/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { Textarea } from "@starter/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@starter/ui/tooltip"
import { EMPLOYEES_STORAGE_KEY, loadEmployees, type Employee } from "@/lib/employees-store"
import {
  approveLeave, attendanceDaySummary, attendanceRateThisMonth, attendanceSourceLabel,
  attendanceStatusLabel, calendarDaysBetween, cancelLeave, canDeleteLeave, canEditLeave,
  createAttendance, createLeave, deleteAttendance, deleteLeave, generateTodayAttendance,
  lateMinutesFor, leaveDays, leaveStatusLabel, leaveTypeLabel,
  loadAttendanceStore, onLeaveNow, persistAttendanceStore, rejectLeave, reopenLeave,
  setAnnualEntitlement, setWorkCalendar, summarizeLeaveBalances, todayStr, updateAttendance, updateLeave,
  normalizeWorkCalendar,
  workingDaysBetween, ATTENDANCE_SOURCES, ATTENDANCE_STATUSES, ATTENDANCE_STORAGE_KEY,
  ATTENDANCE_UPDATED_EVENT, DEFAULT_ANNUAL_ENTITLEMENT, LEAVE_STATUSES, LEAVE_TYPES, WORK_START,
  type AttendanceLeavesStore, type AttendanceRecord, type AttendanceSource, type AttendanceStatus,
  type LeaveBalanceRow, type LeaveRequest, type LeaveStatus, type LeaveType,
} from "@/lib/attendance-store"
import { AttendanceClockCard } from "@/components/hr/attendance-clock-card"
import { useTx } from "@/lib/i18n"
import { downloadCsv } from "@/lib/valuation-store"
import { cn } from "@/lib/utils"

const attendanceHelper = createResourceColumnHelper<AttendanceRecord>()
const leaveHelper = createResourceColumnHelper<LeaveRequest>()
const balanceHelper = createResourceColumnHelper<LeaveBalanceRow>()

type SheetMode = "attendance" | "leave" | "reject" | "entitlement" | "calendar"
const WEEKDAYS: { value: number; label: string }[] = [
  { value: 1, label: "Sen" }, { value: 2, label: "Sel" }, { value: 3, label: "Rab" },
  { value: 4, label: "Kam" }, { value: 5, label: "Jum" }, { value: 6, label: "Sab" }, { value: 0, label: "Min" },
]
type AttendanceForm = {
  employeeId: string; date: string; status: AttendanceStatus
  checkIn: string; checkOut: string; source: AttendanceSource; note: string
}
type LeaveForm = {
  employeeId: string; leaveType: LeaveType; startDate: string; endDate: string; reason: string
}

function truncateLabel(text: string, max = 36): string {
  const t = text.trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}
function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "?"
}
function fmtDate(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00`)
  return Number.isNaN(d.getTime()) ? dateStr : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
}
function monthLabel(month: string): string {
  const d = new Date(`${month}-01T12:00:00`)
  return Number.isNaN(d.getTime()) ? month : d.toLocaleDateString(undefined, { month: "long", year: "numeric" })
}

function EmployeeCell({ name, department }: { name: string; department: string }) {
  return (
    <div className="flex min-w-40 items-center gap-2.5">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-medium text-primary" aria-hidden>{initials(name)}</div>
      <div className="grid min-w-0">
        <span className="truncate font-medium">{name}</span>
        <span className="truncate text-xs text-muted-foreground">{department || "—"}</span>
      </div>
    </div>
  )
}

function AttendanceStatusBadge({ record }: { record: AttendanceRecord }) {
  const late = lateMinutesFor(record.checkIn, record.status)
  const label = attendanceStatusLabel(record.status)
  if (record.status === "present") return <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"><CheckCircle2Icon className="size-3.5" />{label}</Badge>
  if (record.status === "late") return <Badge variant="outline" className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"><ClockIcon className="size-3.5" />{label}{late ? ` · ${late}m` : ""}</Badge>
  if (record.status === "absent") return <Badge variant="outline" className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"><XCircleIcon className="size-3.5" />{label}</Badge>
  if (record.status === "on_leave") return <Badge variant="outline" className="gap-1 border-sky-500/25 bg-sky-500/10 px-1.5 text-sky-700 dark:text-sky-400"><PalmtreeIcon className="size-3.5" />{label}</Badge>
  return <Badge variant="secondary" className="gap-1 px-1.5">{label}</Badge>
}

function LeaveStatusBadge({ status }: { status: LeaveStatus }) {
  const label = leaveStatusLabel(status)
  if (status === "approved") return <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"><CheckCircle2Icon className="size-3.5" />{label}</Badge>
  if (status === "rejected") return <Badge variant="outline" className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"><XCircleIcon className="size-3.5" />{label}</Badge>
  if (status === "pending") return <Badge variant="outline" className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"><HourglassIcon className="size-3.5" />{label}</Badge>
  return <Badge variant="secondary" className="gap-1 px-1.5">{label}</Badge>
}

function emptyAttendanceForm(employees: Employee[]): AttendanceForm {
  const first = employees.find((e) => e.status !== "terminated")
  return {
    employeeId: first?.id ?? "", date: todayStr(), status: "present",
    checkIn: WORK_START, checkOut: "17:00", source: "manual", note: "",
  }
}
function emptyLeaveForm(employees: Employee[]): LeaveForm {
  const first = employees.find((e) => e.status !== "terminated")
  const today = todayStr()
  return { employeeId: first?.id ?? "", leaveType: "annual", startDate: today, endDate: today, reason: "" }
}

export function AttendanceLeavesPage() {
  const tx = useTx()
  const [store, setStore] = useState<AttendanceLeavesStore>({ attendance: [], leaves: [], entitlements: [] })
  const [employees, setEmployees] = useState<Employee[]>([])
  const [activeTab, setActiveTab] = useState("clock")

  const [attQuery, setAttQuery] = useState("")
  const [attStatusFilters, setAttStatusFilters] = useState<string[]>([])
  const [attDeptFilters, setAttDeptFilters] = useState<string[]>([])
  const [attMonth, setAttMonth] = useState("all")

  const [leaveQuery, setLeaveQuery] = useState("")
  const [leaveStatusFilters, setLeaveStatusFilters] = useState<string[]>([])
  const [leaveTypeFilters, setLeaveTypeFilters] = useState<string[]>([])
  const [leaveDeptFilters, setLeaveDeptFilters] = useState<string[]>([])

  const [balanceQuery, setBalanceQuery] = useState("")

  const [sheetOpen, setSheetOpen] = useState(false)
  const [sheetMode, setSheetMode] = useState<SheetMode>("attendance")
  const [editingAttendanceId, setEditingAttendanceId] = useState<string | null>(null)
  const [editingLeaveId, setEditingLeaveId] = useState<string | null>(null)
  const [rejectLeaveId, setRejectLeaveId] = useState<string | null>(null)
  const [rejectReason, setRejectReason] = useState("")
  const [entitlementEmployeeId, setEntitlementEmployeeId] = useState<string | null>(null)
  const [entitlementDays, setEntitlementDays] = useState(String(DEFAULT_ANNUAL_ENTITLEMENT))
  const [calendarForm, setCalendarForm] = useState<{ workDays: number[]; holidays: string }>({ workDays: [1, 2, 3, 4, 5], holidays: "" })
  const [attForm, setAttForm] = useState<AttendanceForm>(() => emptyAttendanceForm([]))
  const [leaveForm, setLeaveForm] = useState<LeaveForm>(() => emptyLeaveForm([]))

  useEffect(() => {
    setStore(loadAttendanceStore()); setEmployees(loadEmployees())
  }, [])
  useEffect(() => {
    const reload = () => { setStore(loadAttendanceStore()); setEmployees(loadEmployees()) }
    const onStorage = (e: StorageEvent) => {
      if (e.key === ATTENDANCE_STORAGE_KEY || e.key === EMPLOYEES_STORAGE_KEY || e.key === null) reload()
    }
    window.addEventListener("storage", onStorage)
    window.addEventListener(ATTENDANCE_UPDATED_EVENT, reload)
    return () => { window.removeEventListener("storage", onStorage); window.removeEventListener(ATTENDANCE_UPDATED_EVENT, reload) }
  }, [])

  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees])
  const today = todayStr()
  const currentYear = Number(today.slice(0, 4))
  const currentMonth = today.slice(0, 7)

  /* ---------------- Summary cards ---------------- */
  const daySummary = useMemo(() => attendanceDaySummary(store.attendance), [store.attendance])
  const leaveNow = useMemo(() => onLeaveNow(store.leaves, today), [store.leaves, today])
  const pendingLeaves = useMemo(() => store.leaves.filter((l) => l.status === "pending").length, [store.leaves])
  const rateThisMonth = useMemo(() => attendanceRateThisMonth(store.attendance, currentMonth), [store.attendance, currentMonth])
  const summaryCards = [
    {
      label: daySummary.date ? `Present — ${fmtDate(daySummary.date)}` : "Present",
      value: String(daySummary.present + daySummary.late),
      hint: daySummary.date
        ? `${daySummary.late} late · ${daySummary.absent} absent · ${daySummary.onLeave} on leave (latest recorded day)`
        : "No attendance recorded yet",
      icon: CheckCircle2Icon,
    },
    { label: "On Leave Now", value: String(new Set(leaveNow.map((l) => l.employeeId)).size), hint: `approved leave covering ${fmtDate(today)}`, icon: PalmtreeIcon },
    { label: "Pending Leave Approvals", value: String(pendingLeaves), hint: "requests waiting for a decision", icon: HourglassIcon },
    {
      label: `Attendance Rate — ${monthLabel(currentMonth)}`, value: rateThisMonth === null ? "—" : `${rateThisMonth}%`,
      hint: "present + late over counted days (excl. holiday / weekend-off)", icon: UsersIcon,
    },
  ]

  /* ---------------- Attendance filtering ---------------- */
  const sortedAttendance = useMemo(
    () => [...store.attendance].sort((a, b) => b.date.localeCompare(a.date) || a.employeeName.localeCompare(b.employeeName)),
    [store.attendance],
  )
  const monthOptions = useMemo(() => {
    const months = new Set<string>([currentMonth, ...store.attendance.map((r) => r.date.slice(0, 7))])
    return [...months].sort((a, b) => b.localeCompare(a))
  }, [store.attendance, currentMonth])
  const attQueryFiltered = useMemo(() => {
    const q = attQuery.trim().toLowerCase()
    const base = attMonth === "all" ? sortedAttendance : sortedAttendance.filter((r) => r.date.startsWith(attMonth))
    if (!q) return base
    return base.filter((r) => [
      r.employeeName, r.department, r.date, attendanceStatusLabel(r.status), attendanceSourceLabel(r.source), r.note ?? "",
    ].join(" ").toLowerCase().includes(q))
  }, [sortedAttendance, attQuery, attMonth])
  const attStatusFacets = useMemo(() => computeFacetCounts(attQueryFiltered, (r) => r.status), [attQueryFiltered])
  const attDeptFacets = useMemo(() => computeFacetCounts(attQueryFiltered, (r) => r.department), [attQueryFiltered])
  const filteredAttendance = useMemo(
    () => attQueryFiltered.filter((r) =>
      (attStatusFilters.length === 0 || attStatusFilters.includes(r.status)) &&
      (attDeptFilters.length === 0 || attDeptFilters.includes(r.department))),
    [attQueryFiltered, attStatusFilters, attDeptFilters],
  )
  const attIsFiltered = attQuery.trim().length > 0 || attStatusFilters.length > 0 || attDeptFilters.length > 0 || attMonth !== "all"

  /* ---------------- Leave filtering ---------------- */
  const sortedLeaves = useMemo(
    () => [...store.leaves].sort((a, b) => b.startDate.localeCompare(a.startDate) || a.employeeName.localeCompare(b.employeeName)),
    [store.leaves],
  )
  const leaveQueryFiltered = useMemo(() => {
    const q = leaveQuery.trim().toLowerCase()
    if (!q) return sortedLeaves
    return sortedLeaves.filter((l) => [
      l.employeeName, l.department, leaveTypeLabel(l.leaveType), leaveStatusLabel(l.status),
      l.startDate, l.endDate, l.reason ?? "", l.approverNote ?? "",
    ].join(" ").toLowerCase().includes(q))
  }, [sortedLeaves, leaveQuery])
  const leaveStatusFacets = useMemo(() => computeFacetCounts(leaveQueryFiltered, (l) => l.status), [leaveQueryFiltered])
  const leaveTypeFacets = useMemo(() => computeFacetCounts(leaveQueryFiltered, (l) => l.leaveType), [leaveQueryFiltered])
  const leaveDeptFacets = useMemo(() => computeFacetCounts(leaveQueryFiltered, (l) => l.department), [leaveQueryFiltered])
  const filteredLeaves = useMemo(
    () => leaveQueryFiltered.filter((l) =>
      (leaveStatusFilters.length === 0 || leaveStatusFilters.includes(l.status)) &&
      (leaveTypeFilters.length === 0 || leaveTypeFilters.includes(l.leaveType)) &&
      (leaveDeptFilters.length === 0 || leaveDeptFilters.includes(l.department))),
    [leaveQueryFiltered, leaveStatusFilters, leaveTypeFilters, leaveDeptFilters],
  )
  const leaveIsFiltered = leaveQuery.trim().length > 0 || leaveStatusFilters.length > 0 || leaveTypeFilters.length > 0 || leaveDeptFilters.length > 0

  /* ---------------- Balances ---------------- */
  const balanceRows = useMemo(
    () => summarizeLeaveBalances(employees, store.leaves, store.entitlements, currentYear),
    [employees, store.leaves, store.entitlements, currentYear],
  )
  const filteredBalances = useMemo(() => {
    const q = balanceQuery.trim().toLowerCase()
    if (!q) return balanceRows
    return balanceRows.filter((r) => `${r.employeeName} ${r.department}`.toLowerCase().includes(q))
  }, [balanceRows, balanceQuery])

  /* ---------------- Sheet state ---------------- */
  const editingAttendance = editingAttendanceId ? store.attendance.find((r) => r.id === editingAttendanceId) ?? null : null
  const editingLeave = editingLeaveId ? store.leaves.find((l) => l.id === editingLeaveId) ?? null : null
  const rejectingLeave = rejectLeaveId ? store.leaves.find((l) => l.id === rejectLeaveId) ?? null : null
  const entitlementEmployee = entitlementEmployeeId ? employeeById.get(entitlementEmployeeId) ?? null : null
  const leaveFormReadOnly = Boolean(editingLeave && !canEditLeave(editingLeave))
  const attTimed = attForm.status === "present" || attForm.status === "late"
  const attLateMinutes = attTimed ? lateMinutesFor(attForm.checkIn, attForm.status) : null
  const leaveWorking = workingDaysBetween(leaveForm.startDate, leaveForm.endDate)
  const leaveCalendar = calendarDaysBetween(leaveForm.startDate, leaveForm.endDate)

  const selectableEmployees = useMemo(
    () => employees.filter((e) => e.status !== "terminated"
      || e.id === attForm.employeeId || e.id === leaveForm.employeeId),
    [employees, attForm.employeeId, leaveForm.employeeId],
  )

  function commit(next: AttendanceLeavesStore, success?: string) {
    setStore(next)
    if (!persistAttendanceStore(next)) toast.error("Could not save — storage may be full")
    else if (success) toast.success(success)
  }
  function apply(result: AttendanceLeavesStore | { error: string }, ok: string): boolean {
    if ("error" in result) { toast.error(result.error); return false }
    commit(result, ok); return true
  }
  function resetSheet() {
    setEditingAttendanceId(null); setEditingLeaveId(null); setRejectLeaveId(null)
    setEntitlementEmployeeId(null); setRejectReason(""); setSheetMode("attendance")
    setAttForm(emptyAttendanceForm(employees)); setLeaveForm(emptyLeaveForm(employees))
  }
  function onSheetOpenChange(open: boolean) { setSheetOpen(open); if (!open) resetSheet() }
  function openCreate() {
    const fresh = loadEmployees()
    if (activeTab === "leaves") {
      setSheetMode("leave"); setEditingLeaveId(null); setLeaveForm(emptyLeaveForm(fresh))
    } else {
      setSheetMode("attendance"); setEditingAttendanceId(null); setAttForm(emptyAttendanceForm(fresh))
    }
    setSheetOpen(true)
  }
  function openEditAttendance(record: AttendanceRecord) {
    setSheetMode("attendance"); setEditingAttendanceId(record.id)
    setAttForm({
      employeeId: record.employeeId, date: record.date, status: record.status,
      checkIn: record.checkIn ?? WORK_START, checkOut: record.checkOut ?? "17:00",
      source: record.source, note: record.note ?? "",
    })
    setSheetOpen(true)
  }
  function openEditLeave(leave: LeaveRequest) {
    setSheetMode("leave"); setEditingLeaveId(leave.id); setRejectLeaveId(null)
    setLeaveForm({
      employeeId: leave.employeeId, leaveType: leave.leaveType,
      startDate: leave.startDate, endDate: leave.endDate, reason: leave.reason ?? "",
    })
    setSheetOpen(true)
  }
  function openReject(leave: LeaveRequest) {
    setSheetMode("reject"); setEditingLeaveId(null); setRejectLeaveId(leave.id); setRejectReason("")
    setSheetOpen(true)
  }
  function openCalendar() {
    const cal = normalizeWorkCalendar(store.calendar)
    setSheetMode("calendar")
    setCalendarForm({ workDays: cal.workDays, holidays: cal.holidays.join("\n") })
    setSheetOpen(true)
  }
  function openEntitlement(row: LeaveBalanceRow) {
    setSheetMode("entitlement"); setEntitlementEmployeeId(row.employeeId)
    setEntitlementDays(String(row.entitlement)); setSheetOpen(true)
  }

  function onSave(e: FormEvent) {
    e.preventDefault()
    if (sheetMode === "reject") {
      if (!rejectLeaveId) return
      if (apply(rejectLeave(store, rejectLeaveId, rejectReason), "Leave request rejected")) onSheetOpenChange(false)
      return
    }
    if (sheetMode === "calendar") {
      const holidays = calendarForm.holidays.split(/[\s,;]+/).map((d) => d.trim()).filter(Boolean)
      if (apply(setWorkCalendar(store, { workDays: calendarForm.workDays, holidays }), "Kalender kerja disimpan")) onSheetOpenChange(false)
      return
    }
    if (sheetMode === "entitlement") {
      if (!entitlementEmployeeId) return
      if (apply(setAnnualEntitlement(store, entitlementEmployeeId, Number(entitlementDays)), "Annual entitlement updated")) onSheetOpenChange(false)
      return
    }
    if (sheetMode === "attendance") {
      const employee = employeeById.get(attForm.employeeId)
      const input = {
        employeeId: attForm.employeeId,
        employeeName: employee?.name ?? editingAttendance?.employeeName ?? "",
        department: employee?.department ?? editingAttendance?.department ?? "",
        date: attForm.date, status: attForm.status,
        checkIn: attForm.checkIn, checkOut: attForm.checkOut,
        source: attForm.source, note: attForm.note,
      }
      if (editingAttendanceId) {
        if (apply(updateAttendance(store, editingAttendanceId, input), "Attendance updated")) onSheetOpenChange(false)
      } else if (apply(createAttendance(store, input), "Attendance recorded")) onSheetOpenChange(false)
      return
    }
    if (leaveFormReadOnly) { toast.error("Only pending requests can be edited — reopen it first"); return }
    const employee = employeeById.get(leaveForm.employeeId)
    const input = {
      employeeId: leaveForm.employeeId,
      employeeName: employee?.name ?? editingLeave?.employeeName ?? "",
      department: employee?.department ?? editingLeave?.department ?? "",
      leaveType: leaveForm.leaveType, startDate: leaveForm.startDate, endDate: leaveForm.endDate,
      reason: leaveForm.reason,
    }
    if (editingLeaveId) {
      if (apply(updateLeave(store, editingLeaveId, input), "Leave request updated")) onSheetOpenChange(false)
    } else if (apply(createLeave(store, input), "Leave request created as pending")) onSheetOpenChange(false)
  }

  function onApproveLeave(leave: LeaveRequest) {
    const result = approveLeave(store, leave.id)
    if ("error" in result) { toast.error(result.error); return }
    const parts = [`${result.createdAttendance} attendance day${result.createdAttendance === 1 ? "" : "s"} marked On Leave`]
    if (result.skippedAttendance > 0) parts.push(`${result.skippedAttendance} skipped (already recorded)`)
    commit(result.store, `Leave approved — ${parts.join(" · ")}`)
    if (result.overEntitlementDays > 0) {
      toast.warning(`Cuti tahunan ${leave.employeeName} melebihi jatah ${result.overEntitlementDays} hari — saldo menjadi minus.`)
    }
  }
  function onGenerateToday() {
    const result = generateTodayAttendance(store, loadEmployees(), today)
    if (result.created === 0) {
      toast.info(`All active employees already have a record for ${fmtDate(today)} (${result.skipped} skipped)`)
      return
    }
    commit(result.store, `Generated ${result.created} Present record${result.created === 1 ? "" : "s"} for today${result.skipped ? ` · ${result.skipped} skipped` : ""}`)
  }
  function onBulkDeleteAttendance(ids: string[]) {
    let next = store; let removed = 0
    for (const id of ids) { const r = deleteAttendance(next, id); if ("error" in r) continue; next = r; removed += 1 }
    if (removed === 0) { toast.error("Nothing could be deleted"); return }
    commit(next, `Removed ${removed} record${removed > 1 ? "s" : ""}`)
  }
  function onBulkDeleteLeaves(ids: string[]) {
    let next = store; let removed = 0
    for (const id of ids) { const r = deleteLeave(next, id); if ("error" in r) continue; next = r; removed += 1 }
    if (removed === 0) { toast.error("Approved leave cannot be deleted"); return }
    commit(next, `Removed ${removed} request${removed > 1 ? "s" : ""}`)
  }
  function onBulkApproveLeaves(ids: string[]) {
    let next = store; let moved = 0; let created = 0; let skipped = 0; let over = 0
    for (const id of ids) {
      const r = approveLeave(next, id)
      if ("error" in r) continue
      next = r.store; moved += 1; created += r.createdAttendance; skipped += r.skippedAttendance; over += r.overEntitlementDays
    }
    if (over > 0) toast.warning(`${over} hari cuti tahunan melebihi jatah karyawan — periksa Saldo Cuti.`)
    if (moved === 0) { toast.error("Only pending requests can be approved"); return }
    commit(next, `Approved ${moved} request${moved > 1 ? "s" : ""} — ${created} attendance day${created === 1 ? "" : "s"} marked On Leave${skipped ? ` · ${skipped} skipped` : ""}`)
  }

  function onExportCsv() {
    const stamp = today
    if (activeTab === "leaves") {
      downloadCsv(`leave-requests-${stamp}.csv`,
        ["Karyawan", "Departemen", "Jenis", "Mulai", "Selesai", "Hari Kerja", "Hari Kalender", "Status", "Alasan", "Catatan Penyetuju"],
        filteredLeaves.map((l) => { const d = leaveDays(l); return [l.employeeName, l.department, leaveTypeLabel(l.leaveType), l.startDate, l.endDate, d.working, d.calendar, leaveStatusLabel(l.status), l.reason ?? "", l.approverNote ?? ""] }),
        { title: "Attendance & Leaves — Leave Requests" })
      toast.success(`Exported ${filteredLeaves.length} leave request${filteredLeaves.length === 1 ? "" : "s"}`)
      return
    }
    if (activeTab === "balances") {
      downloadCsv(`leave-balances-${currentYear}-${stamp}.csv`,
        ["Karyawan", "Departemen", `Jatah Cuti Tahunan (${currentYear})`, "Terpakai (Disetujui)", "Menunggu (Tahunan)", "Sisa", "Sakit"],
        filteredBalances.map((r) => [r.employeeName, r.department, r.entitlement, r.used, r.pending, r.remaining, r.sickTaken]),
        { title: `Attendance & Leaves — Leave Balances ${currentYear}` })
      toast.success(`Exported ${filteredBalances.length} balance row${filteredBalances.length === 1 ? "" : "s"}`)
      return
    }
    downloadCsv(`attendance-${stamp}.csv`,
      ["Date", "Employee", "Department", "Status", "Check-in", "Check-out", "Late (min)", "Source", "Note"],
      filteredAttendance.map((r) => [r.date, r.employeeName, r.department, attendanceStatusLabel(r.status), r.checkIn ?? "", r.checkOut ?? "", lateMinutesFor(r.checkIn, r.status) ?? "", attendanceSourceLabel(r.source), r.note ?? ""]),
      { title: "Attendance & Leaves — Attendance" })
    toast.success(`Exported ${filteredAttendance.length} attendance record${filteredAttendance.length === 1 ? "" : "s"}`)
  }

  /* ---------------- Columns ---------------- */
  const attendanceColumns = useMemo(() => attendanceHelper.columns([
    ...resourceBaseColumns<AttendanceRecord>(),
    attendanceHelper.accessor("date", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Date" />,
      cell: ({ row }) => (
        <div className="grid">
          <span className="tabular-nums font-medium">{row.original.date}</span>
          <span className="text-xs text-muted-foreground">{fmtDate(row.original.date)}</span>
        </div>
      ),
    }),
    attendanceHelper.display({
      id: "employee", header: ({ column }) => <ResourceColumnHeader column={column} title="Employee" />,
      cell: ({ row }) => <EmployeeCell name={row.original.employeeName} department={row.original.department} />,
    }),
    attendanceHelper.accessor("status", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />,
      cell: ({ row }) => <AttendanceStatusBadge record={row.original} />,
    }),
    attendanceHelper.display({
      id: "time", header: ({ column }) => <ResourceColumnHeader column={column} title="Check-in / Out" />,
      cell: ({ row }) => row.original.checkIn || row.original.checkOut
        ? <span className="tabular-nums text-muted-foreground">{row.original.checkIn ?? "—"} – {row.original.checkOut ?? "—"}</span>
        : <span className="text-muted-foreground">—</span>,
    }),
    attendanceHelper.accessor("source", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Source" />,
      cell: ({ row }) => <span className="text-muted-foreground">{attendanceSourceLabel(row.original.source)}</span>,
    }),
    attendanceHelper.accessor("note", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Note" />,
      cell: ({ row }) => <span className="block max-w-44 truncate text-muted-foreground" title={row.original.note}>{row.original.note || "—"}</span>,
    }),
    attendanceHelper.display({
      id: "actions",
      cell: ({ row }) => {
        const record = row.original
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}><EllipsisVerticalIcon /><span className="sr-only">Open menu</span></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onClick={() => openEditAttendance(record)}>Edit</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => apply(deleteAttendance(store, record.id), "Attendance deleted")}><Trash2Icon className="size-3.5" />Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    }),
  ]), [store]) // eslint-disable-line react-hooks/exhaustive-deps

  const leaveColumns = useMemo(() => leaveHelper.columns([
    ...resourceBaseColumns<LeaveRequest>(),
    leaveHelper.display({
      id: "employee", header: ({ column }) => <ResourceColumnHeader column={column} title="Employee" />,
      cell: ({ row }) => <EmployeeCell name={row.original.employeeName} department={row.original.department} />,
    }),
    leaveHelper.accessor("leaveType", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Type" />,
      cell: ({ row }) => <span className="font-medium">{leaveTypeLabel(row.original.leaveType)}</span>,
    }),
    leaveHelper.display({
      id: "period", header: ({ column }) => <ResourceColumnHeader column={column} title="Period" />,
      cell: ({ row }) => (
        <div className="grid">
          <span className="tabular-nums font-medium">{row.original.startDate} – {row.original.endDate}</span>
          <span className="text-xs text-muted-foreground">{fmtDate(row.original.startDate)} – {fmtDate(row.original.endDate)}</span>
        </div>
      ),
    }),
    leaveHelper.display({
      id: "days", header: ({ column }) => <ResourceColumnHeader column={column} title="Days" />,
      cell: ({ row }) => {
        const d = leaveDays(row.original)
        return (
          <div className="grid">
            <span className="tabular-nums font-medium">{d.working} working</span>
            <span className="text-xs tabular-nums text-muted-foreground">{d.calendar} calendar</span>
          </div>
        )
      },
    }),
    leaveHelper.accessor("reason", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Reason" />,
      cell: ({ row }) => <span className="block max-w-44 truncate text-muted-foreground" title={row.original.reason}>{row.original.reason || "—"}</span>,
    }),
    leaveHelper.accessor("status", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />,
      cell: ({ row }) => (
        <div className="grid justify-items-start gap-1">
          <LeaveStatusBadge status={row.original.status} />
          {row.original.status === "rejected" && row.original.approverNote ? (
            <span className="max-w-44 truncate text-xs text-destructive" title={row.original.approverNote}>{row.original.approverNote}</span>
          ) : null}
        </div>
      ),
    }),
    leaveHelper.display({
      id: "actions",
      cell: ({ row }) => {
        const leave = row.original
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}><EllipsisVerticalIcon /><span className="sr-only">Open menu</span></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={() => openEditLeave(leave)}>{canEditLeave(leave) ? "Edit" : "View details"}</DropdownMenuItem>
              {leave.status === "pending" ? <DropdownMenuItem onClick={() => onApproveLeave(leave)}><CheckCircle2Icon className="size-3.5" />Approve</DropdownMenuItem> : null}
              {leave.status === "pending" ? <DropdownMenuItem onClick={() => openReject(leave)}><XCircleIcon className="size-3.5" />Reject…</DropdownMenuItem> : null}
              {leave.status === "pending" ? <DropdownMenuItem onClick={() => apply(cancelLeave(store, leave.id), "Leave request cancelled")}><XCircleIcon className="size-3.5" />Cancel request</DropdownMenuItem> : null}
              {leave.status === "rejected" || leave.status === "cancelled" ? <DropdownMenuItem onClick={() => apply(reopenLeave(store, leave.id), "Reopened as pending")}><RotateCcwIcon className="size-3.5" />Reopen as pending</DropdownMenuItem> : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={!canDeleteLeave(leave)} onClick={() => apply(deleteLeave(store, leave.id), "Leave request deleted")}><Trash2Icon className="size-3.5" />Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    }),
  ]), [store]) // eslint-disable-line react-hooks/exhaustive-deps

  const balanceColumns = useMemo(() => balanceHelper.columns([
    ...resourceBaseColumns<LeaveBalanceRow>(),
    balanceHelper.display({
      id: "employee", header: ({ column }) => <ResourceColumnHeader column={column} title="Employee" />,
      cell: ({ row }) => <EmployeeCell name={row.original.employeeName} department={row.original.department} />,
    }),
    balanceHelper.accessor("entitlement", {
      header: ({ column }) => <ResourceColumnHeader column={column} title={`Entitlement ${currentYear}`} />,
      cell: ({ row }) => (
        <span className="tabular-nums">{row.original.entitlement} days
          <span className="text-xs text-muted-foreground">{row.original.hasOverride ? " (custom)" : ` (default ${DEFAULT_ANNUAL_ENTITLEMENT})`}</span>
        </span>
      ),
    }),
    balanceHelper.accessor("used", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Used (Annual)" />,
      cell: ({ row }) => <span className="tabular-nums">{row.original.used}</span>,
    }),
    balanceHelper.accessor("pending", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Pending (Annual)" />,
      cell: ({ row }) => <span className={cn("tabular-nums", row.original.pending > 0 && "text-amber-700 dark:text-amber-400")}>{row.original.pending}</span>,
    }),
    balanceHelper.accessor("remaining", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Remaining" />,
      cell: ({ row }) => (
        <Badge variant="outline" className={cn("px-1.5 tabular-nums",
          row.original.remaining < 0 && "border-destructive/30 bg-destructive/10 text-destructive",
          row.original.remaining >= 0 && row.original.remaining <= 2 && "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400",
          row.original.remaining > 2 && "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400")}>
          {row.original.remaining} days
        </Badge>
      ),
    }),
    balanceHelper.accessor("sickTaken", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Sick Taken" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.sickTaken}</span>,
    }),
    balanceHelper.display({
      id: "actions",
      cell: ({ row }) => (
        <Button type="button" variant="outline" size="sm" onClick={() => openEntitlement(row.original)}>Set Entitlement</Button>
      ),
    }),
  ]), [currentYear]) // eslint-disable-line react-hooks/exhaustive-deps

  const sheetTitle = sheetMode === "reject" ? "Reject Leave Request"
    : sheetMode === "entitlement" ? "Set Annual Entitlement"
    : sheetMode === "calendar" ? "Kalender kerja"
    : sheetMode === "leave" ? (editingLeaveId ? (leaveFormReadOnly ? "View Leave Request" : "Edit Leave Request") : "New Leave Request")
    : editingAttendanceId ? "Edit Attendance" : "New Attendance"
  const sheetDescription = sheetMode === "reject" ? "Give a short reason so the employee knows what to fix."
    : sheetMode === "entitlement" ? "Override the default annual entitlement for one employee."
    : sheetMode === "calendar" ? "Hari kerja toko dan hari libur (libur nasional / cuti bersama). Dipakai untuk menghitung hari cuti dan potongan gaji."
    : sheetMode === "leave" ? (leaveFormReadOnly ? "Decided requests are locked — reopen a rejected or cancelled request to edit it." : "New requests start as Pending. Approving marks working days On Leave in Attendance.")
    : `One record per employee per day. Work starts ${WORK_START} — later check-ins count as late.`

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                {tx("Attendance & Leaves", "Kehadiran & Cuti")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "Daily attendance, leave requests, and annual balances — offline in localStorage, employees from the Employee Directory.",
                  "Kehadiran harian, pengajuan cuti, dan saldo tahunan — offline di localStorage, karyawan dari Direktori Karyawan.",
                )}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={onExportCsv}><DownloadIcon />{tx("Export CSV", "Ekspor CSV")}</Button>
              {activeTab !== "balances" && activeTab !== "clock" ? (
                <Button size="sm" onClick={openCreate}><PlusIcon />{activeTab === "leaves" ? tx("New Leave Request", "Pengajuan Cuti Baru") : tx("New Record", "Catatan Baru")}</Button>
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
              <TabsTrigger value="clock">{tx("Clock-in", "Presensi")}</TabsTrigger>
              <TabsTrigger value="attendance">{tx("Records", "Rekap")}<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{filteredAttendance.length}</Badge></TabsTrigger>
              <TabsTrigger value="leaves">{tx("Leave Requests", "Pengajuan Cuti")}<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{filteredLeaves.length}</Badge></TabsTrigger>
              <TabsTrigger value="balances">{tx("Leave Balances", "Saldo Cuti")}<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{filteredBalances.length}</Badge></TabsTrigger>
            </TabsList>

            <TabsContent value="clock" className="min-w-0 outline-none">
              <AttendanceClockCard
                employees={employees.filter((e) => e.status === "active")}
              />
            </TabsContent>

            <TabsContent value="attendance" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm text-muted-foreground">Day status per employee — late is derived from check-in after {WORK_START}.</p>
                  <Button type="button" variant="outline" size="sm" className="ms-auto" onClick={onGenerateToday}>
                    <CalendarDaysIcon />Generate Today
                  </Button>
                </div>
                <ResourceDataTable
                  data={filteredAttendance} columns={attendanceColumns}
                  searchValue={attQuery} onSearchChange={setAttQuery}
                  searchPlaceholder="Search employee, date, status…"
                  batchEntityName="record" onBatchDelete={onBulkDeleteAttendance}
                  addLabel="New Record" onAddClick={openCreate}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <Select value={attMonth} onValueChange={setAttMonth}>
                        <SelectTrigger className="h-8 w-44"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All months</SelectItem>
                          {monthOptions.map((m) => <SelectItem key={m} value={m}>{monthLabel(m)}{m === currentMonth ? " (this month)" : ""}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <DataTableFacetedFilter title="Status" options={ATTENDANCE_STATUSES} value={attStatusFilters} onValueChange={setAttStatusFilters} facets={attStatusFacets} />
                      <DataTableFacetedFilter title="Department" options={[...attDeptFacets.keys()].map((d) => ({ label: d || "—", value: d }))} value={attDeptFilters} onValueChange={setAttDeptFilters} facets={attDeptFacets} />
                      {attIsFiltered ? <DataTableToolbarReset onReset={() => { setAttQuery(""); setAttStatusFilters([]); setAttDeptFilters([]); setAttMonth("all") }} /> : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>

            <TabsContent value="leaves" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">Pending → Approve / Reject. Approving auto-marks each working day On Leave in Attendance (existing records are skipped).</p>
                <ResourceDataTable
                  data={filteredLeaves} columns={leaveColumns}
                  searchValue={leaveQuery} onSearchChange={setLeaveQuery}
                  searchPlaceholder="Search employee, type, dates…"
                  batchEntityName="request" onBatchDelete={onBulkDeleteLeaves}
                  addLabel="New Leave Request" onAddClick={openCreate}
                  renderBatchActions={(context) => {
                    const ids = context.selectedRows.map((r) => r.original.id)
                    const btn = "size-8 rounded-full text-muted-foreground"
                    return (
                      <>
                        <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon-sm" className={btn} onClick={() => { onBulkApproveLeaves(ids); context.clearSelection() }} aria-label="Approve selected requests"><CheckCircle2Icon className="size-4" /></Button></TooltipTrigger><TooltipContent>Approve selected (pending only)</TooltipContent></Tooltip>
                        <Tooltip><TooltipTrigger asChild><Button type="button" size="icon-sm" className="size-8 rounded-full bg-destructive text-white hover:bg-destructive/90" onClick={() => { onBulkDeleteLeaves(ids); context.clearSelection() }} aria-label="Delete selected requests"><Trash2Icon className="size-4" /></Button></TooltipTrigger><TooltipContent>Delete selected (approved protected)</TooltipContent></Tooltip>
                      </>
                    )
                  }}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter title="Status" options={LEAVE_STATUSES} value={leaveStatusFilters} onValueChange={setLeaveStatusFilters} facets={leaveStatusFacets} />
                      <DataTableFacetedFilter title="Type" options={LEAVE_TYPES} value={leaveTypeFilters} onValueChange={setLeaveTypeFilters} facets={leaveTypeFacets} />
                      <DataTableFacetedFilter title="Department" options={[...leaveDeptFacets.keys()].map((d) => ({ label: d || "—", value: d }))} value={leaveDeptFilters} onValueChange={setLeaveDeptFilters} facets={leaveDeptFacets} />
                      {leaveIsFiltered ? <DataTableToolbarReset onReset={() => { setLeaveQuery(""); setLeaveStatusFilters([]); setLeaveTypeFilters([]); setLeaveDeptFilters([]) }} /> : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>

            <TabsContent value="balances" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">
                  Aggregated per employee for {currentYear} — derived from leave requests, nothing stored separately.
                  Used and Pending count Annual working days only; Sick is shown separately and never deducted.
                  Leave over New Year is split per year; holidays and non-working days are not counted.
                </p>
                <div className="flex justify-end">
                  <Button type="button" variant="outline" size="sm" onClick={openCalendar}>Kalender kerja</Button>
                </div>
                <ResourceDataTable
                  data={filteredBalances} columns={balanceColumns} getRowId={(r) => r.id}
                  searchValue={balanceQuery} onSearchChange={setBalanceQuery}
                  searchPlaceholder="Search employee…"
                  showToolbarAddButton={false}
                />
              </div>
            </TabsContent>
          </Tabs>

          <p className="text-xs text-muted-foreground">
            Attendance is day status; project hours live in Timesheets — Payroll (still a placeholder) will consume both.
            Stored in localStorage ({ATTENDANCE_STORAGE_KEY}); employees come from the Employee Directory master.
          </p>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={sheetOpen} onOpenChange={onSheetOpenChange}
        title={sheetTitle} description={sheetDescription}
        footer={sheetMode === "reject" ? (
          <CreateSheetSubmit form="attendance-leave-form" variant="destructive"><XCircleIcon />Reject request</CreateSheetSubmit>
        ) : sheetMode === "leave" && leaveFormReadOnly ? (
          <Button type="button" variant="outline" className="w-full" onClick={() => onSheetOpenChange(false)}>Close</Button>
        ) : (
          <CreateSheetSubmit form="attendance-leave-form"><PlusIcon />
            {sheetMode === "entitlement" ? "Save entitlement"
              : sheetMode === "calendar" ? "Simpan kalender"
              : sheetMode === "leave" ? (editingLeaveId ? "Save changes" : "Create request")
              : editingAttendanceId ? "Save changes" : "Create record"}
          </CreateSheetSubmit>
        )}
      >
        {sheetMode === "reject" ? (
          <form id="attendance-leave-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
            {rejectingLeave ? (
              <div className="grid gap-1 rounded-lg border p-3 text-sm">
                <span className="font-medium">{rejectingLeave.employeeName} · {leaveTypeLabel(rejectingLeave.leaveType)}</span>
                <span className="tabular-nums text-muted-foreground">{rejectingLeave.startDate} – {rejectingLeave.endDate} · {leaveDays(rejectingLeave).working} working days</span>
              </div>
            ) : null}
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="al-reject-reason">Reason</Label>
              <Textarea id="al-reject-reason" className="max-h-24 min-w-0 resize-y overflow-y-auto" rows={2} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="e.g. Peak week — please pick dates after the launch" />
            </div>
          </form>
        ) : sheetMode === "calendar" ? (
          <form id="attendance-leave-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
            <div className="grid min-w-0 gap-2">
              <Label>Hari kerja</Label>
              <div className="flex flex-wrap gap-2">
                {WEEKDAYS.map((d) => {
                  const on = calendarForm.workDays.includes(d.value)
                  return (
                    <Button key={d.value} type="button" size="sm" variant={on ? "default" : "outline"} aria-pressed={on}
                      onClick={() => setCalendarForm((p) => ({ ...p, workDays: on ? p.workDays.filter((x) => x !== d.value) : [...p.workDays, d.value] }))}>
                      {d.label}
                    </Button>
                  )
                })}
              </div>
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="al-holidays">Hari libur (satu tanggal per baris, YYYY-MM-DD)</Label>
              <Textarea id="al-holidays" rows={8} className="min-w-0 font-mono text-sm" value={calendarForm.holidays}
                onChange={(e) => setCalendarForm((p) => ({ ...p, holidays: e.target.value }))} placeholder={"2026-12-25\n2027-01-01"} />
              <p className="text-xs text-muted-foreground">Isi libur nasional dan cuti bersama sesuai SKB tahun berjalan. Hari libur tidak dihitung sebagai hari cuti.</p>
            </div>
          </form>
        ) : sheetMode === "entitlement" ? (
          <form id="attendance-leave-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
            {entitlementEmployee ? (
              <div className="grid gap-1 rounded-lg border p-3 text-sm">
                <span className="font-medium">{entitlementEmployee.name}</span>
                <span className="text-muted-foreground">{entitlementEmployee.department} · default is {DEFAULT_ANNUAL_ENTITLEMENT} days/year</span>
              </div>
            ) : null}
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="al-entitlement">Annual entitlement (days / year)</Label>
              <Input id="al-entitlement" type="number" min={0} max={60} step={1} inputMode="numeric" className="min-w-0" value={entitlementDays} onChange={(e) => setEntitlementDays(e.target.value)} />
              <p className="text-xs text-muted-foreground">Saving {DEFAULT_ANNUAL_ENTITLEMENT} removes the custom override and restores the default.</p>
            </div>
          </form>
        ) : sheetMode === "attendance" ? (
          <form id="attendance-leave-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
            <div className="grid min-w-0 gap-2">
              <Label>Employee</Label>
              <Select value={attForm.employeeId || undefined} onValueChange={(v) => setAttForm((p) => ({ ...p, employeeId: v }))}>
                <SelectTrigger className="w-full min-w-0" title={employeeById.get(attForm.employeeId)?.name}><SelectValue placeholder="Select an employee…" /></SelectTrigger>
                <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]">
                  {selectableEmployees.map((emp) => (
                    <SelectItem key={emp.id} value={emp.id} title={`${emp.name} · ${emp.department}`}>{truncateLabel(`${emp.name} · ${emp.department}`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {employees.length === 0 ? <p className="text-xs text-muted-foreground">No employees yet — add people in the Employee Directory first.</p> : null}
            </div>

            <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="al-date">Date</Label>
                <Input id="al-date" type="date" className="min-w-0" value={attForm.date} onChange={(e) => setAttForm((p) => ({ ...p, date: e.target.value }))} />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label>Status</Label>
                <Select value={attForm.status} onValueChange={(v) => setAttForm((p) => ({ ...p, status: v as AttendanceStatus }))}>
                  <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
                  <SelectContent>{ATTENDANCE_STATUSES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="al-checkin">Check-in</Label>
                <Input id="al-checkin" type="time" className="min-w-0" value={attForm.checkIn} onChange={(e) => setAttForm((p) => ({ ...p, checkIn: e.target.value }))} disabled={!attTimed} />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="al-checkout">Check-out</Label>
                <Input id="al-checkout" type="time" className="min-w-0" value={attForm.checkOut} onChange={(e) => setAttForm((p) => ({ ...p, checkOut: e.target.value }))} disabled={!attTimed} />
              </div>
            </div>
            {attTimed ? (
              <p className={cn("text-xs", attLateMinutes && attLateMinutes > 0 ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>
                {attLateMinutes && attLateMinutes > 0
                  ? `Check-in is ${attLateMinutes} min after ${WORK_START}${attForm.status === "present" ? " — consider status Late." : " — counted as late."}`
                  : `Work starts ${WORK_START}; on-time check-in.`}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">Times are not needed for {attendanceStatusLabel(attForm.status)} and will be cleared on save.</p>
            )}

            <div className="grid min-w-0 gap-2">
              <Label>Source</Label>
              <Select value={attForm.source} onValueChange={(v) => setAttForm((p) => ({ ...p, source: v as AttendanceSource }))}>
                <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
                <SelectContent>{ATTENDANCE_SOURCES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>

            <div className="grid min-w-0 gap-2">
              <Label htmlFor="al-note">Note</Label>
              <Textarea id="al-note" className="max-h-24 min-w-0 resize-y overflow-y-auto" rows={2} value={attForm.note} onChange={(e) => setAttForm((p) => ({ ...p, note: e.target.value }))} placeholder="Optional short note" />
            </div>

            {editingAttendance ? (
              <div className="flex flex-wrap gap-2 border-t pt-3">
                <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={() => { if (apply(deleteAttendance(store, editingAttendance.id), "Attendance deleted")) onSheetOpenChange(false) }}><Trash2Icon />Delete</Button>
              </div>
            ) : null}
          </form>
        ) : (
          <form id="attendance-leave-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
            {editingLeave ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{editingLeave.employeeName}</span>
                <LeaveStatusBadge status={editingLeave.status} />
                {editingLeave.approverNote ? <span className="text-xs text-muted-foreground">{editingLeave.approverNote}</span> : null}
              </div>
            ) : null}

            <div className="grid min-w-0 gap-2">
              <Label>Employee</Label>
              <Select value={leaveForm.employeeId || undefined} onValueChange={(v) => setLeaveForm((p) => ({ ...p, employeeId: v }))} disabled={leaveFormReadOnly}>
                <SelectTrigger className="w-full min-w-0" title={employeeById.get(leaveForm.employeeId)?.name}><SelectValue placeholder="Select an employee…" /></SelectTrigger>
                <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]">
                  {selectableEmployees.map((emp) => (
                    <SelectItem key={emp.id} value={emp.id} title={`${emp.name} · ${emp.department}`}>{truncateLabel(`${emp.name} · ${emp.department}`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid min-w-0 gap-2">
              <Label>Leave type</Label>
              <Select value={leaveForm.leaveType} onValueChange={(v) => setLeaveForm((p) => ({ ...p, leaveType: v as LeaveType }))} disabled={leaveFormReadOnly}>
                <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
                <SelectContent>{LEAVE_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="al-start">Start date</Label>
                <Input id="al-start" type="date" className="min-w-0" value={leaveForm.startDate} onChange={(e) => setLeaveForm((p) => ({ ...p, startDate: e.target.value }))} disabled={leaveFormReadOnly} />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="al-end">End date</Label>
                <Input id="al-end" type="date" className="min-w-0" value={leaveForm.endDate} onChange={(e) => setLeaveForm((p) => ({ ...p, endDate: e.target.value }))} disabled={leaveFormReadOnly} />
              </div>
            </div>
            <p className={cn("text-xs tabular-nums", leaveWorking > 0 || leaveCalendar > 0 ? "text-muted-foreground" : "text-destructive")}>
              {leaveCalendar > 0
                ? `${leaveWorking} working day${leaveWorking === 1 ? "" : "s"} (Mon–Fri) · ${leaveCalendar} calendar day${leaveCalendar === 1 ? "" : "s"}`
                : "End date must be on or after the start date."}
            </p>

            <div className="grid min-w-0 gap-2">
              <Label htmlFor="al-reason">Reason</Label>
              <Textarea id="al-reason" className="max-h-24 min-w-0 resize-y overflow-y-auto" rows={2} value={leaveForm.reason} onChange={(e) => setLeaveForm((p) => ({ ...p, reason: e.target.value }))} placeholder="Short reason for the request" disabled={leaveFormReadOnly} />
            </div>

            {editingLeave && leaveFormReadOnly ? (
              <div className="flex flex-wrap gap-2 border-t pt-3">
                {editingLeave.status === "rejected" || editingLeave.status === "cancelled" ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => { if (apply(reopenLeave(store, editingLeave.id), "Reopened as pending")) onSheetOpenChange(false) }}><RotateCcwIcon />Reopen as pending</Button>
                ) : null}
                {canDeleteLeave(editingLeave) ? (
                  <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={() => { if (apply(deleteLeave(store, editingLeave.id), "Leave request deleted")) onSheetOpenChange(false) }}><Trash2Icon />Delete</Button>
                ) : null}
              </div>
            ) : null}
            {editingLeave && !leaveFormReadOnly ? (
              <div className="flex flex-wrap gap-2 border-t pt-3">
                <Button type="button" variant="outline" size="sm" onClick={() => onApproveLeave(editingLeave)}><CheckCircle2Icon />Approve</Button>
                <Button type="button" variant="outline" size="sm" onClick={() => openReject(editingLeave)}><XCircleIcon />Reject…</Button>
                <Button type="button" variant="outline" size="sm" onClick={() => { if (apply(cancelLeave(store, editingLeave.id), "Leave request cancelled")) onSheetOpenChange(false) }}>Cancel request</Button>
              </div>
            ) : null}
          </form>
        )}
      </CreateSheet>
    </div>
  )
}
