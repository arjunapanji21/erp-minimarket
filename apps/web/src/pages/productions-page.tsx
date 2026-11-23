"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  BanIcon,
  CheckCircle2Icon,
  DownloadIcon,
  EllipsisVerticalIcon,
  FactoryIcon,
  FileTextIcon,
  HammerIcon,
  LayersIcon,
  PackageIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react"
import { toast } from "sonner"
import { CreateSheet, CreateSheetSubmit } from "@/components/create-sheet"
import { computeFacetCounts, DataTableFacetedFilter } from "@/components/data-table-faceted-filter"
import { DataTableToolbarReset } from "@/components/data-table-toolbar-reset"
import {
  createResourceColumnHelper,
  ResourceColumnHeader,
  ResourceDataTable,
  resourceBaseColumns,
} from "@/components/resource-data-table"
import { ShellMainContent } from "@/components/shell-main-content"
import { pageSlice } from "@/lib/table-page"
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
import { formatMoney } from "@/lib/currency-settings"
import { bomUnitCost, BOM_STORAGE_KEY, BOM_UPDATED_EVENT, loadBomStore, type Bom, type BomStore } from "@/lib/bom-store"
import { primaryImage } from "@/lib/inventory-store"
import { useDeferredInventorySnapshot } from "@/lib/store-snapshots"
import { downloadCsv } from "@/lib/valuation-store"
import {
  canCancelWorkOrder, canCompleteWorkOrder, canDeleteWorkOrder, canEditWorkOrder, canStartWorkOrder,
  cancelWorkOrder, completeWorkOrder, createWorkOrder, deleteWorkOrder, loadWorkOrderStore,
  nextWorkOrderNumber, persistWorkOrderStore, snapshotFromBom, sortWorkOrdersNewestFirst,
  startWorkOrder, summarizeWorkOrders, updateWorkOrder, workOrderBatches, workOrderMaterialCost,
  workOrderRequirements, workOrderStatusLabel, WORK_ORDER_OWNERS, WORK_ORDER_STATUSES,
  WORK_ORDER_STORAGE_KEY, WORK_ORDER_UPDATED_EVENT,
  type WorkOrder, type WorkOrderStatus, type WorkOrderStore,
} from "@/lib/work-order-store"
import { cn } from "@/lib/utils"
import { businessDate } from "@/lib/business-day"
import { blankAs } from "@/lib/form-defaults"

const columnHelper = createResourceColumnHelper<WorkOrder>()

type SheetMode = "form" | "view" | "complete"
/** A blank planned quantity saves as 1 (the value the form used to pre-fill). */
const DEFAULT_QTY = "1"
type FormState = { bomId: string; plannedQty: string; plannedStart: string; dueDate: string; owner: string; notes: string }

function truncateLabel(text: string, max = 36): string {
  const t = text.trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}
function fmtQty(v: number): string { return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, "") }
function today(): string { return businessDate(new Date()) }
function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(d.getTime())) return dateStr
  d.setDate(d.getDate() + days)
  return businessDate(d)
}
function emptyForm(): FormState {
  const start = today()
  return { bomId: "", plannedQty: "", plannedStart: start, dueDate: addDays(start, 7), owner: WORK_ORDER_OWNERS[0]!, notes: "" }
}

function StatusBadge({ status }: { status: WorkOrderStatus }) {
  if (status === "completed") return <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"><CheckCircle2Icon className="size-3.5" />{workOrderStatusLabel(status)}</Badge>
  if (status === "in_progress") return <Badge variant="outline" className="gap-1 border-sky-500/25 bg-sky-500/10 px-1.5 text-sky-700 dark:text-sky-400"><FactoryIcon className="size-3.5" />{workOrderStatusLabel(status)}</Badge>
  if (status === "cancelled") return <Badge variant="outline" className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"><BanIcon className="size-3.5" />{workOrderStatusLabel(status)}</Badge>
  return <Badge variant="secondary" className="gap-1 px-1.5"><FileTextIcon className="size-3.5" />{workOrderStatusLabel(status)}</Badge>
}

function ItemThumb({ name, imageUrl }: { name: string; imageUrl: string }) {
  if (imageUrl) return <img src={imageUrl} alt={name} className="size-10 shrink-0 rounded-lg object-cover" loading="lazy" />
  const initials = name.split(/\s+/).filter(Boolean).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "?"
  return <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-xs font-medium text-primary" aria-hidden>{initials}</div>
}

export function ProductionsPage() {
  const [store, setStore] = useState<WorkOrderStore>({ orders: [] })
  const [bomStore, setBomStore] = useState<BomStore>({ boms: [] })
  const { items } = useDeferredInventorySnapshot()
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [sheetOpen, setSheetOpen] = useState(false)
  const [sheetMode, setSheetMode] = useState<SheetMode>("form")
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(() => emptyForm())
  const [producedQty, setProducedQty] = useState("1")
  const [rejectedQty, setRejectedQty] = useState("")

  useEffect(() => { setStore(loadWorkOrderStore()); setBomStore(loadBomStore()) }, [])
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === WORK_ORDER_STORAGE_KEY || e.key === null) setStore(loadWorkOrderStore())
      if (e.key === BOM_STORAGE_KEY || e.key === null) setBomStore(loadBomStore())
    }
    const onWo = () => setStore(loadWorkOrderStore())
    const onBom = () => setBomStore(loadBomStore())
    window.addEventListener("storage", onStorage)
    window.addEventListener(WORK_ORDER_UPDATED_EVENT, onWo)
    window.addEventListener(BOM_UPDATED_EVENT, onBom)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener(WORK_ORDER_UPDATED_EVENT, onWo)
      window.removeEventListener(BOM_UPDATED_EVENT, onBom)
    }
  }, [])

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const bomById = useMemo(() => new Map(bomStore.boms.map((b) => [b.id, b])), [bomStore.boms])
  const activeBoms = useMemo(() => bomStore.boms.filter((b) => b.status === "active"), [bomStore.boms])
  const summary = useMemo(() => summarizeWorkOrders(store.orders), [store.orders])
  const sorted = useMemo(() => sortWorkOrdersNewestFirst(store.orders), [store.orders])
  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter((o) => [o.number, o.bomCode, o.bomVersion, o.productName, o.productSku, o.owner, workOrderStatusLabel(o.status), o.notes ?? "", ...o.components.flatMap((c) => [c.name, c.sku])].join(" ").toLowerCase().includes(q))
  }, [sorted, query])
  const statusFacets = useMemo(() => computeFacetCounts(queryFiltered, (o) => o.status), [queryFiltered])
  const filtered = useMemo(() => queryFiltered.filter((o) => statusFilters.length === 0 || statusFilters.includes(o.status)), [queryFiltered, statusFilters])
  const pageRows = useMemo(() => pageSlice(filtered, pagination), [filtered, pagination])
  const isFiltered = query.trim().length > 0 || statusFilters.length > 0

  const editingOrder = editingId ? store.orders.find((o) => o.id === editingId) ?? null : null
  // BoMs offered in the form: Active only, plus the editing order's BoM so a
  // draft keeps its selection even if that BoM has since been archived.
  const formBomOptions = useMemo(() => {
    const options = [...activeBoms]
    if (editingOrder && !options.some((b) => b.id === editingOrder.bomId)) {
      const own = bomById.get(editingOrder.bomId)
      if (own) options.unshift(own)
    }
    return options
  }, [activeBoms, editingOrder, bomById])
  const selectedBom: Bom | null = form.bomId ? bomById.get(form.bomId) ?? null : null

  /** WO-like snapshot used for the live components/cost preview in the form. */
  const previewSnapshot = useMemo(() => {
    if (selectedBom) return snapshotFromBom(selectedBom)
    if (editingOrder) {
      const { bomId, bomCode, bomVersion, productItemId, productSku, productName, outputQty, unit, components } = editingOrder
      return { bomId, bomCode, bomVersion, productItemId, productSku, productName, outputQty, unit, components }
    }
    return null
  }, [selectedBom, editingOrder])
  const previewWo = useMemo(
    () => (previewSnapshot ? { ...previewSnapshot, plannedQty: Number(blankAs(form.plannedQty, DEFAULT_QTY)) || 0 } : null),
    [previewSnapshot, form.plannedQty],
  )
  const previewRequirements = useMemo(
    () => (previewWo ? workOrderRequirements(previewWo, items) : []),
    [previewWo, items],
  )
  const previewHasShortage = previewRequirements.some((l) => l.shortage)
  const completionRequirements = useMemo(
    () => (editingOrder ? workOrderRequirements(editingOrder, items) : []),
    [editingOrder, items],
  )
  const completionHasShortage = completionRequirements.some((l) => l.shortage)

  function commit(next: WorkOrderStore, success?: string) {
    setStore(next)
    if (!persistWorkOrderStore(next)) toast.error("Could not save — storage may be full")
    else if (success) toast.success(success)
  }
  function apply(result: WorkOrderStore | { error: string }, ok: string): boolean {
    if ("error" in result) { toast.error(result.error); return false }
    commit(result, ok); return true
  }
  function refreshSources() { setBomStore(loadBomStore()) }
  function resetSheet() { setEditingId(null); setSheetMode("form"); setForm(emptyForm()); setProducedQty("1"); setRejectedQty("") }
  function onSheetOpenChange(open: boolean) { setSheetOpen(open); if (!open) resetSheet() }
  function openCreate() {
    refreshSources(); setEditingId(null); setSheetMode("form"); setForm(emptyForm()); setSheetOpen(true)
  }
  function openOrder(wo: WorkOrder) {
    refreshSources(); setEditingId(wo.id)
    if (canEditWorkOrder(wo)) {
      setSheetMode("form")
      setForm({ bomId: wo.bomId, plannedQty: String(wo.plannedQty), plannedStart: wo.plannedStart, dueDate: wo.dueDate, owner: wo.owner || WORK_ORDER_OWNERS[0]!, notes: wo.notes ?? "" })
    } else {
      setSheetMode("view")
    }
    setSheetOpen(true)
  }
  function openComplete(wo: WorkOrder) {
    refreshSources(); setEditingId(wo.id); setSheetMode("complete")
    setProducedQty(String(wo.plannedQty)); setRejectedQty(""); setSheetOpen(true)
  }

  function buildInput(): Parameters<typeof createWorkOrder>[1] | null {
    if (!previewSnapshot) { toast.error("Select an active BoM"); return null }
    return {
      ...previewSnapshot,
      components: previewSnapshot.components.map((c) => ({ ...c })),
      plannedQty: Number(blankAs(form.plannedQty, DEFAULT_QTY)) || 0,
      plannedStart: form.plannedStart, dueDate: form.dueDate, owner: form.owner, notes: form.notes,
    }
  }
  function onSave(e: FormEvent) {
    e.preventDefault()
    const input = buildInput()
    if (!input) return
    if (editingId) {
      if (!apply(updateWorkOrder(store, editingId, input), "Work order updated")) return
    } else if (!apply(createWorkOrder(store, input), `Work order ${nextWorkOrderNumber(store.orders)} created as draft`)) return
    setSheetOpen(false); resetSheet()
  }
  function onComplete(e: FormEvent) {
    e.preventDefault()
    if (!editingOrder) return
    const result = completeWorkOrder(store, editingOrder.id, Number(producedQty) || 0, Number(rejectedQty) || 0)
    if (!apply(result, `${editingOrder.number} completed — components consumed, ${fmtQty(Number(producedQty) || 0)} ${editingOrder.unit} received`)) return
    setSheetOpen(false); resetSheet()
  }
  const onStart = (id: string) => apply(startWorkOrder(store, id), "Work order started — availability checked, no stock deducted yet")
  const onCancel = (id: string) => { if (apply(cancelWorkOrder(store, id), "Work order cancelled — no stock effect")) if (editingId === id) onSheetOpenChange(false) }
  function onDelete(id: string) { if (apply(deleteWorkOrder(store, id), "Work order removed") && editingId === id) onSheetOpenChange(false) }
  function onBulkDelete(ids: string[]) {
    let next = store, removed = 0
    for (const id of ids) { const r = deleteWorkOrder(next, id); if ("error" in r) continue; next = r; removed += 1 }
    if (removed === 0) { toast.error("No work orders could be deleted — completed/posted work orders are protected"); return }
    commit(next, `Removed ${removed} work order${removed > 1 ? "s" : ""}`)
  }
  function onExportCsv() {
    const stamp = businessDate(new Date())
    downloadCsv(`productions-work-orders-${stamp}.csv`,
      ["Number", "BoM", "BoM Version", "Finished Product", "SKU", "Planned Qty", "Unit", "Batches", "Produced Qty", "Status", "Owner", "Planned Start", "Due Date", "Est. Material Cost", "Updated"],
      sorted.map((o) => [o.number, o.bomCode, o.bomVersion, o.productName, o.productSku, o.plannedQty, o.unit, workOrderBatches(o).toFixed(2), o.producedQty ?? "", workOrderStatusLabel(o.status), o.owner, o.plannedStart, o.dueDate, workOrderMaterialCost(o).toFixed(2), o.updatedAt.slice(0, 10)]),
      { title: "Productions / Work Orders" })
    toast.success(`Exported all ${sorted.length} work orders`)
  }

  const columns = useMemo(() => columnHelper.columns([
    ...resourceBaseColumns<WorkOrder>(),
    columnHelper.accessor("number", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Work Order" />,
      cell: ({ row }) => <button type="button" className="text-left font-medium hover:underline" onClick={() => openOrder(row.original)}>{row.original.number}</button>,
    }),
    columnHelper.display({
      id: "product",
      header: ({ column }) => <ResourceColumnHeader column={column} title="Finished Product" />,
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
      id: "bom", header: ({ column }) => <ResourceColumnHeader column={column} title="BoM" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.bomCode} · {row.original.bomVersion}</span>,
    }),
    columnHelper.display({
      id: "planned", header: ({ column }) => <ResourceColumnHeader column={column} title="Planned" />,
      cell: ({ row }) => (
        <div className="grid">
          <span className="font-medium tabular-nums">{fmtQty(row.original.plannedQty)} {row.original.unit}</span>
          <span className="text-xs tabular-nums text-muted-foreground">{fmtQty(workOrderBatches(row.original))} batch{workOrderBatches(row.original) === 1 ? "" : "es"}{row.original.status === "completed" && row.original.producedQty !== undefined ? ` · produced ${fmtQty(row.original.producedQty)}` : ""}</span>
        </div>
      ),
    }),
    columnHelper.accessor("dueDate", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Due" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.dueDate}</span>,
    }),
    columnHelper.accessor("owner", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Owner" />,
      cell: ({ row }) => <span className="text-muted-foreground">{row.original.owner || "—"}</span>,
    }),
    columnHelper.accessor("status", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />,
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    }),
    columnHelper.display({
      id: "cost", header: ({ column }) => <ResourceColumnHeader column={column} title="Est. Material Cost" />,
      cell: ({ row }) => (
        <div className="grid"><span className="font-medium tabular-nums">{formatMoney(workOrderMaterialCost(row.original))}</span><span className="text-xs tabular-nums text-muted-foreground">{formatMoney(bomUnitCost(row.original))} / unit</span></div>
      ),
    }),
    columnHelper.display({
      id: "actions",
      cell: ({ row }) => {
        const o = row.original
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}><EllipsisVerticalIcon /><span className="sr-only">Open menu</span></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={() => openOrder(o)}>{canEditWorkOrder(o) ? "Edit" : "View details"}</DropdownMenuItem>
              {canStartWorkOrder(o) ? <DropdownMenuItem onClick={() => onStart(o.id)}><PlayIcon className="size-3.5" />Start production</DropdownMenuItem> : null}
              {canCompleteWorkOrder(o) ? <DropdownMenuItem onClick={() => openComplete(o)}><CheckCircle2Icon className="size-3.5" />Complete &amp; post stock</DropdownMenuItem> : null}
              {canCancelWorkOrder(o) ? <DropdownMenuItem onClick={() => onCancel(o.id)}><BanIcon className="size-3.5" />Cancel</DropdownMenuItem> : null}
              {canDeleteWorkOrder(o) ? (<><DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onClick={() => onDelete(o.id)}>Delete</DropdownMenuItem></>) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    }),
  ]), [store, items]) // eslint-disable-line react-hooks/exhaustive-deps

  const summaryCards = [
    { label: "Work Orders This Month", value: String(summary.thisMonthCount), hint: "created this month, excluding cancelled", icon: FileTextIcon },
    { label: "In Progress", value: String(summary.inProgressCount), hint: "started, not yet completed", icon: FactoryIcon },
    { label: "Completed This Month", value: String(summary.completedThisMonthCount), hint: `${fmtQty(summary.unitsProducedThisMonth)} finished units produced`, icon: CheckCircle2Icon },
    { label: "Planned Material Cost (Open)", value: formatMoney(summary.openPlannedMaterialCost), hint: `${summary.openCount} open work order${summary.openCount === 1 ? "" : "s"} · draft + in progress`, icon: LayersIcon },
  ]

  const sheetTitle = sheetMode === "complete" && editingOrder
    ? `Complete ${editingOrder.number}`
    : sheetMode === "view" && editingOrder
      ? editingOrder.number
      : editingId ? "Edit Work Order" : "New Work Order"
  const sheetDescription = sheetMode === "complete"
    ? "Post stock once: consume the planned components and receive the finished goods."
    : sheetMode === "view"
      ? "Work order details — the BoM below is the snapshot taken at creation."
      : "Pick an Active BoM — its recipe is snapshotted into the work order."

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">Productions</h2>
              <p className="text-sm text-muted-foreground">Work orders that consume Active BoMs — start when materials are available, complete to deduct components and receive finished goods, offline in localStorage.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={onExportCsv}><DownloadIcon />Export CSV</Button>
              <Button size="sm" onClick={openCreate}><PlusIcon />New Work Order</Button>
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

          <div className="flex flex-col gap-3">
            <div>
              <h3 className="text-base font-semibold tracking-tight">Work Orders</h3>
              <p className="text-sm text-muted-foreground">Open a row to view or edit. Draft → Start (availability check only) → Complete posts stock exactly once; completed work orders are read-only.</p>
            </div>
            <ResourceDataTable
              data={pageRows} columns={columns}
              searchValue={query} onSearchChange={setQuery}
              searchPlaceholder="Search number, BoM, product, SKU, owner…"
              initialPageSize={25}
              pageSizes={[10, 25, 50, 100]}
              manualPagination
              rowCount={filtered.length}
              pagination={pagination}
              onPaginationChange={setPagination}
              batchEntityName="work order" onBatchDelete={onBulkDelete}
              addLabel="New Work Order" onAddClick={openCreate}
              filterSlot={
                <div className="flex flex-wrap items-center gap-2">
                  <DataTableFacetedFilter title="Status" options={WORK_ORDER_STATUSES} value={statusFilters} onValueChange={setStatusFilters} facets={statusFacets} />
                  {isFiltered ? <DataTableToolbarReset onReset={() => { setQuery(""); setStatusFilters([]) }} /> : null}
                </div>
              }
            />
          </div>

          <p className="text-xs text-muted-foreground">
            Each work order snapshots its BoM (stored in localStorage, key {WORK_ORDER_STORAGE_KEY}) — later BoM edits never change it. Starting only checks availability; completing deducts components (production_out) and receives finished goods (production_in) in Movement &amp; Transfers, exactly once.
          </p>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={sheetOpen} onOpenChange={onSheetOpenChange}
        title={sheetTitle} description={sheetDescription}
        footer={sheetMode === "form" ? (
          <CreateSheetSubmit form="wo-form"><PlusIcon />{editingId ? "Save changes" : "Create Work Order"}</CreateSheetSubmit>
        ) : sheetMode === "complete" ? (
          <CreateSheetSubmit form="wo-complete-form"><CheckCircle2Icon />Complete &amp; post stock</CreateSheetSubmit>
        ) : (
          <Button type="button" variant="outline" className="w-full" onClick={() => onSheetOpenChange(false)}>Close</Button>
        )}
      >
        {sheetMode === "form" ? (
          <form id="wo-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
            <div className="grid min-w-0 gap-2">
              <Label>Bill of Materials (Active only)</Label>
              <Select value={form.bomId || undefined} onValueChange={(v) => setForm((p) => ({ ...p, bomId: v }))}>
                <SelectTrigger className="w-full min-w-0" title={selectedBom ? `${selectedBom.code} · ${selectedBom.productName}` : undefined}><SelectValue placeholder="Select an active BoM…" /></SelectTrigger>
                <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]">
                  {formBomOptions.map((bom) => (
                    <SelectItem key={bom.id} value={bom.id} title={`${bom.code} ${bom.version} · ${bom.productSku} · ${bom.productName}`}>{truncateLabel(`${bom.code} ${bom.version} · ${bom.productName}`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {activeBoms.length === 0 && !editingOrder ? <p className="text-xs text-destructive">No Active BoMs yet — activate a BoM first, then create a work order.</p> : null}
              {previewSnapshot ? (
                <div className="flex min-w-0 items-center gap-2.5">
                  <ItemThumb name={previewSnapshot.productName} imageUrl={itemById.get(previewSnapshot.productItemId) ? primaryImage(itemById.get(previewSnapshot.productItemId)!) : ""} />
                  <p className="min-w-0 truncate text-xs text-muted-foreground" title={`${previewSnapshot.productName} · ${previewSnapshot.productSku}`}>{previewSnapshot.productSku} · produces {fmtQty(previewSnapshot.outputQty)} {previewSnapshot.unit} / batch · stock {fmtQty(itemById.get(previewSnapshot.productItemId)?.quantity ?? 0)} {previewSnapshot.unit}</p>
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="wo-planned">Planned finished qty</Label>
                <Input id="wo-planned" type="number" min={0} step="any" inputMode="decimal" className="min-w-0" value={form.plannedQty} onChange={(e) => setForm((p) => ({ ...p, plannedQty: e.target.value }))} placeholder={DEFAULT_QTY} />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label>Batches</Label>
                <div className="flex h-9 items-center rounded-md border bg-muted/40 px-3 text-sm tabular-nums text-muted-foreground">{previewWo ? `${fmtQty(workOrderBatches(previewWo))} × ${fmtQty(previewWo.outputQty)} ${previewWo.unit}` : "—"}</div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="wo-start">Planned start</Label>
                <Input id="wo-start" type="date" className="min-w-0" value={form.plannedStart} onChange={(e) => setForm((p) => ({ ...p, plannedStart: e.target.value }))} />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="wo-due">Due date</Label>
                <Input id="wo-due" type="date" className="min-w-0" value={form.dueDate} onChange={(e) => setForm((p) => ({ ...p, dueDate: e.target.value }))} />
              </div>
            </div>

            <div className="grid min-w-0 gap-2">
              <Label>Owner</Label>
              <Select value={form.owner || undefined} onValueChange={(v) => setForm((p) => ({ ...p, owner: v }))}>
                <SelectTrigger className="w-full min-w-0"><SelectValue placeholder="Select owner…" /></SelectTrigger>
                <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]">
                  {WORK_ORDER_OWNERS.map((owner) => <SelectItem key={owner} value={owner}>{owner}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="grid min-w-0 gap-2">
              <Label htmlFor="wo-notes">Notes</Label>
              <Textarea id="wo-notes" className="max-h-24 min-w-0 resize-y overflow-y-auto" value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} placeholder="Optional notes" rows={2} />
            </div>

            {previewWo ? (
              <div className="grid min-w-0 gap-1.5 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
                <div className="flex min-w-0 justify-between gap-2"><span className="min-w-0 truncate text-muted-foreground">Est. material cost (planned)</span><span className="shrink-0 tabular-nums">{formatMoney(workOrderMaterialCost(previewWo))}</span></div>
                <div className="flex min-w-0 justify-between gap-2"><span className="min-w-0 truncate text-muted-foreground">Cost / finished unit</span><span className="shrink-0 tabular-nums">{formatMoney(bomUnitCost(previewWo))}</span></div>
                <div className="flex min-w-0 justify-between gap-2 border-t pt-1.5 font-medium">
                  <span className="flex min-w-0 items-center gap-1.5 truncate"><HammerIcon className="size-3.5 shrink-0" />Materials for planned run</span>
                  <span className={cn("shrink-0 tabular-nums", previewHasShortage && "text-destructive")}>{previewRequirements.length} component{previewRequirements.length === 1 ? "" : "s"}{previewHasShortage ? " · shortage" : " · available"}</span>
                </div>
              </div>
            ) : null}

            {previewWo ? (
              <div className="grid min-w-0 gap-2">
                <Label className="flex items-center gap-1.5"><FactoryIcon className="size-3.5 text-muted-foreground" />Components preview (snapshot)</Label>
                {previewRequirements.length === 0 ? (
                  <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">Select a BoM to preview the components it will snapshot.</p>
                ) : previewRequirements.map((line) => (
                  <div key={line.component.itemId || line.component.sku} className="grid min-w-0 gap-1 rounded-lg border p-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <ItemThumb name={line.component.name} imageUrl={itemById.get(line.component.itemId) ? primaryImage(itemById.get(line.component.itemId)!) : ""} />
                      <div className="grid min-w-0 flex-1">
                        <span className="truncate text-sm font-medium" title={line.component.name}>{line.component.name}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">{line.component.sku} · {line.component.unit}</span>
                      </div>
                      {line.shortage ? <Badge variant="outline" className="shrink-0 border-destructive/30 bg-destructive/10 px-1.5 text-destructive">Shortage</Badge> : <Badge variant="outline" className="shrink-0 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400">Available</Badge>}
                    </div>
                    <p className={cn("text-xs tabular-nums text-muted-foreground", line.shortage && "text-destructive")}>
                      Required {fmtQty(line.required)} {line.component.unit} ({fmtQty(line.component.qty)} × (1 + {fmtQty(line.component.scrapPct)}% scrap) × {fmtQty(workOrderBatches(previewWo))} batches) · stock {fmtQty(line.stock)} {line.component.unit}{line.shortage ? ` · missing ${fmtQty(line.missing)}` : ""}
                    </p>
                  </div>
                ))}
                <p className="text-xs break-words text-muted-foreground">Required = BoM qty × (1 + scrap%) × (planned ÷ output per batch). This snapshot is frozen on save — later BoM edits do not change this work order.</p>
              </div>
            ) : null}

            {editingOrder ? (
              <div className="flex flex-wrap gap-2 border-t pt-3">
                {canStartWorkOrder(editingOrder) ? <Button type="button" variant="outline" size="sm" onClick={() => onStart(editingOrder.id)}><PlayIcon />Start production</Button> : null}
                {canCancelWorkOrder(editingOrder) ? <Button type="button" variant="outline" size="sm" onClick={() => onCancel(editingOrder.id)}><BanIcon />Cancel</Button> : null}
                {canDeleteWorkOrder(editingOrder) ? <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={() => onDelete(editingOrder.id)}><Trash2Icon />Delete</Button> : null}
              </div>
            ) : null}
          </form>
        ) : null}

        {sheetMode === "view" && editingOrder ? (
          <div className="grid min-w-0 gap-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <ItemThumb name={editingOrder.productName} imageUrl={itemById.get(editingOrder.productItemId) ? primaryImage(itemById.get(editingOrder.productItemId)!) : ""} />
              <div className="grid min-w-0">
                <span className="truncate font-medium" title={editingOrder.productName}>{editingOrder.productName}</span>
                <span className="text-xs text-muted-foreground">{editingOrder.productSku} · {editingOrder.bomCode} {editingOrder.bomVersion} (snapshot)</span>
              </div>
              <span className="ml-auto shrink-0"><StatusBadge status={editingOrder.status} /></span>
            </div>
            <div className="grid min-w-0 gap-1.5 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
              <div className="flex min-w-0 justify-between gap-2"><span className="text-muted-foreground">Planned</span><span className="shrink-0 tabular-nums">{fmtQty(editingOrder.plannedQty)} {editingOrder.unit} · {fmtQty(workOrderBatches(editingOrder))} batches</span></div>
              {editingOrder.status === "completed" ? <div className="flex min-w-0 justify-between gap-2"><span className="text-muted-foreground">Produced (good)</span><span className="shrink-0 tabular-nums">{fmtQty(editingOrder.producedQty ?? 0)} {editingOrder.unit}{editingOrder.rejectedQty ? ` · rejected ${fmtQty(editingOrder.rejectedQty)}` : ""}</span></div> : null}
              <div className="flex min-w-0 justify-between gap-2"><span className="text-muted-foreground">Planned start → due</span><span className="shrink-0 tabular-nums">{editingOrder.plannedStart} → {editingOrder.dueDate}</span></div>
              {editingOrder.startedAt ? <div className="flex min-w-0 justify-between gap-2"><span className="text-muted-foreground">Started</span><span className="shrink-0 tabular-nums">{editingOrder.startedAt}</span></div> : null}
              {editingOrder.completedAt ? <div className="flex min-w-0 justify-between gap-2"><span className="text-muted-foreground">Selesai</span><span className="shrink-0 tabular-nums">{editingOrder.completedAt} · stock posted</span></div> : null}
              <div className="flex min-w-0 justify-between gap-2"><span className="text-muted-foreground">Owner</span><span className="shrink-0">{editingOrder.owner || "—"}</span></div>
              <div className="flex min-w-0 justify-between gap-2 border-t pt-1.5 font-medium"><span className="text-muted-foreground">Est. material cost</span><span className="shrink-0 tabular-nums">{formatMoney(workOrderMaterialCost(editingOrder))}</span></div>
            </div>
            {editingOrder.notes ? <p className="text-sm break-words text-muted-foreground">{editingOrder.notes}</p> : null}
            <div className="grid min-w-0 gap-2">
              <Label className="flex items-center gap-1.5"><PackageIcon className="size-3.5 text-muted-foreground" />Components (snapshot)</Label>
              {workOrderRequirements(editingOrder, items).map((line) => (
                <div key={line.component.itemId || line.component.sku} className="flex min-w-0 items-center gap-2.5 rounded-lg border p-3">
                  <ItemThumb name={line.component.name} imageUrl={itemById.get(line.component.itemId) ? primaryImage(itemById.get(line.component.itemId)!) : ""} />
                  <div className="grid min-w-0 flex-1">
                    <span className="truncate text-sm font-medium" title={line.component.name}>{line.component.name}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">{line.component.sku} · required {fmtQty(line.required)} {line.component.unit} · stock {fmtQty(line.stock)}</span>
                  </div>
                  {editingOrder.status !== "completed" && editingOrder.status !== "cancelled" && line.shortage ? <Badge variant="outline" className="shrink-0 border-destructive/30 bg-destructive/10 px-1.5 text-destructive">Shortage</Badge> : null}
                </div>
              ))}
            </div>
            {editingOrder.status === "completed" ? <p className="text-xs break-words text-muted-foreground">Completed work orders are read-only — stock has been posted and cannot be edited, cancelled, or deleted.</p> : null}
            <div className="flex flex-wrap gap-2 border-t pt-3">
              {canCompleteWorkOrder(editingOrder) ? <Button type="button" variant="outline" size="sm" onClick={() => openComplete(editingOrder)}><CheckCircle2Icon />Complete &amp; post stock</Button> : null}
              {canCancelWorkOrder(editingOrder) ? <Button type="button" variant="outline" size="sm" onClick={() => onCancel(editingOrder.id)}><BanIcon />Cancel</Button> : null}
              {canDeleteWorkOrder(editingOrder) ? <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={() => onDelete(editingOrder.id)}><Trash2Icon />Delete</Button> : null}
            </div>
          </div>
        ) : null}

        {sheetMode === "complete" && editingOrder ? (
          <form id="wo-complete-form" className="grid min-w-0 gap-4" onSubmit={onComplete}>
            <div className="grid min-w-0 gap-1.5 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
              <div className="flex min-w-0 justify-between gap-2"><span className="text-muted-foreground">Finished product</span><span className="min-w-0 truncate font-medium">{editingOrder.productName}</span></div>
              <div className="flex min-w-0 justify-between gap-2"><span className="text-muted-foreground">Planned</span><span className="shrink-0 tabular-nums">{fmtQty(editingOrder.plannedQty)} {editingOrder.unit} · {fmtQty(workOrderBatches(editingOrder))} batches</span></div>
              <div className="flex min-w-0 justify-between gap-2 border-t pt-1.5"><span className="text-muted-foreground">Components to consume</span><span className="shrink-0 tabular-nums">{completionRequirements.length} line{completionRequirements.length === 1 ? "" : "s"}</span></div>
            </div>
            <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="wo-produced">Produced qty (good)</Label>
                <Input id="wo-produced" type="number" min={0} step="any" inputMode="decimal" className="min-w-0" value={producedQty} onChange={(e) => setProducedQty(e.target.value)} />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="wo-rejected">Rejected / scrap qty</Label>
                <Input id="wo-rejected" type="number" min={0} step="any" inputMode="decimal" className="min-w-0" value={rejectedQty} onChange={(e) => setRejectedQty(e.target.value)} placeholder="0" />
              </div>
            </div>
            <p className="text-xs break-words text-muted-foreground">Components are consumed for the planned quantity (below), even if good output differs — rejected qty is recorded for reporting only and is not received into stock. Completion posts stock exactly once and cannot be undone here.</p>
            <div className="grid min-w-0 gap-2">
              <Label className="flex items-center gap-1.5"><FactoryIcon className="size-3.5 text-muted-foreground" />Posting summary</Label>
              {completionRequirements.map((line) => (
                <div key={line.component.itemId || line.component.sku} className="flex min-w-0 items-center gap-2.5 rounded-lg border p-3">
                  <ItemThumb name={line.component.name} imageUrl={itemById.get(line.component.itemId) ? primaryImage(itemById.get(line.component.itemId)!) : ""} />
                  <div className="grid min-w-0 flex-1">
                    <span className="truncate text-sm font-medium" title={line.component.name}>{line.component.name}</span>
                    <span className={cn("text-xs tabular-nums text-muted-foreground", line.shortage && "text-destructive")}>−{fmtQty(line.required)} {line.component.unit} · stock {fmtQty(line.stock)}{line.shortage ? ` · short by ${fmtQty(line.missing)}` : ""}</span>
                  </div>
                  <Badge variant="outline" className="shrink-0 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400">Production out</Badge>
                </div>
              ))}
              <div className="flex min-w-0 items-center gap-2.5 rounded-lg border p-3">
                <ItemThumb name={editingOrder.productName} imageUrl={itemById.get(editingOrder.productItemId) ? primaryImage(itemById.get(editingOrder.productItemId)!) : ""} />
                <div className="grid min-w-0 flex-1">
                  <span className="truncate text-sm font-medium" title={editingOrder.productName}>{editingOrder.productName}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">+{fmtQty(Number(producedQty) || 0)} {editingOrder.unit} finished goods</span>
                </div>
                <Badge variant="outline" className="shrink-0 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400">Production in</Badge>
              </div>
              {completionHasShortage ? <p className="text-xs text-destructive">Some components are now short — completion will be blocked until stock is replenished.</p> : null}
            </div>
          </form>
        ) : null}
      </CreateSheet>
    </div>
  )
}