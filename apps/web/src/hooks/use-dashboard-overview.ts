/**
 * Data Ringkasan Dasbor tanpa memblok first paint:
 * - omzet/chart dari Nest report-digest (fallback lokal di idle)
 * - counter stok dari meta stockStats (scan berchunk bila belum ada)
 * - nota terbaru dari API page kecil / window lokal
 */
import { useEffect, useState } from "react"
import {
  buildAnalyticsSummary,
  buildDailySeries,
  dailySeriesFromReportDigest,
  summaryFromReportDigest,
  type AnalyticsSummary,
} from "@/lib/analytics-metrics"
import {
  INVENTORY_UPDATED_EVENT,
  loadInventoryRowsByIds,
  loadInventoryStockStats,
  refreshInventoryStockStatsAsync,
  type InventoryItem,
  type InventoryStockStats,
} from "@/lib/inventory-store"
import { INVENTORY_STOCK_STATS_UPDATED_EVENT } from "@/lib/inventory-row-storage"
import { toDateKey, type PeriodRange } from "@/lib/period-range"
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

export type DashboardStockAttention = InventoryStockStats & {
  preview: InventoryItem[]
  ready: boolean
}

export type DashboardOverview = {
  summary: AnalyticsSummary
  series: Array<{ date: string; desktop: number; mobile: number }>
  salesReady: boolean
  stock: DashboardStockAttention
  recentSales: PosSaleRecord[]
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

function stockFromMeta(): DashboardStockAttention {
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

export function useDashboardOverview(range: PeriodRange): DashboardOverview {
  const [summary, setSummary] = useState<AnalyticsSummary>(EMPTY_SUMMARY)
  const [series, setSeries] = useState<Array<{ date: string; desktop: number; mobile: number }>>(
    [],
  )
  const [salesReady, setSalesReady] = useState(false)
  const [stock, setStock] = useState<DashboardStockAttention>(() => stockFromMeta())
  const [recentSales, setRecentSales] = useState<PosSaleRecord[]>([])

  useEffect(() => {
    let cancelled = false
    let cancelIdle: (() => void) | undefined
    setSalesReady(false)

    void fetchSalesReportDigest({
      from: toDateKey(range.from),
      to: toDateKey(range.to),
    }).then((digest) => {
      if (cancelled) return
      if (digest) {
        setSummary(summaryFromReportDigest(digest))
        setSeries(dailySeriesFromReportDigest(range, digest))
        setSalesReady(true)
        return
      }
      // Offline / API kosong: hitung lokal di idle agar first paint tidak freeze.
      cancelIdle = scheduleIdle(() => {
        if (cancelled) return
        const sales = loadPosSales()
        setSummary(buildAnalyticsSummary(range, sales))
        setSeries(buildDailySeries(range, sales))
        setSalesReady(true)
      })
    })

    return () => {
      cancelled = true
      cancelIdle?.()
    }
  }, [range])

  useEffect(() => {
    let cancelled = false
    let cancelIdle: (() => void) | undefined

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
          if (cancelled || !stats) return
          setStock({
            ...stats,
            preview: loadInventoryRowsByIds<InventoryItem>(stats.attentionIds).slice(0, 6),
            ready: true,
          })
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
  }, [])

  useEffect(() => {
    let cancelled = false
    let cancelIdle: (() => void) | undefined

    const applyLocal = () => {
      const rows = loadRecentPosSales(6).filter((sale) => sale.status === "completed").slice(0, 6)
      if (!cancelled) setRecentSales(rows)
    }

    void fetchPosSalesPage({ limit: 6, offset: 0, status: "completed" }).then((page) => {
      if (cancelled) return
      if (page?.rows?.length) {
        setRecentSales(page.rows.slice(0, 6))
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
  }, [])

  return {
    summary,
    series,
    salesReady,
    stock,
    recentSales,
  }
}
