"use client"

/**
 * Kartu stok / batch / saldo — untuk toko 1 outlet (tanpa transfer antar lokasi).
 * Sumber: inventory qty + buku mutasi (movement ledger).
 */

import { useEffect, useMemo, useState } from "react"
import { useSearchParams } from "react-router-dom"
import {
  HistoryIcon,
  LayersIcon,
  ScaleIcon,
} from "lucide-react"
import {
  createResourceColumnHelper,
  ResourceColumnHeader,
  ResourceDataTable,
} from "@/components/resource-data-table"
import { InventoryProductPicker } from "@/components/inventory-product-picker"
import { pageSlice } from "@/lib/table-page"
import { fetchCatalogPageRemote, usesRemoteCatalog } from "@/lib/inventory-remote"
import { Link } from "react-router-dom"
import { useDeferredInventorySnapshot } from "@/lib/store-snapshots"
import { ShellMainContent } from "@/components/shell-main-content"
import { Badge } from "@starter/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { useTx } from "@/lib/i18n"
import { formatTanggal } from "@/lib/format-date"
import { type InventoryItem } from "@/lib/inventory-store"
import {
  loadMovementStore,
  MOVEMENT_STORAGE_KEY,
  movementTypeLabel,
  sortMovementsNewestFirst,
  type StockMovement,
} from "@/lib/movement-store"
import { movementQtySign } from "@/lib/stock-adjustment"
import { cn } from "@/lib/utils"

type StockTab = "card" | "batch" | "balance"

type CardRow = StockMovement & { runningBalance: number }

type BatchRow = {
  id: string
  batchRef: string
  date: string
  itemId: string
  sku: string
  name: string
  unit: string
  qtyIn: number
  qtyOut: number
  remaining: number
}

type BalanceRow = InventoryItem & {
  ledgerNet: number
  lastMovementAt: string
}

const cardHelper = createResourceColumnHelper<CardRow>()
const batchHelper = createResourceColumnHelper<BatchRow>()
const balanceHelper = createResourceColumnHelper<BalanceRow>()

function signedQty(type: string, quantity: number): number {
  const sign = movementQtySign(type, quantity)
  const abs = Math.abs(quantity)
  return sign === "−" ? -abs : abs
}

function parseTab(raw: string | null): StockTab {
  if (raw === "batch" || raw === "balance" || raw === "card") return raw
  return "card"
}

export function StockViewsPage() {
  const tx = useTx()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = parseTab(searchParams.get("tab"))
  const { items } = useDeferredInventorySnapshot()
  const [movements, setMovements] = useState<StockMovement[]>(() =>
    sortMovementsNewestFirst(loadMovementStore().movements),
  )
  const [itemFilter, setItemFilter] = useState<string>("__all__")
  const [balancePagination, setBalancePagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [cardPagination, setCardPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [batchPagination, setBatchPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [query, setQuery] = useState("")
  // Klien browser (server-only) tidak menyimpan katalog penuh: saldo dibaca per halaman dari master.
  const remoteBalance = usesRemoteCatalog()
  const [remotePage, setRemotePage] = useState<{ items: InventoryItem[]; total: number } | null>(null)
  const [remoteFailed, setRemoteFailed] = useState(false)
  const filterSku = itemFilter === "__all__" ? "" : (items.find((i) => i.id === itemFilter)?.sku ?? "")

  useEffect(() => {
    if (!remoteBalance || activeTab !== "balance") return
    let cancelled = false
    const timer = setTimeout(() => {
      void fetchCatalogPageRemote({
        q: filterSku || query,
        categories: [],
        statuses: [],
        stocks: [],
        offset: balancePagination.pageIndex * balancePagination.pageSize,
        limit: balancePagination.pageSize,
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
  }, [remoteBalance, activeTab, query, filterSku, balancePagination.pageIndex, balancePagination.pageSize])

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

  const cardRows = useMemo(() => {
    const scoped = movements.filter((m) =>
      itemFilter === "__all__" ? true : m.itemId === itemFilter,
    )
    // Chronological for running balance, then reverse for display (newest first).
    const chrono = [...scoped].sort((a, b) => {
      const byDate = a.date.localeCompare(b.date)
      if (byDate !== 0) return byDate
      return a.id.localeCompare(b.id)
    })
    const balances = new Map<string, number>()
    const withBalance: CardRow[] = chrono.map((m) => {
      const next = (balances.get(m.itemId) ?? 0) + signedQty(m.type, m.quantity)
      balances.set(m.itemId, next)
      return { ...m, runningBalance: next }
    })
    return withBalance.reverse().filter((row) => {
      if (!query.trim()) return true
      const q = query.trim().toLowerCase()
      return (
        row.sku.toLowerCase().includes(q) ||
        row.name.toLowerCase().includes(q) ||
        row.refNumber.toLowerCase().includes(q) ||
        movementTypeLabel(row.type).toLowerCase().includes(q)
      )
    })
  }, [movements, itemFilter, query])

  const batchRows = useMemo(() => {
    const inflows = movements.filter(
      (m) =>
        m.type === "purchase_in" ||
        m.type === "production_in" ||
        m.type === "opening_balance" ||
        m.type === "sales_return_in" ||
        (m.type === "adjustment" && m.quantity > 0),
    )
    const outflows = movements.filter((m) => signedQty(m.type, m.quantity) < 0)

    // FIFO consume outflows against earliest batches per item.
    const remainingByBatch = new Map<string, number>()
    const batches: BatchRow[] = []

    const chronoIn = [...inflows].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    for (const m of chronoIn) {
      const id = `${m.itemId}::${m.refNumber || m.id}`
      const qtyIn = Math.abs(signedQty(m.type, m.quantity))
      remainingByBatch.set(id, (remainingByBatch.get(id) ?? 0) + qtyIn)
      batches.push({
        id,
        batchRef: m.refNumber || m.id,
        date: m.date,
        itemId: m.itemId,
        sku: m.sku,
        name: m.name,
        unit: m.unit,
        qtyIn,
        qtyOut: 0,
        remaining: qtyIn,
      })
    }

    const chronoOut = [...outflows].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    for (const out of chronoOut) {
      let need = Math.abs(signedQty(out.type, out.quantity))
      for (const batch of batches) {
        if (batch.itemId !== out.itemId || need <= 0) continue
        const left = remainingByBatch.get(batch.id) ?? 0
        if (left <= 0) continue
        const take = Math.min(left, need)
        remainingByBatch.set(batch.id, left - take)
        need -= take
      }
    }

    for (const batch of batches) {
      const remaining = remainingByBatch.get(batch.id) ?? 0
      batch.remaining = remaining
      batch.qtyOut = Math.max(0, batch.qtyIn - remaining)
    }

    return batches
      .filter((batch) => {
        if (itemFilter !== "__all__" && batch.itemId !== itemFilter) return false
        if (!query.trim()) return true
        const q = query.trim().toLowerCase()
        return (
          batch.sku.toLowerCase().includes(q) ||
          batch.name.toLowerCase().includes(q) ||
          batch.batchRef.toLowerCase().includes(q)
        )
      })
      .sort((a, b) => b.date.localeCompare(a.date) || a.sku.localeCompare(b.sku))
  }, [movements, itemFilter, query])

  const balanceRows = useMemo(() => {
    const ledgerNet = new Map<string, number>()
    const lastAt = new Map<string, string>()
    for (const m of movements) {
      ledgerNet.set(m.itemId, (ledgerNet.get(m.itemId) ?? 0) + signedQty(m.type, m.quantity))
      const prev = lastAt.get(m.itemId)
      if (!prev || m.date > prev) lastAt.set(m.itemId, m.date)
    }
    const source = remoteBalance ? (remotePage?.items ?? []) : items
    return source
      .map((item) => ({
        ...item,
        ledgerNet: ledgerNet.get(item.id) ?? 0,
        lastMovementAt: lastAt.get(item.id) ?? "—",
      }))
      .filter((row) => {
        if (remoteBalance) return true // sudah disaring master
        if (itemFilter !== "__all__" && row.id !== itemFilter) return false
        if (!query.trim()) return true
        const q = query.trim().toLowerCase()
        return (
          row.sku.toLowerCase().includes(q) ||
          row.name.toLowerCase().includes(q) ||
          row.category.toLowerCase().includes(q)
        )
      })
      .sort((a, b) => (remoteBalance ? 0 : a.name.localeCompare(b.name)))
  }, [items, movements, itemFilter, query, remoteBalance, remotePage])

  const balancePageRows = useMemo(
    () => (remoteBalance ? balanceRows : pageSlice(balanceRows, balancePagination)),
    [remoteBalance, balanceRows, balancePagination],
  )
  const balanceTotal = remoteBalance ? (remotePage?.total ?? 0) : balanceRows.length
  const cardPageRows = useMemo(
    () => pageSlice(cardRows, cardPagination),
    [cardRows, cardPagination],
  )
  const batchPageRows = useMemo(
    () => pageSlice(batchRows, batchPagination),
    [batchRows, batchPagination],
  )

  const summary = useMemo(() => {
    const openBatches = batchRows.filter((b) => b.remaining > 0).length
    return { openBatches, cardCount: cardRows.length }
  }, [batchRows, cardRows.length])

  const cardColumns = useMemo(
    () => cardHelper.columns([
      cardHelper.accessor("date", {
        header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Date", "Tanggal")} />,
        cell: ({ row }) => (
          <span className="tabular-nums text-muted-foreground">{formatTanggal(row.original.date)}</span>
        ),
      }),
      cardHelper.accessor("sku", {
        header: ({ column }) => <ResourceColumnHeader column={column} title="SKU" />,
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.name}</p>
            <p className="text-muted-foreground font-mono text-[10px]">{row.original.sku}</p>
          </div>
        ),
      }),
      cardHelper.accessor("type", {
        header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Type", "Jenis")} />,
        cell: ({ row }) => (
          <Badge variant="outline" className="font-normal">
            {movementTypeLabel(row.original.type)}
          </Badge>
        ),
      }),
      cardHelper.accessor("quantity", {
        header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Qty", "Qty")} />,
        cell: ({ row }) => {
          const delta = signedQty(row.original.type, row.original.quantity)
          return (
            <span
              className={cn(
                "tabular-nums font-medium",
                delta > 0 && "text-emerald-700 dark:text-emerald-400",
                delta < 0 && "text-destructive",
              )}
            >
              {delta > 0 ? "+" : ""}
              {delta} {row.original.unit}
            </span>
          )
        },
      }),
      cardHelper.accessor("runningBalance", {
        header: ({ column }) => (
          <ResourceColumnHeader column={column} title={tx("Running balance", "Saldo jalan")} />
        ),
        cell: ({ row }) => (
          <span className="tabular-nums font-medium">
            {row.original.runningBalance} {row.original.unit}
          </span>
        ),
      }),
      cardHelper.accessor("refNumber", {
        header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Ref", "Ref")} />,
        cell: ({ row }) => <span className="tabular-nums">{row.original.refNumber || "—"}</span>,
      }),
    ]),
    [tx],
  )

  const batchColumns = useMemo(
    () => batchHelper.columns([
      batchHelper.accessor("date", {
        header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Date", "Tanggal")} />,
        cell: ({ row }) => (
          <span className="tabular-nums text-muted-foreground">{formatTanggal(row.original.date)}</span>
        ),
      }),
      batchHelper.accessor("batchRef", {
        header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Batch / Ref", "Batch / Ref")} />,
        cell: ({ row }) => <span className="font-medium tabular-nums">{row.original.batchRef}</span>,
      }),
      batchHelper.accessor("sku", {
        header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Item", "Barang")} />,
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.name}</p>
            <p className="text-muted-foreground font-mono text-[10px]">{row.original.sku}</p>
          </div>
        ),
      }),
      batchHelper.accessor("qtyIn", {
        header: ({ column }) => <ResourceColumnHeader column={column} title={tx("In", "Masuk")} />,
        cell: ({ row }) => (
          <span className="tabular-nums text-emerald-700 dark:text-emerald-400">
            {row.original.qtyIn} {row.original.unit}
          </span>
        ),
      }),
      batchHelper.accessor("qtyOut", {
        header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Out", "Keluar")} />,
        cell: ({ row }) => (
          <span className="tabular-nums text-amber-700 dark:text-amber-400">
            {row.original.qtyOut} {row.original.unit}
          </span>
        ),
      }),
      batchHelper.accessor("remaining", {
        header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Remaining", "Sisa")} />,
        cell: ({ row }) => (
          <span
            className={cn(
              "tabular-nums font-medium",
              row.original.remaining <= 0 && "text-muted-foreground",
            )}
          >
            {row.original.remaining} {row.original.unit}
          </span>
        ),
      }),
    ]),
    [tx],
  )

  const balanceColumns = useMemo(
    () => balanceHelper.columns([
      balanceHelper.accessor("sku", {
        header: ({ column }) => <ResourceColumnHeader column={column} title="SKU" />,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.sku}</span>,
      }),
      balanceHelper.accessor("name", {
        header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Item", "Barang")} />,
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
      }),
      balanceHelper.accessor("quantity", {
        header: ({ column }) => (
          <ResourceColumnHeader column={column} title={tx("On hand", "Saldo")} />
        ),
        cell: ({ row }) => (
          <span className="tabular-nums font-semibold">
            {row.original.quantity} {row.original.unit}
          </span>
        ),
      }),
      balanceHelper.accessor("ledgerNet", {
        header: ({ column }) => (
          <ResourceColumnHeader column={column} title={tx("Ledger net", "Neto kartu")} />
        ),
        cell: ({ row }) => {
          const mismatch = row.original.quantity !== row.original.ledgerNet
          return (
            <span
              className={cn(
                "tabular-nums",
                mismatch && "text-amber-700 dark:text-amber-400",
              )}
              title={
                mismatch
                  ? tx(
                      "Differs from Item Master qty — run System Check reconcile if needed",
                      "Berbeda dari qty Master Item — jalankan Cek Sistem bila perlu",
                    )
                  : undefined
              }
            >
              {row.original.ledgerNet} {row.original.unit}
              {mismatch ? " !" : ""}
            </span>
          )
        },
      }),
      balanceHelper.accessor("lowStockThreshold", {
        header: ({ column }) => (
          <ResourceColumnHeader column={column} title={tx("Reorder at", "Ambang")} />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular-nums">
            {row.original.lowStockThreshold}
          </span>
        ),
      }),
      balanceHelper.accessor("lastMovementAt", {
        header: ({ column }) => (
          <ResourceColumnHeader column={column} title={tx("Last move", "Mutasi terakhir")} />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular-nums">
            {row.original.lastMovementAt === "—"
              ? "—"
              : formatTanggal(row.original.lastMovementAt)}
          </span>
        ),
      }),
    ]),
    [tx],
  )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">
              {tx("Stock Card, Batch & Balance", "Kartu Stok, Batch & Saldo")}
            </h2>
            <p className="text-muted-foreground text-sm">
              {tx(
                "Single-outlet stock views: ledger card, receipt batches, and on-hand balance. Transfers between locations are hidden.",
                "Tampilan stok untuk 1 outlet: kartu stok, batch penerimaan, dan saldo. Transfer antar lokasi disembunyikan.",
              )}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <ScaleIcon className="size-3.5" />
                  {tx("Stock valuation & summary", "Ringkasan & valuasi stok")}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Link to="/inventory/valuation" className="text-sm font-medium underline-offset-2 hover:underline">
                  {tx("Open valuation report →", "Buka laporan valuasi →")}
                </Link>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <HistoryIcon className="size-3.5" />
                  {tx("Card lines", "Baris kartu")}
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">{summary.cardCount}</CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <LayersIcon className="size-3.5" />
                  {tx("Open batches", "Batch terbuka")}
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">{summary.openBatches}</CardTitle>
              </CardHeader>
            </Card>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="grid min-w-0 flex-1 gap-1.5">
              <Label htmlFor="stock-views-search">{tx("Search", "Cari")}</Label>
              <Input
                id="stock-views-search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setBalancePagination((p) => ({ ...p, pageIndex: 0 }))
                }}
                placeholder={tx("SKU, name, ref…", "SKU, nama, ref…")}
              />
            </div>
            <div className="grid w-full gap-1.5 sm:w-80">
              <Label>{tx("Item filter", "Filter barang")}</Label>
              <InventoryProductPicker
                value={itemFilter === "__all__" ? "" : itemFilter}
                onValueChange={(id) => {
                  setItemFilter(id || "__all__")
                  setBalancePagination((p) => ({ ...p, pageIndex: 0 }))
                }}
                placeholder={tx("Search item (empty = all)", "Cari barang (kosong = semua)")}
              />
              {itemFilter !== "__all__" ? (
                <button
                  type="button"
                  className="text-muted-foreground text-left text-xs underline-offset-2 hover:underline"
                  onClick={() => setItemFilter("__all__")}
                >
                  {tx("Clear filter (all items)", "Hapus filter (semua barang)")}
                </button>
              ) : null}
            </div>
          </div>

          <Tabs value={activeTab} onValueChange={setTab} className="min-w-0 gap-4">
            <TabsList variant="line" className="w-full justify-start">
              <TabsTrigger value="card" data-testid="stock-tab-card">
                {tx("Stock Card", "Kartu Stok")}
                <Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">
                  {cardRows.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="batch" data-testid="stock-tab-batch">
                {tx("Stock Batch", "Batch Stok")}
                <Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">
                  {batchRows.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="balance" data-testid="stock-tab-balance">
                {tx("Stock Balance", "Saldo Stok")}
                <Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">
                  {balanceRows.length}
                </Badge>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="card" className="min-w-0 outline-none">
              <div className="mb-3 space-y-1">
                <h3 className="text-base font-semibold tracking-tight">
                  {tx("Stock card", "Kartu stok")}
                </h3>
                <p className="text-muted-foreground text-sm">
                  {tx(
                    "Chronological ledger per item with running balance (POS sales, GRN, adjustments).",
                    "Buku mutasi per barang dengan saldo jalan (penjualan POS, penerimaan, penyesuaian).",
                  )}
                </p>
              </div>
              <ResourceDataTable
                data={cardPageRows}
                columns={cardColumns}
                showToolbarAddButton={false}
                batchEntityName="mutasi"
                initialPageSize={25}
                pageSizes={[10, 25, 50, 100]}
                manualPagination
                rowCount={cardRows.length}
                pagination={cardPagination}
                onPaginationChange={setCardPagination}
              />
            </TabsContent>

            <TabsContent value="batch" className="min-w-0 outline-none">
              <div className="mb-3 space-y-1">
                <h3 className="text-base font-semibold tracking-tight">
                  {tx("Stock batches", "Batch stok")}
                </h3>
                <p className="text-muted-foreground text-sm">
                  {tx(
                    "Inflows (GRN / opening / returns) as batches; remaining estimated FIFO against later outflows.",
                    "Penerimaan (GRN / saldo awal / retur) sebagai batch; sisa diestimasi FIFO terhadap pengeluaran berikutnya.",
                  )}
                </p>
              </div>
              <ResourceDataTable
                data={batchPageRows}
                columns={batchColumns}
                showToolbarAddButton={false}
                batchEntityName="batch"
                initialPageSize={25}
                pageSizes={[10, 25, 50, 100]}
                manualPagination
                rowCount={batchRows.length}
                pagination={batchPagination}
                onPaginationChange={setBatchPagination}
              />
            </TabsContent>

            <TabsContent value="balance" className="min-w-0 outline-none">
              <div className="mb-3 space-y-1">
                <h3 className="text-base font-semibold tracking-tight">
                  {tx("Stock balance", "Saldo stok")}
                </h3>
                <p className="text-muted-foreground text-sm">
                  {tx(
                    "Current on-hand quantity from Item Master, compared to ledger net.",
                    "Qty di tangan dari Master Item, dibandingkan dengan neto kartu stok.",
                  )}
                </p>
              </div>
              {remoteBalance && remoteFailed ? (
                <p className="text-destructive mb-2 text-sm" role="alert">
                  {tx("Master is unreachable; showing the last loaded page.", "Master tidak terjangkau; menampilkan halaman terakhir yang dimuat.")}
                </p>
              ) : null}
              <ResourceDataTable
                data={balancePageRows}
                columns={balanceColumns}
                showToolbarAddButton={false}
                batchEntityName="saldo"
                manualPagination
                rowCount={balanceTotal}
                pagination={balancePagination}
                onPaginationChange={setBalancePagination}
                initialPageSize={25}
                pageSizes={[10, 25, 50, 100]}
              />
            </TabsContent>
          </Tabs>
        </div>
      </ShellMainContent>
    </div>
  )
}
