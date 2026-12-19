"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  AwardIcon, CheckCircle2Icon, DownloadIcon, EllipsisVerticalIcon, HourglassIcon,
  LockIcon, PlusIcon, RotateCcwIcon, TargetIcon, Trash2Icon, TrendingDownIcon,
  TrendingUpIcon, TrophyIcon,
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
import { Label } from "@starter/ui/label"
import { Progress } from "@starter/ui/progress"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { SearchableSelect } from "@/components/searchable-select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { Textarea } from "@starter/ui/textarea"
import {
  ATTENDANCE_STORAGE_KEY, loadAttendanceStore, type AttendanceRecord,
} from "@/lib/attendance-store"
import { EMPLOYEES_STORAGE_KEY, loadEmployees, type Employee } from "@/lib/employees-store"
import {
  computeFinalScore, createReview, createTemplate, currentPeriodValue, deleteReview,
  deleteTemplate, finalizeReview, loadPerformanceStore, periodLabelFor, periodRangeFor,
  periodTypeLabel, persistPerformanceStore, ratingForScore, reopenReview, reviewStatusLabel,
  scoresFromCriteria, summarizeEmployees, supportingSignalsFor,
  templateStatusLabel, templateTotalWeight, updateReview, updateTemplate,
  validateTemplateCriteria,
  PERFORMANCE_STORAGE_KEY, PERFORMANCE_UPDATED_EVENT, PERIOD_TYPES, REVIEW_STATUSES,
  TEMPLATE_STATUSES,
  type EmployeeScoreSummary, type KpiTemplate, type PerformanceReview,
  type PerformanceStore, type PeriodType, type RatingLabel, type ReviewScore,
} from "@/lib/performance-store"
import {
  loadTimesheetStore, TIMESHEET_STORAGE_KEY, type TimesheetEntry,
} from "@/lib/timesheet-store"
import { downloadCsv } from "@/lib/valuation-store"
import { businessDate } from "@/lib/business-day"
import { RowDetailButton } from "@/components/row-detail-button"

const reviewHelper = createResourceColumnHelper<PerformanceReview>()
const summaryHelper = createResourceColumnHelper<EmployeeScoreSummary>()
const templateHelper = createResourceColumnHelper<KpiTemplate>()

type SheetMode = "review" | "template"
type CriterionForm = { name: string; weight: string; description: string }

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "?"
}
function EmployeeCell({ name, sub }: { name: string; sub: string }) {
  return (
    <div className="flex min-w-40 items-center gap-2.5">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-medium text-primary" aria-hidden>{initials(name)}</div>
      <div className="grid min-w-0">
        <span className="truncate font-medium">{name}</span>
        <span className="truncate text-xs text-muted-foreground">{sub || "—"}</span>
      </div>
    </div>
  )
}

const RATING_STYLES: Record<RatingLabel, string> = {
  Outstanding: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  "Exceeds Expectations": "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-400",
  "Meets Expectations": "border-teal-500/25 bg-teal-500/10 text-teal-700 dark:text-teal-400",
  "Needs Improvement": "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  Poor: "border-destructive/30 bg-destructive/10 text-destructive",
}
function RatingBadge({ score }: { score: number | null }) {
  const label = ratingForScore(score)
  if (!label || score === null) return <span className="text-muted-foreground">—</span>
  return <Badge variant="outline" className={`px-1.5 ${RATING_STYLES[label]}`}>{label}</Badge>
}
function ReviewStatusBadge({ status }: { status: PerformanceReview["status"] }) {
  if (status === "finalized") {
    return <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"><LockIcon className="size-3.5" />{reviewStatusLabel(status)}</Badge>
  }
  return <Badge variant="outline" className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"><HourglassIcon className="size-3.5" />{reviewStatusLabel(status)}</Badge>
}
function ScoreCell({ review }: { review: PerformanceReview }) {
  const score = review.status === "finalized" ? review.finalScore : computeFinalScore(review.scores)
  if (score === null) return <span className="text-sm text-muted-foreground">— unscored</span>
  return (
    <div className="grid min-w-32 gap-1">
      <span className="text-sm font-medium tabular-nums">{score.toFixed(2)} / 5{review.status === "draft" ? " (preview)" : ""}</span>
      <Progress value={(score / 5) * 100} className="w-24" />
    </div>
  )
}

export function PerformancePage() {
  const [store, setStore] = useState<PerformanceStore>({ templates: [], reviews: [] })
  const [employees, setEmployees] = useState<Employee[]>([])
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([])
  const [timesheets, setTimesheets] = useState<TimesheetEntry[]>([])
  const [activeTab, setActiveTab] = useState("reviews")

  const [reviewQuery, setReviewQuery] = useState("")
  const [reviewStatusFilters, setReviewStatusFilters] = useState<string[]>([])
  const [reviewDeptFilters, setReviewDeptFilters] = useState<string[]>([])
  const [summaryQuery, setSummaryQuery] = useState("")
  const [summaryDeptFilters, setSummaryDeptFilters] = useState<string[]>([])
  const [templateQuery, setTemplateQuery] = useState("")
  const [templateStatusFilters, setTemplateStatusFilters] = useState<string[]>([])

  const [sheetOpen, setSheetOpen] = useState(false)
  const [sheetMode, setSheetMode] = useState<SheetMode>("review")
  const [editingReviewId, setEditingReviewId] = useState<string | null>(null)
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null)

  const [reviewForm, setReviewForm] = useState({
    employeeId: "", reviewerId: "", templateId: "",
    periodType: "quarterly" as PeriodType, period: currentPeriodValue("quarterly"),
    scores: [] as ReviewScore[], strengths: "", improvements: "", goalsNext: "", overallComment: "",
  })
  const [templateForm, setTemplateForm] = useState({
    name: "", description: "", status: "active" as KpiTemplate["status"],
    criteria: [] as CriterionForm[],
  })

  function reloadSources() {
    setEmployees(loadEmployees())
    try { setAttendance(loadAttendanceStore().attendance) } catch { setAttendance([]) }
    try { setTimesheets(loadTimesheetStore().entries) } catch { setTimesheets([]) }
  }
  useEffect(() => { setStore(loadPerformanceStore()); reloadSources() }, [])
  useEffect(() => {
    const reload = () => { setStore(loadPerformanceStore()); reloadSources() }
    const onStorage = (e: StorageEvent) => {
      if ([PERFORMANCE_STORAGE_KEY, EMPLOYEES_STORAGE_KEY, TIMESHEET_STORAGE_KEY, ATTENDANCE_STORAGE_KEY].includes(e.key ?? "") || e.key === null) reload()
    }
    window.addEventListener("storage", onStorage)
    window.addEventListener(PERFORMANCE_UPDATED_EVENT, reload)
    return () => { window.removeEventListener("storage", onStorage); window.removeEventListener(PERFORMANCE_UPDATED_EVENT, reload) }
  }, [])

  const activeTemplates = useMemo(() => store.templates.filter((t) => t.status === "active"), [store.templates])
  const selectableEmployees = useMemo(() => employees.filter((e) => e.status !== "terminated"), [employees])
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees])
  const templateById = useMemo(() => new Map(store.templates.map((t) => [t.id, t])), [store.templates])
  const departmentOptions = useMemo(() => {
    const depts = new Set<string>()
    employees.forEach((e) => depts.add(e.department))
    store.reviews.forEach((r) => { if (r.department) depts.add(r.department) })
    return [...depts].sort().map((d) => ({ label: d, value: d }))
  }, [employees, store.reviews])

  /* ---------------- Summary cards ---------------- */
  const summaryCards = useMemo(() => {
    const thisQuarter = currentPeriodValue("quarterly")
    const qRange = periodRangeFor("quarterly", thisQuarter)
    const thisPeriod = store.reviews.filter((r) => {
      const range = periodRangeFor(r.periodType, r.period)
      return range.from <= qRange.to && range.to >= qRange.from
    })
    const finalized = store.reviews.filter((r) => r.status === "finalized" && r.finalScore !== null)
    const year = String(new Date().getFullYear())
    const thisYear = finalized.filter((r) => r.period.startsWith(year))
    const average = thisYear.length
      ? Math.round((thisYear.reduce((s, r) => s + (r.finalScore ?? 0), 0) / thisYear.length) * 100) / 100
      : null
    const top = [...finalized].sort((a, b) => (b.finalScore ?? 0) - (a.finalScore ?? 0))[0] ?? null
    const needsAttention = finalized.filter((r) => (r.finalScore ?? 5) < 3).length
    return [
      {
        label: `Reviews This Period (${periodLabelFor("quarterly", thisQuarter)})`,
        value: String(thisPeriod.length),
        hint: `${thisPeriod.filter((r) => r.status === "finalized").length} finalized · ${thisPeriod.filter((r) => r.status === "draft").length} draft in this quarter`,
        icon: TargetIcon,
      },
      {
        label: "Finalized Reviews", value: String(finalized.length),
        hint: needsAttention ? `${needsAttention} finalized below 3.0 — needs attention` : "no finalized review below 3.0",
        icon: CheckCircle2Icon,
      },
      {
        label: `Average Score — ${year}`, value: average !== null ? `${average.toFixed(2)} / 5` : "—",
        hint: average !== null ? `${ratingForScore(average) ?? ""} · ${thisYear.length} finalized review${thisYear.length === 1 ? "" : "s"} this year` : "finalize a review to see the average",
        icon: AwardIcon,
      },
      {
        label: "Top Performer", value: top ? top.employeeName : "—",
        hint: top ? `${(top.finalScore ?? 0).toFixed(2)} / 5 · ${ratingForScore(top.finalScore) ?? ""} · ${periodLabelFor(top.periodType, top.period)}` : "no finalized review yet",
        icon: TrophyIcon,
      },
    ]
  }, [store.reviews])

  /* ---------------- Filtering ---------------- */
  const sortedReviews = useMemo(
    () => [...store.reviews].sort((a, b) => b.period.localeCompare(a.period) || b.createdAt.localeCompare(a.createdAt)),
    [store.reviews],
  )
  const reviewQueryFiltered = useMemo(() => {
    const q = reviewQuery.trim().toLowerCase()
    if (!q) return sortedReviews
    return sortedReviews.filter((r) => [r.number, r.employeeName, r.department, r.reviewerName, r.period, r.templateName, reviewStatusLabel(r.status)].join(" ").toLowerCase().includes(q))
  }, [sortedReviews, reviewQuery])
  const reviewStatusFacets = useMemo(() => computeFacetCounts(reviewQueryFiltered, (r) => r.status), [reviewQueryFiltered])
  const reviewDeptFacets = useMemo(() => computeFacetCounts(reviewQueryFiltered, (r) => r.department), [reviewQueryFiltered])
  const filteredReviews = useMemo(
    () => reviewQueryFiltered.filter((r) =>
      (reviewStatusFilters.length === 0 || reviewStatusFilters.includes(r.status))
      && (reviewDeptFilters.length === 0 || reviewDeptFilters.includes(r.department))),
    [reviewQueryFiltered, reviewStatusFilters, reviewDeptFilters],
  )

  const summaryRows = useMemo(() => summarizeEmployees(store.reviews), [store.reviews])
  const summaryQueryFiltered = useMemo(() => {
    const q = summaryQuery.trim().toLowerCase()
    if (!q) return summaryRows
    return summaryRows.filter((r) => [r.employeeName, r.department, r.latestRating ?? "", r.latestPeriod ?? ""].join(" ").toLowerCase().includes(q))
  }, [summaryRows, summaryQuery])
  const summaryDeptFacets = useMemo(() => computeFacetCounts(summaryQueryFiltered, (r) => r.department), [summaryQueryFiltered])
  const filteredSummary = useMemo(
    () => summaryQueryFiltered.filter((r) => summaryDeptFilters.length === 0 || summaryDeptFilters.includes(r.department)),
    [summaryQueryFiltered, summaryDeptFilters],
  )

  const templateQueryFiltered = useMemo(() => {
    const q = templateQuery.trim().toLowerCase()
    if (!q) return store.templates
    return store.templates.filter((t) => [t.name, t.description ?? "", templateStatusLabel(t.status), ...t.criteria.map((c) => c.name)].join(" ").toLowerCase().includes(q))
  }, [store.templates, templateQuery])
  const templateStatusFacets = useMemo(() => computeFacetCounts(templateQueryFiltered, (t) => t.status), [templateQueryFiltered])
  const filteredTemplates = useMemo(
    () => templateQueryFiltered.filter((t) => templateStatusFilters.length === 0 || templateStatusFilters.includes(t.status)),
    [templateQueryFiltered, templateStatusFilters],
  )
  const templateUsage = useMemo(() => {
    const map = new Map<string, number>()
    for (const r of store.reviews) map.set(r.templateId, (map.get(r.templateId) ?? 0) + 1)
    return map
  }, [store.reviews])

  /* ---------------- Mutations ---------------- */
  function commit(next: PerformanceStore, success?: string) {
    setStore(next)
    if (!persistPerformanceStore(next)) toast.error("Could not save — storage may be full")
    else if (success) toast.success(success)
  }
  function apply(result: PerformanceStore | { error: string }, ok: string): boolean {
    if ("error" in result) { toast.error(result.error); return false }
    commit(result, ok); return true
  }
  function resetSheet() { setEditingReviewId(null); setEditingTemplateId(null) }
  function onSheetOpenChange(open: boolean) { setSheetOpen(open); if (!open) resetSheet() }

  function openCreateReview() {
    const template = activeTemplates[0] ?? store.templates[0]
    setSheetMode("review"); setEditingReviewId(null)
    setReviewForm({
      employeeId: "", reviewerId: "", templateId: template?.id ?? "",
      periodType: "quarterly", period: currentPeriodValue("quarterly"),
      scores: template ? scoresFromCriteria(template.criteria) : [],
      strengths: "", improvements: "", goalsNext: "", overallComment: "",
    })
    setSheetOpen(true)
  }
  function openEditReview(review: PerformanceReview) {
    setSheetMode("review"); setEditingReviewId(review.id)
    setReviewForm({
      employeeId: review.employeeId, reviewerId: review.reviewerId, templateId: review.templateId,
      periodType: review.periodType, period: review.period,
      scores: review.scores.map((s) => ({ ...s })),
      strengths: review.strengths ?? "", improvements: review.improvements ?? "",
      goalsNext: review.goalsNext ?? "", overallComment: review.overallComment ?? "",
    })
    setSheetOpen(true)
  }
  function openCreateTemplate() {
    setSheetMode("template"); setEditingTemplateId(null)
    setTemplateForm({
      name: "", description: "", status: "active",
      criteria: [{ name: "", weight: "50", description: "" }, { name: "", weight: "50", description: "" }],
    })
    setSheetOpen(true)
  }
  function openEditTemplate(template: KpiTemplate) {
    setSheetMode("template"); setEditingTemplateId(template.id)
    setTemplateForm({
      name: template.name, description: template.description ?? "", status: template.status,
      criteria: template.criteria.map((c) => ({ name: c.name, weight: String(c.weight), description: c.description ?? "" })),
    })
    setSheetOpen(true)
  }

  function onReviewTemplateChange(templateId: string) {
    const template = templateById.get(templateId)
    setReviewForm((p) => ({
      ...p, templateId,
      scores: template
        ? template.criteria.map((c) => {
            const prev = p.scores.find((s) => s.criterion === c.name)
            return { criterion: c.name, weight: c.weight, score: prev?.score ?? 0, comment: prev?.comment }
          })
        : p.scores,
    }))
  }
  function onReviewPeriodTypeChange(periodType: PeriodType) {
    setReviewForm((p) => ({ ...p, periodType, period: currentPeriodValue(periodType) }))
  }

  const liveScore = useMemo(() => computeFinalScore(reviewForm.scores), [reviewForm.scores])
  const signals = useMemo(() => {
    try {
      return supportingSignalsFor(attendance, timesheets, reviewForm.employeeId, reviewForm.periodType, reviewForm.period)
    } catch {
      return supportingSignalsFor([], [], "", "quarterly", "")
    }
  }, [attendance, timesheets, reviewForm.employeeId, reviewForm.periodType, reviewForm.period])

  const templateWeightSum = useMemo(
    () => templateForm.criteria.reduce((s, c) => s + (Number(c.weight) || 0), 0),
    [templateForm.criteria],
  )

  function onSave(e: FormEvent) {
    e.preventDefault()
    if (sheetMode === "template") {
      const criteria = templateForm.criteria.map((c) => ({
        name: c.name, weight: Number(c.weight) || 0, description: c.description || undefined,
      }))
      const error = validateTemplateCriteria(criteria)
      if (!templateForm.name.trim()) { toast.error("Enter a template name"); return }
      if (error) { toast.error(error); return }
      const input = { name: templateForm.name, description: templateForm.description || undefined, criteria, status: templateForm.status }
      const ok = editingTemplateId
        ? apply(updateTemplate(store, editingTemplateId, input), "KPI template saved — existing reviews keep their snapshot")
        : apply(createTemplate(store, input), "KPI template created")
      if (ok) onSheetOpenChange(false)
      return
    }
    const employee = employeeById.get(reviewForm.employeeId)
    const reviewer = employeeById.get(reviewForm.reviewerId)
    const template = templateById.get(reviewForm.templateId)
    if (!employee) { toast.error("Select an employee"); return }
    if (!reviewer) { toast.error("Select a reviewer"); return }
    if (reviewer.id === employee.id) { toast.error("Reviewer cannot be the same person as the employee — pick another reviewer"); return }
    if (!template) { toast.error("Select a KPI template"); return }
    const input = {
      employeeId: employee.id, employeeName: employee.name, department: employee.department,
      employeeTitle: employee.title, reviewerId: reviewer.id, reviewerName: reviewer.name,
      periodType: reviewForm.periodType, period: reviewForm.period,
      templateId: template.id, templateName: template.name,
      scores: reviewForm.scores,
      strengths: reviewForm.strengths, improvements: reviewForm.improvements,
      goalsNext: reviewForm.goalsNext, overallComment: reviewForm.overallComment,
    }
    const ok = editingReviewId
      ? apply(updateReview(store, editingReviewId, input), "Performance review saved")
      : apply(createReview(store, input), "Performance review created as draft")
    if (ok) onSheetOpenChange(false)
  }

  function onBulkDeleteReviews(ids: string[]) {
    let next = store; let removed = 0
    for (const id of ids) { const r = deleteReview(next, id); if ("error" in r) continue; next = r; removed += 1 }
    if (removed === 0) { toast.error("Only draft reviews can be deleted"); return }
    commit(next, `Removed ${removed} review${removed > 1 ? "s" : ""}`)
  }
  function onBulkDeleteTemplates(ids: string[]) {
    let next = store; let removed = 0
    for (const id of ids) { const r = deleteTemplate(next, id); if ("error" in r) continue; next = r; removed += 1 }
    if (removed === 0) { toast.error("Templates used by reviews cannot be deleted — archive them instead"); return }
    commit(next, `Removed ${removed} template${removed > 1 ? "s" : ""}`)
  }

  function onExportCsv() {
    const stamp = businessDate(new Date())
    if (activeTab === "summary") {
      downloadCsv(`performance-score-summary-${stamp}.csv`,
        ["Employee", "Department", "Finalized Reviews", "Average Score (/5)", "Latest Score (/5)", "Latest Rating", "Latest Period", "Trend Delta"],
        filteredSummary.map((r) => [r.employeeName, r.department, r.reviewsCount, r.averageScore?.toFixed(2) ?? "", r.latestScore?.toFixed(2) ?? "", r.latestRating ?? "", r.latestPeriod ?? "", r.trendDelta !== null ? r.trendDelta.toFixed(2) : ""]),
        { title: "Performance (KPI) — Score Summary" })
      toast.success(`Exported ${filteredSummary.length} employee summar${filteredSummary.length === 1 ? "y" : "ies"}`)
      return
    }
    if (activeTab === "templates") {
      downloadCsv(`kpi-templates-${stamp}.csv`,
        ["Template", "Status", "Criteria", "Total Weight %", "Criteria Detail", "Used By Reviews"],
        filteredTemplates.map((t) => [t.name, templateStatusLabel(t.status), t.criteria.length, templateTotalWeight(t), t.criteria.map((c) => `${c.name} ${c.weight}%`).join("; "), templateUsage.get(t.id) ?? 0]),
        { title: "Performance (KPI) — KPI Templates" })
      toast.success(`Exported ${filteredTemplates.length} template${filteredTemplates.length === 1 ? "" : "s"}`)
      return
    }
    downloadCsv(`performance-reviews-${stamp}.csv`,
      ["Number", "Employee", "Department", "Title", "Reviewer", "Period Type", "Period", "Template", "Final Score (/5)", "Rating", "Status"],
      filteredReviews.map((r) => {
        const score = r.status === "finalized" ? r.finalScore : computeFinalScore(r.scores)
        return [r.number, r.employeeName, r.department, r.employeeTitle, r.reviewerName, periodTypeLabel(r.periodType), r.period, r.templateName, score !== null ? score.toFixed(2) : "", ratingForScore(score) ?? "", reviewStatusLabel(r.status)]
      }),
      { title: "Performance (KPI) — Reviews" })
    toast.success(`Exported ${filteredReviews.length} review${filteredReviews.length === 1 ? "" : "s"}`)
  }

  /* ---------------- Columns ---------------- */
  const reviewColumns = useMemo(() => reviewHelper.columns([
    ...resourceBaseColumns<PerformanceReview>(),
    reviewHelper.accessor("number", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Review" />,
      cell: ({ row }) => (
        <div className="grid">
          <span className="font-medium">{row.original.number}</span>
          <span className="text-xs text-muted-foreground">{row.original.templateName}</span>
        </div>
      ),
    }),
    reviewHelper.display({
      id: "employee", header: ({ column }) => <ResourceColumnHeader column={column} title="Employee" />,
      cell: ({ row }) => <EmployeeCell name={row.original.employeeName} sub={`${row.original.department}${row.original.employeeTitle ? ` · ${row.original.employeeTitle}` : ""}`} />,
    }),
    reviewHelper.accessor("reviewerName", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Reviewer" />,
      cell: ({ row }) => <span className="text-muted-foreground">{row.original.reviewerName || "—"}</span>,
    }),
    reviewHelper.accessor("period", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Period" />,
      cell: ({ row }) => (
        <div className="grid">
          <span className="tabular-nums">{periodLabelFor(row.original.periodType, row.original.period)}</span>
          <span className="text-xs text-muted-foreground">{periodTypeLabel(row.original.periodType)}</span>
        </div>
      ),
    }),
    reviewHelper.display({
      id: "score", header: ({ column }) => <ResourceColumnHeader column={column} title="Final Score" />,
      cell: ({ row }) => <ScoreCell review={row.original} />,
    }),
    reviewHelper.display({
      id: "rating", header: ({ column }) => <ResourceColumnHeader column={column} title="Rating" />,
      cell: ({ row }) => <RatingBadge score={row.original.status === "finalized" ? row.original.finalScore : computeFinalScore(row.original.scores)} />,
    }),
    reviewHelper.accessor("status", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />,
      cell: ({ row }) => <ReviewStatusBadge status={row.original.status} />,
    }),
    reviewHelper.display({
      id: "actions",
      cell: ({ row }) => {
        const review = row.original
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}><EllipsisVerticalIcon /><span className="sr-only">Open menu</span></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {review.status === "draft" ? <DropdownMenuItem onClick={() => openEditReview(review)}>Edit review</DropdownMenuItem> : null}
              {review.status === "draft" ? <DropdownMenuItem onClick={() => apply(finalizeReview(store, review.id), `${review.number} finalized — score locked`)}><LockIcon className="size-3.5" />Finalize</DropdownMenuItem> : null}
              {review.status === "finalized" ? <DropdownMenuItem onClick={() => apply(reopenReview(store, review.id), `${review.number} reopened as draft`)}><RotateCcwIcon className="size-3.5" />Reopen (send back)</DropdownMenuItem> : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={review.status !== "draft"} onClick={() => apply(deleteReview(store, review.id), "Performance review deleted")}><Trash2Icon className="size-3.5" />Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    }),
  ]), [store]) // eslint-disable-line react-hooks/exhaustive-deps

  const summaryColumns = useMemo(() => summaryHelper.columns([
    ...resourceBaseColumns<EmployeeScoreSummary>(),
    summaryHelper.display({
      id: "employee", header: ({ column }) => <ResourceColumnHeader column={column} title="Employee" />,
      cell: ({ row }) => <EmployeeCell name={row.original.employeeName} sub={row.original.department} />,
    }),
    summaryHelper.accessor("reviewsCount", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Finalized Reviews" />,
      cell: ({ row }) => <span className="tabular-nums">{row.original.reviewsCount}</span>,
    }),
    summaryHelper.display({
      id: "average", header: ({ column }) => <ResourceColumnHeader column={column} title="Average Score" />,
      cell: ({ row }) => row.original.averageScore !== null ? (
        <div className="grid min-w-32 gap-1">
          <span className="font-medium tabular-nums">{row.original.averageScore.toFixed(2)} / 5</span>
          <Progress value={(row.original.averageScore / 5) * 100} className="w-24" />
        </div>
      ) : <span className="text-muted-foreground">—</span>,
    }),
    summaryHelper.display({
      id: "latest", header: ({ column }) => <ResourceColumnHeader column={column} title="Latest" />,
      cell: ({ row }) => (
        <div className="grid">
          <span className="tabular-nums">{row.original.latestScore !== null ? `${row.original.latestScore.toFixed(2)} / 5` : "—"}</span>
          <span className="text-xs text-muted-foreground">{row.original.latestPeriod ?? ""}</span>
        </div>
      ),
    }),
    summaryHelper.display({
      id: "rating", header: ({ column }) => <ResourceColumnHeader column={column} title="Latest Rating" />,
      cell: ({ row }) => <RatingBadge score={row.original.latestScore} />,
    }),
    summaryHelper.display({
      id: "trend", header: ({ column }) => <ResourceColumnHeader column={column} title="Trend vs Previous" />,
      cell: ({ row }) => {
        const d = row.original.trendDelta
        if (d === null) return <span className="text-muted-foreground">— first review</span>
        if (d > 0) return <span className="inline-flex items-center gap-1 tabular-nums text-emerald-700 dark:text-emerald-400"><TrendingUpIcon className="size-3.5" />↑ +{d.toFixed(2)}</span>
        if (d < 0) return <span className="inline-flex items-center gap-1 tabular-nums text-destructive"><TrendingDownIcon className="size-3.5" />↓ {d.toFixed(2)}</span>
        return <span className="tabular-nums text-muted-foreground">= 0.00</span>
      },
    }),
  ]), [])

  const templateColumns = useMemo(() => templateHelper.columns([
    ...resourceBaseColumns<KpiTemplate>(),
    templateHelper.accessor("name", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Template" />,
      cell: ({ row }) => (
        <div className="grid min-w-44">
          <RowDetailButton className="font-medium" onOpen={() => openEditTemplate(row.original)}>{row.original.name}</RowDetailButton>
          <span className="truncate text-xs text-muted-foreground">{row.original.description || "—"}</span>
        </div>
      ),
    }),
    templateHelper.display({
      id: "criteria", header: ({ column }) => <ResourceColumnHeader column={column} title="Criteria" />,
      cell: ({ row }) => (
        <div className="grid">
          <span className="tabular-nums">{row.original.criteria.length} criteria</span>
          <span className="max-w-64 truncate text-xs text-muted-foreground">{row.original.criteria.map((c) => c.name).join(" · ")}</span>
        </div>
      ),
    }),
    templateHelper.display({
      id: "weight", header: ({ column }) => <ResourceColumnHeader column={column} title="Total Weight" />,
      cell: ({ row }) => {
        const total = templateTotalWeight(row.original)
        return <span className={`tabular-nums ${total === 100 ? "" : "font-medium text-destructive"}`}>{total}%</span>
      },
    }),
    templateHelper.display({
      id: "usedBy", header: ({ column }) => <ResourceColumnHeader column={column} title="Used By" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{templateUsage.get(row.original.id) ?? 0} review{(templateUsage.get(row.original.id) ?? 0) === 1 ? "" : "s"}</span>,
    }),
    templateHelper.accessor("status", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />,
      cell: ({ row }) => row.original.status === "active"
        ? <Badge variant="outline" className="border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400">{templateStatusLabel(row.original.status)}</Badge>
        : <Badge variant="secondary" className="px-1.5">{templateStatusLabel(row.original.status)}</Badge>,
    }),
    templateHelper.display({
      id: "actions",
      cell: ({ row }) => {
        const template = row.original
        const used = (templateUsage.get(template.id) ?? 0) > 0
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}><EllipsisVerticalIcon /><span className="sr-only">Open menu</span></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={() => openEditTemplate(template)}>Edit template</DropdownMenuItem>
              <DropdownMenuItem onClick={() => apply(updateTemplate(store, template.id, {
                name: template.name, description: template.description,
                criteria: template.criteria, status: template.status === "active" ? "archived" : "active",
              }), template.status === "active" ? `${template.name} archived` : `${template.name} reactivated`)}>
                {template.status === "active" ? "Archive" : "Reactivate"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={used} onClick={() => apply(deleteTemplate(store, template.id), "KPI template deleted")}><Trash2Icon className="size-3.5" />Delete{used ? " (in use)" : ""}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    }),
  ]), [store, templateUsage]) // eslint-disable-line react-hooks/exhaustive-deps

  const sheetTitle = sheetMode === "template"
    ? (editingTemplateId ? "Edit KPI Template" : "New KPI Template")
    : (editingReviewId ? "Edit Performance Review" : "New Performance Review")
  const sheetDescription = sheetMode === "template"
    ? "Reusable weighted criteria set. Weights must sum to 100%. Editing a template never changes existing reviews — they keep their snapshot."
    : "Score each criterion 1–5. Attendance and timesheet figures below are read-only supporting hints — they never score automatically. Reviewer cannot be the employee."

  const yearOptions = useMemo(() => {
    const y = new Date().getFullYear()
    return [y - 2, y - 1, y, y + 1].map(String)
  }, [])
  const periodYear = reviewForm.period.slice(0, 4) || String(new Date().getFullYear())
  const periodQuarter = /^Q([1-4])$/.test(reviewForm.period.slice(5)) ? reviewForm.period.slice(5) : "Q1"

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">Performance (KPI)</h2>
              <p className="text-sm text-muted-foreground">Weighted KPI reviews per employee — templates, 1–5 criterion scores, and finalized ratings. Attendance &amp; timesheets appear as supporting hints only; payroll data is never used. Offline in localStorage.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={onExportCsv}><DownloadIcon />Export CSV</Button>
              {activeTab === "templates" ? (
                <Button size="sm" onClick={openCreateTemplate}><PlusIcon />New Template</Button>
              ) : (
                <Button size="sm" onClick={openCreateReview}><PlusIcon />New Review</Button>
              )}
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
              <TabsTrigger value="reviews">Reviews<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{filteredReviews.length}</Badge></TabsTrigger>
              <TabsTrigger value="summary">Score Summary<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{filteredSummary.length}</Badge></TabsTrigger>
              <TabsTrigger value="templates">KPI Templates<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{filteredTemplates.length}</Badge></TabsTrigger>
            </TabsList>

            <TabsContent value="reviews" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">Draft → Finalized (score locked). Reopen a finalized review to send it back to draft. Only drafts can be edited or deleted.</p>
                <ResourceDataTable
                  data={filteredReviews} dateFilter={DATE_FILTERS.performanceReview} columns={reviewColumns}
                  searchValue={reviewQuery} onSearchChange={setReviewQuery}
                  searchPlaceholder="Search review, employee, reviewer, period…"
                  batchEntityName="review" onBatchDelete={onBulkDeleteReviews}
                  addLabel="New Review" onAddClick={openCreateReview}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter title="Status" options={REVIEW_STATUSES} value={reviewStatusFilters} onValueChange={setReviewStatusFilters} facets={reviewStatusFacets} />
                      <DataTableFacetedFilter title="Department" options={departmentOptions} value={reviewDeptFilters} onValueChange={setReviewDeptFilters} facets={reviewDeptFacets} />
                      {reviewQuery.trim() || reviewStatusFilters.length || reviewDeptFilters.length ? <DataTableToolbarReset onReset={() => { setReviewQuery(""); setReviewStatusFilters([]); setReviewDeptFilters([]) }} /> : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>

            <TabsContent value="summary" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">One row per employee over <span className="font-medium text-foreground">finalized</span> reviews only — average score, latest rating, and trend versus the previous finalized review.</p>
                <ResourceDataTable
                  data={filteredSummary} columns={summaryColumns}
                  searchValue={summaryQuery} onSearchChange={setSummaryQuery}
                  searchPlaceholder="Search employee…"
                  showToolbarAddButton={false}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter title="Department" options={departmentOptions} value={summaryDeptFilters} onValueChange={setSummaryDeptFilters} facets={summaryDeptFacets} />
                      {summaryQuery.trim() || summaryDeptFilters.length ? <DataTableToolbarReset onReset={() => { setSummaryQuery(""); setSummaryDeptFilters([]) }} /> : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>

            <TabsContent value="templates" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">Reusable weighted criteria sets (must sum to 100%). Templates used by reviews cannot be deleted — archive them instead. Edits apply to new reviews only.</p>
                <ResourceDataTable
                  data={filteredTemplates} columns={templateColumns}
                  searchValue={templateQuery} onSearchChange={setTemplateQuery}
                  searchPlaceholder="Search template or criterion…"
                  batchEntityName="template" onBatchDelete={onBulkDeleteTemplates}
                  addLabel="New Template" onAddClick={openCreateTemplate}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter title="Status" options={TEMPLATE_STATUSES} value={templateStatusFilters} onValueChange={setTemplateStatusFilters} facets={templateStatusFacets} />
                      {templateQuery.trim() || templateStatusFilters.length ? <DataTableToolbarReset onReset={() => { setTemplateQuery(""); setTemplateStatusFilters([]) }} /> : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>
          </Tabs>

          <p className="text-xs text-muted-foreground">
            Rating scale: Outstanding ≥ 4.5 · Exceeds Expectations ≥ 3.8 · Meets Expectations ≥ 3.0 · Needs Improvement ≥ 2.0 · Poor &lt; 2.0.
            Final score = Σ(criterion score × weight) ÷ 100. Stored in localStorage ({PERFORMANCE_STORAGE_KEY}).
          </p>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={sheetOpen} onOpenChange={onSheetOpenChange}
        title={sheetTitle} description={sheetDescription}
        footer={
          <CreateSheetSubmit form="performance-form"><PlusIcon />
            {sheetMode === "template" ? (editingTemplateId ? "Save template" : "Create template") : (editingReviewId ? "Save review" : "Create draft review")}
          </CreateSheetSubmit>
        }
      >
        {sheetMode === "template" ? (
          <form id="performance-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="tpl-name">Template name</Label>
              <Input id="tpl-name" className="min-w-0" value={templateForm.name} onChange={(e) => setTemplateForm((p) => ({ ...p, name: e.target.value }))} placeholder="e.g. Standard KPI (Default)" />
            </div>
            <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="tpl-desc">Description (short)</Label>
                <Input id="tpl-desc" className="min-w-0" value={templateForm.description} onChange={(e) => setTemplateForm((p) => ({ ...p, description: e.target.value }))} placeholder="Who is this for?" />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label>Status</Label>
                <Select value={templateForm.status} onValueChange={(v) => setTemplateForm((p) => ({ ...p, status: v as KpiTemplate["status"] }))}>
                  <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
                  <SelectContent>{TEMPLATE_STATUSES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-2">
              <div className="flex items-center justify-between">
                <Label>Criteria &amp; weights</Label>
                <span className={`text-xs tabular-nums ${templateWeightSum === 100 ? "text-muted-foreground" : "font-medium text-destructive"}`}>
                  Total: {templateWeightSum}% {templateWeightSum === 100 ? "✓" : `(must be 100%)`}
                </span>
              </div>
              {templateForm.criteria.map((criterion, i) => (
                <div key={i} className="grid gap-2 rounded-lg border p-3">
                  <div className="grid grid-cols-[1fr_5.5rem_auto] items-end gap-2 [&>*]:min-w-0">
                    <div className="grid min-w-0 gap-1.5">
                      <Label htmlFor={`tpl-crit-${i}`}>Criterion</Label>
                      <Input id={`tpl-crit-${i}`} className="min-w-0" value={criterion.name}
                        onChange={(e) => setTemplateForm((p) => ({ ...p, criteria: p.criteria.map((c, j) => (j === i ? { ...c, name: e.target.value } : c)) }))}
                        placeholder="e.g. Quality of Work" />
                    </div>
                    <div className="grid min-w-0 gap-1.5">
                      <Label htmlFor={`tpl-weight-${i}`}>Weight %</Label>
                      <Input id={`tpl-weight-${i}`} type="number" min={1} max={100} step={1} inputMode="numeric" className="min-w-0" value={criterion.weight}
                        onChange={(e) => setTemplateForm((p) => ({ ...p, criteria: p.criteria.map((c, j) => (j === i ? { ...c, weight: e.target.value } : c)) }))} />
                    </div>
                    <Button type="button" variant="ghost" size="icon" className="text-destructive" disabled={templateForm.criteria.length <= 1}
                      onClick={() => setTemplateForm((p) => ({ ...p, criteria: p.criteria.filter((_, j) => j !== i) }))}>
                      <Trash2Icon className="size-4" /><span className="sr-only">Remove criterion</span>
                    </Button>
                  </div>
                  <Input aria-label={`Description for criterion ${i + 1}`} className="min-w-0" value={criterion.description}
                    onChange={(e) => setTemplateForm((p) => ({ ...p, criteria: p.criteria.map((c, j) => (j === i ? { ...c, description: e.target.value } : c)) }))}
                    placeholder="Short description (optional)" />
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" onClick={() => setTemplateForm((p) => ({ ...p, criteria: [...p.criteria, { name: "", weight: "0", description: "" }] }))}>
                <PlusIcon />Add criterion
              </Button>
              {templateWeightSum !== 100 ? (
                <p className="text-xs text-destructive">Weights must sum to 100% before saving — current sum is {templateWeightSum}%.</p>
              ) : null}
            </div>
          </form>
        ) : (
          <form id="performance-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
            <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
              <div className="grid min-w-0 gap-2">
                <Label>Employee</Label>
                <SearchableSelect
                  value={reviewForm.employeeId || undefined}
                  onValueChange={(v) => setReviewForm((p) => ({ ...p, employeeId: v, reviewerId: p.reviewerId === v ? "" : p.reviewerId }))}
                  className="w-full min-w-0"
                  placeholder="Select an employee…"
                  options={selectableEmployees.map((emp) => ({ value: emp.id, label: `${emp.name} · ${emp.department}` }))}
                />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label>Reviewer</Label>
                <SearchableSelect
                  value={reviewForm.reviewerId || undefined}
                  onValueChange={(v) => setReviewForm((p) => ({ ...p, reviewerId: v }))}
                  className="w-full min-w-0"
                  placeholder="Select a reviewer…"
                  options={selectableEmployees.filter((emp) => emp.id !== reviewForm.employeeId).map((emp) => ({ value: emp.id, label: `${emp.name} · ${emp.title}` }))}
                />
                {reviewForm.employeeId && reviewForm.reviewerId === reviewForm.employeeId ? (
                  <p className="text-xs text-destructive">Reviewer cannot review themselves.</p>
                ) : null}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
              <div className="grid min-w-0 gap-2">
                <Label>KPI Template</Label>
                <SearchableSelect
                  value={reviewForm.templateId || undefined}
                  onValueChange={onReviewTemplateChange}
                  className="w-full min-w-0"
                  placeholder="Select a template…"
                  options={store.templates.map((t) => ({ value: t.id, label: `${t.name}${t.status === "archived" ? " (archived)" : ""}`, disabled: t.status === "archived" && t.id !== reviewForm.templateId }))}
                />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label>Period type</Label>
                <Select value={reviewForm.periodType} onValueChange={(v) => onReviewPeriodTypeChange(v as PeriodType)}>
                  <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
                  <SelectContent>{PERIOD_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid min-w-0 gap-2">
              <Label>Period</Label>
              {reviewForm.periodType === "monthly" ? (
                <Input type="month" className="min-w-0" value={reviewForm.period}
                  onChange={(e) => setReviewForm((p) => ({ ...p, period: e.target.value }))} />
              ) : reviewForm.periodType === "quarterly" ? (
                <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0">
                  <Select value={periodYear} onValueChange={(y) => setReviewForm((p) => ({ ...p, period: `${y}-${periodQuarter}` }))}>
                    <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
                    <SelectContent>{yearOptions.map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}</SelectContent>
                  </Select>
                  <Select value={periodQuarter} onValueChange={(q) => setReviewForm((p) => ({ ...p, period: `${periodYear}-${q}` }))}>
                    <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
                    <SelectContent>{["Q1", "Q2", "Q3", "Q4"].map((q) => <SelectItem key={q} value={q}>{q}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              ) : (
                <Select value={periodYear} onValueChange={(y) => setReviewForm((p) => ({ ...p, period: y }))}>
                  <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
                  <SelectContent>{yearOptions.map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}</SelectContent>
                </Select>
              )}
              <p className="text-xs text-muted-foreground">{periodTypeLabel(reviewForm.periodType)} · {periodLabelFor(reviewForm.periodType, reviewForm.period)} ({reviewForm.period})</p>
            </div>

            {reviewForm.employeeId ? (
              <div className="grid gap-2 rounded-lg border bg-muted/30 p-3">
                <span className="text-sm font-medium">Supporting data (read-only hints — not auto-scored)</span>
                {signals.hasData ? (
                  <div className="flex flex-wrap gap-1.5">
                    {signals.attendanceRate !== null ? <Badge variant="outline" className="px-1.5 tabular-nums">Attendance {signals.attendanceRate}% ({signals.recordedDays} days)</Badge> : null}
                    <Badge variant="outline" className="px-1.5 tabular-nums">Late {signals.lateCount}×</Badge>
                    <Badge variant="outline" className="px-1.5 tabular-nums">Absent {signals.absentCount}×</Badge>
                    {signals.approvedEntries > 0 ? <Badge variant="outline" className="px-1.5 tabular-nums">Approved timesheet {signals.approvedHours}h (OT {signals.approvedOvertimeHours}h)</Badge> : null}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">No attendance or approved timesheet data recorded for this employee in {periodLabelFor(reviewForm.periodType, reviewForm.period)} yet.</p>
                )}
                <p className="text-xs text-muted-foreground">Sources: Attendance &amp; Leaves + approved Timesheets for the period above. Payroll / salary data is never shown here.</p>
              </div>
            ) : null}

            <div className="grid gap-2">
              <Label>Criterion scores (1–5)</Label>
              {reviewForm.scores.length === 0 ? (
                <p className="text-sm text-muted-foreground">Pick a KPI template to load its criteria.</p>
              ) : reviewForm.scores.map((line, i) => (
                <div key={`${line.criterion}-${i}`} className="grid gap-2 rounded-lg border p-3">
                  <div className="grid grid-cols-[1fr_7rem] items-end gap-2 [&>*]:min-w-0">
                    <div className="grid min-w-0">
                      <span className="truncate text-sm font-medium">{line.criterion}</span>
                      <span className="text-xs tabular-nums text-muted-foreground">weight {line.weight}%</span>
                    </div>
                    <Select value={String(line.score)} onValueChange={(v) => setReviewForm((p) => ({ ...p, scores: p.scores.map((s, j) => (j === i ? { ...s, score: Number(v) } : s)) }))}>
                      <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="0">Not scored</SelectItem>
                        {[1, 2, 3, 4, 5].map((n) => <SelectItem key={n} value={String(n)}>{n} / 5</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <Input aria-label={`Comment for ${line.criterion}`} className="min-w-0" value={line.comment ?? ""}
                    onChange={(e) => setReviewForm((p) => ({ ...p, scores: p.scores.map((s, j) => (j === i ? { ...s, comment: e.target.value } : s)) }))}
                    placeholder="Short comment (optional)" />
                </div>
              ))}
              <div className="grid gap-1 rounded-lg border bg-muted/30 p-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Live final score</span>
                  {liveScore !== null ? <span className="font-semibold tabular-nums">{liveScore.toFixed(2)} / 5</span> : <span className="text-muted-foreground">— score every criterion</span>}
                </div>
                {liveScore !== null ? (
                  <>
                    <Progress value={(liveScore / 5) * 100} />
                    <div className="flex justify-end"><RatingBadge score={liveScore} /></div>
                  </>
                ) : null}
              </div>
            </div>

            <div className="grid gap-3">
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="rev-strengths">Strengths</Label>
                <Textarea id="rev-strengths" rows={2} className="min-w-0" value={reviewForm.strengths} onChange={(e) => setReviewForm((p) => ({ ...p, strengths: e.target.value }))} />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="rev-improvements">Areas to improve</Label>
                <Textarea id="rev-improvements" rows={2} className="min-w-0" value={reviewForm.improvements} onChange={(e) => setReviewForm((p) => ({ ...p, improvements: e.target.value }))} />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="rev-goals">Goals for next period</Label>
                <Textarea id="rev-goals" rows={2} className="min-w-0" value={reviewForm.goalsNext} onChange={(e) => setReviewForm((p) => ({ ...p, goalsNext: e.target.value }))} />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="rev-overall">Overall comment</Label>
                <Textarea id="rev-overall" rows={2} className="min-w-0" value={reviewForm.overallComment} onChange={(e) => setReviewForm((p) => ({ ...p, overallComment: e.target.value }))} />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">Saving keeps the review in Draft. Use Finalize in the row menu once every criterion is scored — the final score then locks.</p>
          </form>
        )}
      </CreateSheet>
    </div>
  )
}
