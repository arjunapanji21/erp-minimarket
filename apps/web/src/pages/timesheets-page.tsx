"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  CalendarClockIcon, CheckCircle2Icon, ClockIcon, DownloadIcon, EllipsisVerticalIcon,
  HourglassIcon, PlusIcon, RotateCcwIcon, SendIcon, TimerIcon, Trash2Icon, UsersIcon, XCircleIcon,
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
  addDays, approveTimesheet, canDeleteTimesheet, canEditTimesheet, canSubmitTimesheet,
  createTimesheet, deleteTimesheet, entryHours, formatHours, loadTimesheetStore,
  persistTimesheetStore, rejectTimesheet, reopenTimesheet, submitTimesheet,
  summarizeWeekly, summarizeWeek, timesheetStatusLabel, todayStr, updateTimesheet, weekStartOf, workTypeLabel,
  TIMESHEET_STATUSES, TIMESHEET_STORAGE_KEY, TIMESHEET_UPDATED_EVENT, TIMESHEET_WORK_TYPES,
  type TimesheetEntry, type TimesheetStatus, type TimesheetStore, type TimesheetWorkType, type WeeklySummaryRow,
} from "@/lib/timesheet-store"
import { downloadCsv } from "@/lib/valuation-store"
import { loadWorkOrderStore, WORK_ORDER_STORAGE_KEY, type WorkOrder } from "@/lib/work-order-store"
import { cn } from "@/lib/utils"

const columnHelper = createResourceColumnHelper<TimesheetEntry>()
const weeklyColumnHelper = createResourceColumnHelper<WeeklySummaryRow>()

type FormState = {
  employeeId: string
  date: string
  workType: TimesheetWorkType
  project: string
  startTime: string
  endTime: string
  breakMinutes: string
  notes: string
}

function truncateLabel(text: string, max = 36): string {
  const t = text.trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}
function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "?"
}
function fmtHours(v: number): string { return `${formatHours(Math.round(v * 10) / 10)}h` }
function fmtDate(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00`)
  return Number.isNaN(d.getTime()) ? dateStr : d.toLocaleDateString(undefined, { month: "short", day: "numeric" })
}
function weekLabel(weekStart: string): string {
  return `${fmtDate(weekStart)} – ${fmtDate(addDays(weekStart, 6))}`
}

function emptyForm(employees: Employee[]): FormState {
  const first = employees.find((e) => e.status !== "terminated")
  return {
    employeeId: first?.id ?? "", date: todayStr(), workType: "regular", project: "",
    startTime: "08:00", endTime: "17:00", breakMinutes: "60", notes: "",
  }
}

function StatusBadge({ status }: { status: TimesheetStatus }) {
  if (status === "approved") return <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"><CheckCircle2Icon className="size-3.5" />{timesheetStatusLabel(status)}</Badge>
  if (status === "rejected") return <Badge variant="outline" className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"><XCircleIcon className="size-3.5" />{timesheetStatusLabel(status)}</Badge>
  if (status === "submitted") return <Badge variant="outline" className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"><HourglassIcon className="size-3.5" />{timesheetStatusLabel(status)}</Badge>
  return <Badge variant="secondary" className="gap-1 px-1.5"><ClockIcon className="size-3.5" />{timesheetStatusLabel(status)}</Badge>
}

function EmployeeCell({ entry }: { entry: TimesheetEntry }) {
  return (
    <div className="flex min-w-40 items-center gap-2.5">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-medium text-primary" aria-hidden>{initials(entry.employeeName)}</div>
      <div className="grid min-w-0">
        <span className="truncate font-medium">{entry.employeeName}</span>
        <span className="truncate text-xs text-muted-foreground">{entry.department || "—"}</span>
      </div>
    </div>
  )
}

export function TimesheetsPage() {
  const [store, setStore] = useState<TimesheetStore>({ entries: [] })
  const [employees, setEmployees] = useState<Employee[]>([])
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([])
  const [activeTab, setActiveTab] = useState("entries")
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [departmentFilters, setDepartmentFilters] = useState<string[]>([])
  const [workTypeFilters, setWorkTypeFilters] = useState<string[]>([])
  const [selectedWeek, setSelectedWeek] = useState(() => weekStartOf(todayStr()))
  const [sheetOpen, setSheetOpen] = useState(false)
  const [sheetMode, setSheetMode] = useState<"entry" | "reject">("entry")
  const [editingId, setEditingId] = useState<string | null>(null)
  const [rejectId, setRejectId] = useState<string | null>(null)
  const [rejectReason, setRejectReason] = useState("")
  const [form, setForm] = useState<FormState>(() => emptyForm([]))

  useEffect(() => {
    setStore(loadTimesheetStore()); setEmployees(loadEmployees())
    try { setWorkOrders(loadWorkOrderStore().orders) } catch { setWorkOrders([]) }
  }, [])
  useEffect(() => {
    const reload = () => {
      setStore(loadTimesheetStore()); setEmployees(loadEmployees())
      try { setWorkOrders(loadWorkOrderStore().orders) } catch { /* keep current */ }
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === TIMESHEET_STORAGE_KEY || e.key === EMPLOYEES_STORAGE_KEY || e.key === WORK_ORDER_STORAGE_KEY || e.key === null) reload()
    }
    window.addEventListener("storage", onStorage)
    window.addEventListener(TIMESHEET_UPDATED_EVENT, reload)
    return () => { window.removeEventListener("storage", onStorage); window.removeEventListener(TIMESHEET_UPDATED_EVENT, reload) }
  }, [])

  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees])
  const currentWeek = weekStartOf(todayStr())
  const period = useMemo(() => summarizeWeek(store.entries, currentWeek), [store.entries, currentWeek])

  const sorted = useMemo(
    () => [...store.entries].sort((a, b) => b.date.localeCompare(a.date) || a.employeeName.localeCompare(b.employeeName)),
    [store.entries],
  )
  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter((e) => [
      e.employeeName, e.department, e.date, e.project ?? "", workTypeLabel(e.workType),
      timesheetStatusLabel(e.status), e.notes ?? "", e.rejectReason ?? "",
    ].join(" ").toLowerCase().includes(q))
  }, [sorted, query])
  const statusFacets = useMemo(() => computeFacetCounts(queryFiltered, (e) => e.status), [queryFiltered])
  const departmentFacets = useMemo(() => computeFacetCounts(queryFiltered, (e) => e.department), [queryFiltered])
  const workTypeFacets = useMemo(() => computeFacetCounts(queryFiltered, (e) => e.workType), [queryFiltered])
  const filtered = useMemo(
    () => queryFiltered.filter((e) =>
      (statusFilters.length === 0 || statusFilters.includes(e.status)) &&
      (departmentFilters.length === 0 || departmentFilters.includes(e.department)) &&
      (workTypeFilters.length === 0 || workTypeFilters.includes(e.workType))),
    [queryFiltered, statusFilters, departmentFilters, workTypeFilters],
  )
  const isFiltered = query.trim().length > 0 || statusFilters.length > 0 || departmentFilters.length > 0 || workTypeFilters.length > 0

  const weeklyRows = useMemo(() => summarizeWeekly(store.entries), [store.entries])
  const weekOptions = useMemo(() => {
    const weeks = new Set<string>([currentWeek, ...store.entries.map((e) => weekStartOf(e.date))])
    return [...weeks].sort((a, b) => b.localeCompare(a))
  }, [store.entries, currentWeek])
  const weeklyFiltered = useMemo(
    () => weeklyRows.filter((r) => r.weekStart === selectedWeek),
    [weeklyRows, selectedWeek],
  )

  const editingEntry = editingId ? store.entries.find((e) => e.id === editingId) ?? null : null
  const rejectingEntry = rejectId ? store.entries.find((e) => e.id === rejectId) ?? null : null
  const formReadOnly = sheetMode === "entry" && Boolean(editingEntry && !canEditTimesheet(editingEntry))
  const selectableEmployees = useMemo(
    () => employees.filter((e) => e.status !== "terminated" || e.id === form.employeeId),
    [employees, form.employeeId],
  )
  const preview = entryHours({ startTime: form.startTime, endTime: form.endTime, breakMinutes: Number(form.breakMinutes) || 0 })

  function commit(next: TimesheetStore, success?: string) {
    setStore(next)
    if (!persistTimesheetStore(next)) toast.error("Could not save — storage may be full")
    else if (success) toast.success(success)
  }
  function apply(result: TimesheetStore | { error: string }, ok: string): boolean {
    if ("error" in result) { toast.error(result.error); return false }
    commit(result, ok); return true
  }
  function resetSheet() {
    setEditingId(null); setRejectId(null); setRejectReason(""); setSheetMode("entry"); setForm(emptyForm(employees))
  }
  function onSheetOpenChange(open: boolean) { setSheetOpen(open); if (!open) resetSheet() }
  function openCreate() {
    setSheetMode("entry"); setEditingId(null); setRejectId(null)
    setForm(emptyForm(loadEmployees())); setSheetOpen(true)
  }
  function openEdit(entry: TimesheetEntry) {
    setSheetMode("entry"); setRejectId(null); setEditingId(entry.id)
    setForm({
      employeeId: entry.employeeId, date: entry.date, workType: entry.workType, project: entry.project ?? "",
      startTime: entry.startTime, endTime: entry.endTime, breakMinutes: String(entry.breakMinutes), notes: entry.notes ?? "",
    })
    setSheetOpen(true)
  }
  function openReject(entry: TimesheetEntry) {
    setSheetMode("reject"); setEditingId(null); setRejectId(entry.id); setRejectReason(""); setSheetOpen(true)
  }

  function buildInput() {
    const employee = employeeById.get(form.employeeId)
    return {
      employeeId: form.employeeId,
      employeeName: employee?.name ?? editingEntry?.employeeName ?? "",
      department: employee?.department ?? editingEntry?.department ?? "",
      date: form.date, workType: form.workType, project: form.project,
      startTime: form.startTime, endTime: form.endTime,
      breakMinutes: Number(form.breakMinutes) || 0, notes: form.notes,
    }
  }

  function onSave(e: FormEvent) {
    e.preventDefault()
    if (sheetMode === "reject") {
      if (!rejectId) return
      if (apply(rejectTimesheet(store, rejectId, rejectReason), "Entry rejected")) onSheetOpenChange(false)
      return
    }
    if (formReadOnly) { toast.error("Approved and submitted entries are locked — reopen before editing"); return }
    const input = buildInput()
    if (!input.employeeId) { toast.error("Select an employee"); return }
    if (editingId) {
      if (apply(updateTimesheet(store, editingId, input), "Timesheet entry updated")) onSheetOpenChange(false)
    } else if (apply(createTimesheet(store, input), "Entry created as draft")) {
      onSheetOpenChange(false)
    }
  }

  function onDelete(id: string) {
    if (apply(deleteTimesheet(store, id), "Entry deleted") && editingId === id) onSheetOpenChange(false)
  }
  function onBulkDelete(ids: string[]) {
    let next = store; let removed = 0
    for (const id of ids) { const r = deleteTimesheet(next, id); if ("error" in r) continue; next = r; removed += 1 }
    if (removed === 0) { toast.error("Only draft or rejected entries can be deleted"); return }
    commit(next, `Removed ${removed} entr${removed > 1 ? "ies" : "y"}`)
  }
  function onBulkSubmit(ids: string[]) {
    let next = store; let moved = 0
    for (const id of ids) { const r = submitTimesheet(next, id); if ("error" in r) continue; next = r; moved += 1 }
    if (moved === 0) { toast.error("Only draft or rejected entries can be submitted"); return }
    commit(next, `Submitted ${moved} entr${moved > 1 ? "ies" : "y"} for approval`)
  }
  function onBulkApprove(ids: string[]) {
    let next = store; let moved = 0
    for (const id of ids) { const r = approveTimesheet(next, id); if ("error" in r) continue; next = r; moved += 1 }
    if (moved === 0) { toast.error("Only submitted entries can be approved"); return }
    commit(next, `Approved ${moved} entr${moved > 1 ? "ies" : "y"}`)
  }

  function onExportCsv() {
    const stamp = todayStr()
    if (activeTab === "weekly") {
      downloadCsv(`timesheets-weekly-summary-${stamp}.csv`,
        ["Employee", "Department", "Week Start", "Week End", "Regular Hours", "Overtime Hours", "Total Hours", "Entries", "Approved"],
        weeklyFiltered.map((r) => [r.employeeName, r.department, r.weekStart, r.weekEnd, r.regularHours.toFixed(2), r.overtimeHours.toFixed(2), r.totalHours.toFixed(2), r.entriesCount, `${r.approvedCount}/${r.entriesCount}`]),
        { title: `Timesheets — Weekly Summary (${weekLabel(selectedWeek)})` })
      toast.success(`Exported ${weeklyFiltered.length} weekly summar${weeklyFiltered.length === 1 ? "y" : "ies"}`)
      return
    }
    downloadCsv(`timesheet-entries-${stamp}.csv`,
      ["Date", "Employee", "Department", "Work Type", "Project / Task", "Start", "End", "Break (min)", "Regular Hours", "Overtime Hours", "Total Hours", "Status", "Notes", "Reject Reason"],
      sorted.map((e) => { const h = entryHours(e); return [e.date, e.employeeName, e.department, workTypeLabel(e.workType), e.project ?? "", e.startTime, e.endTime, e.breakMinutes, h.regular.toFixed(2), h.overtime.toFixed(2), h.total.toFixed(2), timesheetStatusLabel(e.status), e.notes ?? "", e.rejectReason ?? ""] }),
      { title: "Timesheets — Entries" })
    toast.success(`Exported all ${sorted.length} entries`)
  }

  const columns = useMemo(() => columnHelper.columns([
    ...resourceBaseColumns<TimesheetEntry>(),
    columnHelper.accessor("date", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Date" />,
      cell: ({ row }) => (
        <div className="grid">
          <span className="tabular-nums font-medium">{row.original.date}</span>
          <span className="text-xs text-muted-foreground">{fmtDate(row.original.date)}</span>
        </div>
      ),
    }),
    columnHelper.display({
      id: "employee", header: ({ column }) => <ResourceColumnHeader column={column} title="Employee" />,
      cell: ({ row }) => <EmployeeCell entry={row.original} />,
    }),
    columnHelper.display({
      id: "project", header: ({ column }) => <ResourceColumnHeader column={column} title="Project / Work Type" />,
      cell: ({ row }) => (
        <div className="grid min-w-0">
          <span className="max-w-44 truncate font-medium" title={row.original.project}>{row.original.project || "—"}</span>
          <span className="text-xs text-muted-foreground">{workTypeLabel(row.original.workType)}</span>
        </div>
      ),
    }),
    columnHelper.display({
      id: "time", header: ({ column }) => <ResourceColumnHeader column={column} title="Time" />,
      cell: ({ row }) => (
        <span className="tabular-nums text-muted-foreground">{row.original.startTime}–{row.original.endTime} · {row.original.breakMinutes}m break</span>
      ),
    }),
    columnHelper.display({
      id: "hours", header: ({ column }) => <ResourceColumnHeader column={column} title="Hours" />,
      cell: ({ row }) => {
        const h = entryHours(row.original)
        return (
          <div className="grid">
            <span className="tabular-nums font-medium">{fmtHours(h.total)}</span>
            <span className={cn("text-xs tabular-nums", h.overtime > 0 ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>
              {h.overtime > 0 ? `${fmtHours(h.regular)} reg · ${fmtHours(h.overtime)} OT` : "no overtime"}
            </span>
          </div>
        )
      },
    }),
    columnHelper.accessor("status", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />,
      cell: ({ row }) => (
        <div className="grid justify-items-start gap-1">
          <StatusBadge status={row.original.status} />
          {row.original.status === "rejected" && row.original.rejectReason ? (
            <span className="max-w-44 truncate text-xs text-destructive" title={row.original.rejectReason}>{row.original.rejectReason}</span>
          ) : null}
        </div>
      ),
    }),
    columnHelper.display({
      id: "actions",
      cell: ({ row }) => {
        const entry = row.original
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}><EllipsisVerticalIcon /><span className="sr-only">Open menu</span></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={() => openEdit(entry)}>{canEditTimesheet(entry) ? "Edit" : "View details"}</DropdownMenuItem>
              {canSubmitTimesheet(entry) ? <DropdownMenuItem onClick={() => apply(submitTimesheet(store, entry.id), "Submitted for approval")}><SendIcon className="size-3.5" />Submit for approval</DropdownMenuItem> : null}
              {entry.status === "submitted" ? <DropdownMenuItem onClick={() => apply(approveTimesheet(store, entry.id), "Entry approved")}><CheckCircle2Icon className="size-3.5" />Approve</DropdownMenuItem> : null}
              {entry.status === "submitted" ? <DropdownMenuItem onClick={() => openReject(entry)}><XCircleIcon className="size-3.5" />Reject…</DropdownMenuItem> : null}
              {entry.status === "approved" || entry.status === "rejected" ? <DropdownMenuItem onClick={() => apply(reopenTimesheet(store, entry.id), "Reopened as draft")}><RotateCcwIcon className="size-3.5" />Reopen as draft</DropdownMenuItem> : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={!canDeleteTimesheet(entry)} onClick={() => onDelete(entry.id)}><Trash2Icon className="size-3.5" />Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    }),
  ]), [store, employees]) // eslint-disable-line react-hooks/exhaustive-deps

  const weeklyColumns = useMemo(() => weeklyColumnHelper.columns([
    ...resourceBaseColumns<WeeklySummaryRow>(),
    weeklyColumnHelper.display({
      id: "employee", header: ({ column }) => <ResourceColumnHeader column={column} title="Employee" />,
      cell: ({ row }) => (
        <div className="flex min-w-40 items-center gap-2.5">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-medium text-primary" aria-hidden>{initials(row.original.employeeName)}</div>
          <div className="grid min-w-0">
            <span className="truncate font-medium">{row.original.employeeName}</span>
            <span className="truncate text-xs text-muted-foreground">{row.original.department || "—"}</span>
          </div>
        </div>
      ),
    }),
    weeklyColumnHelper.accessor("weekStart", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Week" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{weekLabel(row.original.weekStart)}</span>,
    }),
    weeklyColumnHelper.accessor("regularHours", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Regular" />,
      cell: ({ row }) => <span className="tabular-nums">{fmtHours(row.original.regularHours)}</span>,
    }),
    weeklyColumnHelper.accessor("overtimeHours", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Overtime" />,
      cell: ({ row }) => <span className={cn("tabular-nums", row.original.overtimeHours > 0 && "font-medium text-amber-700 dark:text-amber-400")}>{fmtHours(row.original.overtimeHours)}</span>,
    }),
    weeklyColumnHelper.accessor("totalHours", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Total" />,
      cell: ({ row }) => <span className="tabular-nums font-medium">{fmtHours(row.original.totalHours)}</span>,
    }),
    weeklyColumnHelper.accessor("entriesCount", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Entries" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.entriesCount}</span>,
    }),
    weeklyColumnHelper.display({
      id: "approval", header: ({ column }) => <ResourceColumnHeader column={column} title="Approval" />,
      cell: ({ row }) => (
        <Badge variant="outline" className={cn("px-1.5 tabular-nums", row.original.approvedCount === row.original.entriesCount && "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400")}>
          {row.original.approvedCount}/{row.original.entriesCount} approved
        </Badge>
      ),
    }),
  ]), [])

  const summaryCards = [
    { label: "Total Hours — This Week", value: fmtHours(period.totalHours), hint: `week of ${weekLabel(currentWeek)}`, icon: TimerIcon },
    { label: "Overtime Hours — This Week", value: fmtHours(period.overtimeHours), hint: "daily hours above 8h", icon: CalendarClockIcon },
    { label: "Pending Approval", value: String(period.pendingApproval), hint: "submitted entries this week", icon: HourglassIcon },
    { label: "Employees Logged", value: String(period.employeesLogged), hint: "distinct employees this week", icon: UsersIcon },
  ]

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">Timesheets</h2>
              <p className="text-sm text-muted-foreground">Weekly time tracking and approval against projects — approved hours feed Payroll later, offline in localStorage.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={onExportCsv}><DownloadIcon />Export CSV</Button>
              <Button size="sm" onClick={openCreate}><PlusIcon />New Entry</Button>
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
              <TabsTrigger value="entries">Timesheet Entries<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{filtered.length}</Badge></TabsTrigger>
              <TabsTrigger value="weekly">Weekly Summary<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{weeklyFiltered.length}</Badge></TabsTrigger>
            </TabsList>

            <TabsContent value="entries" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">Draft → Submit → Approve / Reject. Approved entries are locked until reopened.</p>
                <ResourceDataTable
                  data={filtered} columns={columns}
                  searchValue={query} onSearchChange={setQuery}
                  searchPlaceholder="Search employee, project, date…"
                  batchEntityName="entry" onBatchDelete={onBulkDelete}
                  addLabel="New Entry" onAddClick={openCreate}
                  renderBatchActions={(context) => {
                    const ids = context.selectedRows.map((r) => r.original.id)
                    const btn = "size-8 rounded-full text-muted-foreground"
                    return (
                      <>
                        <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon-sm" className={btn} onClick={() => { onBulkSubmit(ids); context.clearSelection() }} aria-label="Submit selected entries"><SendIcon className="size-4" /></Button></TooltipTrigger><TooltipContent>Submit selected</TooltipContent></Tooltip>
                        <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon-sm" className={btn} onClick={() => { onBulkApprove(ids); context.clearSelection() }} aria-label="Approve selected entries"><CheckCircle2Icon className="size-4" /></Button></TooltipTrigger><TooltipContent>Approve selected (submitted only)</TooltipContent></Tooltip>
                        <Tooltip><TooltipTrigger asChild><Button type="button" size="icon-sm" className="size-8 rounded-full bg-destructive text-white hover:bg-destructive/90" onClick={() => { onBulkDelete(ids); context.clearSelection() }} aria-label="Delete selected entries"><Trash2Icon className="size-4" /></Button></TooltipTrigger><TooltipContent>Delete selected (draft / rejected only)</TooltipContent></Tooltip>
                      </>
                    )
                  }}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter title="Status" options={TIMESHEET_STATUSES} value={statusFilters} onValueChange={setStatusFilters} facets={statusFacets} />
                      <DataTableFacetedFilter title="Department" options={[...departmentFacets.keys()].map((d) => ({ label: d || "—", value: d }))} value={departmentFilters} onValueChange={setDepartmentFilters} facets={departmentFacets} />
                      <DataTableFacetedFilter title="Work Type" options={TIMESHEET_WORK_TYPES} value={workTypeFilters} onValueChange={setWorkTypeFilters} facets={workTypeFacets} />
                      {isFiltered ? <DataTableToolbarReset onReset={() => { setQuery(""); setStatusFilters([]); setDepartmentFilters([]); setWorkTypeFilters([]) }} /> : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>

            <TabsContent value="weekly" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Label htmlFor="ts-week" className="text-sm text-muted-foreground">Week</Label>
                  <Select value={selectedWeek} onValueChange={setSelectedWeek}>
                    <SelectTrigger id="ts-week" className="w-56"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {weekOptions.map((w) => (
                        <SelectItem key={w} value={w}>{weekLabel(w)}{w === currentWeek ? " (this week)" : ""}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <span className="text-sm text-muted-foreground">Aggregated from entries — nothing is stored separately.</span>
                </div>
                <ResourceDataTable data={weeklyFiltered} columns={weeklyColumns} getRowId={(r) => r.id} />
              </div>
            </TabsContent>
          </Tabs>

          <p className="text-xs text-muted-foreground">
            Overtime is derived daily: hours above 8h per entry count as overtime. Approved hours feed Payroll (still a placeholder) via <span className="font-mono">getApprovedHoursByEmployee</span>. Stored in localStorage ({TIMESHEET_STORAGE_KEY}); employees come from the Employee Directory master.
          </p>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={sheetOpen} onOpenChange={onSheetOpenChange}
        title={sheetMode === "reject" ? "Reject Entry" : editingId ? (formReadOnly ? "View Entry" : "Edit Entry") : "New Entry"}
        description={sheetMode === "reject" ? "Give a short reason so the employee knows what to fix." : formReadOnly ? "Submitted and approved entries are locked — reopen before editing." : "Log time for an employee; new entries start as Draft."}
        footer={sheetMode === "reject" ? (
          <CreateSheetSubmit form="timesheet-form" variant="destructive"><XCircleIcon />Reject entry</CreateSheetSubmit>
        ) : formReadOnly ? (
          <Button type="button" variant="outline" className="w-full" onClick={() => onSheetOpenChange(false)}>Close</Button>
        ) : (
          <CreateSheetSubmit form="timesheet-form"><PlusIcon />{editingId ? "Save changes" : "Create entry"}</CreateSheetSubmit>
        )}
      >
        {sheetMode === "reject" ? (
          <form id="timesheet-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
            {rejectingEntry ? (
              <div className="grid gap-1 rounded-lg border p-3 text-sm">
                <span className="font-medium">{rejectingEntry.employeeName} · {rejectingEntry.date}</span>
                <span className="tabular-nums text-muted-foreground">{rejectingEntry.startTime}–{rejectingEntry.endTime} · {fmtHours(entryHours(rejectingEntry).total)} total</span>
              </div>
            ) : null}
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="ts-reject-reason">Reason</Label>
              <Textarea id="ts-reject-reason" className="max-h-24 min-w-0 resize-y overflow-y-auto" rows={2} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="e.g. End time overlaps leave — please correct" />
            </div>
          </form>
        ) : (
          <form id="timesheet-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
            {editingEntry ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{editingEntry.employeeName}</span>
                <StatusBadge status={editingEntry.status} />
                {editingEntry.status === "rejected" && editingEntry.rejectReason ? <span className="text-xs text-destructive">{editingEntry.rejectReason}</span> : null}
              </div>
            ) : null}

            <div className="grid min-w-0 gap-2">
              <Label>Employee</Label>
              <Select value={form.employeeId || undefined} onValueChange={(v) => setForm((p) => ({ ...p, employeeId: v }))} disabled={formReadOnly}>
                <SelectTrigger className="w-full min-w-0" title={employeeById.get(form.employeeId)?.name}><SelectValue placeholder="Select an employee…" /></SelectTrigger>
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
                <Label htmlFor="ts-date">Date</Label>
                <Input id="ts-date" type="date" className="min-w-0" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} disabled={formReadOnly} />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label>Work type</Label>
                <Select value={form.workType} onValueChange={(v) => setForm((p) => ({ ...p, workType: v as TimesheetWorkType }))} disabled={formReadOnly}>
                  <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
                  <SelectContent>{TIMESHEET_WORK_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid min-w-0 gap-2">
              <Label htmlFor="ts-project">Project / task</Label>
              <Input id="ts-project" className="min-w-0" list="ts-project-options" value={form.project} onChange={(e) => setForm((p) => ({ ...p, project: e.target.value }))} placeholder="e.g. WO-1001 or Client visits" disabled={formReadOnly} />
              <datalist id="ts-project-options">
                {workOrders.map((wo) => <option key={wo.id} value={wo.number}>{truncateLabel(`${wo.number} · ${wo.productName}`)}</option>)}
              </datalist>
            </div>

            <div className="grid grid-cols-3 gap-2 [&>*]:min-w-0">
              <div className="grid min-w-0 gap-1.5"><Label htmlFor="ts-start" className="text-xs">Start</Label><Input id="ts-start" type="time" className="min-w-0" value={form.startTime} onChange={(e) => setForm((p) => ({ ...p, startTime: e.target.value }))} disabled={formReadOnly} /></div>
              <div className="grid min-w-0 gap-1.5"><Label htmlFor="ts-end" className="text-xs">End</Label><Input id="ts-end" type="time" className="min-w-0" value={form.endTime} onChange={(e) => setForm((p) => ({ ...p, endTime: e.target.value }))} disabled={formReadOnly} /></div>
              <div className="grid min-w-0 gap-1.5"><Label htmlFor="ts-break" className="text-xs">Break (min)</Label><Input id="ts-break" type="number" min={0} step={5} inputMode="numeric" className="min-w-0" value={form.breakMinutes} onChange={(e) => setForm((p) => ({ ...p, breakMinutes: e.target.value }))} disabled={formReadOnly} /></div>
            </div>
            <p className={cn("text-xs tabular-nums", preview.total > 0 ? "text-muted-foreground" : "text-destructive")}>
              {preview.total > 0
                ? `Total ${fmtHours(preview.total)} · ${fmtHours(preview.regular)} regular${preview.overtime > 0 ? ` · ${fmtHours(preview.overtime)} overtime` : ""}`
                : "End must be after start and longer than the break."}
            </p>

            <div className="grid min-w-0 gap-2">
              <Label htmlFor="ts-notes">Notes</Label>
              <Textarea id="ts-notes" className="max-h-24 min-w-0 resize-y overflow-y-auto" rows={2} value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} placeholder="Optional short note" disabled={formReadOnly} />
            </div>

            {editingEntry && !formReadOnly ? (
              <div className="flex flex-wrap gap-2 border-t pt-3">
                {canSubmitTimesheet(editingEntry) ? <Button type="button" variant="outline" size="sm" onClick={() => { if (apply(submitTimesheet(store, editingEntry.id), "Submitted for approval")) onSheetOpenChange(false) }}><SendIcon />Submit</Button> : null}
                {canDeleteTimesheet(editingEntry) ? <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={() => onDelete(editingEntry.id)}><Trash2Icon />Delete</Button> : null}
              </div>
            ) : null}
            {editingEntry && formReadOnly ? (
              <div className="flex flex-wrap gap-2 border-t pt-3">
                {editingEntry.status === "submitted" ? <Button type="button" variant="outline" size="sm" onClick={() => { if (apply(approveTimesheet(store, editingEntry.id), "Entry approved")) onSheetOpenChange(false) }}><CheckCircle2Icon />Approve</Button> : null}
                {editingEntry.status === "submitted" ? <Button type="button" variant="outline" size="sm" onClick={() => openReject(editingEntry)}><XCircleIcon />Reject…</Button> : null}
                {editingEntry.status === "approved" ? <Button type="button" variant="outline" size="sm" onClick={() => { if (apply(reopenTimesheet(store, editingEntry.id), "Reopened as draft")) onSheetOpenChange(false) }}><RotateCcwIcon />Reopen as draft</Button> : null}
              </div>
            ) : null}
          </form>
        )}
      </CreateSheet>
    </div>
  )
}
