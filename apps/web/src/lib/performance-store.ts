/**
 * Performance (KPI) — frontend/localStorage only.
 *
 * Route is under Human Resources (`/hr/performance`, HR module), so the key
 * follows the module convention: `starter.hr.performance`. One atomic store
 * holds reusable KPI templates and performance reviews (with snapshot
 * scores). Employee/reviewer identities come from the Employee Directory
 * master (`starter.employees`) and are snapshotted onto each review.
 *
 * Supporting signals (read-only hints, NEVER auto-scored):
 *   - Attendance & Leaves (`starter.hr.attendance-leaves`) — attendance
 *     rate / late / absent counts for the review period.
 *   - Timesheets (`starter.projects.timesheets`) — APPROVED hours + OT.
 * Payroll is intentionally NOT consumed (salary is confidential).
 *
 * Scoring (single source of truth):
 *   score per criterion: 1–5 (0 = not scored yet, drafts only)
 *   finalScore = Σ(score × weight) / 100, weights must sum to 100
 *   e.g. scores 4,5,3,4,5 with weights 30/25/20/15/10
 *        = (120 + 125 + 60 + 60 + 50) / 100 = 4.15 → "Exceeds Expectations"
 * Lifecycle: Draft → Finalized (locked) → Draft again via Reopen.
 */
import type { AttendanceRecord } from "@/lib/attendance-store"
import { isSeedBlank } from "@/lib/seed-profile"

import type { TimesheetEntry } from "@/lib/timesheet-store"
import { entryHours } from "@/lib/timesheet-store"
import { syncStorageKeyToNest } from "@/lib/business-collections"

export const PERFORMANCE_STORAGE_KEY = "starter.hr.performance"
export const PERFORMANCE_UPDATED_EVENT = "starter:performance-updated"

export type PeriodType = "monthly" | "quarterly" | "annual"
export type ReviewStatus = "draft" | "finalized"
export type TemplateStatus = "active" | "archived"

export type KpiCriterion = {
  name: string
  /** Percent, 0–100. All criteria in a template must sum to 100. */
  weight: number
  description?: string
}

export type KpiTemplate = {
  id: string
  name: string
  description?: string
  criteria: KpiCriterion[]
  status: TemplateStatus
  createdAt: string
  updatedAt: string
}

export type ReviewScore = {
  criterion: string
  weight: number
  /** 1–5; 0 means not scored yet (draft only). */
  score: number
  comment?: string
}

export type PerformanceReview = {
  id: string
  number: string
  employeeId: string
  employeeName: string
  department: string
  employeeTitle: string
  reviewerId: string
  reviewerName: string
  periodType: PeriodType
  /** Monthly "2026-10", Quarterly "2026-Q3", Annual "2026". */
  period: string
  templateId: string
  templateName: string
  scores: ReviewScore[]
  /** Locked weighted score at finalize time; derived live for drafts. */
  finalScore: number | null
  strengths?: string
  improvements?: string
  goalsNext?: string
  overallComment?: string
  status: ReviewStatus
  createdAt: string
  updatedAt: string
  finalizedAt?: string
}

export type PerformanceStore = {
  templates: KpiTemplate[]
  reviews: PerformanceReview[]
}

export const PERIOD_TYPES: { label: string; value: PeriodType }[] = [
  { label: "Monthly", value: "monthly" },
  { label: "Quarterly", value: "quarterly" },
  { label: "Annual", value: "annual" },
]
export const REVIEW_STATUSES: { label: string; value: ReviewStatus }[] = [
  { label: "Draft", value: "draft" },
  { label: "Finalized", value: "finalized" },
]
export const TEMPLATE_STATUSES: { label: string; value: TemplateStatus }[] = [
  { label: "Active", value: "active" },
  { label: "Diarsipkan", value: "archived" },
]

export function periodTypeLabel(t: PeriodType): string {
  return PERIOD_TYPES.find((x) => x.value === t)?.label ?? t
}
export function reviewStatusLabel(s: ReviewStatus): string {
  return REVIEW_STATUSES.find((x) => x.value === s)?.label ?? s
}
export function templateStatusLabel(s: TemplateStatus): string {
  return TEMPLATE_STATUSES.find((x) => x.value === s)?.label ?? s
}

/* ------------------------------------------------------------------ */
/* Rating scale (constants)                                            */
/* ------------------------------------------------------------------ */

export type RatingLabel =
  | "Outstanding"
  | "Exceeds Expectations"
  | "Meets Expectations"
  | "Needs Improvement"
  | "Poor"

export const RATING_THRESHOLDS: { label: RatingLabel; min: number }[] = [
  { label: "Outstanding", min: 4.5 },
  { label: "Exceeds Expectations", min: 3.8 },
  { label: "Meets Expectations", min: 3.0 },
  { label: "Needs Improvement", min: 2.0 },
  { label: "Poor", min: 0 },
]

/** Rating label for a 1–5 final score; null when unscored. */
export function ratingForScore(score: number | null | undefined): RatingLabel | null {
  if (score === null || score === undefined || !Number.isFinite(score) || score <= 0) return null
  for (const t of RATING_THRESHOLDS) if (score >= t.min) return t.label
  return "Poor"
}

/* ------------------------------------------------------------------ */
/* Scoring (pure)                                                      */
/* ------------------------------------------------------------------ */

const round2 = (v: number) => Math.round(v * 100) / 100

/**
 * Weighted final score: Σ(score × weight) / 100.
 * Returns null when there are no scores or any criterion is unscored (0),
 * so drafts in progress never show a misleading partial score.
 */
export function computeFinalScore(
  scores: Pick<ReviewScore, "score" | "weight">[],
): number | null {
  if (!scores.length) return null
  if (scores.some((s) => !Number.isFinite(s.score) || s.score < 1 || s.score > 5)) return null
  const totalWeight = scores.reduce((sum, s) => sum + (Number(s.weight) || 0), 0)
  if (totalWeight <= 0) return null
  return round2(scores.reduce((sum, s) => sum + s.score * (Number(s.weight) || 0), 0) / 100)
}

export function templateTotalWeight(template: Pick<KpiTemplate, "criteria">): number {
  return template.criteria.reduce((sum, c) => sum + (Number(c.weight) || 0), 0)
}

/** Error string or null. Weights must sum to exactly 100. */
export function validateTemplateCriteria(criteria: KpiCriterion[]): string | null {
  if (!criteria.length) return "Add at least one KPI criterion"
  const names = new Set<string>()
  for (const c of criteria) {
    const name = c.name?.trim()
    if (!name) return "Every criterion needs a name"
    const key = name.toLowerCase()
    if (names.has(key)) return `Criterion "${name}" is duplicated`
    names.add(key)
    if (!Number.isFinite(c.weight) || c.weight <= 0 || c.weight > 100) {
      return `Weight for "${name}" must be between 1 and 100`
    }
  }
  const total = criteria.reduce((sum, c) => sum + (Number(c.weight) || 0), 0)
  if (total !== 100) return `Criterion weights must sum to 100% — current sum is ${total}%`
  return null
}

export function validateTemplateInput(input: {
  name: string
  criteria: KpiCriterion[]
}): string | null {
  if (!input.name?.trim()) return "Enter a template name"
  return validateTemplateCriteria(input.criteria)
}

export function canEditReview(r: Pick<PerformanceReview, "status">): boolean {
  return r.status === "draft"
}
export function canDeleteReview(r: Pick<PerformanceReview, "status">): boolean {
  return r.status === "draft"
}
export function canDeleteTemplate(
  templateId: string,
  reviews: Pick<PerformanceReview, "templateId">[],
): boolean {
  return !reviews.some((r) => r.templateId === templateId)
}

/* ------------------------------------------------------------------ */
/* Period helpers (pure)                                               */
/* ------------------------------------------------------------------ */

export function currentPeriodValue(type: PeriodType, today = new Date()): string {
  const y = today.getFullYear()
  const m = today.getMonth() + 1
  if (type === "monthly") return `${y}-${String(m).padStart(2, "0")}`
  if (type === "quarterly") return `${y}-Q${Math.floor((m - 1) / 3) + 1}`
  return String(y)
}

/** Shift a period value by whole periods (months / quarters / years). */
export function shiftPeriodValue(type: PeriodType, period: string, by: number): string {
  if (type === "annual") {
    const y = Number(period.slice(0, 4)) || new Date().getFullYear()
    return String(y + by)
  }
  if (type === "quarterly") {
    const match = /^(\d{4})-Q([1-4])$/.exec(period)
    if (!match) return period
    const total = Number(match[1]) * 4 + (Number(match[2]) - 1) + by
    return `${Math.floor(total / 4)}-Q${(total % 4) + 1}`
  }
  const [y, m] = period.split("-").map(Number)
  const d = new Date(y || 2000, (m || 1) - 1 + by, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`
}

/** Inclusive date range covered by a period value. */
export function periodRangeFor(
  type: PeriodType,
  period: string,
): { from: string; to: string } {
  if (type === "annual") {
    const y = period.slice(0, 4) || String(new Date().getFullYear())
    return { from: `${y}-01-01`, to: `${y}-12-31` }
  }
  if (type === "quarterly") {
    const match = /^(\d{4})-Q([1-4])$/.exec(period)
    if (!match) return { from: `${period}-01-01`, to: `${period}-12-31` }
    const y = Number(match[1])
    const startMonth = (Number(match[2]) - 1) * 3 + 1
    const end = new Date(y, startMonth + 2, 0)
    const mm = (n: number) => String(n).padStart(2, "0")
    return {
      from: `${y}-${mm(startMonth)}-01`,
      to: `${end.getFullYear()}-${mm(end.getMonth() + 1)}-${mm(end.getDate())}`,
    }
  }
  const [y, m] = period.split("-").map(Number)
  const last = new Date(y || 2000, m || 1, 0).getDate()
  return { from: `${period}-01`, to: `${period}-${String(last).padStart(2, "0")}` }
}

export function periodLabelFor(type: PeriodType, period: string): string {
  if (type === "annual") return period
  if (type === "quarterly") return period.replace("-Q", " Q")
  const d = new Date(`${period}-01T12:00:00`)
  return Number.isNaN(d.getTime())
    ? period
    : d.toLocaleDateString(undefined, { month: "long", year: "numeric" })
}

export function isValidPeriod(type: PeriodType, period: string): boolean {
  if (type === "monthly") return /^\d{4}-(0[1-9]|1[0-2])$/.test(period)
  if (type === "quarterly") return /^\d{4}-Q[1-4]$/.test(period)
  return /^\d{4}$/.test(period)
}

/* ------------------------------------------------------------------ */
/* Supporting signals (read-only, defensive, pure)                     */
/* ------------------------------------------------------------------ */

export type SupportingSignals = {
  recordedDays: number
  /** Present+Late over counted records (excl. Holiday / Weekend-Off), %. */
  attendanceRate: number | null
  lateCount: number
  absentCount: number
  approvedHours: number
  approvedOvertimeHours: number
  approvedEntries: number
  hasData: boolean
}

/**
 * Attendance + approved-timesheet snapshot for one employee in a period.
 * Shown as hints in the review sheet only — never feeds the score.
 */
export function supportingSignalsFor(
  attendance: AttendanceRecord[],
  timesheets: TimesheetEntry[],
  employeeId: string,
  periodType: PeriodType,
  period: string,
): SupportingSignals {
  const empty: SupportingSignals = {
    recordedDays: 0, attendanceRate: null, lateCount: 0, absentCount: 0,
    approvedHours: 0, approvedOvertimeHours: 0, approvedEntries: 0, hasData: false,
  }
  try {
    if (!employeeId || !isValidPeriod(periodType, period)) return empty
    const { from, to } = periodRangeFor(periodType, period)
    const rows = (attendance ?? []).filter(
      (r) => r.employeeId === employeeId && r.date >= from && r.date <= to
        && r.status !== "holiday" && r.status !== "weekend_off",
    )
    const attended = rows.filter((r) => r.status === "present" || r.status === "late").length
    let approvedHours = 0
    let approvedOvertimeHours = 0
    let approvedEntries = 0
    for (const e of timesheets ?? []) {
      if (e.employeeId !== employeeId || e.status !== "approved") continue
      if (e.date < from || e.date > to) continue
      const h = entryHours(e)
      approvedHours += h.total
      approvedOvertimeHours += h.overtime
      approvedEntries += 1
    }
    approvedHours = round2(approvedHours)
    approvedOvertimeHours = round2(approvedOvertimeHours)
    return {
      recordedDays: rows.length,
      attendanceRate: rows.length ? Math.round((attended / rows.length) * 100) : null,
      lateCount: rows.filter((r) => r.status === "late").length,
      absentCount: rows.filter((r) => r.status === "absent").length,
      approvedHours,
      approvedOvertimeHours,
      approvedEntries,
      hasData: rows.length > 0 || approvedEntries > 0,
    }
  } catch {
    return empty
  }
}

/* ------------------------------------------------------------------ */
/* Score summary aggregation (pure)                                    */
/* ------------------------------------------------------------------ */

export type EmployeeScoreSummary = {
  id: string
  employeeId: string
  employeeName: string
  department: string
  reviewsCount: number
  averageScore: number | null
  latestScore: number | null
  latestRating: RatingLabel | null
  latestPeriod: string | null
  /** Latest minus previous finalized score; null with < 2 finalized reviews. */
  trendDelta: number | null
}

/** Per-employee roll-up over FINALIZED reviews only. */
export function summarizeEmployees(
  reviews: PerformanceReview[],
): EmployeeScoreSummary[] {
  const finalized = reviews.filter((r) => r.status === "finalized" && r.finalScore !== null)
  const byEmployee = new Map<string, PerformanceReview[]>()
  for (const r of finalized) {
    const list = byEmployee.get(r.employeeId) ?? []
    list.push(r)
    byEmployee.set(r.employeeId, list)
  }
  const rows: EmployeeScoreSummary[] = []
  for (const [employeeId, list] of byEmployee) {
    const sorted = [...list].sort(
      (a, b) => a.period.localeCompare(b.period) || a.createdAt.localeCompare(b.createdAt),
    )
    const latest = sorted[sorted.length - 1]!
    const previous = sorted.length > 1 ? sorted[sorted.length - 2]! : null
    const scores = sorted.map((r) => r.finalScore as number)
    rows.push({
      id: employeeId,
      employeeId,
      employeeName: latest.employeeName,
      department: latest.department,
      reviewsCount: sorted.length,
      averageScore: round2(scores.reduce((s, v) => s + v, 0) / scores.length),
      latestScore: latest.finalScore,
      latestRating: ratingForScore(latest.finalScore),
      latestPeriod: `${periodTypeLabel(latest.periodType)} ${periodLabelFor(latest.periodType, latest.period)}`,
      trendDelta:
        previous && latest.finalScore !== null && previous.finalScore !== null
          ? round2(latest.finalScore - previous.finalScore)
          : null,
    })
  }
  return rows.sort(
    (a, b) => (b.averageScore ?? 0) - (a.averageScore ?? 0) || a.employeeName.localeCompare(b.employeeName),
  )
}

/* ------------------------------------------------------------------ */
/* Default criteria + templates                                        */
/* ------------------------------------------------------------------ */

export function defaultCriteria(): KpiCriterion[] {
  return [
    { name: "Quality of Work", weight: 30, description: "Accuracy and standard of delivered work" },
    { name: "Productivity", weight: 25, description: "Output and deadlines met" },
    { name: "Attendance & Punctuality", weight: 20, description: "Presence and on-time record" },
    { name: "Teamwork", weight: 15, description: "Collaboration and support for peers" },
    { name: "Initiative", weight: 10, description: "Proactive improvements and ownership" },
  ]
}

export function salesCriteria(): KpiCriterion[] {
  return [
    { name: "Sales Target Achievement", weight: 40, description: "Revenue / quota attainment" },
    { name: "Customer Satisfaction", weight: 25, description: "Client feedback and retention" },
    { name: "Quality of Work", weight: 20, description: "Accuracy of orders and follow-up" },
    { name: "Teamwork", weight: 15, description: "Collaboration and support for peers" },
  ]
}

export function scoresFromCriteria(criteria: KpiCriterion[]): ReviewScore[] {
  return criteria.map((c) => ({ criterion: c.name, weight: c.weight, score: 0, comment: undefined }))
}

function nowIso(): string { return new Date().toISOString() }
function createId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

export function nextReviewNumber(reviews: Pick<PerformanceReview, "number">[]): string {
  const max = reviews.reduce((acc, r) => {
    const n = Number(/^REV-(\d+)$/.exec(r.number)?.[1] ?? 0)
    return Math.max(acc, n)
  }, 1000)
  return `REV-${max + 1}`
}

/* ------------------------------------------------------------------ */
/* Template CRUD                                                       */
/* ------------------------------------------------------------------ */

export type TemplateInput = {
  name: string
  description?: string
  criteria: KpiCriterion[]
  status: TemplateStatus
}

function cleanCriteria(criteria: KpiCriterion[]): KpiCriterion[] {
  return criteria.map((c) => ({
    name: c.name.trim(),
    weight: Math.round(Number(c.weight) || 0),
    description: c.description?.trim() || undefined,
  }))
}

export function createTemplate(
  store: PerformanceStore, input: TemplateInput,
): PerformanceStore | { error: string } {
  const error = validateTemplateInput(input)
  if (error) return { error }
  const duplicate = store.templates.some(
    (t) => t.name.trim().toLowerCase() === input.name.trim().toLowerCase(),
  )
  if (duplicate) return { error: `A template named "${input.name.trim()}" already exists` }
  const template: KpiTemplate = {
    id: createId("tpl"), name: input.name.trim(),
    description: input.description?.trim() || undefined,
    criteria: cleanCriteria(input.criteria), status: input.status,
    createdAt: nowIso(), updatedAt: nowIso(),
  }
  return { ...store, templates: [...store.templates, template] }
}

export function updateTemplate(
  store: PerformanceStore, id: string, input: TemplateInput,
): PerformanceStore | { error: string } {
  if (!store.templates.some((t) => t.id === id)) return { error: "KPI template not found" }
  const error = validateTemplateInput(input)
  if (error) return { error }
  const duplicate = store.templates.some(
    (t) => t.id !== id && t.name.trim().toLowerCase() === input.name.trim().toLowerCase(),
  )
  if (duplicate) return { error: `A template named "${input.name.trim()}" already exists` }
  return {
    ...store,
    templates: store.templates.map((t) => (t.id === id ? {
      ...t, name: input.name.trim(), description: input.description?.trim() || undefined,
      criteria: cleanCriteria(input.criteria), status: input.status, updatedAt: nowIso(),
    } : t)),
  }
}

export function deleteTemplate(
  store: PerformanceStore, id: string,
): PerformanceStore | { error: string } {
  if (!store.templates.some((t) => t.id === id)) return { error: "KPI template not found" }
  if (!canDeleteTemplate(id, store.reviews)) {
    return { error: "This template is used by reviews — archive it instead of deleting" }
  }
  return { ...store, templates: store.templates.filter((t) => t.id !== id) }
}

/* ------------------------------------------------------------------ */
/* Review CRUD + lifecycle                                             */
/* ------------------------------------------------------------------ */

export type ReviewInput = {
  employeeId: string
  employeeName: string
  department: string
  employeeTitle: string
  reviewerId: string
  reviewerName: string
  periodType: PeriodType
  period: string
  templateId: string
  templateName: string
  scores: ReviewScore[]
  strengths?: string
  improvements?: string
  goalsNext?: string
  overallComment?: string
}

export function validateReviewInput(input: ReviewInput): string | null {
  if (!input.employeeId) return "Select an employee"
  if (!input.reviewerId) return "Select a reviewer"
  if (input.reviewerId === input.employeeId) return "Reviewer cannot be the same person as the employee — pick another reviewer"
  if (!input.templateId) return "Select a KPI template"
  if (!isValidPeriod(input.periodType, input.period)) {
    return input.periodType === "quarterly"
      ? "Enter a quarter like 2026-Q3"
      : input.periodType === "annual" ? "Enter a year like 2026" : "Pick a review month"
  }
  if (!input.scores.length) return "Add at least one scored criterion"
  for (const s of input.scores) {
    if (!s.criterion?.trim()) return "Every score line needs a criterion name"
    if (!Number.isFinite(s.score) || s.score < 0 || s.score > 5 || Math.round(s.score) !== s.score) {
      return `Score for "${s.criterion}" must be a whole number between 1 and 5 (or unscored)`
    }
  }
  const weightError = validateTemplateCriteria(
    input.scores.map((s) => ({ name: s.criterion, weight: s.weight })),
  )
  if (weightError) return weightError
  return null
}

function toReviewFields(input: ReviewInput) {
  return {
    employeeId: input.employeeId,
    employeeName: input.employeeName.trim(),
    department: input.department.trim(),
    employeeTitle: input.employeeTitle.trim(),
    reviewerId: input.reviewerId,
    reviewerName: input.reviewerName.trim(),
    periodType: input.periodType,
    period: input.period.trim(),
    templateId: input.templateId,
    templateName: input.templateName.trim(),
    scores: input.scores.map((s) => ({
      criterion: s.criterion.trim(),
      weight: Math.round(Number(s.weight) || 0),
      score: Math.round(Number(s.score) || 0),
      comment: s.comment?.trim() || undefined,
    })),
    strengths: input.strengths?.trim() || undefined,
    improvements: input.improvements?.trim() || undefined,
    goalsNext: input.goalsNext?.trim() || undefined,
    overallComment: input.overallComment?.trim() || undefined,
  }
}

export function createReview(
  store: PerformanceStore, input: ReviewInput,
): PerformanceStore | { error: string } {
  const error = validateReviewInput(input)
  if (error) return { error }
  const fields = toReviewFields(input)
  const review: PerformanceReview = {
    id: createId("rev"), number: nextReviewNumber(store.reviews), ...fields,
    finalScore: computeFinalScore(fields.scores),
    status: "draft", createdAt: nowIso(), updatedAt: nowIso(),
  }
  return { ...store, reviews: [review, ...store.reviews] }
}

export function updateReview(
  store: PerformanceStore, id: string, input: ReviewInput,
): PerformanceStore | { error: string } {
  const existing = store.reviews.find((r) => r.id === id)
  if (!existing) return { error: "Performance review not found" }
  if (!canEditReview(existing)) return { error: "Finalized reviews are locked — reopen it first" }
  const error = validateReviewInput(input)
  if (error) return { error }
  const fields = toReviewFields(input)
  return {
    ...store,
    reviews: store.reviews.map((r) => (r.id === id ? {
      ...r, ...fields, finalScore: computeFinalScore(fields.scores), updatedAt: nowIso(),
    } : r)),
  }
}

export function deleteReview(
  store: PerformanceStore, id: string,
): PerformanceStore | { error: string } {
  const existing = store.reviews.find((r) => r.id === id)
  if (!existing) return { error: "Performance review not found" }
  if (!canDeleteReview(existing)) return { error: "Only draft reviews can be deleted — finalized reviews are the record" }
  return { ...store, reviews: store.reviews.filter((r) => r.id !== id) }
}

function transitionReview(
  store: PerformanceStore, id: string,
  from: ReviewStatus[], to: ReviewStatus, patch?: Partial<PerformanceReview>,
): PerformanceStore | { error: string } {
  const existing = store.reviews.find((r) => r.id === id)
  if (!existing) return { error: "Performance review not found" }
  if (!from.includes(existing.status)) {
    return { error: `Only ${from.map(reviewStatusLabel).join(" / ")} reviews can move to ${reviewStatusLabel(to)}` }
  }
  return {
    ...store,
    reviews: store.reviews.map((r) => (r.id === id ? { ...r, ...patch, status: to, updatedAt: nowIso() } : r)),
  }
}

/** Draft → Finalized. Requires every criterion scored 1–5; locks the final score. */
export function finalizeReview(
  store: PerformanceStore, id: string,
): PerformanceStore | { error: string } {
  const existing = store.reviews.find((r) => r.id === id)
  if (!existing) return { error: "Performance review not found" }
  if (existing.status !== "draft") return { error: "Only draft reviews can be finalized" }
  const finalScore = computeFinalScore(existing.scores)
  if (finalScore === null) {
    return { error: "Score every criterion (1–5) before finalizing — some lines are still unscored" }
  }
  return transitionReview(store, id, ["draft"], "finalized", { finalScore, finalizedAt: nowIso() })
}

/** Finalized → Draft (reopens scoring; clears the lock timestamp). */
export function reopenReview(
  store: PerformanceStore, id: string,
): PerformanceStore | { error: string } {
  return transitionReview(store, id, ["finalized"], "draft", { finalizedAt: undefined })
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
const empById = (id: string): SeedEmployee => SEED_EMPLOYEES.find((e) => e.id === id) ?? SEED_EMPLOYEES[0]!

export function createSeedPerformanceStore(): PerformanceStore  {
  if (isSeedBlank()) return { templates: [], reviews: [] }
  const ts = "2026-01-01T09:00:00.000Z"
  const templates: KpiTemplate[] = [
    {
      id: "tpl_default", name: "Standard KPI (Default)",
      description: "Default company-wide criteria set for quarterly reviews.",
      criteria: defaultCriteria(), status: "active", createdAt: ts, updatedAt: ts,
    },
    {
      id: "tpl_sales", name: "Sales KPI",
      description: "For sales roles — target attainment and customer satisfaction weigh most.",
      criteria: salesCriteria(), status: "active", createdAt: ts, updatedAt: ts,
    },
  ]
  const thisQuarter = currentPeriodValue("quarterly")
  const lastQuarter = shiftPeriodValue("quarterly", thisQuarter, -1)
  const quarterBefore = shiftPeriodValue("quarterly", thisQuarter, -2)

  const scored = (values: number[], comments: Record<number, string> = {}): ReviewScore[] =>
    defaultCriteria().map((c, i) => ({
      criterion: c.name, weight: c.weight, score: values[i] ?? 0,
      comment: comments[i],
    }))

  type Seed = Omit<PerformanceReview, "id" | "number" | "createdAt" | "updatedAt" | "finalScore">
  const mk = (seed: Seed): PerformanceReview => ({
    ...seed,
    id: "",
    number: "",
    finalScore: seed.status === "finalized" ? computeFinalScore(seed.scores) : computeFinalScore(seed.scores),
    createdAt: ts, updatedAt: ts,
  })
  const base = (
    employeeId: string, reviewerId: string, period: string,
    scores: ReviewScore[], status: ReviewStatus,
    extra: Partial<Seed> = {},
  ): Seed => {
    const emp = empById(employeeId)
    const reviewer = empById(reviewerId)
    return {
      employeeId, employeeName: emp.name, department: emp.department, employeeTitle: emp.title,
      reviewerId, reviewerName: reviewer.name,
      periodType: "quarterly", period,
      templateId: "tpl_default", templateName: "Standard KPI (Default)",
      scores, status,
      finalizedAt: status === "finalized" ? ts : undefined,
      ...extra,
    }
  }

  const reviews: PerformanceReview[] = [
    // Earlier finalized for Eddie — gives Score Summary a trend baseline.
    mk(base("emp_eddie", "emp_jamik", quarterBefore, scored([4, 4, 5, 4, 4]), "finalized", {
      strengths: "Steady delivery across two sites.",
      goalsNext: "Push quality scores to a consistent 5.",
    })),
    // Last quarter — finalized mix (Outstanding → Needs Improvement).
    mk(base("emp_eddie", "emp_jamik", lastQuarter, scored([5, 5, 4, 5, 5], { 0: "Zero rework on the gift-set launch." }), "finalized", {
      strengths: "Outstanding quality and team leadership.",
      improvements: "Delegate more routine approvals.",
      goalsNext: "Mentor two shift leads next quarter.",
      overallComment: "Top performer this cycle.",
    })),
    // Hand-check example: 4,5,3,4,5 × 30/25/20/15/10 = 415/100 = 4.15 → Exceeds Expectations.
    mk(base("emp_jamik", "emp_eddie", lastQuarter, scored([4, 5, 3, 4, 5]), "finalized", {
      strengths: "Shipped the release hardening ahead of schedule.",
      improvements: "Punctuality slipped on three mornings.",
      goalsNext: "Keep the on-call rota sustainable.",
    })),
    mk(base("emp_priya", "emp_eddie", lastQuarter, scored([4, 4, 4, 4, 3]), "finalized", {
      strengths: "Cycle counts were audit-clean.",
      goalsNext: "Propose one warehouse layout improvement.",
    })),
    mk(base("emp_hana", "emp_eddie", lastQuarter, scored([4, 4, 3, 5, 4]), "finalized", {
      strengths: "Screening pipeline praised by hiring managers.",
      goalsNext: "Publish the updated policy pack.",
    })),
    mk(base("emp_demo", "emp_eddie", lastQuarter, scored([3, 3, 4, 3, 3]), "finalized", {
      strengths: "Clients like the onboarding visits.",
      improvements: "Forecast updates arrive late.",
      goalsNext: "Weekly pipeline hygiene check.",
    })),
    mk(base("emp_carlos", "emp_eddie", lastQuarter, scored([3, 2, 3, 3, 2]), "finalized", {
      strengths: "Careful reconciliations when focused.",
      improvements: "Output dropped during the AP backlog — needs a recovery plan.",
      goalsNext: "Clear aged payables weekly; check in with reviewer mid-quarter.",
      overallComment: "Needs Improvement — support plan agreed.",
    })),
    // Current quarter — draft in progress (partially scored).
    mk(base("emp_alex", "emp_eddie", thisQuarter, scored([3, 0, 0, 3, 0]), "draft", {
      strengths: "Friendly with store-opening customers.",
      overallComment: "Draft — finish scoring after the quarter closes.",
    })),
  ].map((r, i) => ({
    ...r,
    id: `rev_seed_${String(i + 1).padStart(2, "0")}`,
    number: `REV-${1001 + i}`,
  }))
  // Newest first like runtime creation.
  return { templates, reviews: [...reviews].reverse() }
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

function isPeriodType(v: unknown): v is PeriodType {
  return v === "monthly" || v === "quarterly" || v === "annual"
}
function isReviewStatus(v: unknown): v is ReviewStatus {
  return v === "draft" || v === "finalized"
}
function isTemplateStatus(v: unknown): v is TemplateStatus {
  return v === "active" || v === "archived"
}

function normalizeCriterion(raw: Partial<KpiCriterion>): KpiCriterion | null {
  if (!raw?.name) return null
  const weight = Math.round(Number(raw.weight) || 0)
  if (weight <= 0) return null
  return { name: String(raw.name), weight, description: raw.description ? String(raw.description) : undefined }
}
function normalizeTemplate(raw: Partial<KpiTemplate> & { id: string }): KpiTemplate | null {
  if (!raw.id || !raw.name) return null
  const criteria = Array.isArray(raw.criteria)
    ? raw.criteria.map((c) => normalizeCriterion(c as Partial<KpiCriterion>)).filter((c): c is KpiCriterion => Boolean(c))
    : []
  if (!criteria.length) return null
  return {
    id: raw.id, name: String(raw.name),
    description: raw.description ? String(raw.description) : undefined,
    criteria,
    status: isTemplateStatus(raw.status) ? raw.status : "active",
    createdAt: String(raw.createdAt || nowIso()), updatedAt: String(raw.updatedAt || nowIso()),
  }
}
function normalizeReview(raw: Partial<PerformanceReview> & { id: string }): PerformanceReview | null {
  if (!raw.id || !raw.employeeId || !raw.period) return null
  const periodType = isPeriodType(raw.periodType) ? raw.periodType : "quarterly"
  const scores: ReviewScore[] = Array.isArray(raw.scores)
    ? raw.scores
        .filter((s) => s && typeof s.criterion === "string")
        .map((s) => ({
          criterion: String(s.criterion),
          weight: Math.round(Number(s.weight) || 0),
          score: Math.min(5, Math.max(0, Math.round(Number(s.score) || 0))),
          comment: s.comment ? String(s.comment) : undefined,
        }))
    : []
  const status = isReviewStatus(raw.status) ? raw.status : "draft"
  const computed = computeFinalScore(scores)
  return {
    id: raw.id,
    number: String(raw.number || "REV-1001"),
    employeeId: String(raw.employeeId),
    employeeName: String(raw.employeeName || "Unknown employee"),
    department: String(raw.department || ""),
    employeeTitle: String(raw.employeeTitle || ""),
    reviewerId: String(raw.reviewerId || ""),
    reviewerName: String(raw.reviewerName || ""),
    periodType,
    period: String(raw.period),
    templateId: String(raw.templateId || ""),
    templateName: String(raw.templateName || ""),
    scores,
    // Finalized scores stay locked to what was computed from the lines.
    finalScore: status === "finalized" ? (computed ?? (Number(raw.finalScore) || null)) : computed,
    strengths: raw.strengths ? String(raw.strengths) : undefined,
    improvements: raw.improvements ? String(raw.improvements) : undefined,
    goalsNext: raw.goalsNext ? String(raw.goalsNext) : undefined,
    overallComment: raw.overallComment ? String(raw.overallComment) : undefined,
    status,
    createdAt: String(raw.createdAt || nowIso()),
    updatedAt: String(raw.updatedAt || nowIso()),
    finalizedAt: raw.finalizedAt ? String(raw.finalizedAt) : undefined,
  }
}

/** Phase 5: retensi review kinerja lokal. */
export const PERFORMANCE_REVIEW_RETENTION = 500

export function persistPerformanceStore(store: PerformanceStore): boolean {
  try {
    const reviews =
      store.reviews.length > PERFORMANCE_REVIEW_RETENTION
        ? [...store.reviews]
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, PERFORMANCE_REVIEW_RETENTION)
        : store.reviews
    const trimmed = { ...store, reviews }
    localStorage.setItem(PERFORMANCE_STORAGE_KEY, JSON.stringify(trimmed))
    syncStorageKeyToNest(PERFORMANCE_STORAGE_KEY, trimmed)
  } catch { return false }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PERFORMANCE_UPDATED_EVENT))
  return true
}

export function loadPerformanceStore(): PerformanceStore {
  try {
    const raw = localStorage.getItem(PERFORMANCE_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { templates: [], reviews: [] }
      const seed = createSeedPerformanceStore(); persistPerformanceStore(seed); return seed
    }
    const parsed = JSON.parse(raw) as Partial<PerformanceStore>
    const templates = Array.isArray(parsed.templates)
      ? parsed.templates.map((t) => normalizeTemplate(t as Partial<KpiTemplate> & { id: string })).filter((t): t is KpiTemplate => Boolean(t))
      : []
    const reviews = Array.isArray(parsed.reviews)
      ? parsed.reviews.map((r) => normalizeReview(r as Partial<PerformanceReview> & { id: string })).filter((r): r is PerformanceReview => Boolean(r))
      : []
    if (templates.length === 0 && reviews.length === 0) {
      if (isSeedBlank()) return { templates: [], reviews: [] }
      const seed = createSeedPerformanceStore(); persistPerformanceStore(seed); return seed
    }
    return { templates, reviews }
  } catch {
    if (isSeedBlank()) return { templates: [], reviews: [] }
    const seed = createSeedPerformanceStore(); persistPerformanceStore(seed); return seed
  }
}
