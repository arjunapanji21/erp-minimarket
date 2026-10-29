"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  CheckCircle2Icon, ClipboardCheckIcon, DownloadIcon, EllipsisVerticalIcon, FileTextIcon,
  PlusIcon, ShieldCheckIcon, Trash2Icon, XCircleIcon,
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
import {
  INVENTORY_STORAGE_KEY, INVENTORY_UPDATED_EVENT, loadInventory, persistInventory, primaryImage,
  type InventoryItem,
} from "@/lib/inventory-store"
import { loadMovementStore, persistMovementStore } from "@/lib/movement-store"
import {
  canCancelQualityCheck, canDeleteQualityCheck, canEditQualityCheck, canFinalizeQualityCheck,
  cancelQualityCheck, createQualityCheck,   defectAnalysis, defaultChecklist, deleteQualityCheck,
  dispositionLabel, finalizeQualityCheck, finalizedInspectedForWorkOrder, loadQualityCheckStore,
  passRate, persistQualityCheckStore, qcResult, qcResultLabel,
  qualityCheckStatusLabel, sortQualityChecksNewestFirst, summarizeQualityChecks, updateQualityCheck,
  CHECKLIST_LABELS, DEFECT_REASONS, QC_INSPECTORS, QUALITY_CHECK_DISPOSITIONS,
  QUALITY_CHECK_RESULTS, QUALITY_CHECK_STATUSES, QUALITY_CHECK_STORAGE_KEY,
  type ChecklistItem, type DefectReasonSummary, type ProductDefectSummary, type QualityCheck,
  type QualityCheckDisposition, type QualityCheckResult, type QualityCheckSource,
  type QualityCheckStatus, type QualityCheckStore,
} from "@/lib/quality-check-store"
import { downloadCsv } from "@/lib/valuation-store"
import {
  loadWorkOrderStore, WORK_ORDER_STORAGE_KEY, WORK_ORDER_UPDATED_EVENT,
  type WorkOrder,
} from "@/lib/work-order-store"
import { cn } from "@/lib/utils"
import { businessDate } from "@/lib/business-day"

const columnHelper = createResourceColumnHelper<QualityCheck>()
const productColumnHelper = createResourceColumnHelper<ProductDefectSummary>()
type DefectReasonRow = DefectReasonSummary & { id: string; share: number }
const reasonColumnHelper = createResourceColumnHelper<DefectReasonRow>()

type DefectForm = { key: string; reason: string; qty: string; note: string }
type FormState = {
  sourceType: QualityCheckSource
  workOrderId: string
  productItemId: string
  date: string
  inspected: string
  passed: string
  failed: string
  inspector: string
  disposition: string
  notes: string
  checklist: ChecklistItem[]
  defects: DefectForm[]
}

let seq = 0
const newKey = () => `row_${++seq}_${Date.now().toString(36)}`
function todayStr(): string { return businessDate(new Date()) }
function fmtQty(v: number): string { return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, "") }
function fmtPct(v: number): string { return `${Number.isInteger(v) ? String(v) : v.toFixed(1)}%` }
function truncateLabel(text: string, max = 36): string {
  const t = text.trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}
/** Defensive WO read: the Work Orders module builds in parallel — tolerate its absence/failure. */
function loadWorkOrdersSafe(): WorkOrder[] {
  try { return loadWorkOrderStore().orders } catch { return [] }
}
/** Output available to inspect: produced qty once completed, otherwise the planned qty. */
function woEffectiveOutput(wo: WorkOrder): number {
  return Math.max(0, wo.producedQty ?? wo.plannedQty ?? 0)
}

function emptyForm(): FormState {
  return {
    sourceType: "work_order", workOrderId: "", productItemId: "", date: todayStr(),
    inspected: "", passed: "", failed: "", inspector: QC_INSPECTORS[0]!, disposition: "",
    notes: "", checklist: defaultChecklist(), defects: [],
  }
}

function StatusBadge({ status }: { status: QualityCheckStatus }) {
  if (status === "finalized") return <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"><CheckCircle2Icon className="size-3.5" />{qualityCheckStatusLabel(status)}</Badge>
  if (status === "cancelled") return <Badge variant="outline" className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"><XCircleIcon className="size-3.5" />{qualityCheckStatusLabel(status)}</Badge>
  return <Badge variant="secondary" className="gap-1 px-1.5"><FileTextIcon className="size-3.5" />{qualityCheckStatusLabel(status)}</Badge>
}
function ResultBadge({ result }: { result: QualityCheckResult }) {
  if (result === "passed") return <Badge variant="outline" className="border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400">{qcResultLabel(result)}</Badge>
  if (result === "failed") return <Badge variant="outline" className="border-destructive/30 bg-destructive/10 px-1.5 text-destructive">{qcResultLabel(result)}</Badge>
  return <Badge variant="outline" className="border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400">{qcResultLabel(result)}</Badge>
}
function ItemThumb({ name, imageUrl }: { name: string; imageUrl: string }) {
  if (imageUrl) return <img src={imageUrl} alt={name} className="size-10 shrink-0 rounded-lg object-cover" loading="lazy" />
  const initials = name.split(/\s+/).filter(Boolean).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "?"
  return <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-xs font-medium text-primary" aria-hidden>{initials}</div>
}

export function QualityChecksPage() {
  const [store, setStore] = useState<QualityCheckStore>({ checks: [] })
  const [items, setItems] = useState<InventoryItem[]>([])
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([])
  const [activeTab, setActiveTab] = useState("inspections")
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [resultFilters, setResultFilters] = useState<string[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(() => emptyForm())

  useEffect(() => {
    setStore(loadQualityCheckStore()); setItems(loadInventory()); setWorkOrders(loadWorkOrdersSafe())
  }, [])
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === QUALITY_CHECK_STORAGE_KEY || e.key === null) setStore(loadQualityCheckStore())
      if (e.key === INVENTORY_STORAGE_KEY || e.key === null) setItems(loadInventory())
      if (e.key === WORK_ORDER_STORAGE_KEY || e.key === null) setWorkOrders(loadWorkOrdersSafe())
    }
    const onInv = () => setItems(loadInventory())
    const onWo = () => setWorkOrders(loadWorkOrdersSafe())
    window.addEventListener("storage", onStorage)
    window.addEventListener(INVENTORY_UPDATED_EVENT, onInv)
    window.addEventListener(WORK_ORDER_UPDATED_EVENT, onWo)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener(INVENTORY_UPDATED_EVENT, onInv)
      window.removeEventListener(WORK_ORDER_UPDATED_EVENT, onWo)
    }
  }, [])

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const woById = useMemo(() => new Map(workOrders.map((w) => [w.id, w])), [workOrders])
  const eligibleWorkOrders = useMemo(
    () => workOrders.filter((w) => (w.status === "completed" || w.status === "in_progress") && woEffectiveOutput(w) > 0),
    [workOrders],
  )
  const summary = useMemo(() => summarizeQualityChecks(store.checks), [store.checks])
  const sorted = useMemo(() => sortQualityChecksNewestFirst(store.checks), [store.checks])
  const analysis = useMemo(() => defectAnalysis(store.checks), [store.checks])
  const totalDefectQty = useMemo(() => analysis.byReason.reduce((s, r) => s + r.qty, 0), [analysis.byReason])
  const reasonRows = useMemo(
    () => analysis.byReason.map((r) => ({ ...r, id: r.reason, share: totalDefectQty > 0 ? (r.qty / totalDefectQty) * 100 : 0 })),
    [analysis.byReason, totalDefectQty],
  )

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter((c) => [
      c.number, c.workOrderNumber ?? "Standalone", c.productName, c.productSku, c.inspector,
      qualityCheckStatusLabel(c.status), qcResultLabel(qcResult(c)), dispositionLabel(c.disposition),
      c.notes ?? "", ...c.defects.map((d) => d.reason),
    ].join(" ").toLowerCase().includes(q))
  }, [sorted, query])
  const statusFacets = useMemo(() => computeFacetCounts(queryFiltered, (c) => c.status), [queryFiltered])
  const resultFacets = useMemo(() => computeFacetCounts(queryFiltered, (c) => qcResult(c)), [queryFiltered])
  const filtered = useMemo(
    () => queryFiltered.filter((c) =>
      (statusFilters.length === 0 || statusFilters.includes(c.status)) &&
      (resultFilters.length === 0 || resultFilters.includes(qcResult(c)))),
    [queryFiltered, statusFilters, resultFilters],
  )
  const isFiltered = query.trim().length > 0 || statusFilters.length > 0 || resultFilters.length > 0

  const editingCheck = editingId ? store.checks.find((c) => c.id === editingId) ?? null : null
  const formReadOnly = Boolean(editingCheck && !canEditQualityCheck(editingCheck))
  const selectedWo = form.workOrderId ? woById.get(form.workOrderId) : undefined
  const selectedProduct = form.productItemId ? itemById.get(form.productItemId) : undefined
  const inspectedNum = Number(form.inspected) || 0
  const passedNum = Number(form.passed) || 0
  const failedNum = Number(form.failed) || 0
  const alreadyInspected = selectedWo ? finalizedInspectedForWorkOrder(store.checks, selectedWo.id, editingId ?? undefined) : 0
  const remainingForWo = selectedWo ? Math.max(0, woEffectiveOutput(selectedWo) - alreadyInspected) : null

  function commit(next: QualityCheckStore, success?: string) {
    setStore(next)
    if (!persistQualityCheckStore(next)) toast.error("Could not save — storage may be full")
    else if (success) toast.success(success)
  }
  function resetForm() { setForm(emptyForm()); setEditingId(null) }
  function onSheetOpenChange(open: boolean) { setSheetOpen(open); if (!open) resetForm() }
  function refreshSources() { setItems(loadInventory()); setWorkOrders(loadWorkOrdersSafe()) }

  function openCreate() {
    refreshSources(); setEditingId(null); setForm(emptyForm()); setSheetOpen(true)
  }
  function openEdit(check: QualityCheck) {
    refreshSources(); setEditingId(check.id)
    setForm({
      sourceType: check.sourceType, workOrderId: check.workOrderId ?? "", productItemId: check.productItemId,
      date: check.date, inspected: String(check.inspectedQty), passed: String(check.passedQty), failed: String(check.failedQty),
      inspector: check.inspector, disposition: check.disposition ?? "", notes: check.notes ?? "",
      checklist: check.checklist.map((c) => ({ ...c })),
      defects: check.defects.map((d) => ({ key: d.id, reason: d.reason, qty: String(d.qty), note: d.note ?? "" })),
    })
    setSheetOpen(true)
  }

  function onWorkOrderChange(workOrderId: string) {
    const wo = woById.get(workOrderId)
    setForm((p) => ({ ...p, workOrderId, productItemId: wo?.productItemId ?? p.productItemId }))
  }
  function onSourceChange(sourceType: QualityCheckSource) {
    setForm((p) => ({ ...p, sourceType, workOrderId: sourceType === "work_order" ? p.workOrderId : "", productItemId: sourceType === "work_order" ? p.productItemId : p.productItemId }))
  }

  function buildInput() {
    const wo = form.sourceType === "work_order" ? selectedWo : undefined
    const product = selectedProduct
    return {
      date: form.date,
      sourceType: form.sourceType,
      workOrderId: wo?.id,
      workOrderNumber: wo?.number,
      productItemId: product?.id ?? (wo ? wo.productItemId : form.productItemId),
      productSku: product?.sku ?? wo?.productSku ?? editingCheck?.productSku ?? "",
      productName: product?.name ?? wo?.productName ?? editingCheck?.productName ?? "",
      unit: product?.unit ?? wo?.unit ?? editingCheck?.unit ?? "pcs",
      inspectedQty: inspectedNum, passedQty: passedNum, failedQty: failedNum,
      checklist: form.checklist,
      defects: form.defects.map((d) => ({ id: d.key, reason: d.reason, qty: Number(d.qty) || 0, note: d.note })),
      inspector: form.inspector,
      disposition: (form.disposition || undefined) as QualityCheckDisposition | undefined,
      notes: form.notes,
      producedQty: wo ? woEffectiveOutput(wo) : null,
    }
  }

  function onSave(e: FormEvent) {
    e.preventDefault()
    if (formReadOnly) { toast.error("Finalized and cancelled quality checks are read-only"); return }
    const input = buildInput()
    if (editingId) {
      const r = updateQualityCheck(store, editingId, input)
      if ("error" in r) { toast.error(r.error); return }
      commit(r, "Quality check updated")
    } else {
      const r = createQualityCheck(store, input)
      if ("error" in r) { toast.error(r.error); return }
      commit(r, "Quality check created as draft")
    }
    setSheetOpen(false); resetForm()
  }

  function apply(result: QualityCheckStore | { error: string }, ok: string): boolean {
    if ("error" in result) { toast.error(result.error); return false }
    commit(result, ok); return true
  }
  function onCancel(id: string) {
    if (apply(cancelQualityCheck(store, id), "Quality check cancelled") && editingId === id) {
      // keep sheet open in read-only view of the now-cancelled record
    }
  }
  function onDelete(id: string) {
    if (apply(deleteQualityCheck(store, id), "Quality check deleted") && editingId === id) onSheetOpenChange(false)
  }
  function onBulkDelete(ids: string[]) {
    let next = store, removed = 0
    for (const id of ids) { const r = deleteQualityCheck(next, id); if ("error" in r) continue; next = r; removed += 1 }
    if (removed === 0) { toast.error("Only draft quality checks can be deleted"); return }
    commit(next, `Removed ${removed} quality check${removed > 1 ? "s" : ""}`)
  }

  /** Finalize (optionally saving sheet edits first) + the guarded scrap stock adjustment. */
  function onFinalize(id: string) {
    let working = store
    if (sheetOpen && editingId === id && !formReadOnly) {
      const saved = updateQualityCheck(store, id, buildInput())
      if ("error" in saved) { toast.error(saved.error); return }
      working = saved
    }
    const check = working.checks.find((c) => c.id === id)
    const wo = check?.workOrderId ? woById.get(check.workOrderId) : undefined
    const result = finalizeQualityCheck(working, id, loadInventory(), loadMovementStore(), wo ? woEffectiveOutput(wo) : null)
    if ("error" in result) { toast.error(result.error); return }
    if (result.stockAdjusted) {
      if (!persistInventory(result.inventory)) { toast.error("Could not update inventory — storage may be full"); return }
      persistMovementStore(result.movements)
      setItems(result.inventory)
    }
    commit(result.qualityChecks)
    toast.success(
      result.stockAdjusted
        ? `Finalized — ${fmtQty(result.check.failedQty)} rejected unit${result.check.failedQty === 1 ? "" : "s"} deducted from finished stock (adjustment ${result.check.number})`
        : "Quality check finalized — no stock change",
    )
    if (editingId === id) onSheetOpenChange(false)
  }

  function onExportCsv() {
    const stamp = todayStr()
    if (activeTab === "pass-rate") {
      downloadCsv(`quality-checks-pass-rate-by-product-${stamp}.csv`,
        ["Product", "SKU", "Inspected", "Passed", "Failed", "Pass Rate %"],
        analysis.byProduct.map((r) => [r.productName, r.productSku, r.inspected, r.passed, r.failed, r.passRate.toFixed(1)]),
        { title: "Quality Checks — Pass Rate by Product" })
      toast.success(`Exported ${analysis.byProduct.length} product${analysis.byProduct.length === 1 ? "" : "s"}`)
      return
    }
    if (activeTab === "defect-reasons") {
      downloadCsv(`quality-checks-defect-reasons-${stamp}.csv`,
        ["Defect Reason", "Defective Units", "Entries", "Share %"],
        reasonRows.map((r) => [r.reason, r.qty, r.occurrences, r.share.toFixed(1)]),
        { title: "Quality Checks — Defect Reasons" })
      toast.success(`Exported ${reasonRows.length} defect reason${reasonRows.length === 1 ? "" : "s"}`)
      return
    }
    downloadCsv(`quality-checks-${stamp}.csv`,
      ["QC Number", "Date", "Source", "Work Order", "Product", "SKU", "Inspected", "Passed", "Failed", "Pass Rate %", "Result", "Status", "Inspector", "Disposition", "Stock Adjusted"],
      sorted.map((c) => [
        c.number, c.date, c.sourceType === "work_order" ? "Work Order" : "Standalone", c.workOrderNumber ?? "",
        c.productName, c.productSku, c.inspectedQty, c.passedQty, c.failedQty, passRate(c).toFixed(1),
        qcResultLabel(qcResult(c)), qualityCheckStatusLabel(c.status), c.inspector,
        c.failedQty > 0 ? dispositionLabel(c.disposition) : "", c.stockAdjusted ? "Yes" : "No",
      ]),
      { title: "Quality Checks (Output QC)" })
    toast.success(`Exported all ${sorted.length} quality checks`)
  }

  const columns = useMemo(() => columnHelper.columns([
    ...resourceBaseColumns<QualityCheck>(),
    columnHelper.accessor("number", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="QC #" />,
      cell: ({ row }) => <button type="button" className="text-left font-medium hover:underline" onClick={() => openEdit(row.original)}>{row.original.number}</button>,
    }),
    columnHelper.accessor("date", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Date" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.date}</span>,
    }),
    columnHelper.display({
      id: "workOrder", header: ({ column }) => <ResourceColumnHeader column={column} title="Work Order" />,
      cell: ({ row }) => row.original.workOrderNumber
        ? <span className="font-medium">{row.original.workOrderNumber}</span>
        : <span className="text-muted-foreground">Standalone</span>,
    }),
    columnHelper.display({
      id: "product", header: ({ column }) => <ResourceColumnHeader column={column} title="Product" />,
      cell: ({ row }) => {
        const item = itemById.get(row.original.productItemId)
        return (
          <div className="flex min-w-44 items-center gap-2.5">
            <ItemThumb name={row.original.productName} imageUrl={item ? primaryImage(item) : ""} />
            <div className="grid min-w-0"><span className="truncate font-medium">{row.original.productName}</span><span className="text-xs text-muted-foreground">{row.original.productSku}</span></div>
          </div>
        )
      },
    }),
    columnHelper.display({
      id: "qty", header: ({ column }) => <ResourceColumnHeader column={column} title="Inspected / Passed / Failed" />,
      cell: ({ row }) => (
        <span className="tabular-nums text-muted-foreground">
          {fmtQty(row.original.inspectedQty)} / <span className="text-emerald-700 dark:text-emerald-400">{fmtQty(row.original.passedQty)}</span> / <span className={cn(row.original.failedQty > 0 && "text-destructive")}>{fmtQty(row.original.failedQty)}</span>
        </span>
      ),
    }),
    columnHelper.display({
      id: "passRate", header: ({ column }) => <ResourceColumnHeader column={column} title="Pass Rate" />,
      cell: ({ row }) => <span className="tabular-nums font-medium">{fmtPct(passRate(row.original))}</span>,
    }),
    columnHelper.display({
      id: "result", header: ({ column }) => <ResourceColumnHeader column={column} title="Result" />,
      cell: ({ row }) => <ResultBadge result={qcResult(row.original)} />,
    }),
    columnHelper.accessor("status", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />,
      cell: ({ row }) => (
        <div className="flex flex-wrap items-center gap-1">
          <StatusBadge status={row.original.status} />
          {row.original.stockAdjusted ? <Badge variant="outline" className="px-1.5 text-[10px]">Stock adjusted</Badge> : null}
        </div>
      ),
    }),
    columnHelper.accessor("inspector", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Inspector" />,
      cell: ({ row }) => <span className="text-muted-foreground">{row.original.inspector || "—"}</span>,
    }),
    columnHelper.display({
      id: "disposition", header: ({ column }) => <ResourceColumnHeader column={column} title="Disposition" />,
      cell: ({ row }) => <span className="text-muted-foreground">{row.original.failedQty > 0 ? dispositionLabel(row.original.disposition) : "—"}</span>,
    }),
    columnHelper.display({
      id: "actions",
      cell: ({ row }) => {
        const c = row.original
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}><EllipsisVerticalIcon /><span className="sr-only">Open menu</span></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={() => openEdit(c)}>{canEditQualityCheck(c) ? "Edit" : "View details"}</DropdownMenuItem>
              {canFinalizeQualityCheck(c) ? <DropdownMenuItem onClick={() => onFinalize(c.id)}><ShieldCheckIcon className="size-3.5" />Finalize</DropdownMenuItem> : null}
              {canCancelQualityCheck(c) ? <DropdownMenuItem onClick={() => onCancel(c.id)}><XCircleIcon className="size-3.5" />Cancel</DropdownMenuItem> : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={!canDeleteQualityCheck(c)} onClick={() => onDelete(c.id)}>Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    }),
  ]), [store, items, workOrders]) // eslint-disable-line react-hooks/exhaustive-deps

  const productColumns = useMemo(() => productColumnHelper.columns([
    ...resourceBaseColumns<ProductDefectSummary>(),
    productColumnHelper.display({
      id: "product", header: ({ column }) => <ResourceColumnHeader column={column} title="Product" />,
      cell: ({ row }) => {
        const item = itemById.get(row.original.productItemId)
        return (
          <div className="flex min-w-44 items-center gap-2.5">
            <ItemThumb name={row.original.productName} imageUrl={item ? primaryImage(item) : ""} />
            <div className="grid min-w-0"><span className="truncate font-medium">{row.original.productName}</span><span className="text-xs text-muted-foreground">{row.original.productSku}</span></div>
          </div>
        )
      },
    }),
    productColumnHelper.accessor("inspected", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Inspected" />,
      cell: ({ row }) => <span className="tabular-nums">{fmtQty(row.original.inspected)}</span>,
    }),
    productColumnHelper.accessor("passed", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Passed" />,
      cell: ({ row }) => <span className="tabular-nums text-emerald-700 dark:text-emerald-400">{fmtQty(row.original.passed)}</span>,
    }),
    productColumnHelper.accessor("failed", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Failed" />,
      cell: ({ row }) => <span className={cn("tabular-nums", row.original.failed > 0 && "text-destructive")}>{fmtQty(row.original.failed)}</span>,
    }),
    productColumnHelper.accessor("passRate", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Pass Rate" />,
      cell: ({ row }) => <span className="tabular-nums font-medium">{fmtPct(row.original.passRate)}</span>,
    }),
  ]), [items]) // eslint-disable-line react-hooks/exhaustive-deps

  const reasonColumns = useMemo(() => reasonColumnHelper.columns([
    ...resourceBaseColumns<DefectReasonRow>(),
    reasonColumnHelper.accessor("reason", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Defect Reason" />,
      cell: ({ row }) => <span className="font-medium">{row.original.reason}</span>,
    }),
    reasonColumnHelper.accessor("qty", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Defective Units" />,
      cell: ({ row }) => <span className="tabular-nums">{fmtQty(row.original.qty)}</span>,
    }),
    reasonColumnHelper.accessor("occurrences", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Entries" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.occurrences}</span>,
    }),
    reasonColumnHelper.accessor("share", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Share" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{fmtPct(row.original.share)}</span>,
    }),
  ]), [])

  const summaryCards = [
    { label: "Inspections This Month", value: String(summary.inspectionsThisMonth), hint: "excluding cancelled", icon: ClipboardCheckIcon },
    { label: "Units Inspected", value: fmtQty(summary.unitsInspected), hint: "finalized checks, all time", icon: ShieldCheckIcon },
    { label: "Overall Pass Rate", value: fmtPct(summary.overallPassRate), hint: "finalized checks only", icon: CheckCircle2Icon },
    {
      label: "Failed Units This Month", value: fmtQty(summary.failedThisMonth),
      hint: summary.scrapAdjustedThisMonth > 0 ? `${fmtQty(summary.scrapAdjustedThisMonth)} units scrap-adjusted out of stock` : "no scrap adjustments this month",
      icon: XCircleIcon,
    },
  ]

  const quantitiesValid = inspectedNum > 0 && passedNum + failedNum === inspectedNum

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">Quality Checks</h2>
              <p className="text-sm text-muted-foreground">Output QC — inspect finished production against work orders (or standalone), record defects, and finalize results, offline in localStorage.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={onExportCsv}><DownloadIcon />Export CSV</Button>
              <Button size="sm" onClick={openCreate}><PlusIcon />New Quality Check</Button>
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
              <TabsTrigger value="inspections">Inspections<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{filtered.length}</Badge></TabsTrigger>
              <TabsTrigger value="pass-rate">Pass Rate by Product<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{analysis.byProduct.length}</Badge></TabsTrigger>
              <TabsTrigger value="defect-reasons">Defect Reasons<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{reasonRows.length}</Badge></TabsTrigger>
            </TabsList>

            <TabsContent value="inspections" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">Draft → finalize to lock the result; Scrap deducts failed units from stock once.</p>
                <ResourceDataTable
                  data={filtered} columns={columns}
                  searchValue={query} onSearchChange={setQuery}
                  searchPlaceholder="Search QC, work order, product, SKU, inspector…"
                  batchEntityName="quality check" onBatchDelete={onBulkDelete}
                  addLabel="New Quality Check" onAddClick={openCreate}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter title="Status" options={QUALITY_CHECK_STATUSES} value={statusFilters} onValueChange={setStatusFilters} facets={statusFacets} />
                      <DataTableFacetedFilter title="Result" options={QUALITY_CHECK_RESULTS} value={resultFilters} onValueChange={setResultFilters} facets={resultFacets} />
                      {isFiltered ? <DataTableToolbarReset onReset={() => { setQuery(""); setStatusFilters([]); setResultFilters([]) }} /> : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>

            <TabsContent value="pass-rate" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">{analysis.byProduct.length > 0 ? "Aggregated from finalized quality checks only." : "No finalized quality checks yet."}</p>
                <ResourceDataTable data={analysis.byProduct} columns={productColumns} getRowId={(r) => r.id} />
              </div>
            </TabsContent>

            <TabsContent value="defect-reasons" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">{totalDefectQty > 0 ? `${fmtQty(totalDefectQty)} defective units across finalized checks.` : "No defects recorded on finalized checks yet."}</p>
                <ResourceDataTable data={reasonRows} columns={reasonColumns} getRowId={(r) => r.reason} />
              </div>
            </TabsContent>
          </Tabs>

          <p className="text-xs text-muted-foreground">
            Work Orders already receive produced units into stock when they complete, so QC never adds stock. On finalize, only a Scrap disposition deducts the failed units (signed Adjustment movement, ref = QC number, guarded so it can never run twice); a finalized check with that adjustment cannot be cancelled. Stored in localStorage ({QUALITY_CHECK_STORAGE_KEY}).
          </p>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={sheetOpen} onOpenChange={onSheetOpenChange}
        title={editingId ? (formReadOnly ? "View Quality Check" : "Edit Quality Check") : "New Quality Check"}
        description={formReadOnly ? "Finalized and cancelled quality checks are read-only." : "Inspect finished output, record the checklist and defects, then finalize."}
        footer={formReadOnly ? (
          <Button type="button" variant="outline" className="w-full" onClick={() => onSheetOpenChange(false)}>Close</Button>
        ) : (
          <CreateSheetSubmit form="quality-check-form"><PlusIcon />{editingId ? "Save changes" : "Create Quality Check"}</CreateSheetSubmit>
        )}
      >
        <form id="quality-check-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
          {editingCheck ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{editingCheck.number}</span>
              <StatusBadge status={editingCheck.status} />
              <ResultBadge result={qcResult(editingCheck)} />
              {editingCheck.stockAdjusted ? <Badge variant="outline" className="px-1.5 text-[10px]">Stock adjusted</Badge> : null}
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label>Source</Label>
              <Select value={form.sourceType} onValueChange={(v) => onSourceChange(v as QualityCheckSource)} disabled={formReadOnly}>
                <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="work_order">Work Order</SelectItem>
                  <SelectItem value="standalone">Standalone</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="qc-date">Date</Label>
              <Input id="qc-date" type="date" className="min-w-0" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} disabled={formReadOnly} />
            </div>
          </div>

          {form.sourceType === "work_order" ? (
            <div className="grid min-w-0 gap-2">
              <Label>Work Order</Label>
              <Select value={form.workOrderId || undefined} onValueChange={onWorkOrderChange} disabled={formReadOnly}>
                <SelectTrigger className="w-full min-w-0" title={selectedWo ? `${selectedWo.number} · ${selectedWo.productName}` : undefined}><SelectValue placeholder="Select a completed / in-progress work order…" /></SelectTrigger>
                <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]">
                  {eligibleWorkOrders.map((wo) => (
                    <SelectItem key={wo.id} value={wo.id} title={`${wo.number} · ${wo.productName}`}>{truncateLabel(`${wo.number} · ${wo.productName} · ${wo.status === "completed" ? "Completed" : "In Progress"}`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {eligibleWorkOrders.length === 0 ? <p className="text-xs text-muted-foreground">No completed or in-progress work orders yet — use a standalone inspection instead.</p> : null}
              {selectedWo ? (
                <p className="text-xs tabular-nums text-muted-foreground">
                  Output {fmtQty(woEffectiveOutput(selectedWo))} {selectedWo.unit} · already inspected (finalized) {fmtQty(alreadyInspected)} · remaining {fmtQty(remainingForWo ?? 0)}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="grid min-w-0 gap-2">
              <Label>Product</Label>
              <Select value={form.productItemId || undefined} onValueChange={(v) => setForm((p) => ({ ...p, productItemId: v }))} disabled={formReadOnly}>
                <SelectTrigger className="w-full min-w-0" title={selectedProduct ? `${selectedProduct.sku} · ${selectedProduct.name}` : undefined}><SelectValue placeholder="Select an inventory item…" /></SelectTrigger>
                <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]">
                  {items.filter((i) => i.status !== "archived").map((item) => (
                    <SelectItem key={item.id} value={item.id} title={`${item.sku} · ${item.name}`}>{truncateLabel(`${item.sku} · ${item.name}`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {(selectedProduct || (form.sourceType === "work_order" && selectedWo)) ? (
            <div className="flex min-w-0 items-center gap-2.5">
              <ItemThumb name={selectedProduct?.name ?? selectedWo!.productName} imageUrl={selectedProduct ? primaryImage(selectedProduct) : ""} />
              <p className="min-w-0 truncate text-xs text-muted-foreground" title={selectedProduct?.name ?? selectedWo!.productName}>
                {selectedProduct ? `${selectedProduct.sku} · stock ${fmtQty(selectedProduct.quantity)} ${selectedProduct.unit}` : `${selectedWo!.productSku} · ${selectedWo!.productName}`}
              </p>
            </div>
          ) : null}

          <div className="grid grid-cols-3 gap-2 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-1.5"><Label htmlFor="qc-inspected" className="text-xs">Inspected</Label><Input id="qc-inspected" type="number" min={0} step="any" inputMode="decimal" className="min-w-0" value={form.inspected} onChange={(e) => setForm((p) => ({ ...p, inspected: e.target.value }))} disabled={formReadOnly} /></div>
            <div className="grid min-w-0 gap-1.5"><Label htmlFor="qc-passed" className="text-xs">Passed</Label><Input id="qc-passed" type="number" min={0} step="any" inputMode="decimal" className="min-w-0" value={form.passed} onChange={(e) => setForm((p) => ({ ...p, passed: e.target.value }))} disabled={formReadOnly} /></div>
            <div className="grid min-w-0 gap-1.5"><Label htmlFor="qc-failed" className="text-xs">Failed</Label><Input id="qc-failed" type="number" min={0} step="any" inputMode="decimal" className="min-w-0" value={form.failed} onChange={(e) => setForm((p) => ({ ...p, failed: e.target.value }))} disabled={formReadOnly} /></div>
          </div>
          <p className={cn("text-xs tabular-nums", form.inspected && !quantitiesValid ? "text-destructive" : "text-muted-foreground")}>
            {form.inspected
              ? quantitiesValid
                ? `Pass rate ${fmtPct(inspectedNum > 0 ? (passedNum / inspectedNum) * 100 : 0)} · result ${qcResultLabel(qcResult({ passedQty: passedNum, failedQty: failedNum }))}`
                : "Passed + failed must equal inspected."
              : "Passed + failed must equal inspected."}
            {remainingForWo !== null && inspectedNum > remainingForWo ? ` Exceeds the remaining ${fmtQty(remainingForWo)} units for this work order.` : ""}
          </p>

          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label>Inspector</Label>
              <Select value={form.inspector || undefined} onValueChange={(v) => setForm((p) => ({ ...p, inspector: v }))} disabled={formReadOnly}>
                <SelectTrigger className="w-full min-w-0"><SelectValue placeholder="Inspector" /></SelectTrigger>
                <SelectContent>{QC_INSPECTORS.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {failedNum > 0 ? (
              <div className="grid min-w-0 gap-2">
                <Label>Disposition (failed units)</Label>
                <Select value={form.disposition || undefined} onValueChange={(v) => setForm((p) => ({ ...p, disposition: v }))} disabled={formReadOnly}>
                  <SelectTrigger className="w-full min-w-0"><SelectValue placeholder="Select disposition…" /></SelectTrigger>
                  <SelectContent>{QUALITY_CHECK_DISPOSITIONS.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            ) : null}
          </div>
          {failedNum > 0 && form.disposition === "scrap" ? (
            <p className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-muted-foreground">
              On finalize, {fmtQty(failedNum)} failed unit{failedNum === 1 ? "" : "s"} will be deducted from finished stock (adjustment, ref = QC number). This happens exactly once and blocks if stock is short. Rework / Use as-is never change stock.
            </p>
          ) : null}

          <div className="grid min-w-0 gap-2">
            <Label>Checklist</Label>
            <div className="grid gap-1.5">
              {form.checklist.map((item) => (
                <div key={item.id} className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm" title={item.label}>{item.label}</span>
                  <Select
                    value={item.result}
                    onValueChange={(v) => setForm((p) => ({ ...p, checklist: p.checklist.map((c) => (c.id === item.id ? { ...c, result: v as ChecklistItem["result"] } : c)) }))}
                    disabled={formReadOnly}
                  >
                    <SelectTrigger className="w-28 shrink-0"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="pass">Pass</SelectItem>
                      <SelectItem value="fail">Fail</SelectItem>
                      <SelectItem value="na">N/A</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Preset: {CHECKLIST_LABELS.join(" · ")}.</p>
          </div>

          <div className="grid min-w-0 gap-2">
            <div className="flex items-center justify-between gap-2">
              <Label>Defects</Label>
              {!formReadOnly ? (
                <Button type="button" variant="outline" size="sm" onClick={() => setForm((p) => ({ ...p, defects: [...p.defects, { key: newKey(), reason: DEFECT_REASONS[0], qty: "1", note: "" }] }))}><PlusIcon />Add defect</Button>
              ) : null}
            </div>
            {form.defects.length === 0 ? (
              <p className="rounded-lg border border-dashed p-3 text-center text-sm text-muted-foreground">No defects recorded.</p>
            ) : form.defects.map((defect) => (
              <div key={defect.key} className="grid min-w-0 gap-2 rounded-lg border p-3">
                <div className="grid grid-cols-[1fr_5rem_auto] gap-2 [&>*]:min-w-0">
                  <Select value={defect.reason || undefined} onValueChange={(v) => setForm((p) => ({ ...p, defects: p.defects.map((d) => (d.key === defect.key ? { ...d, reason: v } : d)) }))} disabled={formReadOnly}>
                    <SelectTrigger className="w-full min-w-0"><SelectValue placeholder="Reason" /></SelectTrigger>
                    <SelectContent>{DEFECT_REASONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
                  </Select>
                  <Input type="number" min={0} step="any" inputMode="decimal" aria-label="Defect qty" value={defect.qty} onChange={(e) => setForm((p) => ({ ...p, defects: p.defects.map((d) => (d.key === defect.key ? { ...d, qty: e.target.value } : d)) }))} disabled={formReadOnly} />
                  {!formReadOnly ? (
                    <Button type="button" variant="ghost" size="icon" className="size-9 shrink-0 text-muted-foreground" onClick={() => setForm((p) => ({ ...p, defects: p.defects.filter((d) => d.key !== defect.key) }))}><Trash2Icon className="size-3.5" /><span className="sr-only">Remove defect</span></Button>
                  ) : null}
                </div>
                <Input placeholder="Note (optional)" value={defect.note} onChange={(e) => setForm((p) => ({ ...p, defects: p.defects.map((d) => (d.key === defect.key ? { ...d, note: e.target.value } : d)) }))} disabled={formReadOnly} />
              </div>
            ))}
          </div>

          <div className="grid min-w-0 gap-2">
            <Label htmlFor="qc-notes">Notes</Label>
            <Textarea id="qc-notes" className="max-h-24 min-w-0 resize-y overflow-y-auto" value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} placeholder="Optional notes" rows={2} disabled={formReadOnly} />
          </div>

          {editingCheck && !formReadOnly ? (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              {canFinalizeQualityCheck(editingCheck) ? <Button type="button" variant="outline" size="sm" onClick={() => onFinalize(editingCheck.id)}><ShieldCheckIcon />Finalize</Button> : null}
              {canCancelQualityCheck(editingCheck) ? <Button type="button" variant="outline" size="sm" onClick={() => onCancel(editingCheck.id)}><XCircleIcon />Cancel QC</Button> : null}
              {canDeleteQualityCheck(editingCheck) ? <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={() => onDelete(editingCheck.id)}><Trash2Icon />Delete</Button> : null}
            </div>
          ) : null}
          {editingCheck?.status === "finalized" ? (
            <p className="text-xs text-muted-foreground">
              Finalized{editingCheck.finalizedAt ? ` ${editingCheck.finalizedAt.slice(0, 10)}` : ""}.
              {editingCheck.stockAdjusted ? " Scrap stock adjustment was applied at finalize and cannot be reversed here — this check cannot be cancelled." : " No stock adjustment was applied."}
            </p>
          ) : null}
        </form>
      </CreateSheet>
    </div>
  )
}
