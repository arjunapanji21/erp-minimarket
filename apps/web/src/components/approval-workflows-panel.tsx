"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import { ArrowDownIcon, ArrowUpIcon, CheckIcon, ClipboardCheckIcon, EyeIcon, PencilIcon, PlayIcon, PlusIcon, PowerIcon, SparklesIcon, Trash2Icon, XIcon } from "lucide-react"
import { Link } from "react-router-dom"
import { toast } from "sonner"
import { CreateSheet, CreateSheetSubmit } from "@/components/create-sheet"
import { computeFacetCounts, DataTableFacetedFilter } from "@/components/data-table-faceted-filter"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Checkbox } from "@starter/ui/checkbox"
import { Input } from "@starter/ui/input"
import {
  AmountInput,
  formatNominalDisplay,
  parseNominalInput,
} from "@/components/amount-input"
import { Label } from "@starter/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@starter/ui/select"
import { Separator } from "@starter/ui/separator"
import { Switch } from "@starter/ui/switch"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@starter/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { Textarea } from "@starter/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@starter/ui/tooltip"
import { recordAudit } from "@/lib/audit-store"
import { formatMoney } from "@/lib/currency-settings"
import { useTx } from "@/lib/i18n"
import { loadRoles } from "@/lib/roles-store"
import { loadEmployees } from "@/lib/employees-store"
import { cn } from "@/lib/utils"
import {
  APPROVALS_UPDATED_EVENT,
  RETAIL_APPROVAL_DOC_TYPES,
  activeWorkflowFor,
  anyActiveWorkflowFor,
  approvalCounts,
  approveRequest,
  approverLabel,
  conditionLabel,
  createRequest,
  createWorkflow,
  currentApproverLabel,
  currentStep,
  deleteWorkflow,
  docTypeLabel,
  formatApprovalDate,
  loadApprovalStore,
  persistApprovalStore,
  rejectRequest,
  setWorkflowStatus,
  stepProgressLabel,
  updateWorkflow,
  type ApprovalDocType,
  type ApprovalRequest,
  type ApprovalStore,
  type ApprovalWorkflow,
  type ApproverType,
} from "@/lib/approval-store"
import { pushNotification } from "@/lib/notifications-inbox"

type Tx = (en: string, id: string) => string

function docTypeLabelTx(t: string, tx: Tx): string {
  const map: Record<ApprovalDocType, [string, string]> = {
    "purchase-requisition": ["Purchase Requisition", "Permintaan Pembelian"],
    "purchase-order": ["Purchase Order", "Pesanan Pembelian"],
    expense: ["Expense", "Biaya"],
    leave: ["Leave Request", "Permohonan Cuti"],
    timesheet: ["Timesheet", "Lembar waktu"],
    payroll: ["Payroll", "Penggajian"],
    "sales-quotation": ["Sales Quotation", "Penawaran Penjualan"],
  }
  const pair = map[t as ApprovalDocType]
  return pair ? tx(pair[0], pair[1]) : docTypeLabel(t)
}

function statusLabelTx(status: string, tx: Tx): string {
  if (status === "active") return tx("Active", "Aktif")
  if (status === "inactive") return tx("Inactive", "Nonaktif")
  if (status === "pending") return tx("Pending", "Menunggu")
  if (status === "approved") return tx("Approved", "Disetujui")
  if (status === "rejected") return tx("Rejected", "Ditolak")
  if (status === "no-workflow") return tx("No workflow", "Tanpa alur")
  return status
}

type ApproverOption = { id: string; name: string }
function loadUsers(): ApproverOption[] {
  try {
    const raw = localStorage.getItem("starter.team")
    if (!raw) return []
    const parsed = JSON.parse(raw) as Array<{ id?: string; name?: string }>
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((u) => u?.id && u?.name)
      .map((u) => ({ id: String(u.id), name: String(u.name) }))
  } catch {
    return []
  }
}

type StepDraft = { name: string; approverType: ApproverType; approverId: string }
const emptyStep = (): StepDraft => ({ name: "", approverType: "role", approverId: "" })

function statusBadge(status: string, tx: Tx) {
  const label = statusLabelTx(status, tx)
  if (status === "active" || status === "approved") return <Badge variant="secondary">{label}</Badge>
  if (status === "pending") return <Badge variant="outline" className="border-amber-300 bg-amber-100/40 text-amber-900 dark:text-amber-200">{label}</Badge>
  if (status === "rejected") return <Badge variant="destructive">{label}</Badge>
  if (status === "no-workflow") return <Badge variant="outline">{label}</Badge>
  return <Badge variant="outline">{label}</Badge>
}

/** Settings — workflow configuration only (routing rules / steps). */
export function ApprovalWorkflowsPanel() {
  return <ApprovalPanel mode="config" />
}

/** Main-app operational inbox — pending/no-workflow + completed requests. */
export function ApprovalInboxPanel() {
  return <ApprovalPanel mode="inbox" />
}

function ApprovalPanel({ mode }: { mode: "config" | "inbox" }) {
  const tx = useTx()
  const [store, setStore] = useState<ApprovalStore>({ workflows: [], requests: [] })
  const [users, setUsers] = useState<ApproverOption[]>([])
  const [roles, setRoles] = useState(() => { try { return loadRoles() } catch { return [] } })
  const [people, setPeople] = useState<string[]>([])
  const [tab, setTab] = useState(mode === "inbox" ? "inbox" : "workflows")
  const [query, setQuery] = useState("")
  const [docFilters, setDocFilters] = useState<string[]>([])
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [deleteTarget, setDeleteTarget] = useState<ApprovalWorkflow | null>(null)

  // workflow sheet
  const [wfSheet, setWfSheet] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [wfName, setWfName] = useState("")
  const [wfDoc, setWfDoc] = useState<string>("purchase-order")
  const [wfCond, setWfCond] = useState<"always" | "min-amount">("always")
  const [wfThreshold, setWfThreshold] = useState("")
  const [wfActive, setWfActive] = useState(true)
  const [steps, setSteps] = useState<StepDraft[]>([emptyStep()])

  // simulate + detail + reject
  const [simSheet, setSimSheet] = useState(false)
  const [simTitle, setSimTitle] = useState("")
  const [simDoc, setSimDoc] = useState<string>("purchase-order")
  const [simAmount, setSimAmount] = useState("")
  const [simRequester, setSimRequester] = useState("")
  const [detailId, setDetailId] = useState<string | null>(null)
  const [rejectReason, setRejectReason] = useState("")
  const [showReject, setShowReject] = useState(false)
  const [batchRejectOpen, setBatchRejectOpen] = useState(false)
  const [batchRejectReason, setBatchRejectReason] = useState("")

  useEffect(() => {
    const sync = () => setStore(loadApprovalStore())
    window.addEventListener(APPROVALS_UPDATED_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => { window.removeEventListener(APPROVALS_UPDATED_EVENT, sync); window.removeEventListener("storage", sync) }
  }, [])

  useEffect(() => {
    setStore(loadApprovalStore())
    setUsers(loadUsers())
    try { setRoles(loadRoles()) } catch { /* keep */ }
    try {
      const emps = loadEmployees().filter((e) => e.status !== "terminated").map((e) => e.name)
      setPeople([...new Set([...loadUsers().map((u) => u.name), ...emps])])
    } catch { setPeople(loadUsers().map((u) => u.name)) }
  }, [])

  function commit(next: ApprovalStore, msg?: string) {
    persistApprovalStore(next); setStore(next); if (msg) toast.success(msg)
  }
  const counts = useMemo(() => approvalCounts(store), [store])
  const detail = store.requests.find((r) => r.id === detailId) ?? null

  const filteredWorkflows = useMemo(() => store.workflows.filter((w) =>
    (!query || `${w.name} ${docTypeLabel(w.documentType)}`.toLowerCase().includes(query.toLowerCase())) &&
    (docFilters.length === 0 || docFilters.includes(w.documentType)) &&
    (statusFilters.length === 0 || statusFilters.includes(w.status))), [store, query, docFilters, statusFilters])
  const pendingRequests = useMemo(() => store.requests.filter((r) => r.status === "pending" || r.status === "no-workflow"), [store])
  const completedRequests = useMemo(() => store.requests.filter((r) => r.status === "approved" || r.status === "rejected"), [store])
  const filterReqs = (list: ApprovalRequest[]) => list.filter((r) =>
    (!query || `${r.title} ${r.requester}`.toLowerCase().includes(query.toLowerCase())) &&
    (docFilters.length === 0 || docFilters.includes(r.documentType)) &&
    (statusFilters.length === 0 || statusFilters.includes(r.status)))
  const filteredPending = filterReqs(pendingRequests)
  const filteredCompleted = filterReqs(completedRequests)

  /* ---------------- workflow CRUD ---------------- */
  function openCreateWorkflow() {
    setEditingId(null); setWfName(""); setWfDoc("purchase-order"); setWfCond("always"); setWfThreshold(""); setWfActive(true); setSteps([{ name: "Manager Review", approverType: "role", approverId: roles.find((r) => r.id === "manager")?.id ?? roles[0]?.id ?? "" }]); setWfSheet(true)
  }
  function openEditWorkflow(w: ApprovalWorkflow) {
    setEditingId(w.id); setWfName(w.name); setWfDoc(w.documentType); setWfCond(w.condition.type); setWfThreshold(w.condition.type === "min-amount" ? formatNominalDisplay(w.condition.threshold) : ""); setWfActive(w.status === "active")
    setSteps(w.steps.map((s) => ({ name: s.name, approverType: s.approverType, approverId: s.approverId }))); setWfSheet(true)
  }
  function approverOptions(type: ApproverType) { return type === "role" ? roles.map((r) => ({ id: r.id, name: r.name })) : users }
  function labelFor(type: ApproverType, id: string) { return approverOptions(type).find((o) => o.id === id)?.name ?? id }

  function submitWorkflow(e: FormEvent) {
    e.preventDefault()
    const input = {
      name: wfName, documentType: wfDoc as ApprovalWorkflow["documentType"],
      condition: wfCond === "min-amount" ? { type: "min-amount" as const, threshold: parseNominalInput(wfThreshold) || 0 } : { type: "always" as const },
      steps: steps.map((s) => ({ name: s.name, approverType: s.approverType, approverId: s.approverId, approverLabel: labelFor(s.approverType, s.approverId) })),
      status: wfActive ? "active" as const : "inactive" as const,
    }
    const conflict = wfActive ? anyActiveWorkflowFor(store, input.documentType, editingId ?? undefined) : null
    const result = editingId ? updateWorkflow(store, editingId, input) : createWorkflow(store, input)
    if ("error" in result) { toast.error(result.error); return }
    commit(result, editingId ? "Alur persetujuan diperbarui" : "Alur persetujuan dibuat")
    recordAudit({
      action: editingId ? "update" : "create",
      module: "Settings",
      entity: `Approval Workflow ${input.name.trim()}`,
      details: editingId
        ? `Updated workflow “${input.name.trim()}”.`
        : `Created workflow “${input.name.trim()}”.`,
    })
    if (conflict) toast.message(`“${conflict.name}” was deactivated — only one Active workflow per document type.`)
    setWfSheet(false)
  }
  function toggleWorkflow(w: ApprovalWorkflow) {
    const nextStatus = w.status === "active" ? "inactive" : "active"
    const conflict = nextStatus === "active" ? anyActiveWorkflowFor(store, w.documentType, w.id) : null
    const result = setWorkflowStatus(store, w.id, nextStatus)
    if ("error" in result) { toast.error(result.error); return }
    commit(result, nextStatus === "active" ? `“${w.name}” activated` : `“${w.name}” deactivated`)
    recordAudit({
      action: "status-change",
      module: "Settings",
      entity: `Approval Workflow ${w.name}`,
      details:
        nextStatus === "active"
          ? `Activated workflow “${w.name}”.`
          : `Deactivated workflow “${w.name}”.`,
    })
    if (conflict) toast.message(`“${conflict.name}” was deactivated — only one Active workflow per document type.`)
  }

  function confirmDeleteWorkflow() {
    if (!deleteTarget) return
    const target = deleteTarget
    const result = deleteWorkflow(store, target.id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commit(result, tx("Workflow deleted", "Alur dihapus"))
    recordAudit({
      action: "delete",
      module: "Settings",
      entity: `Approval Workflow ${target.name}`,
      details: `Deleted workflow “${target.name}” (${docTypeLabel(target.documentType)}).`,
    })
    setDeleteTarget(null)
  }

  /* ---------------- requests ---------------- */
  function submitSimulate(e: FormEvent) {
    e.preventDefault()
    const amount = simAmount.trim() === "" ? undefined : parseNominalInput(simAmount)
    const wf = activeWorkflowFor(store, simDoc as ApprovalRequest["documentType"], amount)
    const requester = simRequester.trim() || people[0]
    if (!requester) {
      toast.error(tx("Add a team member or employee first", "Tambah anggota tim atau karyawan dulu"))
      return
    }
    const result = createRequest(store, {
      title: simTitle,
      documentType: simDoc as ApprovalRequest["documentType"],
      amount,
      requester,
    })
    if ("error" in result) { toast.error(result.error); return }
    const created = result.requests[0]
    commit(result, wf ? `Permintaan uji diteruskan lewat “${wf.name}” (${wf.steps.length} langkah)` : "Permintaan uji dibuat — tidak ada alur aktif yang cocok, jadi tidak diteruskan")
    if (created) {
      pushNotification({
        title: tx("Approval request", "Permintaan persetujuan"),
        body: wf
          ? `${created.title} · ${created.requester} → ${wf.name}`
          : `${created.title} · ${created.requester} (tanpa alur)`,
        category: "system",
      })
    }
    setSimSheet(false); setSimTitle(""); setSimAmount(""); setTab(wf ? "inbox" : "inbox")
  }
  function doApprove(r: ApprovalRequest) {
    const result = approveRequest(store, r.id)
    if ("error" in result) { toast.error(result.error); return }
    const updated = result.requests.find((x) => x.id === r.id)
    commit(result, updated?.status === "approved"
      ? tx("Request fully approved", "Permintaan disetujui sepenuhnya")
      : tx(`Approved — advanced to step ${(updated?.currentStepIndex ?? 0) + 1}`, `Disetujui — lanjut ke langkah ${(updated?.currentStepIndex ?? 0) + 1}`))
    if (updated) {
      pushNotification({
        title:
          updated.status === "approved"
            ? tx("Request approved", "Permintaan disetujui")
            : tx("Approval step advanced", "Langkah persetujuan maju"),
        body: updated.title,
        category: "system",
      })
    }
  }
  function doReject() {
    if (!detail) return
    const result = rejectRequest(store, detail.id, rejectReason)
    if ("error" in result) { toast.error(result.error); return }
    commit(result, tx("Request rejected", "Permintaan ditolak"))
    pushNotification({
      title: tx("Request rejected", "Permintaan ditolak"),
      body: `${detail.title}: ${rejectReason.trim()}`,
      category: "system",
    })
    setShowReject(false)
    setRejectReason("")
  }

  function clearSelection() {
    setSelectedIds([])
  }

  function doBulkApprove(ids: string[]) {
    let next = store
    let moved = 0
    for (const id of ids) {
      const req = next.requests.find((r) => r.id === id)
      if (!req || req.status !== "pending") continue
      const result = approveRequest(next, id)
      if ("error" in result) continue
      next = result
      moved += 1
    }
    if (moved === 0) {
      toast.error(tx("Only pending requests can be approved", "Hanya permintaan menunggu yang bisa disetujui"))
      return
    }
    commit(next, tx(`Approved ${moved} request${moved > 1 ? "s" : ""}`, `Disetujui ${moved} permintaan`))
    clearSelection()
  }

  function doBulkReject(ids: string[], reason: string) {
    let next = store
    let moved = 0
    for (const id of ids) {
      const req = next.requests.find((r) => r.id === id)
      if (!req || req.status !== "pending") continue
      const result = rejectRequest(next, id, reason)
      if ("error" in result) continue
      next = result
      moved += 1
    }
    if (moved === 0) {
      toast.error(tx("Only pending requests can be rejected", "Hanya permintaan menunggu yang bisa ditolak"))
      return
    }
    commit(next, tx(`Rejected ${moved} request${moved > 1 ? "s" : ""}`, `Ditolak ${moved} permintaan`))
    clearSelection()
    setBatchRejectOpen(false)
    setBatchRejectReason("")
  }

  const selectedPending = useMemo(
    () => selectedIds.filter((id) => store.requests.some((r) => r.id === id && r.status === "pending")),
    [selectedIds, store.requests],
  )

  const docOptions = RETAIL_APPROVAL_DOC_TYPES.map((t) => ({
    label: docTypeLabelTx(t, tx),
    value: t,
  }))
  const wfStatusOptions = [
    { label: tx("Active", "Aktif"), value: "active" },
    { label: tx("Inactive", "Nonaktif"), value: "inactive" },
  ]
  const reqStatusOptions = [
    { label: tx("Pending", "Menunggu"), value: "pending" },
    { label: tx("No workflow", "Tanpa alur"), value: "no-workflow" },
    { label: tx("Approved", "Disetujui"), value: "approved" },
    { label: tx("Rejected", "Ditolak"), value: "rejected" },
  ]

  function toggleRow(id: string, checked: boolean) {
    setSelectedIds((prev) => checked ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id))
  }

  function requestTable(list: ApprovalRequest[], selectable: boolean) {
    if (list.length === 0) {
      return <p className="text-muted-foreground py-8 text-center text-sm">{tx("No requests match.", "Tidak ada permintaan yang cocok.")}</p>
    }
    const listIds = list.map((r) => r.id)
    const allSelected = listIds.length > 0 && listIds.every((id) => selectedIds.includes(id))
    const someSelected = listIds.some((id) => selectedIds.includes(id))
    return (
      <div className="rounded-lg border"><Table>
        <TableHeader>
          <TableRow>
            {selectable ? (
              <TableHead className="w-10 pe-0">
                <Checkbox
                  checked={allSelected ? true : someSelected ? "indeterminate" : false}
                  onCheckedChange={(v) => {
                    if (v === true) setSelectedIds((prev) => [...new Set([...prev, ...listIds])])
                    else setSelectedIds((prev) => prev.filter((id) => !listIds.includes(id)))
                  }}
                  aria-label={tx("Select all", "Pilih semua")}
                />
              </TableHead>
            ) : null}
            <TableHead>{tx("Title", "Judul")}</TableHead>
            <TableHead>{tx("Document", "Dokumen")}</TableHead>
            <TableHead>{tx("Requester", "Pemohon")}</TableHead>
            <TableHead className="text-right">{tx("Amount", "Jumlah")}</TableHead>
            <TableHead>{tx("Current approver", "Penyetuju saat ini")}</TableHead>
            <TableHead>{tx("Progress", "Progres")}</TableHead>
            <TableHead>{tx("Status", "Status")}</TableHead>
            <TableHead>{tx("Created", "Dibuat")}</TableHead>
            <TableHead className="text-right">{tx("Actions", "Aksi")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>{list.map((r) => (
          <TableRow key={r.id} data-state={selectedIds.includes(r.id) ? "selected" : undefined}>
            {selectable ? (
              <TableCell className="pe-0">
                <Checkbox
                  checked={selectedIds.includes(r.id)}
                  onCheckedChange={(v) => toggleRow(r.id, v === true)}
                  aria-label={tx("Select row", "Pilih baris")}
                />
              </TableCell>
            ) : null}
            <TableCell className="max-w-[220px]"><p className="truncate font-medium">{r.title}</p>{r.workflowName ? <p className="text-muted-foreground text-xs">{r.workflowName}</p> : null}</TableCell>
            <TableCell><Badge variant="outline">{docTypeLabelTx(r.documentType, tx)}</Badge></TableCell>
            <TableCell>{r.requester}</TableCell>
            <TableCell className="text-right tabular-nums">{r.amount != null ? formatMoney(r.amount) : "—"}</TableCell>
            <TableCell className="text-muted-foreground text-sm">{currentApproverLabel(r)}</TableCell>
            <TableCell className="text-sm">{stepProgressLabel(r)}</TableCell>
            <TableCell>{statusBadge(r.status, tx)}</TableCell>
            <TableCell className="text-muted-foreground text-sm">{formatApprovalDate(r.createdAt)}</TableCell>
            <TableCell>
              <div className="flex justify-end">
                <Button size="sm" variant="ghost" onClick={() => { setDetailId(r.id); setShowReject(false) }}>
                  <EyeIcon /> {tx("View", "Lihat")}
                </Button>
              </div>
            </TableCell>
          </TableRow>))}
        </TableBody>
      </Table></div>
    )
  }

  const stats = mode === "inbox"
    ? [
      { label: tx("Pending", "Menunggu"), value: counts.pending },
      { label: tx("No workflow — needs routing", "Tanpa alur — perlu routing"), value: counts.noWorkflow },
      { label: tx("Approved (all time)", "Disetujui (semua waktu)"), value: counts.approved },
      { label: tx("Rejected (all time)", "Ditolak (semua waktu)"), value: counts.rejected },
    ]
    : [
      { label: tx("Active workflows", "Alur aktif"), value: counts.activeWorkflows },
      { label: tx("Document types covered", "Tipe dokumen tercakup"), value: new Set(store.workflows.map((w) => w.documentType)).size },
      { label: tx("Total steps", "Total langkah"), value: store.workflows.reduce((s, w) => s + w.steps.length, 0) },
      { label: tx("Inactive workflows", "Alur nonaktif"), value: store.workflows.filter((w) => w.status === "inactive").length },
    ]

  const filtersRow = (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tx("Search…", "Cari…")} className="h-8 w-56" />
      <DataTableFacetedFilter title={tx("Document type", "Tipe dokumen")} options={docOptions} value={docFilters} onValueChange={setDocFilters} facets={computeFacetCounts([...store.workflows, ...store.requests], (x) => x.documentType)} />
      <DataTableFacetedFilter title={tx("Status", "Status")} options={mode === "config" || tab === "workflows" ? wfStatusOptions : reqStatusOptions} value={statusFilters} onValueChange={setStatusFilters} />
      {(query || docFilters.length || statusFilters.length) ? <Button size="sm" variant="ghost" onClick={() => { setQuery(""); setDocFilters([]); setStatusFilters([]) }}>{tx("Reset", "Reset")}</Button> : null}
    </div>
  )

  const workflowsTable = (
    <>
      {filteredWorkflows.length === 0 ? <p className="text-muted-foreground py-8 text-center text-sm">Tidak ada alur yang cocok.</p> : (
        <div className="rounded-lg border"><Table>
          <TableHeader><TableRow><TableHead>Nama</TableHead><TableHead>Dokumen</TableHead><TableHead>Pemicu</TableHead><TableHead>Langkah</TableHead><TableHead>Status</TableHead><TableHead>Diperbarui</TableHead><TableHead className="text-right">Aksi</TableHead></TableRow></TableHeader>
          <TableBody>{filteredWorkflows.map((w) => (
            <TableRow key={w.id}>
              <TableCell className="font-medium">{w.name}<p className="text-muted-foreground text-xs font-normal">{w.steps.map((s) => approverLabel(s)).join(" → ")}</p></TableCell>
              <TableCell><Badge variant="outline">{docTypeLabel(w.documentType)}</Badge></TableCell>
              <TableCell className="text-sm">{conditionLabel(w)}</TableCell>
              <TableCell>{w.steps.length}</TableCell>
              <TableCell>{statusBadge(w.status, tx)}</TableCell>
              <TableCell className="text-muted-foreground text-sm">{formatApprovalDate(w.updatedAt)}</TableCell>
              <TableCell><div className="flex justify-end gap-1">
                <Button size="sm" variant="ghost" onClick={() => openEditWorkflow(w)}><PencilIcon /> Ubah</Button>
                <Button size="sm" variant="ghost" onClick={() => toggleWorkflow(w)}><PowerIcon /> {w.status === "active" ? "Nonaktifkan" : "Aktifkan"}</Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => setDeleteTarget(w)}
                  aria-label={tx(`Delete ${w.name}`, `Hapus ${w.name}`)}
                >
                  <Trash2Icon />
                </Button>
              </div></TableCell>
            </TableRow>))}
          </TableBody></Table></div>
      )}
      <p className="text-muted-foreground mt-3 text-xs">
        {tx(
          "Only one Active workflow per document type — activating another auto-deactivates the previous one. In-flight requests keep a snapshot of the steps they were routed through.",
          "Hanya satu alur Aktif per tipe dokumen — mengaktifkan alur lain menonaktifkan yang sebelumnya. Permintaan yang sedang berjalan tetap memakai snapshot langkah saat diarahkan.",
        )}
      </p>
    </>
  )

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((c) => (
          <div key={c.label} className="rounded-lg border p-3"><p className="text-2xl font-semibold tabular-nums">{c.value}</p><p className="text-muted-foreground text-xs">{c.label}</p></div>
        ))}
      </div>

      {mode === "config" ? (
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
            <p className="flex items-center gap-2 text-sm"><ClipboardCheckIcon className="size-4" /> Mencari permintaan yang menunggu? Semuanya ada di kotak masuk operasional.</p>
            <Button size="sm" variant="outline" asChild><Link to="/approval-inbox">Buka Persetujuan{counts.pendingActionable ? ` (${counts.pendingActionable})` : ""}</Link></Button>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">Alur Persetujuan <Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{store.workflows.length}</Badge></p>
            <Button size="sm" onClick={openCreateWorkflow}><PlusIcon /> Alur Baru</Button>
          </div>
          {filtersRow}
          <div className="mt-3">{workflowsTable}</div>
        </div>
      ) : (
        <Tabs
          value={tab}
          onValueChange={(v) => { setTab(v); clearSelection() }}
          className="min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TabsList variant="line" className="justify-start">
              <TabsTrigger value="inbox">{tx("Inbox", "Kotak masuk")}<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{pendingRequests.length}</Badge></TabsTrigger>
              <TabsTrigger value="completed">{tx("Completed", "Selesai")}<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{completedRequests.length}</Badge></TabsTrigger>
            </TabsList>
            {tab === "inbox" ? <Button size="sm" onClick={() => { setSimRequester(people[0] ?? ""); setSimSheet(true) }}><SparklesIcon /> {tx("New test request", "Permintaan uji")}</Button> : null}
          </div>
          {filtersRow}
          <TabsContent value="inbox" className="mt-3 min-w-0 outline-none">{requestTable(filteredPending, true)}</TabsContent>
          <TabsContent value="completed" className="mt-3 min-w-0 outline-none">{requestTable(filteredCompleted, false)}</TabsContent>
        </Tabs>
      )}

      {mode === "inbox" && selectedIds.length > 0 ? (
        <div
          role="toolbar"
          aria-label={tx(
            `Bulk actions for ${selectedIds.length} selected`,
            `Aksi massal untuk ${selectedIds.length} terpilih`,
          )}
          className="pointer-events-none fixed bottom-20 left-1/2 z-50 -translate-x-1/2 sm:bottom-24"
        >
          <div className={cn(
            "pointer-events-auto flex items-center gap-1 rounded-full border bg-background p-1.5 pl-2 shadow-lg",
            "animate-in fade-in-0 slide-in-from-bottom-4 duration-200",
          )}>
            <Button type="button" variant="ghost" size="icon-sm" className="size-8 shrink-0 rounded-full text-muted-foreground" onClick={clearSelection} aria-label={tx("Clear selection", "Hapus pilihan")}>
              <XIcon className="size-4" />
            </Button>
            <Badge className="h-7 rounded-full border-transparent bg-foreground px-3 text-xs font-medium text-background hover:bg-foreground/90">
              {selectedIds.length} {tx("selected", "terpilih")}
            </Badge>
            <Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-4" />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="size-8 rounded-full text-teal-700 dark:text-teal-300"
                  disabled={selectedPending.length === 0}
                  onClick={() => doBulkApprove(selectedPending)}
                  aria-label={tx("Approve selected", "Setujui terpilih")}
                >
                  <CheckIcon className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{tx("Approve selected (pending only)", "Setujui terpilih (hanya menunggu)")}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-sm"
                  className="size-8 rounded-full bg-destructive text-white hover:bg-destructive/90"
                  disabled={selectedPending.length === 0}
                  onClick={() => { setBatchRejectReason(""); setBatchRejectOpen(true) }}
                  aria-label={tx("Reject selected", "Tolak terpilih")}
                >
                  <XIcon className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{tx("Reject selected (pending only)", "Tolak terpilih (hanya menunggu)")}</TooltipContent>
            </Tooltip>
          </div>
        </div>
      ) : null}

      <p className="text-muted-foreground text-xs">
        {tx(
          "Workflows route new approval requests (PO, PR, expense, sales quotation). Pending items appear in Approval inbox.",
          "Alur mengarahkan permintaan persetujuan baru (PO, PR, biaya, penawaran). Item menunggu muncul di kotak masuk Persetujuan.",
        )}
      </p>

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {tx("Delete workflow?", "Hapus alur?")}
            </DialogTitle>
            <DialogDescription>
              {deleteTarget
                ? tx(
                    `“${deleteTarget.name}” will be removed. In-flight requests keep their step snapshot and are not deleted.`,
                    `“${deleteTarget.name}” akan dihapus. Permintaan yang sedang berjalan tetap menyimpan snapshot langkah dan tidak ikut terhapus.`,
                  )
                : null}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteTarget(null)}
            >
              {tx("Cancel", "Batal")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={confirmDeleteWorkflow}
            >
              <Trash2Icon data-icon="inline-start" />
              {tx("Delete workflow", "Hapus alur")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* workflow create/edit */}
      <CreateSheet open={wfSheet} onOpenChange={setWfSheet} title={editingId ? "Ubah alur" : "Alur baru"} description="Langkah berurutan — setiap langkah harus menyetujui sebelum langkah berikutnya diminta." footer={<CreateSheetSubmit form="awf-form"><PlusIcon />{editingId ? "Simpan perubahan" : "Buat alur"}</CreateSheetSubmit>}>
        <form id="awf-form" className="space-y-4" onSubmit={submitWorkflow}>
          <div className="grid gap-2"><Label htmlFor="awf-name">Nama</Label><Input id="awf-name" value={wfName} onChange={(e) => setWfName(e.target.value)} placeholder="Persetujuan Pembelian" required /></div>
          <div className="grid gap-2"><Label>Jenis dokumen</Label>
            <Select value={wfDoc} onValueChange={setWfDoc}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{docOptions.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent></Select>
            {wfActive && anyActiveWorkflowFor(store, wfDoc as ApprovalWorkflow["documentType"], editingId ?? undefined) ? <p className="text-xs text-amber-600 dark:text-amber-400">“{anyActiveWorkflowFor(store, wfDoc as ApprovalWorkflow["documentType"], editingId ?? undefined)?.name}” sudah aktif untuk jenis ini dan akan dinonaktifkan saat disimpan.</p> : null}
          </div>
          <div className="grid gap-2"><Label>Kondisi pemicu</Label>
            <Select value={wfCond} onValueChange={(v) => setWfCond(v as "always" | "min-amount")}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="always">Selalu</SelectItem><SelectItem value="min-amount">Nominal ≥ ambang</SelectItem></SelectContent></Select>
          </div>
          {wfCond === "min-amount" ? <div className="grid gap-2"><Label htmlFor="awf-threshold">Nominal ambang</Label><AmountInput id="awf-threshold" value={wfThreshold} onValueChange={setWfThreshold} placeholder="1.000" /><p className="text-muted-foreground text-xs">{wfThreshold.trim() ? formatMoney(parseNominalInput(wfThreshold) || 0) : ""} ke atas wajib persetujuan.</p></div> : null}
          <div className="flex items-center justify-between rounded-lg border p-3"><div><Label htmlFor="awf-active">Aktif</Label><p className="text-muted-foreground text-xs">Alur aktif meneruskan permintaan persetujuan baru untuk jenis dokumen ini.</p></div><Switch id="awf-active" checked={wfActive} onCheckedChange={setWfActive} /></div>
          <Separator />
          <div className="space-y-3">
            <div className="flex items-center justify-between"><Label>Langkah (berurutan)</Label><Button type="button" size="sm" variant="outline" onClick={() => setSteps((p) => [...p, emptyStep()])}><PlusIcon /> Tambah langkah</Button></div>
            {steps.map((s, i) => (
              <div key={i} className="space-y-2 rounded-lg border p-3">
                <div className="flex items-center justify-between"><span className="text-xs font-medium">Langkah {i + 1}</span><div className="flex gap-1">
                  <Button type="button" size="icon" variant="ghost" className="size-7" disabled={i === 0} onClick={() => setSteps((p) => { const n = [...p]; [n[i - 1], n[i]] = [n[i]!, n[i - 1]!]; return n })}><ArrowUpIcon className="size-3.5" /></Button>
                  <Button type="button" size="icon" variant="ghost" className="size-7" disabled={i === steps.length - 1} onClick={() => setSteps((p) => { const n = [...p]; [n[i + 1], n[i]] = [n[i]!, n[i + 1]!]; return n })}><ArrowDownIcon className="size-3.5" /></Button>
                  <Button type="button" size="icon" variant="ghost" className="text-destructive size-7" disabled={steps.length === 1} onClick={() => setSteps((p) => p.filter((_, j) => j !== i))}><Trash2Icon className="size-3.5" /></Button>
                </div></div>
                <Input value={s.name} onChange={(e) => setSteps((p) => p.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} placeholder="Tinjauan Manajer" required />
                <div className="grid grid-cols-2 gap-2">
                  <Select value={s.approverType} onValueChange={(v) => setSteps((p) => p.map((x, j) => j === i ? { ...x, approverType: v as ApproverType, approverId: "" } : x))}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="role">Peran</SelectItem><SelectItem value="user">Pengguna tertentu</SelectItem></SelectContent></Select>
                  <Select value={s.approverId || undefined} onValueChange={(v) => setSteps((p) => p.map((x, j) => j === i ? { ...x, approverId: v } : x))}><SelectTrigger className="w-full"><SelectValue placeholder={s.approverType === "role" ? "Pilih peran" : "Pilih pengguna"} /></SelectTrigger><SelectContent>{approverOptions(s.approverType).map((o) => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}</SelectContent></Select>
                </div>
              </div>
            ))}
          </div>
        </form>
      </CreateSheet>

      {/* simulate request */}
      <CreateSheet open={simSheet} onOpenChange={setSimSheet} title={tx("New test request", "Permintaan uji")} description={tx("Routes through the active workflow for the chosen document type (steps are snapshotted).", "Melalui alur aktif untuk jenis dokumen yang dipilih (langkah disalin saat dibuat).")} footer={<CreateSheetSubmit form="sim-form"><PlayIcon /> {tx("Create & route", "Buat & arahkan")}</CreateSheetSubmit>}>
        <form id="sim-form" className="space-y-4" onSubmit={submitSimulate}>
          <div className="grid gap-2"><Label htmlFor="sim-title">Judul</Label><Input id="sim-title" value={simTitle} onChange={(e) => setSimTitle(e.target.value)} placeholder="PO-2026-042 · Office laptops" required /></div>
          <div className="grid gap-2"><Label>Jenis dokumen</Label><Select value={simDoc} onValueChange={setSimDoc}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{docOptions.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent></Select></div>
          <div className="grid gap-2"><Label htmlFor="sim-amount">Nominal (opsional)</Label><AmountInput id="sim-amount" value={simAmount} onValueChange={setSimAmount} placeholder="4.800" /></div>
          <div className="grid gap-2"><Label>Pemohon</Label><Select value={simRequester || undefined} onValueChange={setSimRequester}><SelectTrigger className="w-full"><SelectValue placeholder="Pilih pemohon" /></SelectTrigger><SelectContent>{people.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent></Select></div>
          {(() => { const wf = activeWorkflowFor(store, simDoc as ApprovalRequest["documentType"], simAmount.trim() === "" ? undefined : parseNominalInput(simAmount)); return wf ? <p className="rounded-lg border p-3 text-sm">Akan diteruskan lewat <strong>{wf.name}</strong>: {wf.steps.map((s) => approverLabel(s)).join(" → ")}</p> : <p className="text-muted-foreground rounded-lg border p-3 text-sm">Tidak ada alur aktif yang cocok dengan jenis/nominal ini — permintaan akan dibuat sebagai “Tanpa alur”.</p> })()}
        </form>
      </CreateSheet>

      {/* detail / reject — approve & reject only here (and via batch bar), not in the row Actions column */}
      <CreateSheet
        open={detailId !== null}
        onOpenChange={(o) => { if (!o) { setDetailId(null); setShowReject(false) } }}
        title={detail?.title ?? tx("Request", "Permintaan")}
        description={detail ? `${docTypeLabelTx(detail.documentType, tx)} · ${detail.requester}${detail.amount != null ? ` · ${formatMoney(detail.amount)}` : ""}` : undefined}
        footer={detail?.status === "pending" ? (
          <div className="flex w-full gap-2">
            <Button className="flex-1" onClick={() => doApprove(detail)}>
              <CheckIcon /> {tx("Approve", "Setujui")}{currentStep(detail) ? ` (${currentStep(detail)?.name})` : ""}
            </Button>
            <Button variant="destructive" className="flex-1" onClick={() => setShowReject(true)}>
              <XIcon /> {tx("Reject", "Tolak")}
            </Button>
          </div>
        ) : undefined}
      >
        {detail ? <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {statusBadge(detail.status, tx)}
            <Badge variant="outline">{docTypeLabelTx(detail.documentType, tx)}</Badge>
            {detail.workflowName ? <Badge variant="secondary">{detail.workflowName}</Badge> : null}
          </div>
          <div className="space-y-2">
            <Label>{tx("Chain progress", "Progres rantai")}</Label>
            {detail.steps.length === 0 ? (
              <p className="text-muted-foreground text-sm">{tx("Not routed — no workflow matched at creation.", "Belum diarahkan — tidak ada alur yang cocok saat dibuat.")}</p>
            ) : detail.steps.map((s, i) => {
              const done = detail.status === "approved" || i < detail.currentStepIndex || (detail.history.some((h) => h.stepIndex === i && (h.action === "approved" || h.action === "step-approved")))
              const rejectedHere = detail.status === "rejected" && i === detail.currentStepIndex
              const current = detail.status === "pending" && i === detail.currentStepIndex
              return (
                <div key={s.id} className={`flex items-center justify-between rounded-lg border p-3 ${current ? "border-primary/50" : ""}`}>
                  <div>
                    <p className="text-sm font-medium">{i + 1}. {s.name}</p>
                    <p className="text-muted-foreground text-xs">{approverLabel(s)}</p>
                  </div>
                  {rejectedHere
                    ? <Badge variant="destructive">{tx("Rejected", "Ditolak")}</Badge>
                    : done
                      ? <Badge variant="secondary">{tx("Approved", "Disetujui")}</Badge>
                      : current
                        ? <Badge variant="outline">{tx("Awaiting", "Menunggu")}</Badge>
                        : <Badge variant="outline">{tx("Queued", "Antrian")}</Badge>}
                </div>
              )
            })}
          </div>
          {showReject ? (
            <div className="space-y-2 rounded-lg border border-destructive/30 p-3">
              <Label htmlFor="reject-reason">{tx("Rejection reason (required)", "Alasan penolakan (wajib)")}</Label>
              <Textarea id="reject-reason" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} rows={3} placeholder={tx("No receipt provided", "Tidak ada bukti/kwitansi")} />
              <Button variant="destructive" className="w-full" onClick={doReject}>{tx("Confirm rejection", "Konfirmasi penolakan")}</Button>
            </div>
          ) : null}
          <Separator />
          <div className="space-y-3">
            <Label>{tx("History", "Riwayat")}</Label>
            {detail.history.map((h) => (
              <div key={h.id} className="flex gap-3 text-sm">
                <div className="bg-muted mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full">
                  {h.action === "rejected" ? <XIcon className="size-3" /> : h.action === "created" ? <SparklesIcon className="size-3" /> : <CheckIcon className="size-3" />}
                </div>
                <div>
                  <p>
                    <strong>{h.actor}</strong>{" "}
                    {h.action === "created"
                      ? tx("created the request", "membuat permintaan")
                      : h.action === "rejected"
                        ? tx(`rejected${h.stepName ? ` at “${h.stepName}”` : ""}`, `menolak${h.stepName ? ` di “${h.stepName}”` : ""}`)
                        : tx(`approved${h.stepName ? ` “${h.stepName}”` : ""}`, `menyetujui${h.stepName ? ` “${h.stepName}”` : ""}`)}
                  </p>
                  {h.note ? <p className="text-muted-foreground text-xs">“{h.note}”</p> : null}
                  <p className="text-muted-foreground text-xs">{new Date(h.at).toLocaleString()}</p>
                </div>
              </div>
            ))}
          </div>
        </div> : null}
      </CreateSheet>

      <CreateSheet
        open={batchRejectOpen}
        onOpenChange={(o) => { if (!o) { setBatchRejectOpen(false); setBatchRejectReason("") } }}
        title={tx("Reject selected", "Tolak terpilih")}
        description={tx(
          `Tolak ${selectedPending.length} permintaan yang menunggu dengan satu alasan yang sama.`,
          `Tolak ${selectedPending.length} permintaan menunggu dengan satu alasan bersama.`,
        )}
        footer={
          <Button
            variant="destructive"
            className="w-full"
            disabled={!batchRejectReason.trim() || selectedPending.length === 0}
            onClick={() => doBulkReject(selectedPending, batchRejectReason)}
          >
            <XIcon /> {tx("Confirm rejection", "Konfirmasi penolakan")}
          </Button>
        }
      >
        <div className="space-y-2">
          <Label htmlFor="batch-reject-reason">{tx("Rejection reason (required)", "Alasan penolakan (wajib)")}</Label>
          <Textarea
            id="batch-reject-reason"
            value={batchRejectReason}
            onChange={(e) => setBatchRejectReason(e.target.value)}
            rows={3}
            placeholder={tx("No receipt provided", "Tidak ada bukti/kwitansi")}
          />
        </div>
      </CreateSheet>
    </div>
  )
}
