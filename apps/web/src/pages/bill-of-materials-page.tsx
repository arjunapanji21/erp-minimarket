"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  ArchiveIcon,
  CheckCircle2Icon,
  CopyIcon,
  DownloadIcon,
  EllipsisVerticalIcon,
  FactoryIcon,
  FileTextIcon,
  HammerIcon,
  LayersIcon,
  PackageIcon,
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
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
import {
  AmountInput,
  formatNominalDisplay,
  parseNominalInput,
} from "@/components/amount-input"
import { Label } from "@starter/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@starter/ui/select"
import { Textarea } from "@starter/ui/textarea"
import { formatMoney } from "@/lib/currency-settings"
import {
  INVENTORY_STORAGE_KEY, INVENTORY_UPDATED_EVENT, loadInventory, primaryImage, type InventoryItem,
} from "@/lib/inventory-store"
import { loadValuationStore, unitCostFor, VALUATION_STORAGE_KEY, type ValuationStore } from "@/lib/valuation-store"
import { downloadCsv } from "@/lib/valuation-store"
import {
  bomBatchCost, bomBuildable, bomStatusLabel, bomUnitCost, BOM_STATUSES, BOM_STORAGE_KEY,
  canEditBom, createBom, deleteBom, duplicateBom, effectiveQty, loadBomStore, nextBomCode,
  persistBomStore, setBomStatus, sortBomsNewestFirst, summarizeBoms, updateBom,
  type Bom, type BomStatus, type BomStore,
} from "@/lib/bom-store"
import { cn } from "@/lib/utils"
import { businessDate } from "@/lib/business-day"

const columnHelper = createResourceColumnHelper<Bom>()

type LineForm = { key: string; itemId: string; sku: string; name: string; unit: string; qty: string; scrapPct: string; unitCost: string }
type FormState = { code: string; productItemId: string; outputQty: string; version: string; notes: string; components: LineForm[] }

let seq = 0
const newKey = () => `line_${++seq}_${Date.now().toString(36)}`
function truncateLabel(text: string, max = 36): string {
  const t = text.trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}
function fmtQty(v: number): string { return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, "") }
function emptyForm(code = ""): FormState { return { code, productItemId: "", outputQty: "1", version: "v1", notes: "", components: [] } }

function StatusBadge({ status }: { status: BomStatus }) {
  if (status === "active") return <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"><CheckCircle2Icon className="size-3.5" />{bomStatusLabel(status)}</Badge>
  if (status === "archived") return <Badge variant="outline" className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"><ArchiveIcon className="size-3.5" />{bomStatusLabel(status)}</Badge>
  return <Badge variant="secondary" className="gap-1 px-1.5"><FileTextIcon className="size-3.5" />{bomStatusLabel(status)}</Badge>
}

function ItemThumb({ name, imageUrl }: { name: string; imageUrl: string }) {
  if (imageUrl) return <img src={imageUrl} alt={name} className="size-10 shrink-0 rounded-lg object-cover" loading="lazy" />
  const initials = name.split(/\s+/).filter(Boolean).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "?"
  return <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-xs font-medium text-primary" aria-hidden>{initials}</div>
}

export function BillOfMaterialsPage() {
  const [store, setStore] = useState<BomStore>({ boms: [] })
  const [items, setItems] = useState<InventoryItem[]>([])
  const [valuation, setValuation] = useState<ValuationStore | null>(null)
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(() => emptyForm())
  const [picker, setPicker] = useState("")

  useEffect(() => {
    setStore(loadBomStore()); setItems(loadInventory()); setValuation(loadValuationStore())
  }, [])
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === BOM_STORAGE_KEY || e.key === null) setStore(loadBomStore())
      if (e.key === INVENTORY_STORAGE_KEY || e.key === null) setItems(loadInventory())
      if (e.key === VALUATION_STORAGE_KEY || e.key === null) setValuation(loadValuationStore())
    }
    const onInv = () => setItems(loadInventory())
    window.addEventListener("storage", onStorage)
    window.addEventListener(INVENTORY_UPDATED_EVENT, onInv)
    return () => { window.removeEventListener("storage", onStorage); window.removeEventListener(INVENTORY_UPDATED_EVENT, onInv) }
  }, [])

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const summary = useMemo(() => summarizeBoms(store.boms), [store.boms])
  const sorted = useMemo(() => sortBomsNewestFirst(store.boms), [store.boms])
  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter((b) => [b.code, b.productName, b.productSku, b.version, bomStatusLabel(b.status), b.notes ?? "", ...b.components.flatMap((c) => [c.name, c.sku])].join(" ").toLowerCase().includes(q))
  }, [sorted, query])
  const statusFacets = useMemo(() => computeFacetCounts(queryFiltered, (b) => b.status), [queryFiltered])
  const filtered = useMemo(() => queryFiltered.filter((b) => statusFilters.length === 0 || statusFilters.includes(b.status)), [queryFiltered, statusFilters])
  const isFiltered = query.trim().length > 0 || statusFilters.length > 0

  const editingBom = editingId ? store.boms.find((b) => b.id === editingId) ?? null : null
  const formReadOnly = Boolean(editingBom && !canEditBom(editingBom.status))
  const product = form.productItemId ? itemById.get(form.productItemId) : undefined

  // Live roll-up / buildable from the (possibly unsaved) form.
  const formBom = useMemo(() => ({
    outputQty: Number(form.outputQty) || 0,
    components: form.components.filter((l) => l.itemId).map((l) => ({
      itemId: l.itemId, sku: l.sku, name: l.name, unit: l.unit,
      qty: Number(l.qty) || 0, scrapPct: Number(l.scrapPct) || 0, unitCost: parseNominalInput(l.unitCost) || 0,
    })),
  }), [form])
  const formBuildable = useMemo(() => bomBuildable(formBom, items), [formBom, items])
  const chosenIds = useMemo(() => new Set(form.components.map((l) => l.itemId).filter(Boolean)), [form.components])

  function commit(next: BomStore, success?: string) {
    setStore(next)
    if (!persistBomStore(next)) toast.error("Could not save — storage may be full")
    else if (success) toast.success(success)
  }
  function resetForm() { setForm(emptyForm(nextBomCode(store.boms))); setEditingId(null); setPicker("") }
  function onSheetOpenChange(open: boolean) { setSheetOpen(open); if (!open) resetForm() }
  function refreshSources() { setItems(loadInventory()); setValuation(loadValuationStore()) }
  function openCreate() { refreshSources(); setEditingId(null); setForm(emptyForm(nextBomCode(store.boms))); setPicker(""); setSheetOpen(true) }
  function openEdit(bom: Bom) {
    refreshSources(); setEditingId(bom.id); setPicker("")
    setForm({
      code: bom.code, productItemId: bom.productItemId, outputQty: String(bom.outputQty),
      version: bom.version, notes: bom.notes ?? "",
      components: bom.components.map((c) => ({ key: newKey(), itemId: c.itemId, sku: c.sku, name: c.name, unit: c.unit, qty: String(c.qty), scrapPct: String(c.scrapPct), unitCost: formatNominalDisplay(c.unitCost) })),
    })
    setSheetOpen(true)
  }

  function onProductChange(itemId: string) {
    setForm((prev) => {
      // Prevent self-reference: drop the new finished product from components.
      const kept = prev.components.filter((l) => l.itemId !== itemId)
      if (kept.length !== prev.components.length) toast.info("Removed the finished product from its own components")
      return { ...prev, productItemId: itemId, components: kept }
    })
  }

  function addComponent(itemId: string) {
    const item = itemById.get(itemId)
    if (!item) return
    if (item.id === form.productItemId) { toast.error("The finished product cannot be its own component"); return }
    if (chosenIds.has(item.id)) { toast.error(`${item.name} is already a component — increase its quantity instead`); return }
    const cost = valuation ? unitCostFor(valuation, item) : 0
    setForm((prev) => ({ ...prev, components: [...prev.components, { key: newKey(), itemId: item.id, sku: item.sku, name: item.name, unit: item.unit, qty: "1", scrapPct: "0", unitCost: cost ? formatNominalDisplay(cost) : "" }] }))
    setPicker("")
    if (!cost) toast.message(`${item.name} has no valuation cost — enter a unit cost for this line`)
  }
  function updateLine(key: string, patch: Partial<Omit<LineForm, "key">>) {
    setForm((prev) => ({ ...prev, components: prev.components.map((l) => (l.key === key ? { ...l, ...patch } : l)) }))
  }

  function buildInput() {
    return {
      code: form.code,
      productItemId: form.productItemId,
      productSku: product?.sku ?? editingBom?.productSku ?? "",
      productName: product?.name ?? editingBom?.productName ?? "",
      outputQty: Number(form.outputQty) || 0,
      unit: product?.unit ?? editingBom?.unit ?? "pcs",
      version: form.version, notes: form.notes,
      components: form.components.map((l) => ({ itemId: l.itemId, sku: l.sku, name: l.name, unit: l.unit, qty: Number(l.qty) || 0, scrapPct: Number(l.scrapPct) || 0, unitCost: parseNominalInput(l.unitCost) || 0 })),
    }
  }
  function onSave(e: FormEvent) {
    e.preventDefault()
    if (formReadOnly) { toast.error("Archived BoMs are read-only — duplicate it to make changes"); return }
    const input = buildInput()
    if (editingId) {
      const r = updateBom(store, editingId, input)
      if ("error" in r) { toast.error(r.error); return }
      commit(r, "BoM updated")
    } else {
      const r = createBom(store, input)
      if ("error" in r) { toast.error(r.error); return }
      commit(r, "BoM created as draft")
    }
    setSheetOpen(false); resetForm()
  }
  function apply(result: BomStore | { error: string }, ok: string): boolean {
    if ("error" in result) { toast.error(result.error); return false }
    commit(result, ok); return true
  }
  const onActivate = (id: string) => apply(setBomStatus(store, id, "active"), "BoM activated")
  const onArchive = (id: string) => apply(setBomStatus(store, id, "archived"), "BoM archived")
  const onDuplicate = (id: string) => apply(duplicateBom(store, id), "Duplicated as a new draft with the version bumped")
  function onDelete(id: string) { if (apply(deleteBom(store, id), "BoM removed") && editingId === id) onSheetOpenChange(false) }
  function onBulkDelete(ids: string[]) {
    let next = store, removed = 0
    for (const id of ids) { const r = deleteBom(next, id); if ("error" in r) continue; next = r; removed += 1 }
    if (removed === 0) { toast.error("No BoMs could be deleted"); return }
    commit(next, `Removed ${removed} BoM${removed > 1 ? "s" : ""}`)
  }
  function onExportCsv() {
    const stamp = businessDate(new Date())
    downloadCsv(`bill-of-materials-${stamp}.csv`,
      ["Code", "Finished Product", "SKU", "Output Qty", "Unit", "Version", "Status", "Components", "Material Cost / Batch", "Material Cost / Unit", "Updated"],
      sorted.map((b) => [b.code, b.productName, b.productSku, b.outputQty, b.unit, b.version, bomStatusLabel(b.status), b.components.length, bomBatchCost(b).toFixed(2), bomUnitCost(b).toFixed(2), b.updatedAt.slice(0, 10)]),
      { title: "Bill of Materials" })
    toast.success(`Exported all ${sorted.length} BoMs`)
  }

  const columns = useMemo(() => columnHelper.columns([
    ...resourceBaseColumns<Bom>(),
    columnHelper.accessor("code", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="BoM Code" />,
      cell: ({ row }) => <button type="button" className="text-left font-medium hover:underline" onClick={() => openEdit(row.original)}>{row.original.code}</button>,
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
      id: "output", header: ({ column }) => <ResourceColumnHeader column={column} title="Output" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">Produces {fmtQty(row.original.outputQty)} {row.original.unit}</span>,
    }),
    columnHelper.accessor("version", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Version" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.version}</span>,
    }),
    columnHelper.accessor("status", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />,
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    }),
    columnHelper.display({
      id: "components", header: ({ column }) => <ResourceColumnHeader column={column} title="Components" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.components.length}</span>,
    }),
    columnHelper.display({
      id: "cost", header: ({ column }) => <ResourceColumnHeader column={column} title="Est. Cost / Unit" />,
      cell: ({ row }) => (
        <div className="grid"><span className="font-medium tabular-nums">{formatMoney(bomUnitCost(row.original))}</span><span className="text-xs tabular-nums text-muted-foreground">{formatMoney(bomBatchCost(row.original))} / batch</span></div>
      ),
    }),
    columnHelper.accessor("updatedAt", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Updated" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.updatedAt.slice(0, 10)}</span>,
    }),
    columnHelper.display({
      id: "actions",
      cell: ({ row }) => {
        const b = row.original
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}><EllipsisVerticalIcon /><span className="sr-only">Open menu</span></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={() => openEdit(b)}>{canEditBom(b.status) ? "Edit" : "View details"}</DropdownMenuItem>
              {b.status === "draft" ? <DropdownMenuItem onClick={() => onActivate(b.id)}><CheckCircle2Icon className="size-3.5" />Activate</DropdownMenuItem> : null}
              {b.status !== "archived" ? <DropdownMenuItem onClick={() => onArchive(b.id)}><ArchiveIcon className="size-3.5" />Archive</DropdownMenuItem> : null}
              <DropdownMenuItem onClick={() => onDuplicate(b.id)}><CopyIcon className="size-3.5" />Duplicate as draft</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => onDelete(b.id)}>Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    }),
  ]), [store, items]) // eslint-disable-line react-hooks/exhaustive-deps

  const summaryCards = [
    { label: "Total BoMs", value: String(summary.total), hint: "all product structures & recipes", icon: FileTextIcon },
    { label: "Active BoMs", value: String(summary.active), hint: "ready for Production Orders", icon: CheckCircle2Icon },
    { label: "Finished Products Covered", value: String(summary.finishedProductsCovered), hint: `${summary.totalComponents} component lines in total`, icon: PackageIcon },
    { label: "Avg Material Cost (Active)", value: formatMoney(summary.averageActiveUnitCost), hint: "per finished unit, scrap included", icon: LayersIcon },
  ]

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">Bill of Materials</h2>
              <p className="text-sm text-muted-foreground">Product structures &amp; recipes — define what goes into each finished product, with material cost roll-up and buildable checks, offline in localStorage.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={onExportCsv}><DownloadIcon />Export CSV</Button>
              <Button size="sm" onClick={openCreate}><PlusIcon />New BoM</Button>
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
              <h3 className="text-base font-semibold tracking-tight">BoMs</h3>
              <p className="text-sm text-muted-foreground">Open a row to view or edit. Draft → Activate when the recipe is ready; Archive retires a BoM (duplicate it to revive it as a draft).</p>
            </div>
            <ResourceDataTable
              data={filtered} columns={columns}
              searchValue={query} onSearchChange={setQuery}
              searchPlaceholder="Search code, product, SKU, component…"
              batchEntityName="BoM" onBatchDelete={onBulkDelete}
              addLabel="New BoM" onAddClick={openCreate}
              filterSlot={
                <div className="flex flex-wrap items-center gap-2">
                  <DataTableFacetedFilter title="Status" options={BOM_STATUSES} value={statusFilters} onValueChange={setStatusFilters} facets={statusFacets} />
                  {isFiltered ? <DataTableToolbarReset onReset={() => { setQuery(""); setStatusFilters([]) }} /> : null}
                </div>
              }
            />
          </div>

          <p className="text-xs text-muted-foreground">
            A BoM is a definition only — it never deducts stock. Production Orders (the next module) will consume Active BoMs to issue materials and receive finished goods. BoMs are stored in localStorage ({BOM_STORAGE_KEY}); component costs snapshot from Valuations.
          </p>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={sheetOpen} onOpenChange={onSheetOpenChange}
        title={editingId ? (formReadOnly ? "View BoM" : "Edit BoM") : "New BoM"}
        description={formReadOnly ? "Archived BoMs are read-only — duplicate to make changes." : "Finished product, output batch, and component lines."}
        footer={formReadOnly ? (
          <Button type="button" variant="outline" className="w-full" onClick={() => onSheetOpenChange(false)}>Close</Button>
        ) : (
          <CreateSheetSubmit form="bom-form"><PlusIcon />{editingId ? "Save changes" : "Create BoM"}</CreateSheetSubmit>
        )}
      >
        <form id="bom-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="bom-code">Code</Label>
              <Input id="bom-code" className="min-w-0" value={form.code} onChange={(e) => setForm((p) => ({ ...p, code: e.target.value }))} placeholder="BOM-006" disabled={formReadOnly} />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="bom-version">Version</Label>
              <Input id="bom-version" className="min-w-0" value={form.version} onChange={(e) => setForm((p) => ({ ...p, version: e.target.value }))} placeholder="v1" disabled={formReadOnly} />
            </div>
          </div>

          <div className="grid min-w-0 gap-2">
            <Label>Finished product</Label>
            <Select value={form.productItemId || undefined} onValueChange={onProductChange} disabled={formReadOnly}>
              <SelectTrigger className="w-full min-w-0" title={product ? `${product.sku} · ${product.name}` : undefined}><SelectValue placeholder="Select an inventory item…" /></SelectTrigger>
              <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]">
                {items.filter((i) => i.status !== "archived").map((item) => (
                  <SelectItem key={item.id} value={item.id} title={`${item.sku} · ${item.name} (${item.unit})`}>{truncateLabel(`${item.sku} · ${item.name}`)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {product ? (
              <div className="flex min-w-0 items-center gap-2.5">
                <ItemThumb name={product.name} imageUrl={primaryImage(product)} />
                <p className="min-w-0 truncate text-xs text-muted-foreground" title={`${product.name} · ${product.sku}`}>{product.sku} · stock {fmtQty(product.quantity)} {product.unit}</p>
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="bom-output">Output qty per batch</Label>
              <Input id="bom-output" type="number" min={0} step="any" inputMode="decimal" className="min-w-0" value={form.outputQty} onChange={(e) => setForm((p) => ({ ...p, outputQty: e.target.value }))} disabled={formReadOnly} />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label>Unit</Label>
              <div className="flex h-9 items-center rounded-md border bg-muted/40 px-3 text-sm text-muted-foreground">{product?.unit ?? editingBom?.unit ?? "—"}</div>
            </div>
          </div>

          {editingBom ? (
            <div className="grid gap-2"><Label>Status</Label><div className="flex h-9 items-center"><StatusBadge status={editingBom.status} /></div></div>
          ) : null}

          <div className="grid min-w-0 gap-2">
            <Label htmlFor="bom-notes">Notes</Label>
            <Textarea id="bom-notes" className="max-h-24 min-w-0 resize-y overflow-y-auto" value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} placeholder="Optional notes" rows={2} disabled={formReadOnly} />
          </div>

          {/* Live roll-up + buildable */}
          <div className="grid min-w-0 gap-1.5 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
            <div className="flex min-w-0 justify-between gap-2"><span className="min-w-0 truncate text-muted-foreground">Material cost / batch</span><span className="shrink-0 tabular-nums">{formatMoney(bomBatchCost(formBom))}</span></div>
            <div className="flex min-w-0 justify-between gap-2"><span className="min-w-0 truncate text-muted-foreground">Cost / finished unit</span><span className="shrink-0 tabular-nums">{formatMoney(bomUnitCost(formBom))}</span></div>
            <div className="flex min-w-0 justify-between gap-2"><span className="min-w-0 truncate text-muted-foreground">Components</span><span className="shrink-0 tabular-nums">{formBom.components.length}</span></div>
            <div className="flex min-w-0 justify-between gap-2 border-t pt-1.5 font-medium">
              <span className="flex min-w-0 items-center gap-1.5 truncate"><HammerIcon className="size-3.5 shrink-0" />Can build (current stock)</span>
              <span className={cn("shrink-0 tabular-nums", formBuildable.hasShortage && formBom.components.length > 0 && "text-destructive")}>
                {formBom.components.length === 0 ? "—" : `${fmtQty(formBuildable.maxBatches)} batch${formBuildable.maxBatches === 1 ? "" : "es"} · ${fmtQty(formBuildable.maxUnits)} ${product?.unit ?? editingBom?.unit ?? "units"}`}
              </span>
            </div>
            {formBom.components.length > 0 && formBuildable.hasShortage ? <p className="text-xs text-destructive">Some components are short for even one batch — see line availability below.</p> : null}
          </div>

          <div className="grid min-w-0 gap-3">
            <Label className="flex items-center gap-1.5"><FactoryIcon className="size-3.5 text-muted-foreground" />Components (per batch)</Label>
            {!formReadOnly ? (
              <div className="flex min-w-0 gap-2">
                <Select value={picker || undefined} onValueChange={setPicker}>
                  <SelectTrigger className="w-full min-w-0"><SelectValue placeholder="Pick a component item…" /></SelectTrigger>
                  <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]">
                    {items.filter((i) => i.status !== "archived" && i.id !== form.productItemId && !chosenIds.has(i.id)).map((item) => (
                      <SelectItem key={item.id} value={item.id} title={`${item.sku} · ${item.name} (${item.unit}) · stock ${item.quantity}`}>{truncateLabel(`${item.sku} · ${item.name}`)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button type="button" variant="outline" className="shrink-0" disabled={!picker} onClick={() => addComponent(picker)}>Add</Button>
              </div>
            ) : null}
            <p className="text-xs break-words text-muted-foreground">The finished product and duplicate components are excluded. Unit cost snapshots from Valuations — override it per line if needed.</p>

            {form.components.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">No components yet. Pick inventory items above to build the recipe.</p>
            ) : null}

            {form.components.map((line, index) => {
              const item = itemById.get(line.itemId)
              const need = effectiveQty({ qty: Number(line.qty) || 0, scrapPct: Number(line.scrapPct) || 0 })
              const stock = item ? Math.max(0, item.quantity) : 0
              const batches = need > 0 ? Math.floor(stock / need) : 0
              const shortage = stock < need
              const lineCost = need * Math.max(0, parseNominalInput(line.unitCost) || 0)
              return (
                <div key={line.key} className="grid min-w-0 gap-2 rounded-lg border p-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <ItemThumb name={line.name} imageUrl={item ? primaryImage(item) : ""} />
                    <div className="grid min-w-0 flex-1">
                      <span className="truncate text-sm font-medium" title={line.name}>{line.name}</span>
                      <span className="text-xs tabular-nums text-muted-foreground">{line.sku} · {line.unit}</span>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground">#{index + 1}</span>
                    {!formReadOnly ? (
                      <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0 text-muted-foreground" onClick={() => setForm((p) => ({ ...p, components: p.components.filter((l) => l.key !== line.key) }))}><Trash2Icon className="size-3.5" /><span className="sr-only">Remove component</span></Button>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-3 gap-2 [&>*]:min-w-0">
                    <div className="grid min-w-0 gap-1.5"><Label className="text-xs">Qty / batch</Label><Input type="number" min={0} step="any" inputMode="decimal" value={line.qty} onChange={(e) => updateLine(line.key, { qty: e.target.value })} disabled={formReadOnly} /></div>
                    <div className="grid min-w-0 gap-1.5"><Label className="text-xs">Scrap %</Label><Input type="number" min={0} max={100} step="any" inputMode="decimal" value={line.scrapPct} onChange={(e) => updateLine(line.key, { scrapPct: e.target.value })} disabled={formReadOnly} /></div>
                    <div className="grid min-w-0 gap-1.5"><Label className="text-xs">Unit cost</Label><AmountInput placeholder="0" value={line.unitCost} onValueChange={(unitCost) => updateLine(line.key, { unitCost })} disabled={formReadOnly} /></div>
                  </div>
                  <p className={cn("flex flex-wrap gap-x-2 text-xs tabular-nums text-muted-foreground", shortage && "text-destructive")}>
                    <span>Need {fmtQty(need)} {line.unit}/batch (incl. scrap)</span>
                    <span>· Line cost {formatMoney(lineCost)}</span>
                    <span>· Stock {fmtQty(stock)} {line.unit}{item ? "" : " (item not found)"}</span>
                    <span>· {need > 0 ? (shortage ? `Short — 0 batches` : `Enough for ${fmtQty(batches)} batch${batches === 1 ? "" : "es"}`) : "No need"}</span>
                  </p>
                </div>
              )
            })}
          </div>

          {editingBom ? (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              {editingBom.status === "draft" ? <Button type="button" variant="outline" size="sm" onClick={() => onActivate(editingBom.id)}><CheckCircle2Icon />Activate</Button> : null}
              {editingBom.status !== "archived" ? <Button type="button" variant="outline" size="sm" onClick={() => onArchive(editingBom.id)}><ArchiveIcon />Archive</Button> : null}
              <Button type="button" variant="outline" size="sm" onClick={() => onDuplicate(editingBom.id)}><CopyIcon />Duplicate as draft</Button>
              <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={() => onDelete(editingBom.id)}><Trash2Icon />Delete</Button>
            </div>
          ) : null}

          <p className="text-xs break-words text-muted-foreground">
            Cost per finished unit = Σ(qty × (1 + scrap%) × unit cost) ÷ output qty. “Can build” is read-only against current Item Master stock and does not deduct anything — production execution belongs to Production Orders.
          </p>
        </form>
      </CreateSheet>
    </div>
  )
}
