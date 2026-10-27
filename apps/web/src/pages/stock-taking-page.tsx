"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  CheckCircle2Icon,
  ClipboardCheckIcon,
  EllipsisVerticalIcon,
  FileTextIcon,
  ListPlusIcon,
  PlayIcon,
  PlusIcon,
  ScanSearchIcon,
  Trash2Icon,
  XCircleIcon,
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
import { Label } from "@starter/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@starter/ui/select"
import { Switch } from "@starter/ui/switch"
import { Textarea } from "@starter/ui/textarea"
import { formatMoney } from "@/lib/currency-settings"
import { useTx } from "@/lib/i18n"
import {
  INVENTORY_STORAGE_KEY,
  INVENTORY_UPDATED_EVENT,
  loadInventory,
  persistInventory,
  primaryImage,
  type InventoryItem,
} from "@/lib/inventory-store"
import {
  locationLabel,
  loadMovementStore,
  persistMovementStore,
  STOCK_LOCATIONS,
} from "@/lib/movement-store"
import {
  canCancelSession, canCompleteSession, canDeleteSession, canEditSession, canStartCounting,
  cancelStockTakingSession, completeStockTakingSession, createStockTakingSession,
  deleteStockTakingSession, linesFromInventory,
  loadStockTakingStore, nextStockTakingNumber, persistStockTakingStore, sessionTotals,
  sortSessionsNewestFirst, startCountingSession, STOCK_TAKING_STATUSES, STOCK_TAKING_STORAGE_KEY,
  summarizeStockTaking, updateStockTakingSession,
  type StockTakingSession, type StockTakingStatus, type StockTakingStore,
} from "@/lib/stock-taking-store"
import { cn } from "@/lib/utils"
import { businessDate } from "@/lib/business-day"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

const columnHelper = createResourceColumnHelper<StockTakingSession>()

type LineFormState = {
  key: string
  id?: string
  itemId: string
  sku: string
  name: string
  unit: string
  imageUrl: string
  systemQty: string
  countedQty: string
  unitCost: string
}
const blankLine = (): Omit<LineFormState, "key"> => ({
  itemId: "", sku: "", name: "", unit: "pcs", imageUrl: "", systemQty: "0", countedQty: "", unitCost: "",
})
type FormState = {
  number: string
  date: string
  locationId: string
  countedBy: string
  notes: string
  status: StockTakingStatus
  lines: LineFormState[]
}

let lineKeySeq = 0
function newLineKey() { lineKeySeq += 1; return `line_${lineKeySeq}_${Date.now().toString(36)}` }

function emptyForm(number = ""): FormState {
  return {
    number,
    date: businessDate(new Date()),
    locationId: "warehouse",
    countedBy: "Warehouse Admin",
    notes: "",
    status: "draft",
    lines: [],
  }
}

function fmtQty(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2)
}
function signedQty(value: number): string {
  if (value === 0) return "0"
  return `${value > 0 ? "+" : "−"}${fmtQty(Math.abs(value))}`
}
function signedMoney(value: number): string {
  if (value === 0) return formatMoney(0)
  return `${value > 0 ? "+" : "−"}${formatMoney(Math.abs(value))}`
}

function statusLabelTx(
  status: StockTakingStatus,
  tx: (en: string, id: string) => string,
): string {
  if (status === "counting") return tx("Counting", "Sedang dihitung")
  if (status === "completed") return tx("Completed", "Selesai")
  if (status === "cancelled") return tx("Cancelled", "Dibatalkan")
  return tx("Draft", "Draft")
}

function StatusBadge({ status }: { status: StockTakingStatus }) {
  const tx = useTx()
  const label = statusLabelTx(status, tx)
  if (status === "completed") return <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"><CheckCircle2Icon className="size-3.5" />{label}</Badge>
  if (status === "counting") return <Badge variant="outline" className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"><ScanSearchIcon className="size-3.5" />{label}</Badge>
  if (status === "cancelled") return <Badge variant="outline" className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"><XCircleIcon className="size-3.5" />{label}</Badge>
  return <Badge variant="secondary" className="gap-1 px-1.5"><FileTextIcon className="size-3.5" />{label}</Badge>
}

function VarianceText({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("tabular-nums font-medium", value > 0 && "text-emerald-600 dark:text-emerald-400", value < 0 && "text-destructive", value === 0 && "text-muted-foreground", className)}>
      {signedQty(value)}
    </span>
  )
}

function ItemThumb({ name, imageUrl }: { name: string; imageUrl: string }) {
  if (imageUrl) return <img src={imageUrl} alt={name} className="size-10 shrink-0 rounded-lg object-cover" loading="lazy" />
  const initials = name.split(/\s+/).filter(Boolean).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "?"
  return <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-xs font-medium text-primary" aria-hidden>{initials}</div>
}

export function StockTakingPage() {
  const tx = useTx()
  const [store, setStore] = useState<StockTakingStore>({ sessions: [] })
  const [items, setItems] = useState<InventoryItem[]>([])
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(() => emptyForm())
  const [lineQuery, setLineQuery] = useState("")
  const [onlyVariances, setOnlyVariances] = useState(false)

  useEffect(() => {
    setStore(loadStockTakingStore())
    setItems(loadInventory())
  }, [])

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STOCK_TAKING_STORAGE_KEY || e.key === null) setStore(loadStockTakingStore())
      if (e.key === INVENTORY_STORAGE_KEY || e.key === null) setItems(loadInventory())
    }
    const onInventory = () => setItems(loadInventory())
    window.addEventListener("storage", onStorage)
    window.addEventListener(INVENTORY_UPDATED_EVENT, onInventory)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener(INVENTORY_UPDATED_EVENT, onInventory)
    }
  }, [])

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const summary = useMemo(() => summarizeStockTaking(store.sessions), [store.sessions])

  const sorted = useMemo(() => sortSessionsNewestFirst(store.sessions), [store.sessions])
  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter((s) =>
      s.number.toLowerCase().includes(q) ||
      locationLabel(s.locationId).toLowerCase().includes(q) ||
      statusLabelTx(s.status, tx).toLowerCase().includes(q) ||
      s.countedBy.toLowerCase().includes(q) ||
      (s.notes?.toLowerCase().includes(q) ?? false) ||
      s.lines.some((l) => l.name.toLowerCase().includes(q) || l.sku.toLowerCase().includes(q)))
  }, [sorted, query, tx])
  const statusFacets = useMemo(() => computeFacetCounts(queryFiltered, (s) => s.status), [queryFiltered])
  const filtered = useMemo(
    () => queryFiltered.filter((s) => statusFilters.length === 0 || statusFilters.includes(s.status)),
    [queryFiltered, statusFilters])
  const isFiltered = query.trim().length > 0 || statusFilters.length > 0

  const editingSession = editingId ? store.sessions.find((s) => s.id === editingId) : undefined
  const formReadOnly = Boolean(editingId && editingSession && !canEditSession(editingSession.status))

  // Live totals from the sheet form (unsaved counts included).
  const formTotals = useMemo(() => {
    let counted = 0, varianceLines = 0, net = 0, abs = 0, netValue = 0, hasCost = false
    for (const line of form.lines) {
      const system = Number(line.systemQty) || 0
      const countedQty = line.countedQty.trim() === "" ? null : Number(line.countedQty)
      const variance = countedQty === null || !line.itemId ? 0 : countedQty - system
      if (countedQty !== null && line.itemId) counted += 1
      if (variance !== 0) varianceLines += 1
      net += variance; abs += Math.abs(variance)
      netValue += variance * Math.max(0, Number(line.unitCost) || 0)
      if ((Number(line.unitCost) || 0) > 0) hasCost = true
    }
    return { total: form.lines.length, counted, varianceLines, net, abs, netValue, hasCost }
  }, [form.lines])

  const visibleLines = useMemo(() => {
    const q = lineQuery.trim().toLowerCase()
    return form.lines.filter((line) => {
      if (q && !`${line.name} ${line.sku}`.toLowerCase().includes(q)) return false
      if (onlyVariances) {
        const countedQty = line.countedQty.trim() === "" ? null : Number(line.countedQty)
        if (countedQty === null || countedQty === (Number(line.systemQty) || 0)) return false
      }
      return true
    })
  }, [form.lines, lineQuery, onlyVariances])

  function commitStore(next: StockTakingStore, success?: string) {
    setStore(next)
    if (!persistStockTakingStore(next)) toast.error(tx("Could not save — storage may be full", "Gagal menyimpan — penyimpanan mungkin penuh"))
    else if (success) toast.success(success)
  }

  function resetForm() {
    setForm(emptyForm(nextStockTakingNumber(store.sessions)))
    setEditingId(null)
    setLineQuery("")
    setOnlyVariances(false)
  }

  function onSheetOpenChange(open: boolean) {
    setSheetOpen(open)
    if (!open) resetForm()
  }

  function openCreate() {
    setEditingId(null)
    setItems(loadInventory())
    setForm(emptyForm(nextStockTakingNumber(store.sessions)))
    setLineQuery(""); setOnlyVariances(false)
    setSheetOpen(true)
  }

  function openEdit(session: StockTakingSession) {
    setEditingId(session.id)
    setItems(loadInventory())
    setForm({
      number: session.number, date: session.date, locationId: session.locationId,
      countedBy: session.countedBy, notes: session.notes ?? "", status: session.status,
      lines: session.lines.map((l) => ({
        key: l.id, id: l.id, itemId: l.itemId,
        sku: l.sku, name: l.name, unit: l.unit, imageUrl: l.imageUrl,
        systemQty: String(l.systemQty),
        countedQty: l.countedQty === null ? "" : String(l.countedQty),
        unitCost: l.unitCost ? String(l.unitCost) : "",
      })),
    })
    setLineQuery(""); setOnlyVariances(false)
    setSheetOpen(true)
  }

  function updateLine(key: string, patch: Partial<Omit<LineFormState, "key">>) {
    setForm((prev) => ({ ...prev, lines: prev.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }))
  }

  function pickItem(key: string, itemId: string) {
    const item = itemById.get(itemId)
    setForm((prev) => ({
      ...prev,
      lines: prev.lines.map((l) =>
        l.key === key
          ? {
              ...l, itemId,
              sku: item?.sku ?? "", name: item?.name ?? "", unit: item?.unit ?? "pcs",
              imageUrl: item ? primaryImage(item) : "",
              systemQty: item ? String(item.quantity) : l.systemQty,
            }
          : l),
    }))
  }

  function addAllItems() {
    const fresh = loadInventory()
    setItems(fresh)
    setForm((prev) => {
      const existing = new Set(prev.lines.map((l) => l.itemId).filter(Boolean))
      const generated = linesFromInventory(fresh, existing)
      if (generated.length === 0) { toast.info(tx("All inventory items are already in this session", "Semua item inventaris sudah ada di sesi ini")); return prev }
      toast.success(
        tx(
          `Added ${generated.length} item${generated.length === 1 ? "" : "s"} from inventory`,
          `${generated.length} item ditambahkan dari inventaris`,
        ),
      )
      return {
        ...prev,
        lines: [
          ...prev.lines,
          ...generated.map((l) => ({
            key: l.id, id: undefined, itemId: l.itemId,
            sku: l.sku, name: l.name, unit: l.unit, imageUrl: l.imageUrl,
            systemQty: String(l.systemQty), countedQty: "", unitCost: "",
          })),
        ],
      }
    })
  }

  function buildInput() {
    return {
      number: form.number, date: form.date, locationId: form.locationId,
      countedBy: form.countedBy, notes: form.notes,
      lines: form.lines.map((l) => ({
        id: l.id,
        itemId: l.itemId,
        sku: l.sku,
        name: l.name,
        unit: l.unit,
        imageUrl: l.imageUrl,
        systemQty: Number(l.systemQty) || 0,
        countedQty: l.countedQty.trim() === "" ? null : Math.max(0, Number(l.countedQty) || 0),
        unitCost: Math.max(0, Number(l.unitCost) || 0),
      })),
    }
  }

  function onSave(event: FormEvent) {
    event.preventDefault()
    if (formReadOnly) { toast.error(tx("Completed and cancelled sessions are read-only", "Sesi selesai dan dibatalkan hanya baca")); return }
    const input = buildInput()
    if (editingId) {
      const result = updateStockTakingSession(store, editingId, input)
      if ("error" in result) { toast.error(result.error); return }
      commitStore(result, tx("Stock taking session updated", "Sesi stok opname diperbarui"))
    } else {
      const result = createStockTakingSession(store, input)
      if ("error" in result) { toast.error(result.error); return }
      commitStore(result, tx("Stock taking session created as draft", "Sesi stok opname dibuat sebagai draft"))
    }
    setSheetOpen(false)
    resetForm()
  }

  function applySimple(result: StockTakingStore | { error: string }, success: string): boolean {
    if ("error" in result) { toast.error(result.error); return false }
    commitStore(result, success)
    return true
  }

  function onStart(id: string) {
    if (applySimple(startCountingSession(store, id), tx("Counting started", "Penghitungan dimulai"))) {
      if (editingId === id) setForm((p) => ({ ...p, status: "counting" }))
    }
  }

  function onCancel(id: string) {
    if (applySimple(cancelStockTakingSession(store, id), tx("Session cancelled", "Sesi dibatalkan"))) {
      if (editingId === id) setForm((p) => ({ ...p, status: "cancelled" }))
    }
  }

  function onDelete(id: string) {
    if (applySimple(deleteStockTakingSession(store, id), tx("Session removed", "Sesi dihapus")) && editingId === id) onSheetOpenChange(false)
  }

  function onBulkDelete(ids: string[]) {
    let next = store
    let removed = 0
    for (const id of ids) {
      const result = deleteStockTakingSession(next, id)
      if ("error" in result) continue
      next = result; removed += 1
    }
    if (removed === 0) { toast.error(tx("No sessions could be deleted", "Tidak ada sesi yang bisa dihapus")); return }
    commitStore(
      next,
      tx(
        `Removed ${removed} session${removed > 1 ? "s" : ""}`,
        `${removed} sesi dihapus`,
      ),
    )
  }

  /** Post a counting session: adjust global inventory + book ledger adjustments. */
  function onComplete(id: string) {
    // Save any unsaved sheet edits first so posting uses what the user sees.
    let working = store
    if (sheetOpen && editingId === id && !formReadOnly) {
      const saved = updateStockTakingSession(store, id, buildInput())
      if ("error" in saved) { toast.error(saved.error); return }
      working = saved
    }
    const freshInventory = loadInventory()
    const freshMovements = loadMovementStore()
    const result = completeStockTakingSession(working, id, freshInventory, freshMovements)
    if ("error" in result) { toast.error(result.error); return }
    if (!persistInventory(result.inventory)) { toast.error(tx("Could not update inventory — storage may be full", "Gagal memperbarui inventaris — penyimpanan mungkin penuh")); return }
    persistMovementStore(result.movements)
    setItems(result.inventory)
    setStore(result.stockTaking)
    if (!persistStockTakingStore(result.stockTaking)) toast.error(tx("Session saved locally but storage may be full", "Sesi tersimpan lokal tetapi penyimpanan mungkin penuh"))
    if (editingId === id) setForm((p) => ({ ...p, status: "completed" }))
    const totals = sessionTotals(result.session)
    toast.success(
      totals.varianceLines > 0
        ? tx(
            `Completed — inventory adjusted on ${totals.varianceLines} variance line${totals.varianceLines === 1 ? "" : "s"}`,
            `Selesai — inventaris disesuaikan pada ${totals.varianceLines} baris selisih`,
          )
        : tx("Completed — counts matched system quantities", "Selesai — hitungan sesuai qty sistem"),
    )
  }

  const rowActions = useLatestHandlers({ onDelete, onStart, onCancel, onComplete })
  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<StockTakingSession>(),
        columnHelper.accessor("number", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Session #", "No. Sesi")} />,
          cell: ({ row }) => (
            <button type="button" className="text-left font-medium hover:underline" onClick={() => openEdit(row.original)}>
              {row.original.number}
            </button>
          ),
        }),
        columnHelper.accessor("date", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Date", "Tanggal")} />,
          cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.date}</span>,
        }),
        columnHelper.accessor("locationId", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Location", "Lokasi")} />,
          cell: ({ row }) => <span className="font-medium">{locationLabel(row.original.locationId)}</span>,
        }),
        columnHelper.accessor("status", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Status", "Status")} />,
          cell: ({ row }) => <StatusBadge status={row.original.status} />,
        }),
        columnHelper.display({
          id: "counted",
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Items Counted", "Item dihitung")} />,
          cell: ({ row }) => {
            const t = sessionTotals(row.original)
            return <span className="tabular-nums text-muted-foreground">{t.countedLines} / {t.totalLines} {tx("items", "item")}</span>
          },
        }),
        columnHelper.display({
          id: "variance",
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Total Variance", "Total selisih")} />,
          cell: ({ row }) => {
            const t = sessionTotals(row.original)
            if (t.totalLines === 0) return <span className="text-muted-foreground">—</span>
            return (
              <div className="grid">
                <span className="flex items-baseline gap-1">
                  <VarianceText value={t.netVariance} />
                  <span className="text-xs text-muted-foreground">{tx("units", "satuan")}{t.hasCost ? ` · ${signedMoney(t.netVarianceValue)}` : ""}</span>
                </span>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {t.absVariance} {tx("abs", "mutlak")} · {t.varianceLines}{" "}
                  {t.varianceLines === 1 ? tx("variance line", "baris selisih") : tx("variance lines", "baris selisih")}
                </span>
              </div>
            )
          },
        }),
        columnHelper.accessor("countedBy", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Counted By", "Dihitung oleh")} />,
          cell: ({ row }) => <span className="text-muted-foreground">{row.original.countedBy}</span>,
        }),
        columnHelper.display({
          id: "actions",
          cell: ({ row }) => {
            const s = row.original
            return (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}>
                    <EllipsisVerticalIcon /><span className="sr-only">{tx("Open menu", "Buka menu")}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onClick={() => openEdit(s)}>{canEditSession(s.status) ? tx("Edit / count", "Edit / hitung") : tx("View details", "Lihat detail")}</DropdownMenuItem>
                  {canStartCounting(s.status) ? <DropdownMenuItem onClick={() => rowActions.onStart(s.id)}><PlayIcon className="size-3.5" />{tx("Start counting", "Mulai hitung")}</DropdownMenuItem> : null}
                  {canCompleteSession(s.status) ? <DropdownMenuItem onClick={() => rowActions.onComplete(s.id)}><CheckCircle2Icon className="size-3.5" />{tx("Complete & post adjustments", "Selesai & posting penyesuaian")}</DropdownMenuItem> : null}
                  {canCancelSession(s.status) ? <DropdownMenuItem onClick={() => rowActions.onCancel(s.id)}><XCircleIcon className="size-3.5" />{tx("Cancel", "Batalkan")}</DropdownMenuItem> : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" disabled={!canDeleteSession(s.status)} onClick={() => rowActions.onDelete(s.id)}>{tx("Delete", "Hapus")}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          },
        }),
      ]),
    [store, items, tx, rowActions],
  )

  const summaryCards = useMemo(
    () => [
      {
        label: tx("Sessions This Month", "Sesi bulan ini"),
        value: summary.sessionsThisMonth,
        hint: tx("excluding cancelled", "tidak termasuk dibatalkan"),
        icon: ClipboardCheckIcon,
      },
      {
        label: tx("In Progress", "Sedang berjalan"),
        value: summary.inProgressCount,
        hint: tx("currently counting", "sedang dihitung"),
        icon: ScanSearchIcon,
      },
      {
        label: tx("Completed", "Selesai"),
        value: summary.completedCount,
        hint: tx("posted to inventory", "diposting ke inventaris"),
        icon: CheckCircle2Icon,
      },
      {
        label: tx("Total Variance This Month", "Total selisih bulan ini"),
        value: `${fmtQty(summary.varianceUnitsThisMonth)} ${tx("units", "satuan")}`,
        hint:
          summary.varianceValueThisMonth > 0
            ? tx(
                `${formatMoney(summary.varianceValueThisMonth)} absolute variance value`,
                `${formatMoney(summary.varianceValueThisMonth)} nilai selisih mutlak`,
              )
            : tx("posted sessions only", "hanya sesi ter-posting"),
        icon: FileTextIcon,
      },
    ],
    [summary, tx],
  )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">{tx("Stock Taking", "Stok Opname")}</h2>
              <p className="text-sm text-muted-foreground">
                {tx("Count physical stock by location, review variances, and post adjustments back to Item Master — offline in localStorage.", "Hitung stok fisik per lokasi, tinjau selisih, dan posting penyesuaian ke Master Item — offline di penyimpanan lokal.")}
              </p>
            </div>
            <Button size="sm" onClick={openCreate}><PlusIcon />{tx("New Session", "Sesi Baru")}</Button>
          </div>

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
              <h3 className="text-base font-semibold tracking-tight">{tx("Sessions", "Daftar sesi")}</h3>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "Draft → start counting → complete to post counted quantities to inventory and the movement ledger.",
                  "Draft → mulai hitung → selesai untuk posting qty hitung ke inventaris dan buku pergerakan.",
                )}
              </p>
            </div>
            <ResourceDataTable
              data={filtered}
              columns={columns}
              searchValue={query}
              onSearchChange={setQuery}
              searchPlaceholder={tx("Search ST, location, item, SKU…", "Cari ST, lokasi, item, SKU…")}
              batchEntityName={tx("session", "sesi")}
              onBatchDelete={onBulkDelete}
              addLabel={tx("New Session", "Sesi Baru")}
              onAddClick={openCreate}
              filterSlot={
                <div className="flex flex-wrap items-center gap-2">
                  <DataTableFacetedFilter
                    title={tx("Status", "Status")}
                    options={STOCK_TAKING_STATUSES.map((s) => ({
                      value: s.value,
                      label: statusLabelTx(s.value, tx),
                    }))}
                    value={statusFilters}
                    onValueChange={setStatusFilters}
                    facets={statusFacets}
                  />
                  {isFiltered ? <DataTableToolbarReset onReset={() => { setQuery(""); setStatusFilters([]) }} /> : null}
                </div>
              }
            />
          </div>

          <p className="text-xs text-muted-foreground">
            {tx(
              "Note: Item Master tracks one global quantity per item. Completing a session sets that quantity to the counted qty for every counted line, so POS availability stays in sync. Variance lines are booked as signed Adjustment entries in Movement & Transfers.",
              "Catatan: Master Item menyimpan satu qty global per item. Menyelesaikan sesi mengatur qty tersebut ke qty hitung untuk setiap baris yang dihitung, sehingga ketersediaan POS tetap selaras. Baris selisih dicatat sebagai entri Penyesuaian bertanda di Pergerakan & Transfer.",
            )}
          </p>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={sheetOpen}
        onOpenChange={onSheetOpenChange}
        title={
          editingId
            ? formReadOnly
              ? tx("View Session", "Lihat Sesi")
              : tx("Edit Session", "Edit Sesi")
            : tx("New Session", "Sesi Baru")
        }
        description={
          formReadOnly
            ? tx("Completed and cancelled sessions are read-only.", "Sesi selesai dan dibatalkan hanya baca.")
            : tx(
                "Snapshot system quantities, enter physical counts, then complete to post adjustments.",
                "Ambil snapshot qty sistem, isi hitungan fisik, lalu selesaikan untuk posting penyesuaian.",
              )
        }
        footer={
          formReadOnly ? (
            <Button type="button" variant="outline" className="w-full" onClick={() => onSheetOpenChange(false)}>{tx("Close", "Tutup")}</Button>
          ) : (
            <CreateSheetSubmit form="stock-taking-form"><PlusIcon />{editingId ? tx("Save Changes", "Simpan Perubahan") : tx("Create Session", "Buat Sesi")}</CreateSheetSubmit>
          )
        }
      >
        <form id="stock-taking-form" className="grid gap-4" onSubmit={onSave}>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="st-number">{tx("Number", "Nomor")}</Label>
              <Input id="st-number" value={form.number} onChange={(e) => setForm((p) => ({ ...p, number: e.target.value }))} placeholder="ST-1004" disabled={formReadOnly} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="st-date">{tx("Date", "Tanggal")}</Label>
              <Input id="st-date" type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} disabled={formReadOnly} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label>{tx("Location", "Lokasi")}</Label>
              <Select value={form.locationId} onValueChange={(v) => setForm((p) => ({ ...p, locationId: v }))} disabled={formReadOnly}>
                <SelectTrigger className="w-full"><SelectValue placeholder={tx("Location", "Lokasi")} /></SelectTrigger>
                <SelectContent>{STOCK_LOCATIONS.map((l) => <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="st-counted-by">{tx("Counted By", "Dihitung oleh")}</Label>
              <Input id="st-counted-by" value={form.countedBy} onChange={(e) => setForm((p) => ({ ...p, countedBy: e.target.value }))} placeholder={tx("Warehouse Admin", "Admin Gudang")} disabled={formReadOnly} />
            </div>
          </div>

          {editingId ? (
            <div className="grid gap-2">
              <Label>{tx("Status", "Status")}</Label>
              <div className="flex h-9 items-center gap-2">
                <StatusBadge status={form.status} />
                {editingSession?.postedAt ? <span className="text-xs text-muted-foreground">{tx("Posted", "Diposting")} {editingSession.postedAt.slice(0, 10)}</span> : null}
              </div>
            </div>
          ) : null}

          <div className="grid gap-2">
            <Label htmlFor="st-notes">{tx("Notes", "Catatan")}</Label>
            <Textarea id="st-notes" value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} placeholder={tx("Optional session notes", "Catatan sesi (opsional)")} rows={2} disabled={formReadOnly} />
          </div>

          {/* Variance summary */}
          <div className="grid grid-cols-3 gap-2 rounded-lg border p-3 text-center">
            <div><p className="text-xs text-muted-foreground">{tx("Counted", "Dihitung")}</p><p className="tabular-nums font-medium">{formTotals.counted} / {formTotals.total}</p></div>
            <div><p className="text-xs text-muted-foreground">{tx("Variance", "Selisih")}</p><p className="tabular-nums"><VarianceText value={formTotals.net} /> <span className="text-xs text-muted-foreground">({formTotals.abs} {tx("abs", "mutlak")})</span></p></div>
            <div><p className="text-xs text-muted-foreground">{tx("Variance Value", "Nilai selisih")}</p><p className="tabular-nums font-medium">{formTotals.hasCost ? signedMoney(formTotals.netValue) : "—"}</p></div>
          </div>

          <div className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="flex items-center gap-1.5"><ClipboardCheckIcon className="size-3.5 text-muted-foreground" />{tx("Count Lines", "Baris hitung")}</Label>
              {!formReadOnly ? (
                <div className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={addAllItems}><ListPlusIcon />{tx("Add All Items", "Tambah Semua Item")}</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => setForm((p) => ({ ...p, lines: [...p.lines, { key: newLineKey(), ...blankLine() }] }))}><PlusIcon />{tx("Add Item", "Tambah Item")}</Button>
                </div>
              ) : null}
            </div>

            {form.lines.length > 3 ? (
              <div className="flex flex-wrap items-center gap-3">
                <Input value={lineQuery} onChange={(e) => setLineQuery(e.target.value)} placeholder={tx("Search lines by name or SKU…", "Cari baris berdasarkan nama atau SKU…")} className="h-8 flex-1" />
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Switch checked={onlyVariances} onCheckedChange={setOnlyVariances} />
                  {tx("Only variances", "Hanya selisih")}
                </label>
              </div>
            ) : null}

            {form.lines.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
                {tx(
                  "No count lines yet. Use Add All Items to snapshot current inventory, or Add Item to pick items manually.",
                  "Belum ada baris hitung. Gunakan Tambah Semua Item untuk snapshot inventaris saat ini, atau Tambah Item untuk memilih item secara manual.",
                )}
              </p>
            ) : visibleLines.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{tx("No lines match the current line filter.", "Tidak ada baris yang cocok dengan filter baris saat ini.")}</p>
            ) : null}

            {visibleLines.map((line) => {
              const item = itemById.get(line.itemId)
              const name = line.name
              const sku = line.sku
              const unit = line.unit
              const imageUrl = line.imageUrl
              const system = Number(line.systemQty) || 0
              const countedQty = line.countedQty.trim() === "" ? null : Number(line.countedQty)
              const variance = countedQty === null ? 0 : countedQty - system
              const varianceValue = variance * Math.max(0, Number(line.unitCost) || 0)
              const chosenIds = new Set(form.lines.filter((l) => l.key !== line.key).map((l) => l.itemId))
              return (
                <div key={line.key} className="grid gap-2 rounded-lg border p-3">
                  {line.itemId ? (
                    <div className="flex items-center gap-3">
                      <ItemThumb name={name} imageUrl={imageUrl} />
                      <div className="grid min-w-0 flex-1">
                        <span className="truncate text-sm font-medium">{name}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">{sku} · {unit}</span>
                      </div>
                      {!formReadOnly ? (
                        <Button type="button" variant="ghost" size="icon" className="size-7 text-muted-foreground" onClick={() => setForm((p) => ({ ...p, lines: p.lines.filter((l) => l.key !== line.key) }))}>
                          <Trash2Icon className="size-3.5" /><span className="sr-only">{tx("Remove line", "Hapus baris")}</span>
                        </Button>
                      ) : null}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Select value={line.itemId || undefined} onValueChange={(v) => pickItem(line.key, v)} disabled={formReadOnly}>
                        <SelectTrigger className="w-full"><SelectValue placeholder={tx("Select inventory item", "Pilih item inventaris")} /></SelectTrigger>
                        <SelectContent>
                          {items.filter((i) => i.status !== "archived" && !chosenIds.has(i.id)).map((i) => (
                            <SelectItem key={i.id} value={i.id}>{i.sku} · {i.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {!formReadOnly ? (
                        <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0 text-muted-foreground" onClick={() => setForm((p) => ({ ...p, lines: p.lines.filter((l) => l.key !== line.key) }))}>
                          <Trash2Icon className="size-3.5" /><span className="sr-only">{tx("Remove line", "Hapus baris")}</span>
                        </Button>
                      ) : null}
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2">
                    <div className="grid gap-1.5">
                      <Label className="text-xs">{tx("System Qty", "Qty sistem")}</Label>
                      <Input type="number" min={0} step="any" value={line.systemQty} disabled />
                    </div>
                    <div className="grid gap-1.5">
                      <Label className="text-xs">{tx("Counted Qty", "Qty hitung")}</Label>
                      <Input type="number" min={0} step="any" inputMode="decimal" placeholder="—" value={line.countedQty} onChange={(e) => updateLine(line.key, { countedQty: e.target.value })} disabled={formReadOnly} />
                    </div>
                    <div className="grid gap-1.5">
                      <Label className="text-xs">{tx("Unit Cost", "Biaya satuan")}</Label>
                      <Input type="number" min={0} step="any" inputMode="decimal" placeholder="—" value={line.unitCost} onChange={(e) => updateLine(line.key, { unitCost: e.target.value })} disabled={formReadOnly} />
                    </div>
                  </div>

                  <p className="flex flex-wrap items-center gap-x-2 text-xs tabular-nums text-muted-foreground">
                    <span>{tx("Variance", "Selisih")}: {countedQty === null ? <span>{tx("not counted", "belum dihitung")}</span> : <VarianceText value={variance} />}</span>
                    {countedQty !== null && variance !== 0 && (Number(line.unitCost) || 0) > 0 ? <span>· {signedMoney(varianceValue)}</span> : null}
                    {item ? <span>· {tx("current stock", "stok saat ini")} {item.quantity} {unit}</span> : null}
                  </p>
                </div>
              )
            })}
          </div>

          {editingId && editingSession ? (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              {canStartCounting(editingSession.status) ? <Button type="button" variant="outline" size="sm" onClick={() => onStart(editingSession.id)}><PlayIcon />{tx("Start Counting", "Mulai Hitung")}</Button> : null}
              {canCompleteSession(editingSession.status) ? <Button type="button" variant="outline" size="sm" onClick={() => onComplete(editingSession.id)}><CheckCircle2Icon />{tx("Complete & Post", "Selesai & Posting")}</Button> : null}
              {canCancelSession(editingSession.status) ? <Button type="button" variant="outline" size="sm" onClick={() => onCancel(editingSession.id)}><XCircleIcon />{tx("Cancel", "Batalkan")}</Button> : null}
              {canDeleteSession(editingSession.status) ? <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={() => onDelete(editingSession.id)}><Trash2Icon />{tx("Delete", "Hapus")}</Button> : null}
            </div>
          ) : null}

          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <ClipboardCheckIcon className="mt-0.5 size-3.5 shrink-0" />
            {tx(
              "System qty is a snapshot from when the line was added. Completing sets each item's global quantity to its counted qty and books signed Adjustment entries in Movement History — it cannot be posted twice.",
              "Qty sistem adalah snapshot saat baris ditambahkan. Menyelesaikan sesi mengatur qty global setiap item ke qty hitung dan mencatat entri Penyesuaian bertanda di Riwayat Pergerakan — tidak bisa diposting dua kali.",
            )}
          </p>
        </form>
      </CreateSheet>
    </div>
  )
}
