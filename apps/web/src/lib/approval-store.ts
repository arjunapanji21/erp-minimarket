import { formatMoney } from "@/lib/currency-settings"
import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"


/**
 * Approval Workflows — lokal + dual-write Nest.
 * Single atomic key { workflows, requests }.
 * seedProfile blank: tanpa seed demo; id `awf_seed_*` / `areq_seed_*` dibuang saat load.
 */
export const APPROVALS_STORAGE_KEY = "starter.settings.approvals"
export const APPROVALS_UPDATED_EVENT = "approvals-updated"

export const APPROVAL_DOC_TYPES = [
  "purchase-requisition",
  "purchase-order",
  "expense",
  "leave",
  "timesheet",
  "payroll",
  "sales-quotation",
] as const
export type ApprovalDocType = (typeof APPROVAL_DOC_TYPES)[number]

/** Tipe dokumen relevan kit minimarket (tanpa HR/projects). */
export const RETAIL_APPROVAL_DOC_TYPES: readonly ApprovalDocType[] = [
  "purchase-requisition",
  "purchase-order",
  "expense",
  "sales-quotation",
] as const

export const APPROVAL_DOC_TYPE_LABELS: Record<ApprovalDocType, string> = {
  "purchase-requisition": "Purchase Requisition",
  "purchase-order": "Purchase Order",
  expense: "Expense",
  leave: "Leave Request",
  timesheet: "Timesheet",
  payroll: "Payroll",
  "sales-quotation": "Sales Quotation",
}
export function docTypeLabel(t: string): string {
  return (APPROVAL_DOC_TYPE_LABELS as Record<string, string>)[t] ?? t
}

export type ApproverType = "user" | "role"
export type ApprovalStep = {
  id: string
  name: string
  approverType: ApproverType
  /** user id (starter.team) or role id (starter.roles) */
  approverId: string
  /** Snapshot label so history survives user/role renames/deletes. */
  approverLabel: string
}

export type WorkflowCondition = { type: "always" } | { type: "min-amount"; threshold: number }
export type WorkflowStatus = "active" | "inactive"
export type ApprovalWorkflow = {
  id: string
  name: string
  documentType: ApprovalDocType
  condition: WorkflowCondition
  steps: ApprovalStep[]
  status: WorkflowStatus
  updatedAt: string
}

export type RequestStatus = "pending" | "approved" | "rejected" | "no-workflow"
export type ApprovalHistoryEvent = {
  id: string
  at: string
  actor: string
  action: "created" | "approved" | "rejected" | "step-approved"
  stepIndex?: number
  stepName?: string
  note?: string
}
export type ApprovalRequest = {
  id: string
  title: string
  documentType: ApprovalDocType
  amount?: number
  requester: string
  workflowId?: string
  workflowName?: string
  /** SNAPSHOT of workflow steps at creation — later workflow edits never affect in-flight requests. */
  steps: ApprovalStep[]
  currentStepIndex: number
  status: RequestStatus
  createdAt: string
  updatedAt: string
  history: ApprovalHistoryEvent[]
}

export type ApprovalStore = { workflows: ApprovalWorkflow[]; requests: ApprovalRequest[] }

function nowIso() { return new Date().toISOString() }
function createId(p: string) { return `${p}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}` }
export function conditionLabel(w: Pick<ApprovalWorkflow, "condition">): string {
  return w.condition.type === "always" ? "Always" : `Amount ≥ ${formatMoney(w.condition.threshold)}`
}
export function approverLabel(s: Pick<ApprovalStep, "approverType" | "approverLabel">): string {
  return `${s.approverLabel} (${s.approverType === "role" ? "Role" : "User"})`
}
export function currentStep(r: ApprovalRequest): ApprovalStep | null {
  if (r.status !== "pending") return null
  return r.steps[r.currentStepIndex] ?? null
}
export function currentApproverLabel(r: ApprovalRequest): string {
  if (r.status === "no-workflow") return "No workflow"
  const s = currentStep(r)
  if (s) return approverLabel(s)
  return r.status === "approved" ? "— (approved)" : r.status === "rejected" ? "— (rejected)" : "—"
}
export function stepProgressLabel(r: ApprovalRequest): string {
  if (r.status === "no-workflow" || r.steps.length === 0) return "—"
  if (r.status === "approved") return `${r.steps.length} of ${r.steps.length} ✓`
  if (r.status === "rejected") return `Stopped at ${Math.min(r.currentStepIndex + 1, r.steps.length)} of ${r.steps.length}`
  return `Step ${r.currentStepIndex + 1} of ${r.steps.length}`
}

/* ------------------------------- seeds ------------------------------- */
const step = (id: string, name: string, approverType: ApproverType, approverId: string, approverLabel: string): ApprovalStep => ({ id, name, approverType, approverId, approverLabel })
const ev = (id: string, at: string, actor: string, action: ApprovalHistoryEvent["action"], stepIndex?: number, stepName?: string, note?: string): ApprovalHistoryEvent => ({ id, at, actor, action, stepIndex, stepName, note })

export function createSeedApprovalStore(): ApprovalStore  {
  if (isSeedBlank()) return { workflows: [], requests: [] }
  const workflows: ApprovalWorkflow[] = [
    { id: "awf_seed_po", name: "Purchase Approval", documentType: "purchase-order", condition: { type: "min-amount", threshold: 1000 }, status: "active", updatedAt: "2026-10-10T09:00:00.000Z", steps: [step("stp_po_1", "Manager Review", "role", "manager", "Manager"), step("stp_po_2", "Admin Approval", "role", "admin", "Admin")] },
    { id: "awf_seed_pr", name: "Requisition Approval", documentType: "purchase-requisition", condition: { type: "always" }, status: "active", updatedAt: "2026-10-10T09:00:00.000Z", steps: [step("stp_pr_1", "Manager Review", "role", "manager", "Manager")] },
    { id: "awf_seed_exp", name: "Expense Approval", documentType: "expense", condition: { type: "always" }, status: "active", updatedAt: "2026-10-11T09:00:00.000Z", steps: [step("stp_exp_1", "Manager Review", "role", "manager", "Manager")] },
    { id: "awf_seed_leave", name: "Leave Approval", documentType: "leave", condition: { type: "always" }, status: "active", updatedAt: "2026-10-11T09:00:00.000Z", steps: [step("stp_leave_1", "Manager Review", "user", "3", "Demo User")] },
    { id: "awf_seed_payroll", name: "Payroll Approval", documentType: "payroll", condition: { type: "min-amount", threshold: 5000 }, status: "inactive", updatedAt: "2026-10-09T09:00:00.000Z", steps: [step("stp_pay_1", "Admin Review", "role", "admin", "Admin"), step("stp_pay_2", "Superadmin Sign-off", "role", "superadmin", "Superadmin")] },
  ]
  const poSteps = workflows[0]!.steps.map((s) => ({ ...s }))
  const expSteps = workflows[2]!.steps.map((s) => ({ ...s }))
  const leaveSteps = workflows[3]!.steps.map((s) => ({ ...s }))
  const requests: ApprovalRequest[] = [
    { id: "areq_seed_01", title: "PO-2026-041 · Harbor Supplies restock", documentType: "purchase-order", amount: 4800, requester: "Jamik Tashpulatov", workflowId: "awf_seed_po", workflowName: "Purchase Approval", steps: poSteps, currentStepIndex: 1, status: "pending", createdAt: "2026-10-18T08:30:00.000Z", updatedAt: "2026-10-19T10:15:00.000Z", history: [ev("aev_01a", "2026-10-18T08:30:00.000Z", "Jamik Tashpulatov", "created"), ev("aev_01b", "2026-10-19T10:15:00.000Z", "Manager", "step-approved", 0, "Manager Review", "Stock levels verified.")] },
    { id: "areq_seed_02", title: "Printer paper & toner", documentType: "expense", amount: 120, requester: "Alicia Chen", workflowId: "awf_seed_exp", workflowName: "Expense Approval", steps: expSteps, currentStepIndex: 0, status: "pending", createdAt: "2026-10-19T13:00:00.000Z", updatedAt: "2026-10-19T13:00:00.000Z", history: [ev("aev_02a", "2026-10-19T13:00:00.000Z", "Alicia Chen", "created")] },
    { id: "areq_seed_03", title: "Annual leave · Oct 27–31", documentType: "leave", requester: "Alex Rivera", workflowId: "awf_seed_leave", workflowName: "Leave Approval", steps: leaveSteps, currentStepIndex: 0, status: "pending", createdAt: "2026-10-20T07:45:00.000Z", updatedAt: "2026-10-20T07:45:00.000Z", history: [ev("aev_03a", "2026-10-20T07:45:00.000Z", "Alex Rivera", "created")] },
    { id: "areq_seed_04", title: "Social media ads · Oct-A", documentType: "expense", amount: 950, requester: "Alicia Chen", workflowId: "awf_seed_exp", workflowName: "Expense Approval", steps: expSteps.map((s) => ({ ...s })), currentStepIndex: 0, status: "approved", createdAt: "2026-10-08T09:00:00.000Z", updatedAt: "2026-10-09T11:20:00.000Z", history: [ev("aev_04a", "2026-10-08T09:00:00.000Z", "Alicia Chen", "created"), ev("aev_04b", "2026-10-09T11:20:00.000Z", "Manager", "approved", 0, "Manager Review", "Campaign receipt Oct-A checked.")] },
    { id: "areq_seed_05", title: "Office snacks restock", documentType: "expense", amount: 95, requester: "Alicia Chen", workflowId: "awf_seed_exp", workflowName: "Expense Approval", steps: expSteps.map((s) => ({ ...s })), currentStepIndex: 0, status: "rejected", createdAt: "2026-10-15T14:00:00.000Z", updatedAt: "2026-10-16T09:05:00.000Z", history: [ev("aev_05a", "2026-10-15T14:00:00.000Z", "Alicia Chen", "created"), ev("aev_05b", "2026-10-16T09:05:00.000Z", "Manager", "rejected", 0, "Manager Review", "No receipt provided")] },
  ]
  return { workflows, requests }
}

/* ---------------------------- persistence ---------------------------- */
function isDocType(v: unknown): v is ApprovalDocType { return typeof v === "string" && (APPROVAL_DOC_TYPES as readonly string[]).includes(v) }
function normStep(raw: Partial<ApprovalStep>): ApprovalStep | null {
  if (!raw.approverId || !raw.approverLabel) return null
  return { id: String(raw.id || createId("stp")), name: String(raw.name || "Review").trim() || "Review", approverType: raw.approverType === "user" ? "user" : "role", approverId: String(raw.approverId), approverLabel: String(raw.approverLabel) }
}
function normWorkflow(raw: Partial<ApprovalWorkflow> & { id: string }): ApprovalWorkflow | null {
  if (!raw.id || !isDocType(raw.documentType) || !String(raw.name ?? "").trim()) return null
  const steps = Array.isArray(raw.steps) ? raw.steps.map((s) => normStep(s as Partial<ApprovalStep>)).filter((s): s is ApprovalStep => Boolean(s)) : []
  if (steps.length === 0) return null
  return { id: raw.id, name: String(raw.name).trim(), documentType: raw.documentType, condition: raw.condition?.type === "min-amount" ? { type: "min-amount", threshold: Math.max(0, Number((raw.condition as { threshold?: unknown }).threshold) || 0) } : { type: "always" }, steps, status: raw.status === "active" ? "active" : "inactive", updatedAt: String(raw.updatedAt || nowIso()) }
}
function normRequest(raw: Partial<ApprovalRequest> & { id: string }): ApprovalRequest | null {
  if (!raw.id || !isDocType(raw.documentType) || !String(raw.title ?? "").trim()) return null
  const steps = Array.isArray(raw.steps) ? raw.steps.map((s) => normStep(s as Partial<ApprovalStep>)).filter((s): s is ApprovalStep => Boolean(s)) : []
  const status: RequestStatus = raw.status === "approved" || raw.status === "rejected" || raw.status === "no-workflow" ? raw.status : "pending"
  return { id: raw.id, title: String(raw.title).trim(), documentType: raw.documentType, amount: raw.amount != null && Number.isFinite(Number(raw.amount)) ? Number(raw.amount) : undefined, requester: String(raw.requester || "Unknown"), workflowId: raw.workflowId ? String(raw.workflowId) : undefined, workflowName: raw.workflowName ? String(raw.workflowName) : undefined, steps, currentStepIndex: Math.max(0, Math.min(Number(raw.currentStepIndex) || 0, Math.max(0, steps.length - 1))), status, createdAt: String(raw.createdAt || nowIso()), updatedAt: String(raw.updatedAt || nowIso()), history: Array.isArray(raw.history) ? (raw.history as ApprovalHistoryEvent[]) : [] }
}
export function persistApprovalStore(store: ApprovalStore): boolean {
  try {
    localStorage.setItem(APPROVALS_STORAGE_KEY, JSON.stringify(store))
    syncStorageKeyToNest(APPROVALS_STORAGE_KEY, store)
  } catch {
    return false
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(APPROVALS_UPDATED_EVENT))
  return true
}
function isDemoSeedId(id: string): boolean {
  return id.startsWith("awf_seed_") || id.startsWith("areq_seed_")
}

export function loadApprovalStore(): ApprovalStore {
  try {
    const raw = localStorage.getItem(APPROVALS_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { workflows: [], requests: [] }
      const seed = createSeedApprovalStore()
      persistApprovalStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<ApprovalStore>
    let workflows = Array.isArray(parsed.workflows)
      ? parsed.workflows
          .map((r) => normWorkflow(r as Partial<ApprovalWorkflow> & { id: string }))
          .filter((w): w is ApprovalWorkflow => Boolean(w))
      : []
    let requests = Array.isArray(parsed.requests)
      ? parsed.requests
          .map((r) => normRequest(r as Partial<ApprovalRequest> & { id: string }))
          .filter((r): r is ApprovalRequest => Boolean(r))
      : []

    if (isSeedBlank()) {
      const beforeW = workflows.length
      const beforeR = requests.length
      workflows = workflows.filter((w) => !isDemoSeedId(w.id))
      requests = requests.filter((r) => !isDemoSeedId(r.id))
      if (workflows.length !== beforeW || requests.length !== beforeR) {
        const cleaned = { workflows, requests }
        persistApprovalStore(cleaned)
        return cleaned
      }
      return { workflows, requests }
    }

    if (workflows.length === 0 && requests.length === 0) {
      const seed = createSeedApprovalStore()
      persistApprovalStore(seed)
      return seed
    }
    return { workflows, requests }
  } catch {
    if (isSeedBlank()) return { workflows: [], requests: [] }
    const seed = createSeedApprovalStore()
    persistApprovalStore(seed)
    return seed
  }
}

/* ------------------------------ workflows ------------------------------ */
export function matchesCondition(w: ApprovalWorkflow, amount?: number): boolean {
  if (w.condition.type === "always") return true
  return amount != null && amount >= w.condition.threshold
}
/** Active workflow that would actually trigger for this doc type + amount. Enforces one-active-per-type invariant. */
export function activeWorkflowFor(store: ApprovalStore, documentType: ApprovalDocType, amount?: number): ApprovalWorkflow | null {
  return store.workflows.find((w) => w.documentType === documentType && w.status === "active" && matchesCondition(w, amount)) ?? null
}
export function anyActiveWorkflowFor(store: ApprovalStore, documentType: ApprovalDocType, excludeId?: string): ApprovalWorkflow | null {
  return store.workflows.find((w) => w.documentType === documentType && w.status === "active" && w.id !== excludeId) ?? null
}
/** Activating one workflow auto-deactivates any other Active workflow for the same document type. */
export function enforceOneActivePerDocType(workflows: ApprovalWorkflow[], keepId: string, documentType: ApprovalDocType): ApprovalWorkflow[] {
  return workflows.map((w) => (w.documentType === documentType && w.status === "active" && w.id !== keepId ? { ...w, status: "inactive" as const, updatedAt: nowIso() } : w))
}
export type WorkflowInput = { name: string; documentType: ApprovalDocType; condition: WorkflowCondition; steps: Omit<ApprovalStep, "id">[]; status: WorkflowStatus }
export function validateWorkflowInput(input: WorkflowInput): string | null {
  if (!input.name.trim()) return "Workflow name is required"
  if (!isDocType(input.documentType)) return "Select a document type"
  if (input.steps.length === 0) return "Add at least one approval step"
  if (input.steps.some((s) => !s.approverId)) return "Choose an approver for every step"
  if (input.steps.some((s) => !s.name.trim())) return "Name every step"
  if (input.condition.type === "min-amount" && (!Number.isFinite(input.condition.threshold) || input.condition.threshold < 0)) return "Threshold must be 0 or more"
  return null
}
export function createWorkflow(store: ApprovalStore, input: WorkflowInput): ApprovalStore | { error: string } {
  const error = validateWorkflowInput(input); if (error) return { error }
  const wf: ApprovalWorkflow = { id: createId("awf"), name: input.name.trim(), documentType: input.documentType, condition: input.condition.type === "min-amount" ? { type: "min-amount", threshold: Math.max(0, input.condition.threshold) } : { type: "always" }, steps: input.steps.map((s) => ({ ...s, id: createId("stp"), name: s.name.trim() })), status: input.status, updatedAt: nowIso() }
  let workflows = [wf, ...store.workflows]
  if (wf.status === "active") workflows = enforceOneActivePerDocType(workflows, wf.id, wf.documentType)
  return { ...store, workflows }
}
export function updateWorkflow(store: ApprovalStore, id: string, input: WorkflowInput): ApprovalStore | { error: string } {
  if (!store.workflows.some((w) => w.id === id)) return { error: "Alur persetujuan tidak ditemukan" }
  const error = validateWorkflowInput(input); if (error) return { error }
  let workflows = store.workflows.map((w) => w.id === id ? { ...w, name: input.name.trim(), documentType: input.documentType, condition: input.condition.type === "min-amount" ? { type: "min-amount" as const, threshold: Math.max(0, input.condition.threshold) } : { type: "always" as const }, steps: input.steps.map((s, i) => ({ ...s, id: w.steps[i]?.id ?? createId("stp"), name: s.name.trim() })), status: input.status, updatedAt: nowIso() } : w)
  if (input.status === "active") workflows = enforceOneActivePerDocType(workflows, id, input.documentType)
  return { ...store, workflows }
}
export function setWorkflowStatus(store: ApprovalStore, id: string, status: WorkflowStatus): ApprovalStore | { error: string } {
  const wf = store.workflows.find((w) => w.id === id); if (!wf) return { error: "Alur persetujuan tidak ditemukan" }
  let workflows = store.workflows.map((w) => (w.id === id ? { ...w, status, updatedAt: nowIso() } : w))
  if (status === "active") workflows = enforceOneActivePerDocType(workflows, id, wf.documentType)
  return { ...store, workflows }
}
export function deleteWorkflow(store: ApprovalStore, id: string): ApprovalStore | { error: string } {
  if (!store.workflows.some((w) => w.id === id)) return { error: "Alur persetujuan tidak ditemukan" }
  return { ...store, workflows: store.workflows.filter((w) => w.id !== id) }
}

/* ------------------------------ requests ------------------------------- */
export type RequestInput = { title: string; documentType: ApprovalDocType; amount?: number; requester: string }
export function createRequest(store: ApprovalStore, input: RequestInput): ApprovalStore | { error: string } {
  if (!input.title.trim()) return { error: "Judul permintaan wajib diisi" }
  if (!input.requester.trim()) return { error: "Pilih pemohon" }
  if (input.amount != null && (!Number.isFinite(input.amount) || input.amount < 0)) return { error: "Nominal harus 0 atau lebih" }
  const wf = activeWorkflowFor(store, input.documentType, input.amount)
  const at = nowIso()
  const req: ApprovalRequest = { id: createId("areq"), title: input.title.trim(), documentType: input.documentType, amount: input.amount, requester: input.requester.trim(), workflowId: wf?.id, workflowName: wf?.name, steps: wf ? wf.steps.map((s) => ({ ...s })) : [], currentStepIndex: 0, status: wf ? "pending" : "no-workflow", createdAt: at, updatedAt: at, history: [{ id: createId("aev"), at, actor: input.requester.trim(), action: "created", note: wf ? `Diteruskan lewat “${wf.name}”` : "Tidak ada alur aktif yang cocok — tidak diteruskan" }] }
  return { ...store, requests: [req, ...store.requests] }
}
/** Approve current step: advances, or finalizes when the last step approves. Reject stops the chain. */
export function approveRequest(store: ApprovalStore, id: string, actor?: string): ApprovalStore | { error: string } {
  const req = store.requests.find((r) => r.id === id); if (!req) return { error: "Permintaan tidak ditemukan" }
  if (req.status !== "pending") return { error: "Hanya permintaan yang menunggu yang bisa disetujui" }
  const step = req.steps[req.currentStepIndex]; const at = nowIso(); const isLast = req.currentStepIndex >= req.steps.length - 1
  const event: ApprovalHistoryEvent = { id: createId("aev"), at, actor: actor || (step ? step.approverLabel : "Approver"), action: isLast ? "approved" : "step-approved", stepIndex: req.currentStepIndex, stepName: step?.name }
  return { ...store, requests: store.requests.map((r) => r.id === id ? { ...r, status: isLast ? "approved" as const : "pending" as const, currentStepIndex: isLast ? r.currentStepIndex : r.currentStepIndex + 1, updatedAt: at, history: [...r.history, event] } : r) }
}
export function rejectRequest(store: ApprovalStore, id: string, reason: string, actor?: string): ApprovalStore | { error: string } {
  const req = store.requests.find((r) => r.id === id); if (!req) return { error: "Permintaan tidak ditemukan" }
  if (req.status !== "pending") return { error: "Hanya permintaan yang menunggu yang bisa ditolak" }
  if (!reason.trim()) return { error: "Isi alasan penolakan singkat" }
  const step = req.steps[req.currentStepIndex]; const at = nowIso()
  const event: ApprovalHistoryEvent = { id: createId("aev"), at, actor: actor || (step ? step.approverLabel : "Approver"), action: "rejected", stepIndex: req.currentStepIndex, stepName: step?.name, note: reason.trim() }
  return { ...store, requests: store.requests.map((r) => (r.id === id ? { ...r, status: "rejected" as const, updatedAt: at, history: [...r.history, event] } : r)) }
}
export function approvalCounts(store: ApprovalStore) {
  const pending = store.requests.filter((r) => r.status === "pending").length
  const noWorkflow = store.requests.filter((r) => r.status === "no-workflow").length
  const completed = store.requests.filter((r) => r.status === "approved" || r.status === "rejected")
  return { activeWorkflows: store.workflows.filter((w) => w.status === "active").length, pending, noWorkflow, pendingActionable: pending + noWorkflow, approved: completed.filter((r) => r.status === "approved").length, rejected: completed.filter((r) => r.status === "rejected").length, avgSteps: store.workflows.length ? store.workflows.reduce((s, w) => s + w.steps.length, 0) / store.workflows.length : 0 }
}
/** Requests needing attention in Approval: routed/pending plus unrouted (no-workflow). */
export function pendingActionableCount(store: ApprovalStore): number {
  return approvalCounts(store).pendingActionable
}
export function formatApprovalDate(iso: string): string {
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
}
