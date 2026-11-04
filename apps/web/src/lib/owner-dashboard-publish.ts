/**
 * Agregat dashboard owner untuk cloud publish.
 * Whitelist: tanpa baris kasir mentah, tanpa nama kasir/pelanggan, tanpa COGS.
 */

import type { PublicOwnerDashboard, PublicOwnerDailyPoint } from "@starter/contracts"
import {
  buildAnalyticsSummary,
  netSaleTotal,
} from "@/lib/analytics-metrics"
import { billOutstanding, loadApStore } from "@/lib/ap-store"
import { invoiceOutstanding, loadArStore } from "@/lib/ar-store"
import { loadCashBankStore, summarizeLiquidity } from "@/lib/cash-bank-store"
import { loadCurrencySettings, roundMoney } from "@/lib/currency-settings"
import { loadCustomerStore } from "@/lib/customer-store"
import { loadGrStore } from "@/lib/gr-store"
import { listPublishedItems } from "@/lib/inventory-store"
import {
  eachDayKeys,
  lastNDaysRange,
  monthToDateRange,
  normalizePeriodRange,
  toDateKey,
  yearToDateRange,
  type PeriodRange,
} from "@/lib/period-range"
import { businessDate } from "@/lib/business-day"
import { loadPoStore, summarizePo } from "@/lib/po-store"
import { loadPosSales, type PosSaleRecord } from "@/lib/pos-sales-store"
import { loadPromos, promoStatus } from "@/lib/promo-store"
import {
  loadShiftHistory,
  peekActiveShift,
} from "@/lib/pos-security-store"
import { loadVendorStore } from "@/lib/vendor-store"

/** Max titik deret agar payload tetap kecil (~1 tahun). */
const DAILY_SERIES_MAX_DAYS = 366
const RECENT_SALES_WINDOW_DAYS = 30
const RECENT_SALES_MAX = 12

function startOfLocalDay(d = new Date()): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

function daysAgoIso(days: number): string {
  const d = startOfLocalDay()
  d.setDate(d.getDate() - days)
  return d.toISOString()
}

/** Rentang publish: gabungan YTD ∩ jendela 366 hari (yang lebih lebar). */
export function ownerDashboardSeriesRange(now = new Date()): PeriodRange {
  const ytd = yearToDateRange(now)
  const last366 = lastNDaysRange(DAILY_SERIES_MAX_DAYS, now)
  const from =
    ytd.from.getTime() <= last366.from.getTime() ? ytd.from : last366.from
  return normalizePeriodRange({ from, to: now })
}

function buildOwnerDailySeries(
  range: PeriodRange,
  sales: PosSaleRecord[],
  money: (n: number) => number,
): PublicOwnerDailyPoint[] {
  const normalized = normalizePeriodRange(range)
  type Bucket = {
    revenue: number
    transactions: number
    voidCount: number
    refundCount: number
    itemsSold: number
  }
  const byDay = new Map<string, Bucket>()
  for (const key of eachDayKeys(normalized)) {
    byDay.set(key, {
      revenue: 0,
      transactions: 0,
      voidCount: 0,
      refundCount: 0,
      itemsSold: 0,
    })
  }
  for (const sale of sales) {
    const key = toDateKey(new Date(sale.completedAt))
    const bucket = byDay.get(key)
    if (!bucket) continue
    if (sale.status === "completed") {
      bucket.revenue += netSaleTotal(sale)
      bucket.transactions += 1
      bucket.itemsSold += Math.max(0, Number(sale.itemCount) || 0)
    } else if (sale.status === "voided") {
      bucket.voidCount += 1
    } else if (sale.status === "refunded") {
      bucket.refundCount += 1
    }
  }
  const points = [...byDay.entries()].map(([date, v]) => ({
    date,
    revenue: money(v.revenue),
    transactions: Math.max(0, Math.round(v.transactions)),
    voidCount: Math.max(0, Math.round(v.voidCount)),
    refundCount: Math.max(0, Math.round(v.refundCount)),
    itemsSold: Math.max(0, Math.round(v.itemsSold)),
  }))
  if (points.length <= DAILY_SERIES_MAX_DAYS) return points
  return points.slice(-DAILY_SERIES_MAX_DAYS)
}

export function buildOwnerDashboardProjection(): PublicOwnerDashboard {
  const currency = loadCurrencySettings().code || "IDR"
  const money = (n: number) =>
    roundMoney(Math.max(0, n), { code: currency, locale: "" })
  const mtdRange = monthToDateRange()
  const seriesRange = ownerDashboardSeriesRange()
  const sales = loadPosSales()
  const todayKey = businessDate(new Date())
  let revenueToday = 0
  let transactionsToday = 0
  let voidCountToday = 0
  let refundCountToday = 0
  for (const sale of sales) {
    const day = businessDate(new Date(sale.completedAt))
    if (day !== todayKey) continue
    if (sale.status === "completed") {
      revenueToday += netSaleTotal(sale)
      transactionsToday += 1
    } else if (sale.status === "voided") {
      voidCountToday += 1
    } else if (sale.status === "refunded") {
      refundCountToday += 1
    }
  }
  const mtd = buildAnalyticsSummary(mtdRange, sales)
  const daily = buildOwnerDailySeries(seriesRange, sales, money)

  const published = listPublishedItems()
  let availableCount = 0
  let lowCount = 0
  let outCount = 0
  const attentionCandidates: PublicOwnerDashboard["inventory"]["attention"] = []
  for (const item of published) {
    const qty = Number(item.quantity) || 0
    const lowAt = Number(item.lowStockThreshold) || 0
    const status =
      qty <= 0 ? "out" : qty <= lowAt ? "low" : "available"
    if (status === "available") availableCount += 1
    else if (status === "low") lowCount += 1
    else outCount += 1
    if (status === "low" || status === "out") {
      attentionCandidates.push({
        id: item.id,
        name: item.name,
        category: item.category || undefined,
        stockStatus: status,
        price:
          typeof item.sellPrice === "number" && Number.isFinite(item.sellPrice)
            ? money(item.sellPrice)
            : undefined,
      })
    }
  }
  attentionCandidates.sort((a, b) => {
    if (a.stockStatus !== b.stockStatus) {
      return a.stockStatus === "out" ? -1 : 1
    }
    return a.name.localeCompare(b.name, "id")
  })

  const promos = loadPromos()
  let promoActiveCount = 0
  let promoScheduledCount = 0
  for (const p of promos) {
    const st = promoStatus(p)
    if (st === "active") promoActiveCount += 1
    else if (st === "scheduled") promoScheduledCount += 1
  }

  const recentSince = Date.parse(daysAgoIso(RECENT_SALES_WINDOW_DAYS))
  const recentSales = [...sales]
    .filter((s) => {
      if (s.status !== "completed") return false
      const t = Date.parse(s.completedAt)
      return Number.isFinite(t) && t >= recentSince
    })
    .sort(
      (a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt),
    )
    .slice(0, RECENT_SALES_MAX)
    .map((s) => ({
      number: s.number || s.id.slice(0, 10),
      completedAt: s.completedAt,
      total: money(netSaleTotal(s)),
      itemCount: Math.max(0, Math.round(Number(s.itemCount) || 0)),
    }))

  const since = Date.parse(daysAgoIso(7))
  const shiftHistory = loadShiftHistory().filter((e) => {
    const t = Date.parse(e.closedAt)
    return Number.isFinite(t) && t >= since
  })
  const recentShifts = [...shiftHistory]
    .sort((a, b) => Date.parse(b.closedAt) - Date.parse(a.closedAt))
    .slice(0, 8)
    .map((e) => ({
      closedOn: businessDate(new Date(e.closedAt)),
      transactionCount: Math.max(0, Math.round(Number(e.transactionCount) || 0)),
      cashSalesTotal: money(Number(e.cashSalesTotal) || 0),
      variance:
        e.variance == null || !Number.isFinite(Number(e.variance))
          ? null
          : roundMoney(Number(e.variance), { code: currency, locale: "" }),
    }))

  const poSummary = summarizePo(loadPoStore().orders)
  const gr = loadGrStore().receipts
  const monthKey = businessDate(new Date()).slice(0, 7)
  const grDraftCount = gr.filter((r) => r.status === "draft").length
  const grPostedThisMonthCount = gr.filter(
    (r) => r.status === "posted" && String(r.date || "").startsWith(monthKey),
  ).length

  const liquidity = summarizeLiquidity(
    loadCashBankStore().accounts,
    currency as never,
  )
  const apBills = loadApStore().bills
  let apOpenCount = 0
  let apOutstanding = 0
  for (const bill of apBills) {
    const due = billOutstanding(bill)
    if (due > 0 && bill.status !== "draft") {
      apOpenCount += 1
      apOutstanding += due
    }
  }
  const arInvoices = loadArStore().invoices
  let arOpenCount = 0
  let arOutstanding = 0
  for (const inv of arInvoices) {
    const due = invoiceOutstanding(inv)
    if (due > 0 && inv.status !== "draft") {
      arOpenCount += 1
      arOutstanding += due
    }
  }

  return {
    currency,
    today: {
      revenue: money(revenueToday),
      transactions: transactionsToday,
      voidCount: voidCountToday,
      refundCount: refundCountToday,
    },
    mtd: {
      revenue: money(mtd.revenue),
      transactions: mtd.transactions,
      avgTicket: money(mtd.avgTicket),
      itemsSold: Math.max(0, Math.round(mtd.itemsSold)),
    },
    dailySeries: daily,
    inventory: {
      productCount: published.length,
      availableCount,
      lowCount,
      outCount,
      attention: attentionCandidates.slice(0, 12),
    },
    sales: {
      promoActiveCount,
      promoScheduledCount,
      customerCount: loadCustomerStore().customers.length,
      recentSales,
    },
    shifts: {
      openShift: Boolean(peekActiveShift()),
      closedLast7Days: shiftHistory.length,
      recent: recentShifts,
    },
    procurement: {
      poOpenCount: poSummary.openCount,
      poAwaitingReceiptCount: poSummary.awaitingReceiptCount,
      grDraftCount,
      grPostedThisMonthCount,
      vendorCount: loadVendorStore().vendors.length,
    },
    finance: {
      cashAccounts: liquidity.activeAccounts,
      cashTotal: money(liquidity.cashTotal),
      bankTotal: money(liquidity.bankTotal),
      liquidityTotal: money(liquidity.combinedTotal),
      apOpenCount,
      apOutstanding: money(apOutstanding),
      arOpenCount,
      arOutstanding: money(arOutstanding),
    },
  }
}
