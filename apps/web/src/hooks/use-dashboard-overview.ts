/**
 * Data Ringkasan Dasbor tanpa memblok first paint:
 * - omzet/chart dari Nest report-digest (fallback lokal di idle)
 * - counter stok dari meta stockStats (scan berchunk bila belum ada)
 * - nota terbaru dari API page kecil / window lokal
 * - kas/bank, top item, tren vs periode sebelumnya (#71)
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useMasterChangedTick } from "@/hooks/use-master-changed"
import {
  buildAnalyticsSummary,
  buildDailySeries,
  dailySeriesFromReportDigest,
  summaryFromReportDigest,
  type AnalyticsSummary,
} from "@/lib/analytics-metrics"
import {
  CASH_BANK_STORAGE_KEY,
  CASH_BANK_UPDATED_EVENT,
  loadCashBankStore,
  summarizeLiquidity,
  type LiquiditySummary,
} from "@/lib/cash-bank-store"
import {
  INVENTORY_UPDATED_EVENT,
  loadInventoryRowsByIds,
  loadInventoryStockStats,
  refreshInventoryStockStatsAsync,
  type InventoryItem,
  type InventoryStockStats,
} from "@/lib/inventory-store"
import { INVENTORY_STOCK_STATS_UPDATED_EVENT } from "@/lib/inventory-row-storage"
import { isBrowserServerOnly } from "@/lib/runtime-mode"
import {
  percentChange,
  previousPeriodRange,
  toDateKey,
  type PeriodRange,
} from "@/lib/period-range"
import {
  fetchPosSalesPage,
  fetchSalesReportDigest,
} from "@/lib/pos-master-sync"
import {
  loadPosSales,
  loadRecentPosSales,
  POS_SALES_UPDATED_EVENT,
  type PosSaleRecord,
} from "@/lib/pos-sales-store"
import {
  buildSalesByProduct,
  type SalesProductRow,
} from "@/lib/sales-report"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { LAN_RECONNECTED_EVENT, LAN_STATUS_EVENT, getLanStatus } from "@/lib/lan-status"
import { canViewFinanceDashboard } from "@/lib/access-control"
import { classifyMasterError, type MasterErrorKind } from "@/lib/master-read"
import {
  fetchCashBankAccounts,
  fetchSalesBreakdown,
  fetchSalesDigestFromMaster,
  fetchSalesPageFromMaster,
} from "@/lib/master-reports"
import { fetchRemoteStockStats } from "@/lib/inventory-remote"

export type DashboardStockAttention = InventoryStockStats & {
  preview: InventoryItem[]
  ready: boolean
  /** Browser server-only: the master could not be reached (counts unknown, not "no SKU"). */
  error?: boolean
}

export type DashboardSummaryDeltas = {
  revenue: number
  grossProfit: number
  transactions: number
}

/** Klien jarak jauh: kartu yang tidak bisa dibaca dari master (tanpa salinan lokal). null = baik-baik saja. */
export type DashboardOffline = {
  sales: MasterErrorKind | null
  topItems: MasterErrorKind | null
  recentSales: MasterErrorKind | null
  liquidity: MasterErrorKind | null
}

const NO_OFFLINE: DashboardOffline = { sales: null, topItems: null, recentSales: null, liquidity: null }

export type DashboardOverview = {
  /** Kartu yang master-nya tidak terhubung (hanya klien jarak jauh). */
  offline: DashboardOffline
  /** Muat ulang semua kartu dari master. */
  retryAll: () => void
  summary: AnalyticsSummary
  series: Array<{ date: string; desktop: number; mobile: number }>
  salesReady: boolean
  stock: DashboardStockAttention
  /** Retry loading the stock counters (after a connection error). */
  retryStock: () => void
  recentSales: PosSaleRecord[]
  deltas: DashboardSummaryDeltas
  liquidity: LiquiditySummary | null
  liquidityReady: boolean
  topItems: SalesProductRow[]
  topItemsReady: boolean
  recentSalesReady: boolean
}

const EMPTY_SUMMARY: AnalyticsSummary = {
  transactions: 0,
  revenue: 0,
  cogs: 0,
  grossProfit: 0,
  avgTicket: 0,
  itemsSold: 0,
  memberTx: 0,
}

const EMPTY_STOCK: DashboardStockAttention = {
  total: 0,
  low: 0,
  out: 0,
  attentionIds: [],
  preview: [],
  ready: false,
}

const EMPTY_DELTAS: DashboardSummaryDeltas = {
  revenue: 0,
  grossProfit: 0,
  transactions: 0,
}

function stockFromMeta(): DashboardStockAttention {
  // Klien jarak jauh selalu bertanya ke master (tanpa meta lokal): master putus → galat, bukan "Belum ada SKU".
  if (isLanSlaveDevice()) return EMPTY_STOCK
  // Browser server-only: local meta counts only a working subset of the catalog — always ask the
  // master (B7), so an unreachable master shows an error instead of a stale "no SKU".
  if (isBrowserServerOnly()) return EMPTY_STOCK
  const stats = loadInventoryStockStats()
  if (!stats) return EMPTY_STOCK
  const preview = loadInventoryRowsByIds<InventoryItem>(stats.attentionIds).slice(0, 6)
  return { ...stats, preview, ready: true }
}

function scheduleIdle(task: () => void): () => void {
  if (typeof window === "undefined") return () => {}
  const ric = (
    window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
  ).requestIdleCallback
  if (typeof ric === "function") {
    const id = ric(task, { timeout: 1200 })
    return () => window.cancelIdleCallback?.(id)
  }
  const id = window.setTimeout(task, 0)
  return () => window.clearTimeout(id)
}

function readLiquidity(): LiquiditySummary {
  return summarizeLiquidity(loadCashBankStore().accounts)
}

export function useDashboardOverview(range: PeriodRange): DashboardOverview {
  const remote = isLanSlaveDevice()
  const [offline, setOffline] = useState<DashboardOffline>(NO_OFFLINE)
  const [retryToken, setRetryToken] = useState(0)
  const retryAll = useCallback(() => setRetryToken((n) => n + 1), [])
  const patchOffline = useCallback((patch: Partial<DashboardOffline>) => setOffline((prev) => ({ ...prev, ...patch })), [])
  const [summary, setSummary] = useState<AnalyticsSummary>(EMPTY_SUMMARY)
  const [series, setSeries] = useState<Array<{ date: string; desktop: number; mobile: number }>>(
    [],
  )
  const [salesReady, setSalesReady] = useState(false)
  const [stock, setStock] = useState<DashboardStockAttention>(() => stockFromMeta())
  const [stockTick, setStockTick] = useState(0)
  const retryStock = useCallback(() => {
    setStock(EMPTY_STOCK)
    setStockTick((n) => n + 1)
  }, [])
  const [recentSales, setRecentSales] = useState<PosSaleRecord[]>([])
  const [deltas, setDeltas] = useState<DashboardSummaryDeltas>(EMPTY_DELTAS)
  const [liquidity, setLiquidity] = useState<LiquiditySummary | null>(null)
  const [liquidityReady, setLiquidityReady] = useState(false)
  const [topItems, setTopItems] = useState<SalesProductRow[]>([])
  const [topItemsReady, setTopItemsReady] = useState(false)
  const [recentSalesReady, setRecentSalesReady] = useState(false)
  const masterChangedTick = useMasterChangedTick()
  const loadedRangeRef = useRef<PeriodRange | null>(null)

  useEffect(() => {
    let cancelled = false
    let cancelIdle: (() => void) | undefined
    // A master-change reload of the same period keeps the numbers on screen (no skeleton flash).
    if (loadedRangeRef.current !== range) {
      setSalesReady(false)
      setTopItemsReady(false)
      loadedRangeRef.current = range
    }

    const prev = previousPeriodRange(range)

    if (remote) {
      // Klien jarak jauh: angka hanya dari master. Gagal → kartu "Master tidak terhubung", tanpa hitung dari nota lokal.
      const fromKey = toDateKey(range.from)
      const toKey = toDateKey(range.to)
      void fetchSalesDigestFromMaster({ from: fromKey, to: toKey })
        .then(async (digest) => {
          if (cancelled) return
          const current = summaryFromReportDigest(digest)
          setSummary(current)
          setSeries(dailySeriesFromReportDigest(range, digest))
          patchOffline({ sales: null })
          setSalesReady(true)
          const prevDigest = await fetchSalesDigestFromMaster({
            from: toDateKey(prev.from),
            to: toDateKey(prev.to),
          }).catch(() => null)
          if (cancelled) return
          if (prevDigest) {
            const previous = summaryFromReportDigest(prevDigest)
            setDeltas({
              revenue: percentChange(current.revenue, previous.revenue),
              grossProfit: percentChange(current.grossProfit, previous.grossProfit),
              transactions: percentChange(current.transactions, previous.transactions),
            })
          } else {
            setDeltas(EMPTY_DELTAS)
          }
        })
        .catch((error: unknown) => {
          if (cancelled) return
          setSummary(EMPTY_SUMMARY)
          setSeries([])
          setDeltas(EMPTY_DELTAS)
          patchOffline({ sales: classifyMasterError(error) })
          setSalesReady(true)
        })
      void fetchSalesBreakdown("product", { from: fromKey, to: toKey, limit: 8 })
        .then((result) => {
          if (cancelled) return
          setTopItems(result.rows.slice(0, 8))
          patchOffline({ topItems: null })
          setTopItemsReady(true)
        })
        .catch((error: unknown) => {
          if (cancelled) return
          setTopItems([])
          patchOffline({ topItems: classifyMasterError(error) })
          setTopItemsReady(true)
        })
      return () => {
        cancelled = true
      }
    }

    void fetchSalesReportDigest({
      from: toDateKey(range.from),
      to: toDateKey(range.to),
    })
      // A rejected fetch must fall back to local data, not leave KPIs loading forever.
      .catch(() => null)
      .then(async (digest) => {
      if (cancelled) return
      if (digest) {
        const current = summaryFromReportDigest(digest)
        setSummary(current)
        setSeries(dailySeriesFromReportDigest(range, digest))
        setSalesReady(true)

        const prevDigest = await fetchSalesReportDigest({
          from: toDateKey(prev.from),
          to: toDateKey(prev.to),
        }).catch(() => null)
        if (cancelled) return
        if (prevDigest) {
          const previous = summaryFromReportDigest(prevDigest)
          setDeltas({
            revenue: percentChange(current.revenue, previous.revenue),
            grossProfit: percentChange(current.grossProfit, previous.grossProfit),
            transactions: percentChange(current.transactions, previous.transactions),
          })
        } else {
          setDeltas(EMPTY_DELTAS)
        }
        // Top items still need local/ledger build (digest has no SKU breakdown).
        cancelIdle = scheduleIdle(() => {
          if (cancelled) return
          const sales = loadPosSales()
          setTopItems(
            buildSalesByProduct({ period: range, source: "pos", sales }).slice(0, 8),
          )
          setTopItemsReady(true)
        })
        return
      }
      // Offline / API kosong: hitung lokal di idle agar first paint tidak freeze.
      cancelIdle = scheduleIdle(() => {
        if (cancelled) return
        const sales = loadPosSales()
        const current = buildAnalyticsSummary(range, sales)
        const previous = buildAnalyticsSummary(prev, sales)
        setSummary(current)
        setSeries(buildDailySeries(range, sales))
        setDeltas({
          revenue: percentChange(current.revenue, previous.revenue),
          grossProfit: percentChange(current.grossProfit, previous.grossProfit),
          transactions: percentChange(current.transactions, previous.transactions),
        })
        setTopItems(
          buildSalesByProduct({ period: range, source: "pos", sales }).slice(0, 8),
        )
        setTopItemsReady(true)
        setSalesReady(true)
      })
    })

    return () => {
      cancelled = true
      cancelIdle?.()
    }
  }, [range, masterChangedTick, remote, retryToken, patchOffline])

  useEffect(() => {
    let cancelled = false
    let cancelIdle: (() => void) | undefined

    if (remote) {
      const settle = (stats: Awaited<ReturnType<typeof fetchRemoteStockStats>>) => {
        if (cancelled) return
        if (!stats) {
          setStock({ ...EMPTY_STOCK, ready: true, error: true })
          return
        }
        setStock({
          ...stats,
          preview: loadInventoryRowsByIds<InventoryItem>(stats.attentionIds).slice(0, 6),
          ready: true,
        })
      }
      void fetchRemoteStockStats().then(settle, () => settle(null))
      return () => {
        cancelled = true
      }
    }

    const applyMeta = () => {
      const next = stockFromMeta()
      if (next.ready) {
        setStock(next)
        return true
      }
      return false
    }

    if (!applyMeta()) {
      cancelIdle = scheduleIdle(() => {
        void refreshInventoryStockStatsAsync().then((stats) => {
          if (cancelled) return
          if (!stats) {
            // Browser server-only: null = master unreachable → connection error, not "no SKU".
            // Otherwise no catalog meta yet (fresh install): settle as empty instead of "…".
            setStock({ ...EMPTY_STOCK, ready: true, error: isBrowserServerOnly() })
            return
          }
          setStock({
            ...stats,
            preview: loadInventoryRowsByIds<InventoryItem>(stats.attentionIds).slice(0, 6),
            ready: true,
          })
        }, () => {
          if (!cancelled) setStock({ ...EMPTY_STOCK, ready: true, error: isBrowserServerOnly() })
        })
      })
    }

    const onStats = () => {
      applyMeta()
    }
    const onInventory = () => {
      if (!applyMeta()) {
        void refreshInventoryStockStatsAsync().then((stats) => {
          if (cancelled || !stats) return
          setStock({
            ...stats,
            preview: loadInventoryRowsByIds<InventoryItem>(stats.attentionIds).slice(0, 6),
            ready: true,
          })
        })
      }
    }

    window.addEventListener(INVENTORY_STOCK_STATS_UPDATED_EVENT, onStats)
    window.addEventListener(INVENTORY_UPDATED_EVENT, onInventory)
    window.addEventListener("storage", onInventory)
    return () => {
      cancelled = true
      cancelIdle?.()
      window.removeEventListener(INVENTORY_STOCK_STATS_UPDATED_EVENT, onStats)
      window.removeEventListener(INVENTORY_UPDATED_EVENT, onInventory)
      window.removeEventListener("storage", onInventory)
    }
  }, [stockTick, remote, masterChangedTick, retryToken])

  useEffect(() => {
    let cancelled = false
    let cancelIdle: (() => void) | undefined

    if (remote) {
      void fetchSalesPageFromMaster({ limit: 6, offset: 0, status: "completed" })
        .then((page) => {
          if (cancelled) return
          setRecentSales(page.rows.slice(0, 6))
          patchOffline({ recentSales: null })
          setRecentSalesReady(true)
        })
        .catch((error: unknown) => {
          if (cancelled) return
          setRecentSales([])
          patchOffline({ recentSales: classifyMasterError(error) })
          setRecentSalesReady(true)
        })
      return () => {
        cancelled = true
      }
    }

    const applyLocal = () => {
      const rows = loadRecentPosSales(6).filter((sale) => sale.status === "completed").slice(0, 6)
      if (!cancelled) {
        setRecentSales(rows)
        setRecentSalesReady(true)
      }
    }

    void fetchPosSalesPage({ limit: 6, offset: 0, status: "completed" })
      .catch(() => null)
      .then((page) => {
      if (cancelled) return
      if (page?.rows?.length) {
        setRecentSales(page.rows.slice(0, 6))
        setRecentSalesReady(true)
        return
      }
      cancelIdle = scheduleIdle(applyLocal)
    })

    const onSales = () => {
      cancelIdle?.()
      cancelIdle = scheduleIdle(applyLocal)
    }
    window.addEventListener(POS_SALES_UPDATED_EVENT, onSales)
    return () => {
      cancelled = true
      cancelIdle?.()
      window.removeEventListener(POS_SALES_UPDATED_EVENT, onSales)
    }
  }, [remote, masterChangedTick, retryToken, patchOffline])

  useEffect(() => {
    let cancelled = false
    let cancelIdle: (() => void) | undefined

    if (remote) {
      // Saldo dibaca langsung dari master dan hanya disimpan di memori (bukan salinan Kas & Bank lokal).
      if (!canViewFinanceDashboard()) {
        setLiquidityReady(true)
        return
      }
      void fetchCashBankAccounts()
        .then((accounts) => {
          if (cancelled) return
          setLiquidity(summarizeLiquidity(accounts))
          patchOffline({ liquidity: null })
          setLiquidityReady(true)
        })
        .catch((error: unknown) => {
          if (cancelled) return
          setLiquidity(null)
          patchOffline({ liquidity: classifyMasterError(error) })
          setLiquidityReady(true)
        })
      return () => {
        cancelled = true
      }
    }
    setLiquidityReady(false)

    const refresh = () => {
      if (cancelled) return
      setLiquidity(readLiquidity())
      setLiquidityReady(true)
    }

    // Browser/slave: pastikan cash_bank ter-hydrate dari Nest sebelum baca saldo.
    cancelIdle = scheduleIdle(() => {
      void (async () => {
        try {
          const { isLanSlaveDevice } = await import("@/lib/lan-role-store")
          if (isLanSlaveDevice()) {
            const { hydrateBusinessCollection } = await import("@/lib/business-collections")
            await hydrateBusinessCollection("cash_bank")
          }
        } catch {
          /* best-effort */
        }
        refresh()
      })()
    })

    const onStorage = (e: StorageEvent) => {
      if (e.key === CASH_BANK_STORAGE_KEY || e.key === null) refresh()
    }
    window.addEventListener("storage", onStorage)
    window.addEventListener(CASH_BANK_UPDATED_EVENT, refresh)
    return () => {
      cancelled = true
      cancelIdle?.()
      window.removeEventListener("storage", onStorage)
      window.removeEventListener(CASH_BANK_UPDATED_EVENT, refresh)
    }
  }, [remote, masterChangedTick, retryToken, patchOffline])

  // Master putus: semua kartu langsung "tidak terhubung" (tanpa angka lama); tersambung lagi: muat ulang.
  useEffect(() => {
    if (!remote) return
    const onStatus = (event: Event) => {
      const status = (event as CustomEvent<{ status?: string }>).detail?.status
      if (status !== "offline") return
      setOffline({ sales: "offline", topItems: "offline", recentSales: "offline", liquidity: "offline" })
      setStock({ ...EMPTY_STOCK, ready: true, error: true })
    }
    const onReconnect = () => setRetryToken((n) => n + 1)
    window.addEventListener(LAN_STATUS_EVENT, onStatus)
    window.addEventListener(LAN_RECONNECTED_EVENT, onReconnect)
    if (getLanStatus() === "offline") onStatus(new CustomEvent(LAN_STATUS_EVENT, { detail: { status: "offline" } }))
    return () => {
      window.removeEventListener(LAN_STATUS_EVENT, onStatus)
      window.removeEventListener(LAN_RECONNECTED_EVENT, onReconnect)
    }
  }, [remote])

  return {
    offline,
    retryAll,
    summary,
    series,
    salesReady,
    stock,
    retryStock,
    recentSales,
    deltas,
    liquidity,
    liquidityReady,
    topItems,
    topItemsReady,
    recentSalesReady,
  }
}
