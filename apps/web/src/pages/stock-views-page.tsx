"use client"

/**
 * Kartu stok / batch / saldo — untuk toko 1 outlet (tanpa transfer antar lokasi).
 * Sumber: inventory qty + buku mutasi (movement ledger).
 */

import { useEffect, useMemo, useState, type ReactNode } from "react"
import { Link, useSearchParams } from "react-router-dom"
import {
  ArrowRightIcon,
  HistoryIcon,
  LayersIcon,
  PackageSearchIcon,
  ScaleIcon,
  SearchIcon,
} from "lucide-react"
import { PeriodDateRangePicker } from "@/components/period-date-range-picker"
import { ShellMainContent } from "@/components/shell-main-content"
import { StockItemCombobox, type StockItemOption } from "@/components/stock-ledger/stock-item-combobox"
import { formatSignedStockQty, formatStockQty } from "@/components/stock-ledger/stock-ledger-format"
import {
  StockLedgerTable,
  type StockLedgerColumn,
  type StockLedgerPagination,
} from "@/components/stock-ledger/stock-ledger-table"
import { Badge } from "@starter/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { formatTanggal } from "@/lib/format-date"
import { useTx } from "@/lib/i18n"
import { fetchCatalogPageRemote, usesRemoteCatalog } from "@/lib/inventory-remote"
import { type InventoryItem } from "@/lib/inventory-store"
import {
  loadMovementStore,
  MOVEMENT_STORAGE_KEY,
  movementTypeLabel,
  sortMovementsNewestFirst,
  type MovementType,
  type StockMovement,
} from "@/lib/movement-store"
import { isWithinPeriod, monthToDateRange, type PeriodRange } from "@/lib/period-range"
import { movementQtySign } from "@/lib/stock-adjustment"
import { useDeferredInventorySnapshot } from "@/lib/store-snapshots"
import { pageSlice } from "@/lib/table-page"
import { cn } from "@/lib/utils"

type StockTab = "card" | "batch" | "balance"

type CardRow = StockMovement & { delta: number; runningBalance: number }

type BatchRow = {
  id: string
  batchRef: string
  date: string
  type: MovementType
  itemId: string
  sku: string
  name: string
  unit: string
  qtyIn: number
  qtyOut: number
  remaining: number
}

type LastMovement = { date: string; type: MovementType }

type BalanceRow = InventoryItem & {
  ledgerNet: number
  difference: number
  lastMovement: LastMovement | null
}

const NAME_COLLATOR = new Intl.Collator("id")

const FIRST_PAGE: StockLedgerPagination = { pageIndex: 0, pageSize: 25 }

const BATCH_INFLOW_TYPES = new Set<string>(["purchase_in", "production_in", "opening_balance", "sales_return_in"])

function signedQty(type: string, quantity: number): number {
  const sign = movementQtySign(type, quantity)
  const abs = Math.abs(quantity)
  return sign === "−" ? -abs : abs
}

function parseTab(raw: string | null): StockTab {
  if (raw === "batch" || raw === "balance" || raw === "card") return raw
  return "card"
}

function chronological(a: StockMovement, b: StockMovement): number {
  return a.date.localeCompare(b.date) || a.id.localeCompare(b.id)
}

/** Local calendar day (YYYY-MM-DD) of a period bound, comparable with movement dates. */
function dayKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${d.getFullYear()}-${m}-${day}`
}

function inPeriod(date: string, period: PeriodRange | null): boolean {
  if (!period) return true
  return isWithinPeriod(`${date.slice(0, 10)}T12:00:00`, period)
}

function matches(query: string, ...fields: string[]): boolean {
  if (!query) return true
  return fields.some((f) => f.toLowerCase().includes(query))
}

function QtyText({ value, unit, signed, tone }: { value: number; unit: string; signed?: boolean; tone?: boolean }) {
  return (
    <span
      className={cn(
        "tabular-nums whitespace-nowrap",
        tone && value > 0 && "text-emerald-700 dark:text-emerald-400",
        tone && value < 0 && "text-destructive",
      )}
    >
      {signed ? formatSignedStockQty(value) : formatStockQty(value)}{" "}
      <span className="text-xs text-muted-foreground">{unit}</span>
    </span>
  )
}

function ItemText({ name, sku }: { name: string; sku: string }) {
  return (
    <div className="grid min-w-0">
      <span className="truncate font-medium">{name}</span>
      <span className="font-mono text-[11px] text-muted-foreground">{sku}</span>
    </div>
  )
}

function EmptyState({ icon, title, hint }: { icon: ReactNode; title: string; hint?: string }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-2">
      <span className="text-muted-foreground [&_svg]:size-8">{icon}</span>
      <p className="font-medium">{title}</p>
      {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

function Kpi({ icon, label, value, hint, tone }: { icon: ReactNode; label: string; value: ReactNode; hint: ReactNode; tone?: "warn" | "ok" }) {
  return (
    <Card className="min-w-0 gap-1 py-3 @xl/main:py-4">
      <CardHeader className="px-3 pb-0 @xl/main:px-4">
        <CardDescription className="flex items-center gap-1.5 [&_svg]:size-3.5">
          {icon}
          {label}
        </CardDescription>
        <CardTitle
          className={cn(
            "text-lg tabular-nums break-words @xl/main:text-xl",
            tone === "warn" && "text-amber-700 dark:text-amber-400",
            tone === "ok" && "text-emerald-700 dark:text-emerald-400",
          )}
        >
          {value}
        </CardTitle>
      </CardHeader>
      <CardContent className="px-3 @xl/main:px-4">
        <p className="text-xs text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  )
}

export function StockViewsPage() {
  const tx = useTx()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = parseTab(searchParams.get("tab"))
  const { items, ready: itemsReady } = useDeferredInventorySnapshot()
  const [movements, setMovements] = useState<StockMovement[]>(() =>
    sortMovementsNewestFirst(loadMovementStore().movements),
  )
  const [selected, setSelected] = useState<StockItemOption | null>(null)
  const [period, setPeriod] = useState<PeriodRange | null>(null)
  const [query, setQuery] = useState("")
  const [balancePagination, setBalancePagination] = useState(FIRST_PAGE)
  const [cardPagination, setCardPagination] = useState(FIRST_PAGE)
  const [batchPagination, setBatchPagination] = useState(FIRST_PAGE)
  // Klien browser (server-only) tidak menyimpan katalog penuh: saldo dibaca per halaman dari master.
  const remoteBalance = usesRemoteCatalog()
  const [remotePage, setRemotePage] = useState<{ items: InventoryItem[]; total: number } | null>(null)
  const [remoteFailed, setRemoteFailed] = useState(false)
  const q = query.trim().toLowerCase()

  function resetPages() {
    setBalancePagination((p) => ({ ...p, pageIndex: 0 }))
    setCardPagination((p) => ({ ...p, pageIndex: 0 }))
    setBatchPagination((p) => ({ ...p, pageIndex: 0 }))
  }

  useEffect(() => {
    // Also fetched off the balance tab so its tab count is right from the start.
    if (!remoteBalance) return
    let cancelled = false
    const timer = setTimeout(() => {
      void fetchCatalogPageRemote({
        // Item chosen → ask the master for that SKU; rows are narrowed to the exact id below.
        q: selected?.sku ?? query,
        categories: [],
        statuses: [],
        stocks: [],
        offset: selected ? 0 : balancePagination.pageIndex * balancePagination.pageSize,
        limit: selected ? 50 : balancePagination.pageSize,
      }).then((page) => {
        if (cancelled) return
        setRemoteFailed(!page)
        if (page) setRemotePage({ items: page.items, total: page.total })
      })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [remoteBalance, query, selected, balancePagination.pageIndex, balancePagination.pageSize])

  useEffect(() => {
    const refresh = () => {
      setMovements(sortMovementsNewestFirst(loadMovementStore().movements))
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === MOVEMENT_STORAGE_KEY || event.key === null) refresh()
    }
    window.addEventListener("storage", onStorage)
    return () => {
      window.removeEventListener("storage", onStorage)
    }
  }, [])

  function setTab(tab: string) {
    const next = parseTab(tab)
    setSearchParams(next === "card" ? {} : { tab: next }, { replace: true })
  }

  /* ── Ledger per item (one pass) ─────────────────────────────────── */
  const ledger = useMemo(() => {
    const net = new Map<string, number>()
    const last = new Map<string, LastMovement>()
    for (const m of movements) {
      net.set(m.itemId, (net.get(m.itemId) ?? 0) + signedQty(m.type, m.quantity))
      const prev = last.get(m.itemId)
      if (!prev || m.date > prev.date) last.set(m.itemId, { date: m.date, type: m.type })
    }
    return { net, last }
  }, [movements])

  /* ── Kartu stok (needs one item: running balance is per item) ──── */
  const card = useMemo(() => {
    if (!selected) return null
    const chrono = movements.filter((m) => m.itemId === selected.id).sort(chronological)
    const fromKey = period ? dayKey(period.from) : null
    let balance = 0
    let opening = 0
    let qtyIn = 0
    let qtyOut = 0
    const rows: CardRow[] = []
    for (const m of chrono) {
      const delta = signedQty(m.type, m.quantity)
      balance += delta
      if (fromKey && m.date.slice(0, 10) < fromKey) {
        opening = balance
        continue
      }
      if (!inPeriod(m.date, period)) continue
      if (delta > 0) qtyIn += delta
      else qtyOut += -delta
      rows.push({ ...m, delta, runningBalance: balance })
    }
    const closing = opening + qtyIn - qtyOut
    const visible = rows
      .reverse()
      .filter((r) => matches(q, r.refNumber, movementTypeLabel(r.type), r.notes ?? ""))
    return { rows: visible, opening, qtyIn, qtyOut, closing, totalInPeriod: rows.length }
  }, [movements, selected, period, q])

  /* ── Batch: inflows as batches, outflows consumed oldest-first per item ── */
  const allBatches = useMemo(() => {
    const byItem = new Map<string, BatchRow[]>()
    const chrono = [...movements].sort(chronological)
    // Pass 1: every inflow becomes a batch (same item + ref → one batch).
    for (const m of chrono) {
      const isInflow = BATCH_INFLOW_TYPES.has(m.type) || (m.type === "adjustment" && m.quantity > 0)
      if (!isInflow) continue
      const list = byItem.get(m.itemId) ?? []
      const ref = m.refNumber || m.id
      const qtyIn = Math.abs(signedQty(m.type, m.quantity))
      const existing = list.find((b) => b.batchRef === ref)
      if (existing) {
        existing.qtyIn += qtyIn
        existing.remaining += qtyIn
      } else {
        list.push({
          id: `${m.itemId}::${ref}`,
          batchRef: ref,
          date: m.date,
          type: m.type,
          itemId: m.itemId,
          sku: m.sku,
          name: m.name,
          unit: m.unit,
          qtyIn,
          qtyOut: 0,
          remaining: qtyIn,
        })
      }
      byItem.set(m.itemId, list)
    }
    // Pass 2: outflows consume the oldest batches of the same item (FIFO estimate).
    const pointer = new Map<string, number>()
    for (const m of chrono) {
      const delta = signedQty(m.type, m.quantity)
      if (delta >= 0) continue
      const list = byItem.get(m.itemId)
      if (!list) continue
      let need = -delta
      let i = pointer.get(m.itemId) ?? 0
      while (need > 0 && i < list.length) {
        const batch = list[i]!
        const take = Math.min(batch.remaining, need)
        batch.remaining -= take
        batch.qtyOut += take
        need -= take
        if (batch.remaining <= 0) i += 1
      }
      pointer.set(m.itemId, i)
    }
    const out: BatchRow[] = []
    for (const list of byItem.values()) out.push(...list)
    return out.sort((a, b) => b.date.localeCompare(a.date) || a.sku.localeCompare(b.sku))
  }, [movements])

  const batchRows = useMemo(
    () =>
      allBatches.filter((b) => {
        if (selected && b.itemId !== selected.id) return false
        if (!inPeriod(b.date, period)) return false
        return matches(q, b.sku, b.name, b.batchRef)
      }),
    [allBatches, selected, period, q],
  )
  const openBatchCount = useMemo(() => batchRows.filter((b) => b.remaining > 0).length, [batchRows])

  /* ── Saldo ─────────────────────────────────────────────────────── */
  const balanceRows = useMemo(() => {
    const toRow = (item: InventoryItem): BalanceRow => {
      const ledgerNet = ledger.net.get(item.id) ?? 0
      return { ...item, ledgerNet, difference: item.quantity - ledgerNet, lastMovement: ledger.last.get(item.id) ?? null }
    }
    if (remoteBalance) {
      const source = remotePage?.items ?? []
      // Master searches by text; keep only the chosen item when one is selected.
      return (selected ? source.filter((i) => i.id === selected.id) : source).map(toRow)
    }
    const source = selected ? items.filter((i) => i.id === selected.id) : items
    return source
      .filter((i) => i.status !== "archived" || i.id === selected?.id)
      .filter((i) => matches(q, i.sku, i.name, i.category))
      .sort((a, b) => NAME_COLLATOR.compare(a.name, b.name))
      .map(toRow)
  }, [items, ledger, selected, q, remoteBalance, remotePage])

  const balanceTotal = remoteBalance && !selected ? (remotePage?.total ?? 0) : balanceRows.length
  const balancePageRows = useMemo(
    () => (remoteBalance && !selected ? balanceRows : pageSlice(balanceRows, balancePagination)),
    [remoteBalance, selected, balanceRows, balancePagination],
  )
  const cardPageRows = useMemo(() => pageSlice(card?.rows ?? [], cardPagination), [card, cardPagination])
  const batchPageRows = useMemo(() => pageSlice(batchRows, batchPagination), [batchRows, batchPagination])

  // Item-level comparison for the KPI row (local catalog or the remote row once loaded).
  const selectedItem = useMemo<InventoryItem | null>(() => {
    if (!selected) return null
    return items.find((i) => i.id === selected.id) ?? remotePage?.items.find((i) => i.id === selected.id) ?? null
  }, [items, remotePage, selected])

  const mismatchCount = useMemo(() => {
    if (remoteBalance) return null
    let n = 0
    for (const item of items) {
      if (item.status === "archived") continue
      if (item.quantity !== (ledger.net.get(item.id) ?? 0)) n += 1
    }
    return n
  }, [items, ledger, remoteBalance])

  const periodMovementCount = useMemo(() => {
    let lines = 0
    const itemIds = new Set<string>()
    for (const m of movements) {
      if (!inPeriod(m.date, period)) continue
      lines += 1
      itemIds.add(m.itemId)
    }
    return { lines, items: itemIds.size }
  }, [movements, period])

  const lastOverall = movements[0] ?? null
  const periodLabel = period ? tx("in the selected period", "pada periode terpilih") : tx("all time", "semua waktu")

  /* ── Columns ───────────────────────────────────────────────────── */
  const cardColumns: StockLedgerColumn<CardRow>[] = [
    {
      id: "date",
      header: tx("Date", "Tanggal"),
      primary: true,
      cell: (r) => (
        <div className="flex flex-wrap items-center gap-2">
          <span className="tabular-nums">{formatTanggal(r.date)}</span>
          <Badge variant="outline" className="font-normal">{movementTypeLabel(r.type)}</Badge>
        </div>
      ),
    },
    {
      id: "ref",
      header: tx("Reference", "Referensi"),
      cell: (r) => (
        <div className="grid min-w-0">
          <span className="font-mono text-xs">{r.refNumber || "—"}</span>
          {r.notes ? <span className="truncate text-xs text-muted-foreground">{r.notes}</span> : null}
        </div>
      ),
    },
    {
      id: "in",
      header: tx("In", "Masuk"),
      align: "right",
      cell: (r) => (r.delta > 0 ? <QtyText value={r.delta} unit={r.unit} signed tone /> : <span className="text-muted-foreground">—</span>),
    },
    {
      id: "out",
      header: tx("Out", "Keluar"),
      align: "right",
      cell: (r) => (r.delta < 0 ? <QtyText value={r.delta} unit={r.unit} signed tone /> : <span className="text-muted-foreground">—</span>),
    },
    {
      id: "balance",
      header: tx("Running balance", "Saldo berjalan"),
      align: "right",
      cell: (r) => <span className="font-semibold"><QtyText value={r.runningBalance} unit={r.unit} /></span>,
    },
  ]

  const batchColumns: StockLedgerColumn<BatchRow>[] = [
    {
      id: "item",
      header: tx("Item", "Barang"),
      primary: true,
      cell: (r) => <ItemText name={r.name} sku={r.sku} />,
    },
    {
      id: "batch",
      header: tx("Batch / received", "Batch / diterima"),
      cell: (r) => (
        <div className="grid min-w-0">
          <span className="font-mono text-xs">{r.batchRef}</span>
          <span className="text-xs text-muted-foreground">
            {formatTanggal(r.date)} · {movementTypeLabel(r.type)}
          </span>
        </div>
      ),
    },
    { id: "in", header: tx("Received", "Masuk"), align: "right", cell: (r) => <QtyText value={r.qtyIn} unit={r.unit} /> },
    { id: "out", header: tx("Used", "Terpakai"), align: "right", cell: (r) => <QtyText value={r.qtyOut} unit={r.unit} /> },
    {
      id: "remaining",
      header: tx("Remaining", "Sisa"),
      align: "right",
      cell: (r) => (
        <span className="inline-flex items-center justify-end gap-2">
          <span className={cn("font-semibold", r.remaining <= 0 && "text-muted-foreground")}>
            <QtyText value={r.remaining} unit={r.unit} />
          </span>
          {r.remaining <= 0 ? (
            <Badge variant="secondary" className="px-1.5 font-normal">{tx("Used up", "Habis")}</Badge>
          ) : null}
        </span>
      ),
    },
  ]

  const balanceColumns: StockLedgerColumn<BalanceRow>[] = [
    { id: "item", header: tx("Item", "Barang"), primary: true, cell: (r) => <ItemText name={r.name} sku={r.sku} /> },
    {
      id: "onhand",
      header: tx("On hand (Item Master)", "Saldo (Master Item)"),
      align: "right",
      cell: (r) => <span className="font-semibold"><QtyText value={r.quantity} unit={r.unit} /></span>,
    },
    {
      id: "net",
      header: tx("Stock card net", "Neto kartu stok"),
      align: "right",
      cell: (r) => <QtyText value={r.ledgerNet} unit={r.unit} />,
    },
    {
      id: "diff",
      header: tx("Difference", "Selisih"),
      align: "right",
      cell: (r) =>
        r.difference === 0 ? (
          <span className="text-emerald-700 dark:text-emerald-400">{tx("Matches", "Cocok")}</span>
        ) : (
          <span
            className="grid justify-items-end text-amber-700 dark:text-amber-400"
            title={tx(
              "Item Master qty differs from the sum of recorded movements (e.g. stock entered before the ledger existed). Use System Check to reconcile.",
              "Qty Master Item berbeda dari jumlah mutasi tercatat (mis. stok diisi sebelum ada kartu stok). Rekonsiliasi lewat Cek Sistem.",
            )}
          >
            <QtyText value={r.difference} unit={r.unit} signed />
            <span className="text-[11px]">
              {r.difference > 0
                ? tx("more than the card", "lebih dari kartu")
                : tx("less than the card", "kurang dari kartu")}
            </span>
          </span>
        ),
    },
    {
      id: "last",
      header: tx("Last movement", "Mutasi terakhir"),
      cell: (r) =>
        r.lastMovement ? (
          <div className="grid">
            <span className="tabular-nums">{formatTanggal(r.lastMovement.date)}</span>
            <span className="text-xs text-muted-foreground">{movementTypeLabel(r.lastMovement.type)}</span>
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">{tx("No movements yet", "Belum ada mutasi")}</span>
        ),
    },
  ]

  /* ── KPIs ──────────────────────────────────────────────────────── */
  const kpis: ReactNode = selected ? (
    (() => {
      const net = ledger.net.get(selected.id) ?? 0
      const onHand = selectedItem?.quantity ?? null
      const diff = onHand === null ? null : onHand - net
      const last = ledger.last.get(selected.id) ?? null
      return (
        <>
          <Kpi
            icon={<ScaleIcon />}
            label={tx("On hand (Item Master)", "Saldo Master Item")}
            value={onHand === null ? "…" : `${formatStockQty(onHand)} ${selected.unit}`}
            hint={tx("Quantity the POS sells from", "Qty yang dipakai kasir saat menjual")}
          />
          <Kpi
            icon={<HistoryIcon />}
            label={tx("Stock card net", "Neto kartu stok")}
            value={`${formatStockQty(net)} ${selected.unit}`}
            hint={tx("Sum of every recorded movement", "Jumlah semua mutasi yang tercatat")}
          />
          <Kpi
            icon={<ScaleIcon />}
            label={tx("Difference", "Selisih")}
            tone={diff === null ? undefined : diff === 0 ? "ok" : "warn"}
            value={diff === null ? "…" : diff === 0 ? tx("Matches", "Cocok") : `${formatSignedStockQty(diff)} ${selected.unit}`}
            hint={
              diff === null || diff === 0
                ? tx("Item Master agrees with the stock card", "Master Item sama dengan kartu stok")
                : tx(
                    "Stock without a recorded movement (e.g. entered before the ledger). Reconcile in System Check.",
                    "Ada stok tanpa catatan mutasi (mis. diisi sebelum ada kartu stok). Rekonsiliasi di Cek Sistem.",
                  )
            }
          />
          <Kpi
            icon={<HistoryIcon />}
            label={tx("Last movement", "Mutasi terakhir")}
            value={last ? formatTanggal(last.date) : "—"}
            hint={last ? movementTypeLabel(last.type) : tx("No movements recorded yet", "Belum ada mutasi tercatat")}
          />
        </>
      )
    })()
  ) : (
    <>
      <Kpi
        icon={<HistoryIcon />}
        label={tx("Movements", "Baris mutasi")}
        value={formatStockQty(periodMovementCount.lines)}
        hint={tx(
          `${formatStockQty(periodMovementCount.items)} items moved · ${periodLabel}`,
          `${formatStockQty(periodMovementCount.items)} barang bermutasi · ${periodLabel}`,
        )}
      />
      <Kpi
        icon={<LayersIcon />}
        label={tx("Batches with stock left", "Batch masih bersisa")}
        value={formatStockQty(openBatchCount)}
        hint={tx(`of ${formatStockQty(batchRows.length)} receipt batches · ${periodLabel}`, `dari ${formatStockQty(batchRows.length)} batch penerimaan · ${periodLabel}`)}
      />
      <Kpi
        icon={<ScaleIcon />}
        label={tx("Items where card ≠ on hand", "Barang selisih kartu vs saldo")}
        tone={mismatchCount ? "warn" : mismatchCount === 0 ? "ok" : undefined}
        value={
          mismatchCount === null ? (
            <span className="text-base font-medium text-muted-foreground" data-testid="mismatch-unavailable">
              {tx("Needs the master PC", "Dibutuhkan koneksi ke PC master")}
            </span>
          ) : itemsReady ? (
            formatStockQty(mismatchCount)
          ) : (
            "…"
          )
        }
        hint={
          mismatchCount === null
            ? tx(
                "Counted from the full catalog and stock card, which only the master PC holds. Open this page on the master PC to see the number.",
                "Dihitung dari seluruh katalog dan kartu stok yang hanya ada di PC master. Buka halaman ini di PC master untuk melihat angkanya.",
              )
            : tx("Item Master qty ≠ sum of movements; see the Balance tab", "Qty Master Item ≠ jumlah mutasi; lihat tab Saldo")
        }
      />
      <Kpi
        icon={<HistoryIcon />}
        label={tx("Last movement", "Mutasi terakhir")}
        value={lastOverall ? formatTanggal(lastOverall.date) : "—"}
        hint={
          lastOverall
            ? `${movementTypeLabel(lastOverall.type)} · ${lastOverall.name}`
            : tx("No movements recorded yet", "Belum ada mutasi tercatat")
        }
      />
    </>
  )

  const tabCount = (n: number | null) =>
    n === null ? null : (
      <Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px] tabular-nums">
        {formatStockQty(n)}
      </Badge>
    )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex min-w-0 flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                {tx("Stock Card, Batch & Balance", "Kartu Stok, Batch & Saldo")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "Single-outlet stock views: ledger card, receipt batches, and on-hand balance. Transfers between locations are hidden.",
                  "Tampilan stok untuk 1 outlet: kartu stok, batch penerimaan, dan saldo. Transfer antar lokasi disembunyikan.",
                )}
              </p>
            </div>
            <Link
              to="/inventory/valuation"
              className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary underline-offset-2 hover:underline"
            >
              {tx("Valuation report", "Laporan valuasi")}
              <ArrowRightIcon className="size-3.5" />
            </Link>
          </div>

          {/* Filter bar: one row on wide screens, stacked on phones. */}
          <div className="grid gap-3 rounded-lg border bg-card p-3 @3xl/main:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] @3xl/main:items-end">
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="stock-views-item">{tx("Item", "Barang")}</Label>
              <StockItemCombobox
                id="stock-views-item"
                value={selected}
                onChange={(next) => {
                  setSelected(next)
                  resetPages()
                }}
              />
            </div>
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="stock-views-period">{tx("Period", "Periode")}</Label>
              <PeriodDateRangePicker
                id="stock-views-period"
                value={period ?? monthToDateRange()}
                onChange={(next) => {
                  setPeriod(next)
                  resetPages()
                }}
                allowAllTime
                isAllTime={period === null}
                onClear={() => {
                  setPeriod(null)
                  resetPages()
                }}
                disabled={activeTab === "balance"}
                align="start"
                className="w-full"
              />
            </div>
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="stock-views-search">{tx("Search", "Cari")}</Label>
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="stock-views-search"
                  className="h-9 pl-8"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    resetPages()
                  }}
                  placeholder={
                    activeTab === "card"
                      ? tx("Ref, type, note…", "Ref, jenis, catatan…")
                      : tx("SKU, name, ref…", "SKU, nama, ref…")
                  }
                />
              </div>
            </div>
            {activeTab === "balance" ? (
              <p className="text-xs text-muted-foreground @3xl/main:col-span-3">
                {tx("Balance is always the current quantity; the period applies to Stock Card and Batch.", "Saldo selalu posisi saat ini; periode berlaku untuk Kartu Stok dan Batch.")}
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-3 @5xl/main:grid-cols-4">{kpis}</div>

          <Tabs value={activeTab} onValueChange={setTab} className="min-w-0 gap-4">
            <TabsList variant="line" className="w-full justify-start overflow-x-auto">
              <TabsTrigger value="card" data-testid="stock-tab-card">
                {tx("Stock Card", "Kartu Stok")}
                {tabCount(card ? card.rows.length : null)}
              </TabsTrigger>
              <TabsTrigger value="batch" data-testid="stock-tab-batch">
                {tx("Stock Batch", "Batch Stok")}
                {tabCount(batchRows.length)}
              </TabsTrigger>
              <TabsTrigger value="balance" data-testid="stock-tab-balance">
                {tx("Stock Balance", "Saldo Stok")}
                {tabCount(remoteBalance && remotePage === null ? null : balanceTotal)}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="card" className="flex min-w-0 flex-col gap-3 outline-none">
              <p className="text-sm text-muted-foreground">
                {tx(
                  "Chronological movements of one item with a running balance (POS sales, receipts, adjustments).",
                  "Mutasi satu barang berurutan waktu dengan saldo berjalan (penjualan POS, penerimaan, penyesuaian).",
                )}
              </p>
              {card && selected ? (
                <div className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/30 p-3 text-sm @2xl/main:grid-cols-4">
                  <div>
                    <p className="text-xs text-muted-foreground">{tx("Opening balance", "Saldo awal periode")}</p>
                    <QtyText value={card.opening} unit={selected.unit} />
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">{tx("In", "Masuk")}</p>
                    <QtyText value={card.qtyIn} unit={selected.unit} signed tone />
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">{tx("Out", "Keluar")}</p>
                    <QtyText value={-card.qtyOut} unit={selected.unit} signed tone />
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">{tx("Closing balance", "Saldo akhir periode")}</p>
                    <span className="font-semibold"><QtyText value={card.closing} unit={selected.unit} /></span>
                  </div>
                </div>
              ) : null}
              <StockLedgerTable
                testId="stock-card-table"
                rows={cardPageRows}
                columns={cardColumns}
                getRowId={(r) => r.id}
                rowCount={card?.rows.length ?? 0}
                pagination={cardPagination}
                onPaginationChange={setCardPagination}
                empty={
                  !selected ? (
                    <EmptyState
                      icon={<PackageSearchIcon />}
                      title={tx("Pick an item to see its stock card", "Pilih barang untuk melihat kartu stok")}
                      hint={tx("Use the Item field above. The card lists every movement with a running balance.", "Pakai kolom Barang di atas. Kartu menampilkan setiap mutasi dengan saldo berjalan.")}
                    />
                  ) : (
                    <EmptyState
                      icon={<HistoryIcon />}
                      title={tx("No movements yet", "Belum ada mutasi")}
                      hint={
                        card && card.totalInPeriod > 0
                          ? tx("No movement matches the search.", "Tidak ada mutasi yang cocok dengan pencarian.")
                          : period
                            ? tx("Nothing recorded for this item in the selected period.", "Tidak ada mutasi barang ini pada periode terpilih.")
                            : tx("Sales, receipts and adjustments of this item will appear here.", "Penjualan, penerimaan, dan penyesuaian barang ini akan muncul di sini.")
                      }
                    />
                  )
                }
              />
            </TabsContent>

            <TabsContent value="batch" className="flex min-w-0 flex-col gap-3 outline-none">
              <p className="text-sm text-muted-foreground">
                {tx(
                  "Receipts (GRN / opening / returns) as batches; what is left is estimated oldest-first (FIFO) against later outflows.",
                  "Penerimaan (GRN / saldo awal / retur) sebagai batch; sisa diestimasi dari yang terlama (FIFO) terhadap pengeluaran berikutnya.",
                )}
              </p>
              <StockLedgerTable
                testId="stock-batch-table"
                rows={batchPageRows}
                columns={batchColumns}
                getRowId={(r) => r.id}
                rowCount={batchRows.length}
                pagination={batchPagination}
                onPaginationChange={setBatchPagination}
                empty={
                  <EmptyState
                    icon={<LayersIcon />}
                    title={tx("No receipt batches", "Belum ada batch penerimaan")}
                    hint={
                      selected
                        ? tx("This item has no receipts in the selected period.", "Barang ini belum punya penerimaan pada periode terpilih.")
                        : tx("Batches appear after goods receipts, opening balances or returns.", "Batch muncul setelah penerimaan barang, saldo awal, atau retur.")
                    }
                  />
                }
              />
            </TabsContent>

            <TabsContent value="balance" className="flex min-w-0 flex-col gap-3 outline-none">
              <p className="text-sm text-muted-foreground">
                {tx(
                  "Current on-hand quantity from Item Master next to the stock card net. A difference means stock without a recorded movement.",
                  "Qty saat ini dari Master Item dibandingkan neto kartu stok. Selisih berarti ada stok tanpa catatan mutasi.",
                )}
              </p>
              {remoteBalance && remoteFailed ? (
                <p className="text-sm text-destructive" role="alert">
                  {tx("Master is unreachable; showing the last loaded page.", "Master tidak terjangkau; menampilkan halaman terakhir yang dimuat.")}
                </p>
              ) : null}
              <StockLedgerTable
                testId="stock-balance-table"
                rows={balancePageRows}
                columns={balanceColumns}
                getRowId={(r) => r.id}
                rowCount={balanceTotal}
                pagination={balancePagination}
                onPaginationChange={setBalancePagination}
                empty={
                  (remoteBalance ? remotePage === null && !remoteFailed : !itemsReady) ? (
                    <p className="text-sm text-muted-foreground">{tx("Loading balances…", "Memuat saldo…")}</p>
                  ) : (
                    <EmptyState
                      icon={<PackageSearchIcon />}
                      title={tx("No matching items", "Tidak ada barang yang cocok")}
                      hint={tx("Clear the search or the item filter.", "Hapus pencarian atau filter barang.")}
                    />
                  )
                }
              />
            </TabsContent>
          </Tabs>
        </div>
      </ShellMainContent>
    </div>
  )
}
