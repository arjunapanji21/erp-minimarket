"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  CheckCircle2Icon,
  DownloadIcon,
  EllipsisVerticalIcon,
  FactoryIcon,
  FileTextIcon,
  HandIcon,
  PackageCheckIcon,
  PlusIcon,
  PrinterIcon,
  Trash2Icon,
  WarehouseIcon,
  XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import { CompanyPrintHeader } from "@/components/company-print-header"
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
import { Textarea } from "@starter/ui/textarea"
import { INVENTORY_STORAGE_KEY, INVENTORY_UPDATED_EVENT, loadInventory, type InventoryItem } from "@/lib/inventory-store"
import {
  canCancelIssuance, canDeleteIssuance, canEditIssuance, canPostIssuance,
  cancelIssuance, createIssuance, deleteIssuance, fmtMiQty, issuanceQtySummary,
  issuedQtyByItemForWo, linesFromWorkOrder, loadMaterialIssuanceStore,
  MATERIAL_ISSUANCE_STATUSES, MATERIAL_ISSUANCE_STORAGE_KEY, MATERIAL_ISSUANCE_UPDATED_EVENT,
  materialIssuanceStatusLabel, materialIssuanceTypeLabel, nextIssuanceNumber,
  openWorkOrderNeeds, persistMaterialIssuanceStore, postIssuance,
  remainingQtyForWoLine, sortIssuancesNewestFirst, summarizeIssuances, updateIssuance,
  type MaterialIssuance, type MaterialIssuanceStatus, type MaterialIssuanceStore,
  type MaterialIssuanceType,
} from "@/lib/material-issuance-store"
import {
  loadWorkOrderStore, WORK_ORDER_STORAGE_KEY, WORK_ORDER_UPDATED_EVENT,
  type WorkOrder,
} from "@/lib/work-order-store"
import { downloadCsv } from "@/lib/valuation-store"
import { cn } from "@/lib/utils"
import { businessDate } from "@/lib/business-day"

const columnHelper = createResourceColumnHelper<MaterialIssuance>()
const NONE_WO = "__none__"

function loadWorkOrdersSafe(): WorkOrder[] {
  try { return loadWorkOrderStore().orders } catch { return [] }
}

type LineForm = {
  key: string; id?: string; itemId: string; sku: string; name: string; unit: string
  requiredQty?: number; issuedQty: string; reason: string
}
type FormState = {
  number: string; type: MaterialIssuanceType; workOrderId: string
  date: string; issuedBy: string; receivedBy: string; notes: string; lines: LineForm[]
}

let seq = 0
const newKey = () => `line_${++seq}_${Date.now().toString(36)}`
function truncateLabel(text: string, max = 36): string {
  const t = text.trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}
function emptyForm(number = ""): FormState {
  return {
    number, type: "work-order", workOrderId: NONE_WO,
    date: businessDate(new Date()),
    issuedBy: "Warehouse Admin", receivedBy: "", notes: "", lines: [],
  }
}

function StatusBadge({ status }: { status: MaterialIssuanceStatus }) {
  if (status === "issued")
    return <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"><PackageCheckIcon className="size-3.5" />{materialIssuanceStatusLabel(status)}</Badge>
  if (status === "cancelled")
    return <Badge variant="outline" className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"><XCircleIcon className="size-3.5" />{materialIssuanceStatusLabel(status)}</Badge>
  return <Badge variant="secondary" className="gap-1 px-1.5"><FileTextIcon className="size-3.5" />{materialIssuanceStatusLabel(status)}</Badge>
}

/** Bukti Pengeluaran Bahan — only this root is visible when printing. */
function IssuancePrintDocument({ doc }: { doc: MaterialIssuance }) {
  const rows = doc.lines.filter((l) => l.issuedQty > 0)
  const shown = rows.length > 0 ? rows : doc.lines
  return (
    <div data-print-root className="hidden print:block">
      <CompanyPrintHeader title="Bukti Pengeluaran Bahan / Material Issue Slip" subtitle={`${doc.number} · ${materialIssuanceStatusLabel(doc.status)}`} />
      <div className="flex flex-col gap-5 text-sm">
        <div className="flex items-start justify-between gap-6">
          <div>
            <p className="text-xs tracking-wide text-muted-foreground uppercase">Material Issuance</p>
            <p className="text-xl font-semibold">{doc.number}</p>
            <p className="text-xs text-muted-foreground">Date: {doc.date} · Type: {materialIssuanceTypeLabel(doc.type)}</p>
            {doc.type === "work-order" ? (
              <p className="text-xs text-muted-foreground">
                WO ref: {doc.workOrderNumber ?? "—"}{doc.productName ? ` · ${doc.productName}` : ""}
              </p>
            ) : null}
          </div>
          <div className="max-w-72 text-right">
            <p className="text-xs tracking-wide text-muted-foreground uppercase">Handover</p>
            <p className="font-semibold">{doc.receivedBy || "—"}</p>
            <p className="text-xs text-muted-foreground">Issued by {doc.issuedBy || "—"} (Warehouse → Production)</p>
          </div>
        </div>

        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b-2 text-left text-xs tracking-wide uppercase">
              <th className="py-2 pr-2">#</th>
              <th className="py-2 pr-2">Item</th>
              {doc.type === "work-order" ? <th className="py-2 pr-2 text-right">Required</th> : null}
              <th className="py-2 pr-2 text-right">Qty issued</th>
              <th className="py-2">Unit</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((line, i) => (
              <tr key={line.id} className="border-b align-top">
                <td className="py-2 pr-2 tabular-nums">{i + 1}</td>
                <td className="py-2 pr-2">
                  <span className="font-medium">{line.name}</span>
                  <span className="block text-xs text-muted-foreground">{line.sku}{line.reason ? ` · ${line.reason}` : ""}</span>
                </td>
                {doc.type === "work-order" ? (
                  <td className="py-2 pr-2 text-right tabular-nums">{line.requiredQty !== undefined ? fmtMiQty(line.requiredQty) : "—"}</td>
                ) : null}
                <td className="py-2 pr-2 text-right tabular-nums">{fmtMiQty(line.issuedQty)}</td>
                <td className="py-2">{line.unit}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {doc.notes ? (
          <div><p className="font-semibold">Notes</p><p className="whitespace-pre-line">{doc.notes}</p></div>
        ) : null}
        <p className="text-xs text-muted-foreground">
          This slip records warehouse handover to production. Stock is consumed when the Work Order completes.
        </p>

        <div className="mt-6 grid grid-cols-2 gap-6 text-center text-xs text-muted-foreground">
          <div><div className="mb-10 border-b" /><p>Warehouse{doc.issuedBy ? ` — ${doc.issuedBy}` : ""}</p></div>
          <div><div className="mb-10 border-b" /><p>Receiver{doc.receivedBy ? ` — ${doc.receivedBy}` : ""} (name / signature / date)</p></div>
        </div>
      </div>
    </div>
  )
}

export function MaterialIssuancePage() {
  const [store, setStore] = useState<MaterialIssuanceStore>({ issuances: [] })
  const [items, setItems] = useState<InventoryItem[]>([])
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([])
  const [woAvailable, setWoAvailable] = useState(false)
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(() => emptyForm())
  const [picker, setPicker] = useState("")
  const [printing, setPrinting] = useState<MaterialIssuance | null>(null)

  function refreshSources() {
    setItems(loadInventory())
    try {
      setWorkOrders(loadWorkOrderStore().orders)
      setWoAvailable(true)
    } catch { setWorkOrders([]); setWoAvailable(false) }
  }

  useEffect(() => { setStore(loadMaterialIssuanceStore()); refreshSources() }, [])
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === MATERIAL_ISSUANCE_STORAGE_KEY || e.key === null) setStore(loadMaterialIssuanceStore())
      if (e.key === INVENTORY_STORAGE_KEY || e.key === WORK_ORDER_STORAGE_KEY || e.key === null) refreshSources()
    }
    const onLocal = () => refreshSources()
    const onMi = () => setStore(loadMaterialIssuanceStore())
    const onAfterPrint = () => setPrinting(null)
    window.addEventListener("storage", onStorage)
    window.addEventListener(INVENTORY_UPDATED_EVENT, onLocal)
    window.addEventListener(WORK_ORDER_UPDATED_EVENT, onLocal)
    window.addEventListener(MATERIAL_ISSUANCE_UPDATED_EVENT, onMi)
    window.addEventListener("afterprint", onAfterPrint)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener(INVENTORY_UPDATED_EVENT, onLocal)
      window.removeEventListener(WORK_ORDER_UPDATED_EVENT, onLocal)
      window.removeEventListener(MATERIAL_ISSUANCE_UPDATED_EVENT, onMi)
      window.removeEventListener("afterprint", onAfterPrint)
    }
  }, [])

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const stockByItemId = useMemo(
    () => new Map(items.map((i) => [i.id, Math.max(0, i.quantity)])),
    [items],
  )
  const inProgressWos = useMemo(() => workOrders.filter((w) => w.status === "in_progress"), [workOrders])
  const openNeeds = useMemo(
    () => (woAvailable ? openWorkOrderNeeds(store.issuances, workOrders) : []),
    [store.issuances, workOrders, woAvailable],
  )
  const summary = useMemo(() => summarizeIssuances(store.issuances, openNeeds), [store.issuances, openNeeds])
  const sorted = useMemo(() => sortIssuancesNewestFirst(store.issuances), [store.issuances])
  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter((d) =>
      [d.number, d.workOrderNumber ?? "", d.productName ?? "", d.issuedBy, d.receivedBy,
        materialIssuanceStatusLabel(d.status), materialIssuanceTypeLabel(d.type), d.notes ?? ""]
        .join(" ").toLowerCase().includes(q) ||
      d.lines.some((l) => l.name.toLowerCase().includes(q) || l.sku.toLowerCase().includes(q)),
    )
  }, [sorted, query])
  const statusFacets = useMemo(() => computeFacetCounts(queryFiltered, (d) => d.status), [queryFiltered])
  const filtered = useMemo(
    () => queryFiltered.filter((d) => statusFilters.length === 0 || statusFilters.includes(d.status)),
    [queryFiltered, statusFilters],
  )
  const isFiltered = query.trim().length > 0 || statusFilters.length > 0

  const editing = editingId ? store.issuances.find((d) => d.id === editingId) ?? null : null
  const formReadOnly = Boolean(editing && !canEditIssuance(editing.status))
  const selectedWo = form.workOrderId !== NONE_WO
    ? workOrders.find((w) => w.id === form.workOrderId) ?? null
    : null
  const chosenIds = useMemo(() => new Set(form.lines.map((l) => l.itemId).filter(Boolean)), [form.lines])

  // Already-issued (posted) per item for the form's WO, excluding the doc being edited if it were posted.
  const alreadyIssuedForForm = useMemo(() => {
    if (form.type !== "work-order" || form.workOrderId === NONE_WO) return new Map<string, number>()
    return issuedQtyByItemForWo(store.issuances, form.workOrderId, editingId ?? undefined)
  }, [store.issuances, form.type, form.workOrderId, editingId])

  function commit(next: MaterialIssuanceStore, success?: string) {
    setStore(next)
    if (!persistMaterialIssuanceStore(next)) toast.error("Could not save — storage may be full")
    else if (success) toast.success(success)
  }
  function apply(result: MaterialIssuanceStore | { error: string }, ok: string): boolean {
    if ("error" in result) { toast.error(result.error); return false }
    commit(result, ok); return true
  }
  function resetForm() { setForm(emptyForm(nextIssuanceNumber(store.issuances))); setEditingId(null); setPicker("") }
  function onSheetOpenChange(open: boolean) { setSheetOpen(open); if (!open) resetForm() }
  function openCreate() {
    refreshSources(); setEditingId(null); setPicker("")
    setForm(emptyForm(nextIssuanceNumber(store.issuances)))
    setSheetOpen(true)
  }

  function seedLinesFromWo(wo: WorkOrder): LineForm[] {
    const already = issuedQtyByItemForWo(store.issuances, wo.id, editingId ?? undefined)
    return linesFromWorkOrder(wo, already).map((l) => ({
      key: newKey(), id: l.id, itemId: l.itemId, sku: l.sku, name: l.name, unit: l.unit,
      requiredQty: l.requiredQty, issuedQty: String(l.issuedQty), reason: "",
    }))
  }

  function openEdit(doc: MaterialIssuance) {
    refreshSources(); setEditingId(doc.id); setPicker("")
    setForm({
      number: doc.number, type: doc.type,
      workOrderId: doc.workOrderId ?? NONE_WO,
      date: doc.date, issuedBy: doc.issuedBy, receivedBy: doc.receivedBy,
      notes: doc.notes ?? "",
      lines: doc.lines.map((l) => ({
        key: newKey(), id: l.id, itemId: l.itemId, sku: l.sku, name: l.name, unit: l.unit,
        requiredQty: l.requiredQty, issuedQty: String(l.issuedQty), reason: l.reason ?? "",
      })),
    })
    setSheetOpen(true)
  }

  function onTypeChange(type: MaterialIssuanceType) {
    setForm((prev) => ({
      ...prev, type, workOrderId: NONE_WO, receivedBy: type === "manual" ? prev.receivedBy : prev.receivedBy, lines: [],
    }))
    setPicker("")
  }

  function onWoChange(woId: string) {
    if (woId === NONE_WO) { setForm((prev) => ({ ...prev, workOrderId: NONE_WO, lines: [] })); return }
    const wo = workOrders.find((w) => w.id === woId) ?? loadWorkOrdersSafe().find((w) => w.id === woId)
    if (!wo) { setForm((prev) => ({ ...prev, workOrderId: woId })); return }
    setForm((prev) => ({
      ...prev, workOrderId: woId,
      receivedBy: prev.receivedBy || wo.owner || "",
      lines: seedLinesFromWo(wo),
    }))
  }

  function addManualLine(itemId: string) {
    const item = itemById.get(itemId)
    if (!item) return
    if (chosenIds.has(item.id)) { toast.error(`${item.name} is already on this issuance — increase its quantity instead`); return }
    setForm((prev) => ({
      ...prev,
      lines: [...prev.lines, {
        key: newKey(), itemId: item.id, sku: item.sku, name: item.name, unit: item.unit,
        issuedQty: "1", reason: "",
      }],
    }))
    setPicker("")
  }

  function updateLine(key: string, patch: Partial<Omit<LineForm, "key">>) {
    setForm((prev) => ({ ...prev, lines: prev.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }))
  }

  function buildInput() {
    const wo = form.type === "work-order" ? selectedWo : null
    return {
      number: form.number,
      type: form.type,
      workOrderId: wo?.id ?? (form.type === "work-order" && editing?.workOrderId ? editing.workOrderId : undefined),
      workOrderNumber: wo?.number ?? editing?.workOrderNumber,
      productName: wo?.productName ?? editing?.productName,
      date: form.date, issuedBy: form.issuedBy, receivedBy: form.receivedBy, notes: form.notes,
      lines: form.lines.map((l) => ({
        id: l.id, itemId: l.itemId, sku: l.sku, name: l.name, unit: l.unit,
        requiredQty: l.requiredQty, issuedQty: Number(l.issuedQty) || 0,
        reason: form.type === "manual" ? l.reason : undefined,
      })),
    }
  }

  function onSave(e: FormEvent) {
    e.preventDefault()
    if (formReadOnly) { toast.error("Issued and cancelled issuances are view-only"); return }
    const input = buildInput()
    if (editingId) {
      if (apply(updateIssuance(store, editingId, input), "Material issuance updated")) { setSheetOpen(false); resetForm() }
    } else {
      if (apply(createIssuance(store, input), "Material issuance created as draft")) { setSheetOpen(false); resetForm() }
    }
  }

  function onPost(id: string): boolean {
    // Fresh stock snapshot so the availability block uses current global qty.
    const freshStock = new Map(loadInventory().map((i) => [i.id, Math.max(0, i.quantity)]))
    return apply(
      postIssuance(store, id, freshStock),
      "Issuance posted — handover recorded. Stock is consumed when the Work Order completes.",
    )
  }
  function onCancel(id: string): boolean {
    return apply(cancelIssuance(store, id), "Material issuance cancelled")
  }
  function onDelete(id: string) {
    if (apply(deleteIssuance(store, id), "Material issuance removed") && editingId === id) onSheetOpenChange(false)
  }
  function onBulkDelete(ids: string[]) {
    let next = store, removed = 0
    for (const id of ids) { const r = deleteIssuance(next, id); if ("error" in r) continue; next = r; removed += 1 }
    if (removed === 0) { toast.error("Only draft issuances can be deleted"); return }
    commit(next, `Removed ${removed} issuance${removed > 1 ? "s" : ""}`)
  }
  async function onPrint(doc: MaterialIssuance) {
    if (sheetOpen) onSheetOpenChange(false)
    const { flushSync } = await import("react-dom")
    const { printPrintRootAfterPaint } = await import("@/lib/browser-print")
    flushSync(() => setPrinting(doc))
    toast.message("Membuka dialog cetak…", { description: `${doc.number} — slip pengeluaran barang.` })
    const result = await printPrintRootAfterPaint({
      title: `Material Issuance ${doc.number}`,
      getRoot: () => document.querySelector("[data-print-root]"),
    })
    if (!result.ok) {
      toast.error(result.error)
      setPrinting(null)
    } else if (result.mode !== "same-window") {
      window.setTimeout(() => setPrinting(null), 800)
    }
  }
  function onExportCsv() {
    const stamp = businessDate(new Date())
    downloadCsv(`material-issuances-${stamp}.csv`,
      ["Number", "Date", "Type", "Work Order", "Product", "Issued By", "Received By", "Status", "Items", "Total Qty", "Notes"],
      sorted.map((d) => [
        d.number, d.date, materialIssuanceTypeLabel(d.type), d.workOrderNumber ?? "", d.productName ?? "",
        d.issuedBy, d.receivedBy, materialIssuanceStatusLabel(d.status), d.lines.length,
        fmtMiQty(d.lines.reduce((s, l) => s + Math.max(0, l.issuedQty), 0)), d.notes ?? "",
      ]),
      { title: "Material Issuance" })
    toast.success(`Exported all ${sorted.length} issuances`)
  }

  const woSelectOptions = useMemo(() => {
    const map = new Map<string, WorkOrder>()
    for (const w of inProgressWos) map.set(w.id, w)
    // Keep the linked WO visible when editing/viewing even if it left In Progress.
    if (form.workOrderId !== NONE_WO && !map.has(form.workOrderId)) {
      const linked = workOrders.find((w) => w.id === form.workOrderId)
      if (linked) map.set(linked.id, linked)
    }
    return [...map.values()]
  }, [inProgressWos, workOrders, form.workOrderId])

  const columns = useMemo(() => columnHelper.columns([
    ...resourceBaseColumns<MaterialIssuance>(),
    columnHelper.accessor("number", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="MI #" />,
      cell: ({ row }) => (
        <button type="button" className="text-left font-medium hover:underline" onClick={() => openEdit(row.original)}>{row.original.number}</button>
      ),
    }),
    columnHelper.accessor("date", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Date" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.date}</span>,
    }),
    columnHelper.display({
      id: "ref", header: ({ column }) => <ResourceColumnHeader column={column} title="Reference" />,
      cell: ({ row }) => {
        const d = row.original
        if (d.type === "manual")
          return <div className="grid min-w-0"><span className="font-medium">Manual / No WO</span><span className="text-xs text-muted-foreground">General issue</span></div>
        return (
          <div className="grid min-w-0">
            <span className="truncate font-medium">{d.workOrderNumber ?? "Work Order"}{d.productName ? ` · ${truncateLabel(d.productName, 24)}` : ""}</span>
            <span className="text-xs text-muted-foreground">Work Order</span>
          </div>
        )
      },
    }),
    columnHelper.display({
      id: "handover", header: ({ column }) => <ResourceColumnHeader column={column} title="Issued → Received" />,
      cell: ({ row }) => (
        <span className="text-sm text-muted-foreground">
          {truncateLabel(row.original.issuedBy || "—", 18)} → {truncateLabel(row.original.receivedBy || "—", 18)}
        </span>
      ),
    }),
    columnHelper.accessor("status", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />,
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    }),
    columnHelper.display({
      id: "qty", header: ({ column }) => <ResourceColumnHeader column={column} title="Lines" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{issuanceQtySummary(row.original)}</span>,
    }),
    columnHelper.display({
      id: "actions",
      cell: ({ row }) => {
        const d = row.original
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}>
                <EllipsisVerticalIcon /><span className="sr-only">Open menu</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={() => openEdit(d)}>{canEditIssuance(d.status) ? "Edit" : "View details"}</DropdownMenuItem>
              {canPostIssuance(d.status) ? (
                <DropdownMenuItem onClick={() => onPost(d.id)}><CheckCircle2Icon className="size-3.5" />Issue (post)</DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onClick={() => onPrint(d)}><PrinterIcon className="size-3.5" />Print Issue Slip</DropdownMenuItem>
              {canCancelIssuance(d.status) ? (
                <DropdownMenuItem onClick={() => onCancel(d.id)}><XCircleIcon className="size-3.5" />Cancel</DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={!canDeleteIssuance(d.status)} onClick={() => onDelete(d.id)}>Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    }),
  ]), [store, items, workOrders]) // eslint-disable-line react-hooks/exhaustive-deps

  const summaryCards = [
    {
      label: "Issued Today", value: String(summary.issuedTodayCount),
      hint: `${summary.issuedThisMonthCount} issued this month`, icon: PackageCheckIcon,
    },
    {
      label: "Pending (Draft)", value: String(summary.draftCount),
      hint: "prepared, not yet handed over", icon: FileTextIcon,
    },
    {
      label: "Units Issued This Month", value: fmtMiQty(summary.unitsIssuedThisMonth),
      hint: "posted issuances only", icon: HandIcon,
    },
    {
      label: "Open WO Needs", value: woAvailable ? String(summary.openWoNeedsCount) : String(summary.draftCount),
      hint: woAvailable
        ? `${fmtMiQty(summary.openWoRemainingUnits)} units still to issue on In Progress WOs`
        : "Work Orders unavailable — showing drafts",
      icon: FactoryIcon,
    },
  ]

  return (
    <div className="flex flex-1 flex-col">
      {printing ? <IssuancePrintDocument doc={printing} /> : null}
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">Material Issuance</h2>
              <p className="text-sm text-muted-foreground">
                Warehouse handover of materials to production against Work Orders, or manual issues — offline in localStorage.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={onExportCsv}><DownloadIcon />Export CSV</Button>
              <Button size="sm" onClick={openCreate}><PlusIcon />New issuance</Button>
            </div>
          </div>

          <p className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            Posting issuance records warehouse handover; stock is consumed when the Work Order completes.
          </p>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @4xl/main:grid-cols-4">
            {summaryCards.map((card) => (
              <Card key={card.label}>
                <CardHeader className="pb-2">
                  <CardDescription className="flex items-center gap-1.5"><card.icon className="size-3.5" />{card.label}</CardDescription>
                  <CardTitle className="text-2xl tabular-nums">{card.value}</CardTitle>
                </CardHeader>
                <CardContent><p className="text-sm text-muted-foreground">{card.hint}</p></CardContent>
              </Card>
            ))}
          </div>

          <div className="flex flex-col gap-3">
            <div>
              <h3 className="text-base font-semibold tracking-tight">Issuances</h3>
              <p className="text-sm text-muted-foreground">
                Pick an In Progress Work Order to seed required lines (over-issue is blocked), or create a manual issue. Issue (post) validates stock on hand.
              </p>
            </div>
            <ResourceDataTable
              data={filtered} columns={columns}
              searchValue={query} onSearchChange={setQuery}
              searchPlaceholder="Search MI, WO, product, item, PIC…"
              batchEntityName="issuance" onBatchDelete={onBulkDelete}
              addLabel="New issuance" onAddClick={openCreate}
              filterSlot={
                <div className="flex flex-wrap items-center gap-2">
                  <DataTableFacetedFilter title="Status" options={MATERIAL_ISSUANCE_STATUSES} value={statusFilters} onValueChange={setStatusFilters} facets={statusFacets} />
                  {isFiltered ? <DataTableToolbarReset onReset={() => { setQuery(""); setStatusFilters([]) }} /> : null}
                </div>
              }
            />
          </div>

          <p className="text-xs text-muted-foreground">
            Issuances are stored in localStorage ({MATERIAL_ISSUANCE_STORAGE_KEY}). Issued totals per Work Order are derived from posted issuances only — cancelled documents are excluded, and no stock or movement-ledger entries are written here.
          </p>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={sheetOpen} onOpenChange={onSheetOpenChange}
        title={editingId ? (formReadOnly ? "View material issuance" : "Edit material issuance") : "New material issuance"}
        description={formReadOnly ? "Issued and cancelled issuances are view-only." : "Warehouse → production handover. Save as draft, then Issue (post) when handed over."}
        footer={formReadOnly ? (
          <Button type="button" variant="outline" className="w-full" onClick={() => onSheetOpenChange(false)}>Close</Button>
        ) : (
          <CreateSheetSubmit form="mi-form"><PlusIcon />{editingId ? "Save changes" : "Create issuance"}</CreateSheetSubmit>
        )}
      >
        <form id="mi-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="mi-number">Number</Label>
              <Input id="mi-number" className="min-w-0" value={form.number} onChange={(e) => setForm((p) => ({ ...p, number: e.target.value }))} placeholder="MI-1001" disabled={formReadOnly} />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="mi-date">Date</Label>
              <Input id="mi-date" type="date" className="min-w-0" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} disabled={formReadOnly} />
            </div>
          </div>

          <div className="grid min-w-0 gap-2">
            <Label>Type</Label>
            <Select value={form.type} onValueChange={(v) => onTypeChange(v as MaterialIssuanceType)} disabled={formReadOnly || Boolean(editingId)}>
              <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="work-order">Work Order</SelectItem>
                <SelectItem value="manual">Manual / No WO</SelectItem>
              </SelectContent>
            </Select>
            {editingId ? <p className="text-xs text-muted-foreground">Type and WO link are locked after creation.</p> : null}
          </div>

          {form.type === "work-order" ? (
            <div className="grid min-w-0 gap-2">
              <Label className="flex items-center gap-1.5"><FactoryIcon className="size-3.5 text-muted-foreground" />Work Order</Label>
              <Select value={form.workOrderId} onValueChange={onWoChange} disabled={formReadOnly || Boolean(editingId)}>
                <SelectTrigger className="w-full min-w-0" title={selectedWo ? `${selectedWo.number} · ${selectedWo.productName}` : undefined}>
                  <SelectValue placeholder="Select In Progress WO" />
                </SelectTrigger>
                <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]">
                  <SelectItem value={NONE_WO}>Select In Progress WO</SelectItem>
                  {woSelectOptions.map((wo) => (
                    <SelectItem key={wo.id} value={wo.id} title={`${wo.number} · ${wo.productName}`}>
                      {truncateLabel(`${wo.number} · ${wo.productName}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {!formReadOnly && !editingId ? (
                <p className="text-xs text-muted-foreground">
                  {woAvailable
                    ? "Only In Progress Work Orders are listed. Lines seed with remaining required qty."
                    : "Work Orders are unavailable — manual issuance is still available."}
                </p>
              ) : null}
              {selectedWo ? (
                <p className="truncate text-xs text-muted-foreground" title={`${selectedWo.productName} · ${selectedWo.productSku}`}>
                  {selectedWo.number} · {selectedWo.productName} · planned {fmtMiQty(selectedWo.plannedQty)} {selectedWo.unit}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="mi-issued-by">Issued by (Warehouse)</Label>
              <Input id="mi-issued-by" className="min-w-0" value={form.issuedBy} onChange={(e) => setForm((p) => ({ ...p, issuedBy: e.target.value }))} placeholder="Warehouse Admin" disabled={formReadOnly} />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="mi-received-by">Received by (Production)</Label>
              <Input id="mi-received-by" className="min-w-0" value={form.receivedBy} onChange={(e) => setForm((p) => ({ ...p, receivedBy: e.target.value }))} placeholder="Production PIC" disabled={formReadOnly} />
            </div>
          </div>

          {editing ? (
            <div className="grid gap-2"><Label>Status</Label><div className="flex h-9 items-center"><StatusBadge status={editing.status} /></div></div>
          ) : null}

          <div className="grid min-w-0 gap-2">
            <Label htmlFor="mi-notes">Notes</Label>
            <Textarea id="mi-notes" className="max-h-24 min-w-0 resize-y overflow-y-auto" value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} placeholder="Optional handover notes" rows={2} disabled={formReadOnly} />
          </div>

          <div className="grid min-w-0 gap-3">
            <Label className="flex items-center gap-1.5"><WarehouseIcon className="size-3.5 text-muted-foreground" />Line items</Label>

            {form.type === "manual" && !formReadOnly ? (
              <div className="flex min-w-0 gap-2">
                <Select value={picker || undefined} onValueChange={setPicker}>
                  <SelectTrigger className="w-full min-w-0"><SelectValue placeholder="Pick an inventory item…" /></SelectTrigger>
                  <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]">
                    {items.filter((i) => i.status !== "archived" && !chosenIds.has(i.id)).map((item) => (
                      <SelectItem key={item.id} value={item.id} title={`${item.sku} · ${item.name} (${item.unit}) · stock ${item.quantity}`}>
                        {truncateLabel(`${item.sku} · ${item.name}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button type="button" variant="outline" className="shrink-0" disabled={!picker} onClick={() => addManualLine(picker)}>Add</Button>
              </div>
            ) : null}

            {form.lines.length === 0 ? (
              <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                {form.type === "work-order" ? "Select a Work Order to load required lines." : "Pick inventory items above to add lines."}
              </p>
            ) : (
              form.lines.map((line, index) => {
                const stock = stockByItemId.get(line.itemId) ?? 0
                const already = alreadyIssuedForForm.get(line.itemId) ?? 0
                const required = line.requiredQty ?? 0
                const remaining = form.type === "work-order"
                  ? remainingQtyForWoLine(required, already)
                  : undefined
                const qty = Number(line.issuedQty) || 0
                const overRemaining = remaining !== undefined && qty > remaining + 1e-9
                const overStock = qty > stock + 1e-9
                return (
                  <div key={line.key} className="grid min-w-0 gap-2 rounded-lg border p-3">
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <div className="grid min-w-0">
                        <span className="truncate text-sm font-medium" title={line.name}>{line.name}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">{line.sku} · {line.unit}</span>
                      </div>
                      <span className="shrink-0 text-xs text-muted-foreground">#{index + 1}</span>
                      {!formReadOnly && form.type === "manual" ? (
                        <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0 text-muted-foreground"
                          onClick={() => setForm((p) => ({ ...p, lines: p.lines.filter((l) => l.key !== line.key) }))}>
                          <Trash2Icon className="size-3.5" /><span className="sr-only">Remove line</span>
                        </Button>
                      ) : null}
                    </div>

                    <div className={cn("grid gap-2 [&>*]:min-w-0", form.type === "work-order" ? "grid-cols-2" : "grid-cols-1")}>
                      {form.type === "work-order" ? (
                        <div className="grid min-w-0 gap-1.5">
                          <Label className="text-xs">Required</Label>
                          <div className="flex h-9 items-center rounded-md border bg-muted/40 px-3 text-sm tabular-nums text-muted-foreground">
                            {fmtMiQty(required)} {line.unit}
                          </div>
                        </div>
                      ) : null}
                      <div className="grid min-w-0 gap-1.5">
                        <Label className="text-xs">Issue qty</Label>
                        <Input type="number" min={0} step="any" inputMode="decimal" className="min-w-0"
                          value={line.issuedQty} onChange={(e) => updateLine(line.key, { issuedQty: e.target.value })}
                          disabled={formReadOnly} />
                      </div>
                    </div>

                    {form.type === "manual" ? (
                      <div className="grid min-w-0 gap-1.5">
                        <Label className="text-xs">Reason (optional)</Label>
                        <Input className="min-w-0" value={line.reason} onChange={(e) => updateLine(line.key, { reason: e.target.value })}
                          placeholder="e.g. Samples, maintenance" disabled={formReadOnly} />
                      </div>
                    ) : null}

                    <p className={cn("flex flex-wrap gap-x-2 text-xs tabular-nums text-muted-foreground", (overRemaining || overStock) && "text-destructive")}>
                      {form.type === "work-order" ? (
                        <>
                          <span>Already issued {fmtMiQty(already)} {line.unit}</span>
                          <span>· Remaining {fmtMiQty(remaining ?? 0)} {line.unit}</span>
                        </>
                      ) : null}
                      <span>· Stock {fmtMiQty(stock)} {line.unit}{itemById.has(line.itemId) ? "" : " (item not found)"}</span>
                      {overRemaining ? <span>· Exceeds remaining — over-issue is blocked</span> : null}
                      {!overRemaining && overStock ? <span>· Exceeds stock — posting will be blocked</span> : null}
                    </p>
                  </div>
                )
              })
            )}
          </div>

          {editing ? (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              {canPostIssuance(editing.status) ? (
                <Button type="button" variant="outline" size="sm" onClick={() => onPost(editing.id)}>
                  <CheckCircle2Icon />Issue (post)
                </Button>
              ) : null}
              <Button type="button" variant="outline" size="sm" onClick={() => onPrint(editing)}>
                <PrinterIcon />Print Issue Slip
              </Button>
              {canCancelIssuance(editing.status) ? (
                <Button type="button" variant="outline" size="sm" onClick={() => onCancel(editing.id)}>
                  <XCircleIcon />Cancel
                </Button>
              ) : null}
              {canDeleteIssuance(editing.status) ? (
                <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={() => onDelete(editing.id)}>
                  <Trash2Icon />Delete
                </Button>
              ) : null}
            </div>
          ) : null}

          <p className="text-xs break-words text-muted-foreground">
            Posting issuance records warehouse handover; stock is consumed when the Work Order completes.
          </p>
        </form>
      </CreateSheet>
    </div>
  )
}
