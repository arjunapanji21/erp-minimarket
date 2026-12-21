"use client"

import { useEffect, useMemo, useState } from "react"
import {
  AlertTriangleIcon,
  BoxesIcon,
  ClipboardCheckIcon,
  DownloadIcon,
  InfoIcon,
  PackageIcon,
  PrinterIcon,
  RefreshCwIcon,
  ScaleIcon,
} from "lucide-react"
import { toast } from "sonner"
import { computeFacetCounts, DataTableFacetedFilter } from "@/components/data-table-faceted-filter"
import { DataTableToolbarReset } from "@/components/data-table-toolbar-reset"
import {
  createResourceColumnHelper,
  ResourceColumnHeader,
  ResourceDataTable,
  resourceBaseColumns,
} from "@/components/resource-data-table"
import { CompanyPrintHeader } from "@/components/company-print-header"
import { PeriodDateRangePicker } from "@/components/period-date-range-picker"
import { ShellMainContent } from "@/components/shell-main-content"
import { printPrintRootAfterPaint } from "@/lib/browser-print"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import { Label } from "@starter/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@starter/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { formatMoney } from "@/lib/currency-settings"
import { useTx } from "@/lib/i18n"
import {
  isWithinPeriod,
  monthToDateRange,
  type PeriodRange,
} from "@/lib/period-range"
import {
  categoryLabel,
  INVENTORY_CATEGORIES,
  INVENTORY_STATUSES,
  INVENTORY_STORAGE_KEY,
  INVENTORY_UPDATED_EVENT,
  loadInventoryAsync,
  primaryImage,
  statusLabel,
  type InventoryItem,
} from "@/lib/inventory-store"
import { locationLabel, loadMovementStore, MOVEMENT_STORAGE_KEY, type MovementStore } from "@/lib/movement-store"
import {
  loadStockTakingStore,
  sessionTotals,
  STOCK_TAKING_STORAGE_KEY,
  type StockTakingStore,
} from "@/lib/stock-taking-store"
import {
  buildValuationRows,
  downloadCsv,
  fillMissingCostsFromOpeningBalances,
  loadValuationStore,
  persistValuationStore,
  summarizeValuation,
  stockUnitCostFor,
  VALUATION_STORAGE_KEY,
  VALUATION_UPDATED_EVENT,
  type ValuationMethod,
  type ValuationRow,
  type ValuationStore,
} from "@/lib/valuation-store"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { limitSortableColumns, sortingToParam, type SortableColumnLike, type TableSortEntry } from "@/lib/table-page"
import {
  fetchValuationLinesAllRemote,
  fetchValuationReportRemote,
  LOW_STOCK_SORT_FIELDS,
  usesRemoteCatalog,
  VALUATION_SORT_FIELDS,
  type RemoteValuationLine,
  type RemoteValuationReport,
} from "@/lib/inventory-remote"
import { cn } from "@/lib/utils"
import { businessDate } from "@/lib/business-day"

/* ── Row shapes for the report tables ─────────────────────────────── */
type SummaryRow = { id: string; label: string; skuCount: number; units: number; value: number; share: number }
type LowStockRow = { id: string; item: InventoryItem; shortage: number; reorderQty: number; value: number; unitCost: number }
type MovementRow = { id: string; sku: string; name: string; unit: string; transferIn: number; transferOut: number; adjustmentNet: number; entries: number; lastDate: string }
type VarianceRow = { id: string; sessionNumber: string; date: string; locationId: string; status: string; sku: string; name: string; systemQty: number; countedQty: number; variance: number; unitCost: number; varianceValue: number }

const valuationHelper = createResourceColumnHelper<ValuationRow>()
const summaryHelper = createResourceColumnHelper<SummaryRow>()
const lowStockHelper = createResourceColumnHelper<LowStockRow>()
const movementHelper = createResourceColumnHelper<MovementRow>()
const varianceHelper = createResourceColumnHelper<VarianceRow>()

type ReportType = "summary" | "low-stock" | "movement" | "variance"

const LOAD_TIMEOUT_MS = 30_000

function fmtQty(v: number): string { return Number.isInteger(v) ? String(v) : v.toFixed(2) }
function signedQty(v: number): string { if (v === 0) return "0"; return `${v > 0 ? "+" : "−"}${fmtQty(Math.abs(v))}` }
function signedMoney(v: number): string { if (v === 0) return formatMoney(0); return `${v > 0 ? "+" : "−"}${formatMoney(Math.abs(v))}` }

type Tx = (en: string, id: string) => string

/**
 * Owner policy: inventory value and COGS use actual FIFO cost from purchases. The figures here are
 * the master's FIFO layers (value ÷ qty per item); items with no movement since FIFO started show
 * the recorded cost they will open with. The average cost is a pricing helper shown elsewhere.
 */
const VALUATION_BASIS_SHORT = (tx: Tx) => tx("FIFO", "FIFO")
const VALUATION_BASIS_LONG = (tx: Tx) =>
  tx(
    "FIFO actual cost from purchases",
    "HPP aktual FIFO dari pembelian",
  )

function sessionStatusTx(status: string, tx: Tx): string {
  if (status === "completed") return tx("Completed", "Selesai")
  if (status === "counting") return tx("Counting", "Sedang dihitung")
  if (status === "draft") return tx("Draft", "Draft")
  if (status === "cancelled") return tx("Cancelled", "Dibatalkan")
  return status
}

function ItemThumb({ name, imageUrl }: { name: string; imageUrl: string }) {
  if (imageUrl) return <img src={imageUrl} alt={name} className="size-10 shrink-0 rounded-lg object-cover" loading="lazy" />
  const initials = name.split(/\s+/).filter(Boolean).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "?"
  return <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-xs font-medium text-primary" aria-hidden>{initials}</div>
}

function ItemCell({ name, sku, unit, imageUrl }: { name: string; sku: string; unit: string; imageUrl: string }) {
  return (
    <div className="flex items-center gap-3">
      <ItemThumb name={name} imageUrl={imageUrl} />
      <div className="grid min-w-0">
        <span className="truncate font-medium">{name}</span>
        <span className="text-xs tabular-nums text-muted-foreground">{sku} · {unit}</span>
      </div>
    </div>
  )
}

function StatusBadge({ status }: { status: InventoryItem["status"] }) {
  if (status === "out_of_stock") return <Badge variant="outline" className="border-destructive/30 bg-destructive/10 px-1.5 text-destructive">{statusLabel(status)}</Badge>
  if (status === "low_stock") return <Badge variant="outline" className="border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400">{statusLabel(status)}</Badge>
  if (status === "archived") return <Badge variant="secondary" className="px-1.5">{statusLabel(status)}</Badge>
  return <Badge variant="outline" className="border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400">{statusLabel(status)}</Badge>
}

function buildSummaryRows(rows: ValuationRow[], dimension: "category" | "status", totalValue: number): SummaryRow[] {
  const map = new Map<string, SummaryRow>()
  for (const row of rows) {
    const key = dimension === "category" ? row.item.category : row.item.status
    const label = dimension === "category" ? categoryLabel(row.item.category) : statusLabel(row.item.status)
    const existing = map.get(key) ?? { id: `${dimension}:${key}`, label, skuCount: 0, units: 0, value: 0, share: 0 }
    existing.skuCount += 1; existing.units += row.quantity; existing.value += row.totalValue
    map.set(key, existing)
  }
  const total = totalValue || 1
  return [...map.values()].map((r) => ({ ...r, share: (r.value / total) * 100 })).sort((a, b) => b.value - a.value)
}

/** Baris dari master → bentuk baris laporan yang sama dengan hitungan lokal. */
function lineToItem(l: RemoteValuationLine): InventoryItem {
  return {
    id: l.id, sku: l.sku, name: l.name, category: l.category, unit: l.unit, status: l.status,
    quantity: l.quantity, lowStockThreshold: l.threshold ?? 0, images: [], conversions: [],
  } as unknown as InventoryItem
}
function remoteValuationRow(l: RemoteValuationLine, method: ValuationMethod): ValuationRow {
  return { id: l.id, item: lineToItem(l), unitCost: l.unitCost, quantity: l.quantity, totalValue: l.totalValue ?? l.quantity * l.unitCost, method }
}
function remoteLowStockRow(l: RemoteValuationLine): LowStockRow {
  return {
    id: l.id, item: lineToItem(l), unitCost: l.unitCost,
    shortage: l.shortage ?? 0, reorderQty: l.reorderQty ?? 1, value: l.value ?? l.quantity * l.unitCost,
  }
}
function remoteSummaryRows(report: RemoteValuationReport, dimension: "category" | "status"): SummaryRow[] {
  const groups = dimension === "category" ? report.byCategory : report.byStatus
  return groups.map((g) => ({
    id: `${dimension}:${g.key}`,
    label: dimension === "category" ? categoryLabel(g.key) : statusLabel(g.key as InventoryItem["status"]),
    skuCount: g.skuCount, units: g.units, value: g.value, share: g.share,
  }))
}

function buildMovementRows(
  store: MovementStore,
  period: PeriodRange | null,
): MovementRow[] {
  const ledger = store.movements
  const inPeriod = (date: string) => {
    if (!period) return true
    return isWithinPeriod(`${date}T12:00:00`, period)
  }
  const map = new Map<string, MovementRow>()
  for (const m of ledger) {
    if (!inPeriod(m.date)) continue
    const key = m.itemId || m.sku
    const row = map.get(key) ?? { id: `mov:${key}`, sku: m.sku, name: m.name, unit: m.unit, transferIn: 0, transferOut: 0, adjustmentNet: 0, entries: 0, lastDate: m.date }
    if (m.type === "transfer_in") row.transferIn += m.quantity
    else if (m.type === "transfer_out") row.transferOut += m.quantity
    else row.adjustmentNet += m.quantity
    row.entries += 1
    if (m.date > row.lastDate) row.lastDate = m.date
    map.set(key, row)
  }
  return [...map.values()].sort((a, b) => b.entries - a.entries || a.name.localeCompare(b.name))
}

/** Plain, unpaginated table used only in print — renders every row it is given. */
function PrintSection({ title, subtitle, headers, rows, footer, emptyText, alignEndFrom }: {
  title: string
  subtitle?: string
  headers: string[]
  rows: string[][]
  footer?: string
  emptyText: string
  /** Column indexes that should be right-aligned (qty / money). */
  alignEndFrom?: number
}) {
  const endFrom = alignEndFrom ?? Math.max(0, headers.length - 3)
  return (
    <section className="flex flex-col gap-2 break-inside-avoid">
      <div>
        <h3 className="text-base font-semibold tracking-tight text-foreground">{title}</h3>
        {subtitle ? <p className="text-xs text-muted-foreground">{subtitle}</p> : null}
      </div>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <table className="w-full border-collapse text-[10px] leading-snug">
          <thead className="[display:table-header-group]">
            <tr>
              {headers.map((h, j) => (
                <th
                  key={`${h}-${j}`}
                  className={cn(
                    "border px-1.5 py-1 font-semibold",
                    j >= endFrom ? "text-right" : "text-left",
                  )}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((cells, i) => (
              <tr key={i}>
                {cells.map((cell, j) => (
                  <td
                    key={j}
                    className={cn(
                      "border px-1.5 py-1 align-top",
                      j >= endFrom ? "text-right tabular-nums whitespace-nowrap" : "text-left break-words",
                    )}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {footer ? <p className="text-xs font-medium">{footer}</p> : null}
    </section>
  )
}

export function ValuationsReportsPage() {
  const tx = useTx()
  const [items, setItems] = useState<InventoryItem[]>([])
  const [itemsReady, setItemsReady] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  // Klien jarak jauh (browser & PC kasir slave): laporan dihitung di master (tanpa mengunduh katalog).
  const [remote] = useState(() => usesRemoteCatalog() || isLanSlaveDevice())
  const [remoteReports, setRemoteReports] = useState<Partial<Record<"valuation" | "low-stock", RemoteValuationReport>>>({})
  const remoteReport = remoteReports.valuation ?? remoteReports["low-stock"] ?? null
  const [remoteFailed, setRemoteFailed] = useState(false)
  const remoteLoaded = remoteReport !== null || remoteFailed
  const [remoteTick, setRemoteTick] = useState(0)
  // Server-paged sort (remote only): the master sorts the full report before paging; an older master
  // that ignores `sort` (no echo) switches sorting off instead of sorting one page.
  const [valSorting, setValSorting] = useState<TableSortEntry[]>([])
  const [lowSorting, setLowSorting] = useState<TableSortEntry[]>([])
  const [remoteSortSupported, setRemoteSortSupported] = useState(true)
  const [printData, setPrintData] = useState<{ rows: ValuationRow[]; low: LowStockRow[] } | null>(null)
  const [valuation, setValuation] = useState<ValuationStore>(() => loadValuationStore())
  const [movements, setMovements] = useState<MovementStore>({ transfers: [], movements: [] })
  const [stockTaking, setStockTaking] = useState<StockTakingStore>({ sessions: [] })

  const [activeTab, setActiveTab] = useState("valuation")
  const [reportType, setReportType] = useState<ReportType>("summary")

  const [valQuery, setValQuery] = useState("")
  const [valPagination, setValPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [categoryFilters, setCategoryFilters] = useState<string[]>([])
  const [summaryQuery, setSummaryQuery] = useState("")
  const [summaryDimension, setSummaryDimension] = useState<"category" | "status">("category")
  const [lowQuery, setLowQuery] = useState("")
  const [lowPagination, setLowPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [lowStatusFilters, setLowStatusFilters] = useState<string[]>([])
  const [moveQuery, setMoveQuery] = useState("")
  const [movePagination, setMovePagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [movePeriod, setMovePeriod] = useState<PeriodRange | null>(() =>
    monthToDateRange(),
  )
  const [varQuery, setVarQuery] = useState("")
  const [varPagination, setVarPagination] = useState({ pageIndex: 0, pageSize: 25 })

  function refreshStores() {
    setValuation(loadValuationStore())
    setMovements(loadMovementStore())
    setStockTaking(loadStockTakingStore())
  }

  function refreshInventory() {
    setLoadError(null)
    if (remote) {
      setItemsReady(true)
      setRemoteTick((n) => n + 1)
      return
    }
    // Never leave the page on an endless "Loading…": surface failures (or a stuck
    // load) as a retryable error instead.
    let settled = false
    const watchdog = setTimeout(() => {
      if (settled) return
      setLoadError(tx(
        "Loading inventory is taking too long.",
        "Memuat persediaan terlalu lama.",
      ))
    }, LOAD_TIMEOUT_MS)
    loadInventoryAsync()
      .then((next) => {
        settled = true
        setItems(next)
        setItemsReady(true)
        setLoadError(null)
      })
      .catch((error: unknown) => {
        settled = true
        setLoadError(error instanceof Error && error.message ? error.message : tx("Could not read inventory.", "Gagal membaca persediaan."))
      })
      .finally(() => clearTimeout(watchdog))
  }

  function refresh() {
    refreshInventory()
    refreshStores()
  }

  useEffect(refresh, [])

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if ([INVENTORY_STORAGE_KEY, MOVEMENT_STORAGE_KEY, STOCK_TAKING_STORAGE_KEY, VALUATION_STORAGE_KEY].includes(e.key ?? "") || e.key === null) refresh()
    }
    const onInventory = () => refreshInventory()
    const onValuation = () => setValuation(loadValuationStore())
    window.addEventListener("storage", onStorage)
    window.addEventListener(INVENTORY_UPDATED_EVENT, onInventory)
    window.addEventListener(VALUATION_UPDATED_EVENT, onValuation)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener(INVENTORY_UPDATED_EVENT, onInventory)
      window.removeEventListener(VALUATION_UPDATED_EVENT, onValuation)
    }
  }, [])

  // Klien server-only: ambil ringkasan + satu halaman dari master (tanpa mengunduh katalog).
  const remoteView: "valuation" | "low-stock" = activeTab === "reports" && reportType === "low-stock" ? "low-stock" : "valuation"
  useEffect(() => {
    if (!remote) return
    let cancelled = false
    const low = remoteView === "low-stock"
    const pg = low ? lowPagination : valPagination
    const sort = low ? sortingToParam(lowSorting, LOW_STOCK_SORT_FIELDS) : sortingToParam(valSorting, VALUATION_SORT_FIELDS)
    const timer = setTimeout(() => {
      void fetchValuationReportRemote({
        view: remoteView,
        q: low ? lowQuery : valQuery,
        filter: low ? lowStatusFilters : categoryFilters,
        offset: pg.pageIndex * pg.pageSize,
        limit: pg.pageSize,
        sort,
      }).then((r) => {
        if (cancelled) return
        if (!r) return setRemoteFailed(true)
        setRemoteFailed(false)
        setRemoteReports((prev) => ({ ...prev, [remoteView]: r }))
        if (sort && !r.sort) {
          setRemoteSortSupported(false)
          setValSorting([])
          setLowSorting([])
          toast.message(tx("The master PC does not support column sorting yet. Update the master app to use it.", "PC master belum mendukung urut kolom. Perbarui aplikasi di PC master untuk memakainya."))
        }
      })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [remote, remoteView, remoteTick, valQuery, categoryFilters, valPagination, lowQuery, lowStatusFilters, lowPagination, valSorting, lowSorting, tx])

  /* ── Derived data ─────────────────────────────────────────────── */
  const rows = useMemo(() => buildValuationRows(items, valuation), [items, valuation])
  const localSummary = useMemo(() => summarizeValuation(rows), [rows])
  const summary = useMemo(() => {
    if (!remote) return localSummary
    const s = remoteReport?.summary
    if (!s) return localSummary
    return { ...s, attentionCount: s.lowStockCount + s.outOfStockCount }
  }, [remote, remoteReport, localSummary])

  const itemsById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const itemsBySku = useMemo(() => new Map(items.map((i) => [i.sku, i])), [items])

  const varianceReport = useMemo<VarianceRow[]>(() => {
    const out: VarianceRow[] = []
    for (const session of stockTaking.sessions) {
      if (session.status === "cancelled") continue
      for (const line of session.lines) {
        if (line.countedQty === null) continue
        const variance = line.countedQty - line.systemQty
        if (variance === 0) continue
        const inventoryItem = itemsById.get(line.itemId)
        const unitCost = line.unitCost > 0 ? line.unitCost : inventoryItem ? stockUnitCostFor(valuation, inventoryItem) : 0
        out.push({
          id: `${session.id}:${line.id}`, sessionNumber: session.number, date: session.date,
          locationId: session.locationId, status: session.status, sku: line.sku, name: line.name,
          systemQty: line.systemQty, countedQty: line.countedQty, variance, unitCost,
          varianceValue: variance * unitCost,
        })
      }
    }
    return out.sort((a, b) => b.date.localeCompare(a.date) || b.sessionNumber.localeCompare(a.sessionNumber))
  }, [stockTaking, itemsById, valuation])

  const completedVariance = useMemo(() => {
    let units = 0, value = 0, sessions = 0
    for (const session of stockTaking.sessions) {
      if (session.status !== "completed") continue
      sessions += 1
      const t = sessionTotals(session)
      units += t.absVariance
      // Fall back to valuation costs for lines saved without a cost snapshot.
      value += t.absVarianceValue > 0 ? t.absVarianceValue : varianceReport.filter((r) => r.sessionNumber === session.number).reduce((s, r) => s + Math.abs(r.varianceValue), 0)
    }
    return { units, value, sessions }
  }, [stockTaking, varianceReport])

  const valFiltered = useMemo(() => {
    const q = valQuery.trim().toLowerCase()
    return rows.filter((r) => {
      if (categoryFilters.length > 0 && !categoryFilters.includes(r.item.category)) return false
      if (q && !`${r.item.name} ${r.item.sku} ${categoryLabel(r.item.category)}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [rows, valQuery, categoryFilters])
  const remoteVal = remoteReports.valuation
  const valPageRows = useMemo(
    // Remote: one server page (sorting disabled, server has no sort). Local: full list; the table sorts then pages.
    () => remote ? (remoteVal?.items ?? []).map((l) => remoteValuationRow(l, valuation.method)) : valFiltered,
    [remote, remoteVal, valuation.method, valFiltered],
  )
  const valCategoryFacets = useMemo(
    () => remote ? new Map(Object.entries(remoteVal?.facets ?? {})) : computeFacetCounts(rows, (r) => r.item.category),
    [remote, remoteVal, rows],
  )
  const valTotal = useMemo(
    () => remote ? (remoteVal?.filteredValue ?? 0) : valFiltered.reduce((s, r) => s + r.totalValue, 0),
    [remote, remoteVal, valFiltered],
  )
  const valCount = remote ? (remoteVal?.total ?? 0) : valFiltered.length

  const summaryRows = useMemo(
    () => remote && remoteReport ? remoteSummaryRows(remoteReport, summaryDimension) : buildSummaryRows(rows, summaryDimension, summary.totalValue),
    [remote, remoteReport, rows, summaryDimension, summary.totalValue],
  )
  const summaryFiltered = useMemo(() => {
    const q = summaryQuery.trim().toLowerCase()
    return q ? summaryRows.filter((r) => r.label.toLowerCase().includes(q)) : summaryRows
  }, [summaryRows, summaryQuery])

  const lowStockRows = useMemo<LowStockRow[]>(() => items
    .filter((item) => item.status === "low_stock" || item.status === "out_of_stock")
    .map((item) => {
      const unitCost = stockUnitCostFor(valuation, item)
      const shortage = Math.max(0, item.lowStockThreshold - item.quantity)
      return { id: item.id, item, shortage, reorderQty: Math.max(1, item.lowStockThreshold * 2 - item.quantity), value: item.quantity * unitCost, unitCost }
    })
    .sort((a, b) => a.item.quantity - b.item.quantity || b.shortage - a.shortage), [items, valuation])
  const lowFiltered = useMemo(() => {
    const q = lowQuery.trim().toLowerCase()
    return lowStockRows.filter((r) => {
      if (lowStatusFilters.length > 0 && !lowStatusFilters.includes(r.item.status)) return false
      if (q && !`${r.item.name} ${r.item.sku} ${categoryLabel(r.item.category)}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [lowStockRows, lowQuery, lowStatusFilters])
  const remoteLow = remoteReports["low-stock"]
  const lowPageRows = useMemo(
    () => remote ? (remoteLow?.items ?? []).map(remoteLowStockRow) : lowFiltered,
    [remote, remoteLow, lowFiltered],
  )
  const lowStatusFacets = useMemo(
    () => remote ? new Map(Object.entries(remoteLow?.facets ?? {})) : computeFacetCounts(lowStockRows, (r) => r.item.status),
    [remote, remoteLow, lowStockRows],
  )
  const lowCount = remote ? (remoteLow?.total ?? 0) : lowFiltered.length
  const lowTotalAll = remote ? (remoteReport?.lowStockTotal ?? 0) : lowStockRows.length

  const movementRows = useMemo(() => buildMovementRows(movements, movePeriod), [movements, movePeriod])
  const movementFiltered = useMemo(() => {
    const q = moveQuery.trim().toLowerCase()
    return q ? movementRows.filter((r) => `${r.name} ${r.sku}`.toLowerCase().includes(q)) : movementRows
  }, [movementRows, moveQuery])

  const varianceFiltered = useMemo(() => {
    const q = varQuery.trim().toLowerCase()
    return q ? varianceReport.filter((r) => `${r.name} ${r.sku} ${r.sessionNumber} ${locationLabel(r.locationId)}`.toLowerCase().includes(q)) : varianceReport
  }, [varianceReport, varQuery])

  /* ── Columns ──────────────────────────────────────────────────── */
  const valuationColumns = useMemo(() => valuationHelper.columns([
    ...resourceBaseColumns<ValuationRow>(),
    valuationHelper.display({
      id: "item", header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Item", "Item")} />,
      cell: ({ row }) => <ItemCell name={row.original.item.name} sku={row.original.item.sku} unit={row.original.item.unit} imageUrl={primaryImage(row.original.item)} />,
    }),
    valuationHelper.accessor((r) => categoryLabel(r.item.category), {
      id: "category", header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Category", "Kategori")} />,
      cell: ({ row }) => <span className="text-muted-foreground">{categoryLabel(row.original.item.category)}</span>,
    }),
    valuationHelper.accessor("quantity", {
      header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Qty on Hand", "Qty di tangan")} />,
      cell: ({ row }) => <span className="tabular-nums">{fmtQty(row.original.quantity)} <span className="text-xs text-muted-foreground">{row.original.item.unit}</span></span>,
    }),
    valuationHelper.accessor("unitCost", {
      header: ({ column }) => <ResourceColumnHeader column={column} title={tx("FIFO cost", "HPP FIFO")} />,
      cell: ({ row }) => (
        <span className="tabular-nums text-muted-foreground" title={tx("Set HPP on Item Master or CSV import", "Atur HPP di Master Item atau impor CSV")}>
          {row.original.unitCost > 0 ? formatMoney(row.original.unitCost) : "—"}
        </span>
      ),
    }),
    valuationHelper.accessor("totalValue", {
      header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Value (FIFO)", "Nilai (FIFO)")} />,
      cell: ({ row }) => <span className="tabular-nums font-medium">{formatMoney(row.original.totalValue)}</span>,
    }),
    valuationHelper.display({
      id: "status", header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Status", "Status")} />,
      cell: ({ row }) => <StatusBadge status={row.original.item.status} />,
    }),
  ]), // eslint-disable-next-line react-hooks/exhaustive-deps
  [valuation, tx])

  const summaryColumns = useMemo(() => summaryHelper.columns([
    ...resourceBaseColumns<SummaryRow>(),
    summaryHelper.accessor("label", { header: ({ column }) => <ResourceColumnHeader column={column} title={summaryDimension === "category" ? tx("Category", "Kategori") : tx("Status", "Status")} />, cell: ({ row }) => <span className="font-medium">{row.original.label}</span> }),
    summaryHelper.accessor("skuCount", { header: ({ column }) => <ResourceColumnHeader column={column} title="SKU" />, cell: ({ row }) => <span className="tabular-nums">{row.original.skuCount}</span> }),
    summaryHelper.accessor("units", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Units on Hand", "Unit di tangan")} />, cell: ({ row }) => <span className="tabular-nums">{fmtQty(row.original.units)}</span> }),
    summaryHelper.accessor("value", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Inventory Value", "Nilai persediaan")} />, cell: ({ row }) => <span className="tabular-nums font-medium">{formatMoney(row.original.value)}</span> }),
    summaryHelper.accessor("share", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Share of Value", "Porsi nilai")} />, cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.share.toFixed(1)}%</span> }),
  ]), [summaryDimension, tx])

  const lowStockColumns = useMemo(() => lowStockHelper.columns([
    ...resourceBaseColumns<LowStockRow>(),
    lowStockHelper.display({ id: "item", header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Item", "Item")} />, cell: ({ row }) => <ItemCell name={row.original.item.name} sku={row.original.item.sku} unit={row.original.item.unit} imageUrl={primaryImage(row.original.item)} /> }),
    lowStockHelper.display({ id: "status", header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Status", "Status")} />, cell: ({ row }) => <StatusBadge status={row.original.item.status} /> }),
    lowStockHelper.accessor((r) => r.item.quantity, { id: "qty", header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Qty on Hand", "Qty di tangan")} />, cell: ({ row }) => <span className="tabular-nums">{fmtQty(row.original.item.quantity)} {row.original.item.unit}</span> }),
    lowStockHelper.accessor((r) => r.item.lowStockThreshold, { id: "threshold", header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Reorder Threshold", "Ambang reorder")} />, cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{fmtQty(row.original.item.lowStockThreshold)}</span> }),
    lowStockHelper.accessor("shortage", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Shortage", "Kekurangan")} />, cell: ({ row }) => <span className={cn("tabular-nums font-medium", row.original.shortage > 0 && "text-destructive")}>{fmtQty(row.original.shortage)}</span> }),
    lowStockHelper.accessor("reorderQty", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Suggested Reorder", "Saran reorder")} />, cell: ({ row }) => <span className="tabular-nums">{fmtQty(row.original.reorderQty)} {row.original.item.unit}</span> }),
    lowStockHelper.accessor("value", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Value on Hand", "Nilai di tangan")} />, cell: ({ row }) => <span className="tabular-nums">{formatMoney(row.original.value)}</span> }),
  ]), [tx])

  // Remote: only the columns the master sorts by stay sortable (others would sort one page).
  const valuationTableColumns = useMemo(
    () => (remote ? (limitSortableColumns(valuationColumns as unknown as SortableColumnLike[], VALUATION_SORT_FIELDS) as unknown as typeof valuationColumns) : valuationColumns),
    [remote, valuationColumns],
  )
  const lowStockTableColumns = useMemo(
    () => (remote ? (limitSortableColumns(lowStockColumns as unknown as SortableColumnLike[], LOW_STOCK_SORT_FIELDS) as unknown as typeof lowStockColumns) : lowStockColumns),
    [remote, lowStockColumns],
  )

  const movementColumns = useMemo(() => movementHelper.columns([
    ...resourceBaseColumns<MovementRow>(),
    movementHelper.display({ id: "item", header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Item", "Item")} />, cell: ({ row }) => { const item = itemsBySku.get(row.original.sku); return <ItemCell name={row.original.name} sku={row.original.sku} unit={row.original.unit} imageUrl={item ? primaryImage(item) : ""} /> } }),
    movementHelper.accessor("transferIn", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Transferred In", "Transfer masuk")} />, cell: ({ row }) => <span className="tabular-nums text-emerald-600 dark:text-emerald-400">{fmtQty(row.original.transferIn)}</span> }),
    movementHelper.accessor("transferOut", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Transferred Out", "Transfer keluar")} />, cell: ({ row }) => <span className="tabular-nums text-amber-600 dark:text-amber-400">{fmtQty(row.original.transferOut)}</span> }),
    movementHelper.accessor("adjustmentNet", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Adjustment (Net)", "Penyesuaian (neto)")} />, cell: ({ row }) => <span className={cn("tabular-nums font-medium", row.original.adjustmentNet > 0 && "text-emerald-600 dark:text-emerald-400", row.original.adjustmentNet < 0 && "text-destructive")}>{signedQty(row.original.adjustmentNet)}</span> }),
    movementHelper.accessor("entries", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Ledger Entries", "Entri buku")} />, cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.entries}</span> }),
    movementHelper.accessor("lastDate", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Last Movement", "Pergerakan terakhir")} />, cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.lastDate}</span> }),
  ]), [itemsBySku, tx])

  const varianceColumns = useMemo(() => varianceHelper.columns([
    ...resourceBaseColumns<VarianceRow>(),
    varianceHelper.accessor("sessionNumber", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Session", "Sesi")} />, cell: ({ row }) => <span className="font-medium">{row.original.sessionNumber}</span> }),
    varianceHelper.accessor("date", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Date", "Tanggal")} />, cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.date}</span> }),
    varianceHelper.accessor((r) => locationLabel(r.locationId), { id: "location", header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Location", "Lokasi")} />, cell: ({ row }) => <span>{locationLabel(row.original.locationId)}</span> }),
    varianceHelper.display({ id: "item", header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Item", "Item")} />, cell: ({ row }) => { const item = itemsBySku.get(row.original.sku); return <ItemCell name={row.original.name} sku={row.original.sku} unit={item?.unit ?? ""} imageUrl={item ? primaryImage(item) : ""} /> } }),
    varianceHelper.accessor("systemQty", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("System Qty", "Qty sistem")} />, cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{fmtQty(row.original.systemQty)}</span> }),
    varianceHelper.accessor("countedQty", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Counted Qty", "Qty hitung")} />, cell: ({ row }) => <span className="tabular-nums">{fmtQty(row.original.countedQty)}</span> }),
    varianceHelper.accessor("variance", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Variance", "Selisih")} />, cell: ({ row }) => <span className={cn("tabular-nums font-medium", row.original.variance > 0 && "text-emerald-600 dark:text-emerald-400", row.original.variance < 0 && "text-destructive")}>{signedQty(row.original.variance)}</span> }),
    varianceHelper.accessor("varianceValue", { header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Variance Value", "Nilai selisih")} />, cell: ({ row }) => <span className="tabular-nums">{signedMoney(row.original.varianceValue)}</span> }),
    varianceHelper.display({ id: "status", header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Session Status", "Status sesi")} />, cell: ({ row }) => <Badge variant={row.original.status === "completed" ? "outline" : "secondary"} className={cn("px-1.5", row.original.status === "completed" && "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400")}>{sessionStatusTx(row.original.status, tx)}</Badge> }),
  ]), [itemsBySku, tx])

  /* ── Export / print ───────────────────────────────────────────── */
  // Export always uses the FULL computed arrays (`rows`, `summaryRows`,
  // `lowStockRows`, `movementRows`, `varianceReport`) — never the
  // search/filter/pagination-limited `*Filtered` arrays shown on screen.
  // Report-defining choices (group-by dimension, movement period) are kept;
  // search text, facet filters and table pagination are ignored.
  // The print-only section renders every row; mounting it eagerly for a 28k-SKU
  // catalog froze the page right after loading. Build it only while printing.
  const printRows = printData?.rows ?? []
  const printLow = printData?.low ?? []

  /** Klien server-only: seluruh baris dari master (per 500) untuk ekspor/cetak. */
  async function loadRemoteFull(need: "valuation" | "low-stock" | "both") {
    const [v, l] = await Promise.all([
      need !== "low-stock" ? fetchValuationLinesAllRemote("valuation") : Promise.resolve([] as RemoteValuationLine[]),
      need !== "valuation" ? fetchValuationLinesAllRemote("low-stock") : Promise.resolve([] as RemoteValuationLine[]),
    ])
    if (!v || !l) throw new Error(tx("Master unreachable — try again", "Master tidak terjangkau — coba lagi"))
    return { rows: v.map((x) => remoteValuationRow(x, valuation.method)), low: l.map(remoteLowStockRow) }
  }

  async function onExportCsv() {
    const stamp = businessDate(new Date())
    try {
      if (activeTab === "valuation") {
        const exportRows = remote ? (await loadRemoteFull("valuation")).rows : rows
        await downloadCsv(`valuation-${stamp}.csv`,
          [tx("SKU", "SKU"), tx("Item", "Item"), tx("Category", "Kategori"), tx("Qty on Hand", "Qty di tangan"), tx("Unit", "Satuan"), tx("FIFO cost", "HPP FIFO"), tx("Basis", "Dasar nilai"), tx("Value (FIFO)", "Nilai (FIFO)"), tx("Status", "Status")],
          exportRows.map((r) => [r.item.sku, r.item.name, categoryLabel(r.item.category), r.quantity, r.item.unit, r.unitCost, VALUATION_BASIS_SHORT(tx), Number(r.totalValue.toFixed(2)), statusLabel(r.item.status)]),
          { title: `${tx("Inventory Valuation", "Valuasi Persediaan")} — ${VALUATION_BASIS_LONG(tx)}` })
        toast.success(tx(`Exported all ${exportRows.length} valuation rows`, `Diekspor semua ${exportRows.length} baris valuasi`))
        return
      }
      if (reportType === "summary") {
        await downloadCsv(`stock-summary-by-${summaryDimension}-${stamp}.csv`,
          [summaryDimension === "category" ? tx("Category", "Kategori") : tx("Status", "Status"), "SKU", tx("Units on Hand", "Unit di tangan"), tx("Inventory Value", "Nilai persediaan"), tx("Share %", "Porsi %")],
          summaryRows.map((r) => [r.label, r.skuCount, r.units, Number(r.value.toFixed(2)), Number(r.share.toFixed(1))]),
          { title: `${tx("Stock Summary by", "Ringkasan Persediaan per")} ${summaryDimension === "category" ? tx("Category", "Kategori") : tx("Status", "Status")}` })
        toast.success(tx(`Exported all ${summaryRows.length} summary rows`, `Diekspor semua ${summaryRows.length} baris ringkasan`))
      } else if (reportType === "low-stock") {
        const exportLow = remote ? (await loadRemoteFull("low-stock")).low : lowStockRows
        await downloadCsv(`low-stock-report-${stamp}.csv`,
          [tx("SKU", "SKU"), tx("Item", "Item"), tx("Category", "Kategori"), tx("Status", "Status"), tx("Qty on Hand", "Qty di tangan"), tx("Unit", "Satuan"), tx("Reorder Threshold", "Ambang reorder"), tx("Shortage", "Kekurangan"), tx("Suggested Reorder", "Saran reorder"), tx("Unit Cost", "HPP satuan"), tx("Value on Hand", "Nilai di tangan")],
          exportLow.map((r) => [r.item.sku, r.item.name, categoryLabel(r.item.category), statusLabel(r.item.status), r.item.quantity, r.item.unit, r.item.lowStockThreshold, r.shortage, r.reorderQty, r.unitCost, Number(r.value.toFixed(2))]),
          { title: tx("Low Stock / Reorder Report", "Laporan Stok Rendah / Reorder") })
        toast.success(tx(`Exported all ${exportLow.length} low-stock rows`, `Diekspor semua ${exportLow.length} baris stok rendah`))
      } else if (reportType === "movement") {
        await downloadCsv(`movement-summary-${stamp}.csv`,
          [tx("SKU", "SKU"), tx("Item", "Item"), tx("Unit", "Satuan"), tx("Transferred In", "Transfer masuk"), tx("Transferred Out", "Transfer keluar"), tx("Adjustment Net", "Penyesuaian neto"), tx("Ledger Entries", "Entri buku"), tx("Last Movement", "Pergerakan terakhir")],
          movementRows.map((r) => [r.sku, r.name, r.unit, r.transferIn, r.transferOut, r.adjustmentNet, r.entries, r.lastDate]),
          { title: tx("Movement Summary", "Ringkasan Pergerakan") })
        toast.success(tx(`Exported all ${movementRows.length} movement rows`, `Diekspor semua ${movementRows.length} baris pergerakan`))
      } else {
        await downloadCsv(`stock-taking-variance-${stamp}.csv`,
          [tx("Session", "Sesi"), tx("Date", "Tanggal"), tx("Location", "Lokasi"), tx("Session Status", "Status sesi"), tx("SKU", "SKU"), tx("Item", "Item"), tx("System Qty", "Qty sistem"), tx("Counted Qty", "Qty hitung"), tx("Variance", "Selisih"), tx("Unit Cost", "HPP satuan"), tx("Variance Value", "Nilai selisih")],
          varianceReport.map((r) => [r.sessionNumber, r.date, locationLabel(r.locationId), sessionStatusTx(r.status, tx), r.sku, r.name, r.systemQty, r.countedQty, r.variance, r.unitCost, Number(r.varianceValue.toFixed(2))]),
          { title: tx("Stock Taking Variance Report", "Laporan Selisih Stok Opname") })
        toast.success(tx(`Exported all ${varianceReport.length} variance rows`, `Diekspor semua ${varianceReport.length} baris selisih`))
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tx("Export failed", "Ekspor gagal"))
    }
  }

  async function onPrint() {
    if (remote) {
      try {
        const need = activeTab === "valuation" ? "valuation" : reportType === "low-stock" ? "low-stock" : null
        const full = need ? await loadRemoteFull(need) : { rows: [], low: [] }
        setPrintData({ rows: full.rows, low: full.low })
      } catch (error) {
        toast.error(error instanceof Error ? error.message : tx("Print failed", "Cetak gagal"))
        return
      }
    } else {
      setPrintData({ rows, low: lowStockRows })
    }
    await new Promise((r) => setTimeout(r, 80))
    toast.message(tx("Opening print dialog…", "Membuka dialog cetak…"), {
      description: tx(
        "Desktop uses the system print dialog; browser uses the web print dialog.",
        "Desktop memakai dialog print sistem; di browser memakai dialog cetak web.",
      ),
    })
    const result = await printPrintRootAfterPaint({
      title: tx("Inventory Valuation & Reports", "Valuasi & Laporan Persediaan"),
    })
    toast.dismiss()
    setPrintData(null)
    if (!result.ok) toast.error(result.error)
  }

  function onRepairHppFromOpening() {
    if (isLanSlaveDevice()) {
      toast.error(
        tx(
          "Repair HPP only on the master PC",
          "Perbaiki HPP hanya di PC master",
        ),
      )
      return
    }
    const result = fillMissingCostsFromOpeningBalances(
      loadValuationStore(),
      movements.movements,
    )
    if (result.filled === 0) {
      toast.message(
        tx("No missing HPP found in opening-balance notes", "Tidak ada HPP kosong dari catatan saldo awal"),
        {
          description: tx(
            `${result.candidates} notes scanned · existing costs left unchanged`,
            `${result.candidates} catatan dipindai · HPP yang sudah ada tidak diubah`,
          ),
        },
      )
      return
    }
    persistValuationStore(result.store)
    setValuation(result.store)
    toast.success(
      tx(
        `Filled HPP for ${result.filled} items`,
        `HPP diisi untuk ${result.filled} item`,
      ),
      {
        description: tx(
          "From migration opening-balance notes · synced to Nest when online",
          "Dari catatan saldo awal migrasi · disinkron ke Nest bila online",
        ),
      },
    )
  }

  // Remote clients are "ready" once the master answered at least once; a failed
  // request turns into the retryable error banner instead of an endless spinner.
  const dataReady = remote ? remoteReport !== null : itemsReady
  const loadErrorText = remote
    ? (remoteFailed && remoteLoaded
        ? tx("Master PC is unreachable — the valuation report is computed on the master.", "PC master tidak terjangkau — laporan valuasi dihitung di master.")
        : null)
    : loadError

  const summaryCards = [
    {
      label: tx("Inventory value (FIFO)", "Nilai persediaan (FIFO)"),
      value: formatMoney(summary.totalValue),
      hint: `${tx("FIFO from purchases", "FIFO dari pembelian")} · ${summary.missingCostCount > 0
        ? tx(`${summary.missingCostCount} SKU${summary.missingCostCount === 1 ? "" : "s"} without a cost`, `${summary.missingCostCount} SKU tanpa HPP`)
        : tx("all SKUs costed", "semua SKU sudah ada HPP")}`,
      icon: ScaleIcon,
    },
    {
      label: tx("Units on Hand", "Unit di Tangan"),
      value: fmtQty(summary.totalUnits),
      hint: tx(`across ${summary.skuCount} active SKUs`, `dari ${summary.skuCount} SKU aktif`),
      icon: BoxesIcon,
    },
    {
      label: tx("Low / Out of Stock", "Stok Rendah / Habis"),
      value: `${summary.attentionCount} SKU`,
      hint: tx(
        `${summary.lowStockCount} low · ${summary.outOfStockCount} out · ${formatMoney(summary.lowStockValue)} on hand in low lines`,
        `${summary.lowStockCount} rendah · ${summary.outOfStockCount} habis · ${formatMoney(summary.lowStockValue)} di tangan pada baris rendah`,
      ),
      icon: AlertTriangleIcon,
    },
    {
      label: tx("Stock Taking Variance", "Selisih Stok Opname"),
      value: tx(`${fmtQty(completedVariance.units)} units`, `${fmtQty(completedVariance.units)} unit`),
      hint: completedVariance.sessions > 0
        ? tx(
          `${formatMoney(completedVariance.value)} absolute · ${completedVariance.sessions} completed session${completedVariance.sessions === 1 ? "" : "s"}`,
          `${formatMoney(completedVariance.value)} absolut · ${completedVariance.sessions} sesi selesai`,
        )
        : tx("no completed sessions yet", "belum ada sesi selesai"),
      icon: ClipboardCheckIcon,
    },
  ]

  const printSubtitle =
    activeTab === "valuation"
      ? tx(
          `Inventory valuation (${VALUATION_BASIS_LONG(tx)}) · ${printRows.length} SKUs · Total ${formatMoney(summary.totalValue)}`,
          `Valuasi persediaan (${VALUATION_BASIS_LONG(tx)}) · ${printRows.length} SKU · Total ${formatMoney(summary.totalValue)}`,
        )
      : reportType === "summary"
        ? tx(
            `Stock summary by ${summaryDimension} · ${summaryRows.length} groups · Total ${formatMoney(summary.totalValue)}`,
            `Ringkasan persediaan per ${summaryDimension === "category" ? "kategori" : "status"} · ${summaryRows.length} kelompok · Total ${formatMoney(summary.totalValue)}`,
          )
        : reportType === "low-stock"
          ? tx(
              `Low stock / reorder · ${printLow.length} SKUs`,
              `Stok rendah / reorder · ${printLow.length} SKU`,
            )
          : reportType === "movement"
            ? tx(
                `Movement summary · ${movementRows.length} SKUs`,
                `Ringkasan pergerakan · ${movementRows.length} SKU`,
              )
            : tx(
                `Stock taking variance · ${varianceReport.length} lines`,
                `Selisih stok opname · ${varianceReport.length} baris`,
              )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2 print:max-w-none print:px-0">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6 print:gap-3 print:py-0">
          <div className="flex flex-col gap-3 print:hidden sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">{tx("Valuations & Reports", "Valuasi & Laporan Persediaan")}</h2>
              <p className="text-sm text-muted-foreground">{tx("Valuation methods and stock reports — computed live from Item Master, the movement ledger, and stock taking, offline in localStorage.", "Metode valuasi dan laporan persediaan — dihitung langsung dari Master Item, buku pergerakan, dan stok opname.")}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {summary.missingCostCount > 0 && !isLanSlaveDevice() ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onRepairHppFromOpening}
                  title={tx(
                    "Fill empty HPP from opening-balance migration notes (HPP nnn)",
                    "Isi HPP kosong dari catatan saldo awal migrasi (HPP nnn)",
                  )}
                >
                  <ScaleIcon />
                  {tx(
                    `Repair HPP (${summary.missingCostCount})`,
                    `Perbaiki HPP (${summary.missingCostCount})`,
                  )}
                </Button>
              ) : null}
              <Button variant="outline" size="sm" onClick={onExportCsv} title="Export CSV — all rows of the current view (ignores search, filters & pagination)"><DownloadIcon />{tx("Export CSV", "Ekspor CSV")}</Button>
              <Button variant="outline" size="sm" onClick={onPrint} title={tx("Print the active report (all rows)", "Cetak laporan yang sedang dibuka (semua baris)")}><PrinterIcon />{tx("Print", "Cetak")}</Button>
            </div>
          </div>

          {loadErrorText ? (
            <div
              role="alert"
              data-testid="valuation-load-error"
              className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between print:hidden"
            >
              <div className="grid gap-0.5">
                <p className="font-medium">{tx("Inventory valuation could not be loaded", "Valuasi persediaan gagal dimuat")}</p>
                <p className="text-xs">{loadErrorText}</p>
              </div>
              <Button variant="outline" size="sm" className="shrink-0 bg-background" onClick={refresh}>
                <RefreshCwIcon />
                {tx("Try again", "Coba lagi")}
              </Button>
            </div>
          ) : !dataReady ? (
            <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground print:hidden">
              {tx("Loading inventory…", "Memuat persediaan…")}
            </p>
          ) : null}

          <div className="grid grid-cols-1 gap-4 print:hidden @xl/main:grid-cols-2 @4xl/main:grid-cols-4">
            {summaryCards.map((card) => (
              <Card key={card.label}>
                <CardHeader className="pb-2">
                  <CardDescription className="flex items-center gap-1.5"><card.icon className="size-3.5" />{card.label}</CardDescription>
                  <CardTitle className="text-2xl tabular-nums">{dataReady ? card.value : loadErrorText ? "—" : "…"}</CardTitle>
                </CardHeader>
                <CardContent><p className="text-sm text-muted-foreground">{dataReady ? card.hint : loadErrorText ? tx("Not available", "Tidak tersedia") : tx("Loading…", "Memuat…")}</p></CardContent>
              </Card>
            ))}
          </div>

          <div data-print-root className="flex min-w-0 flex-col gap-4">
            <CompanyPrintHeader
              title={tx("Valuations & Reports", "Valuasi & Laporan Persediaan")}
              subtitle={printSubtitle}
            />

            {/* Screen-only interactive tables: paginated (10/page) and tab-scoped,
                so they are excluded from print in favour of the print-only
                full-data section below. */}
            <Tabs value={activeTab} onValueChange={setActiveTab} className="min-w-0 gap-4 print:hidden">
              <TabsList variant="line" className="w-full justify-start print:hidden">
                <TabsTrigger value="valuation">{tx("Valuation", "Valuasi")}<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{summary.skuCount}</Badge></TabsTrigger>
                <TabsTrigger value="reports">{tx("Stock Reports", "Laporan Stok")}</TabsTrigger>
              </TabsList>

              <TabsContent value="valuation" className="min-w-0 outline-none">
                <div className="flex flex-col gap-3">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between print:hidden">
                    <div>
                      <h3 className="text-base font-semibold tracking-tight">{tx("Inventory Valuation", "Valuasi Persediaan")}</h3>
                      <p className="text-sm text-muted-foreground">{tx("Per item: value of the FIFO purchase layers on hand. Read-only — layers come from goods receipts.", "Per item: nilai lapisan pembelian FIFO yang masih ada. Hanya baca — lapisan berasal dari penerimaan barang.")}</p>
                    </div>
                  </div>

                  <div
                    role="note"
                    data-testid="valuation-fifo-basis"
                    className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200 print:hidden"
                  >
                    <InfoIcon className="mt-0.5 size-4 shrink-0" />
                    <div className="grid gap-1">
                      <p className="font-medium">
                        {tx("Inventory value uses FIFO", "Nilai persediaan memakai FIFO")}
                      </p>
                      <p className="text-xs leading-relaxed">
                        {tx(
                          "Store policy: inventory value and COGS use actual FIFO cost from purchases (oldest receipt first). Items with no stock movement since FIFO started show the recorded cost they open with. The average cost is only a pricing helper in Item Master.",
                          "Kebijakan toko: nilai persediaan dan HPP memakai HPP aktual FIFO dari pembelian (penerimaan terlama dibebankan lebih dulu). Item yang belum bergerak sejak FIFO aktif memakai HPP tercatat sebagai lapisan awalnya. HPP rata-rata hanya acuan harga jual di Master Item.",
                        )}
                      </p>
                    </div>
                  </div>

                  <ResourceDataTable
                    data={valPageRows}
                    columns={valuationTableColumns}
                    searchValue={valQuery}
                    onSearchChange={(v) => { setValQuery(v); setValPagination((p) => ({ ...p, pageIndex: 0 })) }}
                    searchPlaceholder={tx("Search item, SKU, category…", "Cari item, SKU, kategori…")}
                    batchEntityName="item"
                    showToolbarAddButton={false}
                    manualPagination={remote}
                    paginateClientSide={!remote}
                    sorting={remote && remoteSortSupported ? valSorting : undefined}
                    onSortingChange={remote && remoteSortSupported ? setValSorting : undefined}
                    rowCount={valCount}
                    pagination={valPagination}
                    onPaginationChange={setValPagination}
                    initialPageSize={25}
                    pageSizes={[10, 25, 50, 100]}
                    filterSlot={
                      <div className="flex flex-wrap items-center gap-2 print:hidden">
                        <DataTableFacetedFilter title={tx("Category", "Kategori")} options={INVENTORY_CATEGORIES} value={categoryFilters} onValueChange={(v) => { setCategoryFilters(v); setValPagination((p) => ({ ...p, pageIndex: 0 })) }} facets={valCategoryFacets} />
                        {(valQuery || categoryFilters.length > 0) ? <DataTableToolbarReset onReset={() => { setValQuery(""); setCategoryFilters([]) }} /> : null}
                      </div>
                    }
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-4 py-3">
                    <span className="text-sm text-muted-foreground">{tx(`${valCount} of ${summary.skuCount} items`, `${valCount} dari ${summary.skuCount} item`)} · {VALUATION_BASIS_SHORT(tx)}</span>
                    <span className="text-sm">{tx("Total (FIFO)", "Total (FIFO)")} <span className="ms-2 text-base font-semibold tabular-nums">{formatMoney(valTotal)}</span></span>
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="reports" className="min-w-0 outline-none">
                <Tabs value={reportType} onValueChange={(v) => setReportType(v as ReportType)} className="min-w-0 gap-4">
                  <TabsList variant="line" className="w-full justify-start print:hidden">
                    <TabsTrigger value="summary">{tx("Stock Summary", "Ringkasan Stok")}</TabsTrigger>
                    <TabsTrigger value="low-stock">{tx("Low Stock / Reorder", "Stok Rendah / Reorder")}<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{lowTotalAll}</Badge></TabsTrigger>
                    <TabsTrigger value="movement">{tx("Movement Summary", "Ringkasan Pergerakan")}<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{movementRows.length}</Badge></TabsTrigger>
                    <TabsTrigger value="variance">{tx("Variance Report", "Laporan Selisih")}<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{varianceReport.length}</Badge></TabsTrigger>
                  </TabsList>

                  <TabsContent value="summary" className="min-w-0 outline-none">
                    <div className="flex flex-col gap-3">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                        <div>
                          <h3 className="text-base font-semibold tracking-tight">{tx("Stock Summary", "Ringkasan Stok")}</h3>
                          <p className="text-sm text-muted-foreground">
                            {tx(
                              `Units and inventory value grouped by ${summaryDimension}.`,
                              `Unit dan nilai persediaan dikelompokkan per ${summaryDimension === "category" ? "kategori" : "status"}.`,
                            )}
                          </p>
                        </div>
                        <div className="grid gap-1.5 print:hidden sm:w-52">
                          <Label htmlFor="summary-dimension">{tx("Group By", "Kelompokkan")}</Label>
                          <Select value={summaryDimension} onValueChange={(v) => setSummaryDimension(v as "category" | "status")}>
                            <SelectTrigger id="summary-dimension" className="w-full"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="category">{tx("Category", "Kategori")}</SelectItem>
                              <SelectItem value="status">{tx("Status", "Status")}</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                      <ResourceDataTable
                        data={summaryFiltered}
                        columns={summaryColumns}
                        searchValue={summaryQuery}
                        onSearchChange={setSummaryQuery}
                        searchPlaceholder={tx(`Search ${summaryDimension}…`, `Cari ${summaryDimension === "category" ? "kategori" : "status"}…`)}
                        batchEntityName="group"
                        showToolbarAddButton={false}
                      />
                      <div className="flex justify-end rounded-lg border bg-muted/30 px-4 py-3 text-sm">
                        {tx("Total", "Total")} <span className="ms-2 font-semibold tabular-nums">{formatMoney(summary.totalValue)}</span>
                        <span className="ms-2 text-muted-foreground">· {fmtQty(summary.totalUnits)} {tx("units", "unit")} · {summary.skuCount} SKU</span>
                      </div>
                    </div>
                  </TabsContent>

                  <TabsContent value="low-stock" className="min-w-0 outline-none">
                    <div className="flex flex-col gap-3">
                      <div>
                        <h3 className="text-base font-semibold tracking-tight">{tx("Low Stock / Reorder Report", "Laporan Stok Rendah / Reorder")}</h3>
                        <p className="text-sm text-muted-foreground">{tx("Items at or below their reorder threshold. Suggested reorder tops stock up to twice the threshold.", "Item pada atau di bawah ambang reorder. Saran reorder mengisi stok hingga dua kali ambang.")}</p>
                      </div>
                      <ResourceDataTable
                        data={lowPageRows}
                        columns={lowStockTableColumns}
                        searchValue={lowQuery}
                        onSearchChange={(v) => { setLowQuery(v); setLowPagination((p) => ({ ...p, pageIndex: 0 })) }}
                        searchPlaceholder={tx("Search item, SKU, category…", "Cari item, SKU, kategori…")}
                        batchEntityName="item"
                        showToolbarAddButton={false}
                        manualPagination={remote}
                        paginateClientSide={!remote}
                        sorting={remote && remoteSortSupported ? lowSorting : undefined}
                        onSortingChange={remote && remoteSortSupported ? setLowSorting : undefined}
                        rowCount={lowCount}
                        pagination={lowPagination}
                        onPaginationChange={setLowPagination}
                        initialPageSize={25}
                        pageSizes={[10, 25, 50, 100]}
                        filterSlot={
                          <div className="flex flex-wrap items-center gap-2 print:hidden">
                            <DataTableFacetedFilter title={tx("Status", "Status")} options={INVENTORY_STATUSES.filter((s) => s.value === "low_stock" || s.value === "out_of_stock")} value={lowStatusFilters} onValueChange={(v) => { setLowStatusFilters(v); setLowPagination((p) => ({ ...p, pageIndex: 0 })) }} facets={lowStatusFacets} />
                            {(lowQuery || lowStatusFilters.length > 0) ? <DataTableToolbarReset onReset={() => { setLowQuery(""); setLowStatusFilters([]) }} /> : null}
                          </div>
                        }
                      />
                    </div>
                  </TabsContent>

                  <TabsContent value="movement" className="min-w-0 outline-none">
                    <div className="flex flex-col gap-3">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                        <div>
                          <h3 className="text-base font-semibold tracking-tight">{tx("Movement Summary", "Ringkasan Pergerakan")}</h3>
                          <p className="text-sm text-muted-foreground">{tx("Transfers in/out and stock-taking adjustments per item, from the movement ledger. Transfers move stock between locations, so in and out normally balance.", "Transfer masuk/keluar dan penyesuaian stok opname per item, dari buku pergerakan. Transfer memindahkan stok antar lokasi, jadi masuk dan keluar biasanya seimbang.")}</p>
                        </div>
                        <div className="grid gap-1.5 print:hidden sm:min-w-[14rem]">
                          <Label htmlFor="movement-period">{tx("Period", "Periode")}</Label>
                          <PeriodDateRangePicker
                            id="movement-period"
                            value={movePeriod ?? monthToDateRange()}
                            onChange={setMovePeriod}
                            allowAllTime
                            isAllTime={movePeriod === null}
                            onClear={() => setMovePeriod(null)}
                            className="w-full"
                          />
                        </div>
                      </div>
                      <ResourceDataTable
                        data={movementFiltered}
                        columns={movementColumns}
                        searchValue={moveQuery}
                        onSearchChange={setMoveQuery}
                        searchPlaceholder={tx("Search item or SKU…", "Cari item atau SKU…")}
                        batchEntityName="item"
                        showToolbarAddButton={false}
                        paginateClientSide
                        pagination={movePagination}
                        onPaginationChange={setMovePagination}
                        initialPageSize={25}
                        pageSizes={[10, 25, 50, 100]}
                      />
                    </div>
                  </TabsContent>

                  <TabsContent value="variance" className="min-w-0 outline-none">
                    <div className="flex flex-col gap-3">
                      <div>
                        <h3 className="text-base font-semibold tracking-tight">{tx("Stock Taking Variance Report", "Laporan Selisih Stok Opname")}</h3>
                        <p className="text-sm text-muted-foreground">{tx("Every counted line where physical count differed from system qty. Completed sessions are posted to inventory; counting sessions are shown for review.", "Setiap baris hitung di mana jumlah fisik berbeda dari qty sistem. Sesi selesai diposting ke persediaan; sesi sedang dihitung ditampilkan untuk ditinjau.")}</p>
                      </div>
                      <ResourceDataTable
                        data={varianceFiltered}
                        columns={varianceColumns}
                        searchValue={varQuery}
                        onSearchChange={setVarQuery}
                        searchPlaceholder={tx("Search item, SKU, session, location…", "Cari item, SKU, sesi, lokasi…")}
                        batchEntityName="line"
                        showToolbarAddButton={false}
                        paginateClientSide
                        pagination={varPagination}
                        onPaginationChange={setVarPagination}
                        initialPageSize={25}
                        pageSizes={[10, 25, 50, 100]}
                      />
                      <div className="flex flex-wrap justify-end gap-x-4 rounded-lg border bg-muted/30 px-4 py-3 text-sm">
                        <span className="text-muted-foreground">{tx(`${varianceFiltered.length} variance lines`, `${varianceFiltered.length} baris selisih`)}</span>
                        <span>{tx("Completed Absolute Variance", "Selisih Absolut Selesai")} <span className="ms-1 font-semibold tabular-nums">{fmtQty(completedVariance.units)} {tx("units", "unit")} · {formatMoney(completedVariance.value)}</span></span>
                      </div>
                    </div>
                  </TabsContent>
                </Tabs>
              </TabsContent>
            </Tabs>

            {/* Print-only: active report, all rows (ignores search/filter/pagination).
                Mounted only while printing — see printRows above. */}
            {printData ? (
            <div className="hidden flex-col gap-4 print:flex">
              <div className="grid grid-cols-2 gap-2">
                {summaryCards.map((card) => (
                  <div key={card.label} className="rounded-lg border px-3 py-2">
                    <p className="text-xs text-muted-foreground">{card.label}</p>
                    <p className="text-lg font-semibold tabular-nums">{card.value}</p>
                    <p className="text-xs text-muted-foreground">{card.hint}</p>
                  </div>
                ))}
              </div>

              {activeTab === "valuation" ? (
                <PrintSection
                  title={`${tx("Inventory Valuation", "Valuasi Persediaan")} — ${VALUATION_BASIS_LONG(tx)}`}
                  subtitle={tx(`${printRows.length} items · all rows`, `${printRows.length} item · semua baris`)}
                  headers={[tx("SKU", "SKU"), tx("Item", "Item"), tx("Category", "Kategori"), tx("Qty on Hand", "Qty"), tx("FIFO cost", "HPP FIFO"), tx("Value (FIFO)", "Nilai (FIFO)"), tx("Status", "Status")]}
                  rows={printRows.map((r) => [r.item.sku, r.item.name, categoryLabel(r.item.category), `${fmtQty(r.quantity)} ${r.item.unit}`, formatMoney(r.unitCost), formatMoney(r.totalValue), statusLabel(r.item.status)])}
                  footer={`${tx("Total (FIFO)", "Total (FIFO)")} ${formatMoney(summary.totalValue)} · ${fmtQty(summary.totalUnits)} ${tx("units", "unit")} · ${summary.skuCount} SKU`}
                  emptyText={tx("No valuation items.", "Tidak ada item valuasi.")}
                  alignEndFrom={3}
                />
              ) : null}

              {activeTab === "reports" && reportType === "summary" ? (
                <PrintSection
                  title={`${tx("Stock Summary", "Ringkasan Persediaan")} — ${summaryDimension === "category" ? tx("By Category", "Per Kategori") : tx("By Status", "Per Status")}`}
                  headers={[summaryDimension === "category" ? tx("Category", "Kategori") : tx("Status", "Status"), "SKU", tx("Units on Hand", "Unit di tangan"), tx("Inventory Value", "Nilai persediaan"), tx("Share of Value", "Porsi nilai")]}
                  rows={summaryRows.map((r) => [r.label, String(r.skuCount), fmtQty(r.units), formatMoney(r.value), `${r.share.toFixed(1)}%`])}
                  footer={`${tx("Total", "Total")} ${formatMoney(summary.totalValue)} · ${fmtQty(summary.totalUnits)} ${tx("units", "unit")} · ${summary.skuCount} SKU`}
                  emptyText={tx("No stock summary data.", "Tidak ada data ringkasan persediaan.")}
                  alignEndFrom={1}
                />
              ) : null}

              {activeTab === "reports" && reportType === "low-stock" ? (
                <PrintSection
                  title={tx("Low Stock / Reorder Report", "Laporan Stok Rendah / Reorder")}
                  subtitle={tx(`${printLow.length} items at or below reorder threshold · all rows`, `${printLow.length} item pada atau di bawah ambang reorder · semua baris`)}
                  headers={[tx("SKU", "SKU"), tx("Item", "Item"), tx("Category", "Kategori"), tx("Status", "Status"), tx("Qty on Hand", "Qty"), tx("Reorder Threshold", "Ambang"), tx("Shortage", "Kurang"), tx("Suggested Reorder", "Saran reorder"), tx("Value on Hand", "Nilai di tangan")]}
                  rows={printLow.map((r) => [r.item.sku, r.item.name, categoryLabel(r.item.category), statusLabel(r.item.status), `${fmtQty(r.item.quantity)} ${r.item.unit}`, fmtQty(r.item.lowStockThreshold), fmtQty(r.shortage), `${fmtQty(r.reorderQty)} ${r.item.unit}`, formatMoney(r.value)])}
                  emptyText={tx("No low-stock or out-of-stock items.", "Tidak ada item stok rendah atau habis.")}
                  alignEndFrom={4}
                />
              ) : null}

              {activeTab === "reports" && reportType === "movement" ? (
                <PrintSection
                  title={tx("Movement Summary", "Ringkasan Pergerakan")}
                  subtitle={tx(`${movementRows.length} items · selected period, all rows`, `${movementRows.length} item · periode dipilih, semua baris`)}
                  headers={[tx("SKU", "SKU"), tx("Item", "Item"), tx("Transferred In", "Transfer masuk"), tx("Transferred Out", "Transfer keluar"), tx("Adjustment (Net)", "Penyesuaian (neto)"), tx("Ledger Entries", "Entri buku"), tx("Last Movement", "Terakhir")]}
                  rows={movementRows.map((r) => [r.sku, `${r.name} (${r.unit})`, fmtQty(r.transferIn), fmtQty(r.transferOut), signedQty(r.adjustmentNet), String(r.entries), r.lastDate])}
                  emptyText={tx("No movement ledger entries.", "Tidak ada entri buku pergerakan.")}
                  alignEndFrom={2}
                />
              ) : null}

              {activeTab === "reports" && reportType === "variance" ? (
                <PrintSection
                  title={tx("Stock Taking Variance Report", "Laporan Selisih Stok Opname")}
                  subtitle={tx(`${varianceReport.length} variance lines · all rows`, `${varianceReport.length} baris selisih · semua baris`)}
                  headers={[tx("Session", "Sesi"), tx("Date", "Tanggal"), tx("Location", "Lokasi"), tx("Item", "Item"), tx("System Qty", "Qty sistem"), tx("Counted Qty", "Qty hitung"), tx("Variance", "Selisih"), tx("Variance Value", "Nilai selisih"), tx("Session Status", "Status sesi")]}
                  rows={varianceReport.map((r) => [r.sessionNumber, r.date, locationLabel(r.locationId), `${r.name} (${r.sku})`, fmtQty(r.systemQty), fmtQty(r.countedQty), signedQty(r.variance), signedMoney(r.varianceValue), sessionStatusTx(r.status, tx)])}
                  footer={tx(
                    `Completed Absolute Variance ${fmtQty(completedVariance.units)} units · ${formatMoney(completedVariance.value)} · ${completedVariance.sessions} completed session${completedVariance.sessions === 1 ? "" : "s"}`,
                    `Selisih absolut selesai ${fmtQty(completedVariance.units)} unit · ${formatMoney(completedVariance.value)} · ${completedVariance.sessions} sesi selesai`,
                  )}
                  emptyText={tx("No counted lines with a variance.", "Tidak ada baris hitung dengan selisih.")}
                  alignEndFrom={4}
                />
              ) : null}
            </div>
            ) : null}
          </div>

          <p className="flex items-start gap-1.5 text-xs text-muted-foreground print:hidden">
            <PackageIcon className="mt-0.5 size-3.5 shrink-0" />
            {tx(
              `Quantities come from Item Master (${INVENTORY_STORAGE_KEY}), movements from ${MOVEMENT_STORAGE_KEY}, and variances from ${STOCK_TAKING_STORAGE_KEY}. Unit costs (HPP) and the valuation method live in ${VALUATION_STORAGE_KEY}; HPP is set on Item Master / CSV import — this page is read-only for costs.`,
              `Kuantitas dari Master Item (${INVENTORY_STORAGE_KEY}), pergerakan dari ${MOVEMENT_STORAGE_KEY}, dan selisih dari ${STOCK_TAKING_STORAGE_KEY}. HPP dan metode valuasi di ${VALUATION_STORAGE_KEY}; HPP diatur di Master Item / impor CSV — halaman ini hanya baca untuk biaya.`,
            )}
          </p>
        </div>
      </ShellMainContent>
    </div>
  )
}
