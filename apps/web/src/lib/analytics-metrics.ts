/**
 * Metrik Analitik dari data operasional nyata (POS sales), bukan traffic demo.
 */

import {
  eachDayKeys,
  isWithinPeriod,
  monthToDateRange,
  normalizePeriodRange,
  toDateKey,
  type PeriodRange,
} from "@/lib/period-range"
import { countsAsGrossSale, saleReturnEvents } from "@/lib/pos-returns"
import { loadPosSales, type PosSaleRecord } from "@/lib/pos-sales-store"
import type { SalesReportDigest } from "@/lib/pos-master-sync"

/** @deprecated Gunakan PeriodRange; tetap diekspor agar import lama tidak putus. */
export type AnalyticsRange = PeriodRange

/** Receipts counted gross on their sale day (completed or refunded later; voids excluded). */
function completedSalesInRange(
  range: PeriodRange,
  sales: PosSaleRecord[] = loadPosSales(),
): PosSaleRecord[] {
  const normalized = normalizePeriodRange(range)
  return sales.filter((sale) => {
    if (!countsAsGrossSale(sale)) return false
    return isWithinPeriod(sale.completedAt, normalized)
  })
}

/**
 * Returns / refunds recorded within the range (any receipt day): omzet, HPP and qty drop on the
 * return day, same as the master report-digest (backends/api/src/pos/return-day.ts).
 */
export function returnsInRange(
  range: PeriodRange,
  sales: PosSaleRecord[] = loadPosSales(),
): Array<{ sale: PosSaleRecord; at: string; amount: number; quantity: number; cost: number }> {
  const normalized = normalizePeriodRange(range)
  const out: Array<{ sale: PosSaleRecord; at: string; amount: number; quantity: number; cost: number }> = []
  for (const sale of sales) {
    for (const event of saleReturnEvents(sale)) {
      if (!isWithinPeriod(event.at, normalized)) continue
      out.push({
        sale,
        at: event.at,
        amount: event.amount,
        quantity: event.lines.reduce((s, l) => s + l.quantity, 0),
        cost: event.lines.reduce((s, l) => s + (Number(l.cost) || 0), 0),
      })
    }
  }
  return out
}

export type ChannelRow = {
  id: string
  channel: string
  sessions: number
  conversion: number
  trend: number
}

export type FunnelStep = { stage: string; value: number }

export type AnalyticsSummary = {
  /** Jumlah transaksi POS selesai */
  transactions: number
  /** Omzet (total) */
  revenue: number
  /** HPP / COGS dari unitCost baris (0 bila belum ada HPP di nota). */
  cogs: number
  /** Laba kotor = omzet − HPP */
  grossProfit: number
  /** Rata-rata nilai transaksi */
  avgTicket: number
  /** Qty item terjual */
  itemsSold: number
  /** Pelanggan unik (member) dalam periode — 0 bila tanpa member */
  memberTx: number
}

/** Nota dikurangi retur sebagian — nilai per nota (bukan omzet harian; lihat `returnsInRange`). */
export function netSaleTotal(row: { total?: unknown; returnedAmount?: unknown }): number {
  return Math.max(0, (Number(row.total) || 0) - (Number(row.returnedAmount) || 0))
}

export function saleCogs(sale: PosSaleRecord): number {
  let cogs = 0
  for (const line of sale.lines ?? []) {
    const qty = Number(line.quantity) || 0
    const unitCost = Number(line.unitCost) || 0
    if (qty > 0 && unitCost > 0) cogs += qty * unitCost
  }
  return cogs
}

export function buildAnalyticsSummary(
  range: PeriodRange = monthToDateRange(),
  salesSource?: PosSaleRecord[],
): AnalyticsSummary {
  const sales = completedSalesInRange(range, salesSource)
  let revenue = 0
  let cogs = 0
  let itemsSold = 0
  let memberTx = 0
  for (const row of sales) {
    revenue += Number(row.total) || 0
    cogs += saleCogs(row)
    itemsSold += Number(row.itemCount) || 0
    if (row.memberId) memberTx += 1
  }
  for (const ret of returnsInRange(range, salesSource)) {
    revenue -= ret.amount
    cogs -= ret.cost
    itemsSold -= ret.quantity
  }
  cogs = Math.max(0, cogs)
  itemsSold = Math.max(0, itemsSold)
  return {
    transactions: sales.length,
    revenue,
    cogs,
    grossProfit: revenue - cogs,
    avgTicket: sales.length ? revenue / sales.length : 0,
    itemsSold,
    memberTx,
  }
}

/** Funnel ritel: transaksi → dengan member → item → omzet (skala untuk chart). */
export function buildRetailFunnel(
  range: PeriodRange = monthToDateRange(),
  salesSource?: PosSaleRecord[],
): FunnelStep[] {
  return retailFunnelFromSummary(buildAnalyticsSummary(range, salesSource))
}

/** Funnel dari ringkasan yang sudah jadi (mis. dari digest master). */
export function retailFunnelFromSummary(summary: AnalyticsSummary): FunnelStep[] {
  return [
    { stage: "Transaksi", value: summary.transactions },
    { stage: "Dengan member", value: summary.memberTx },
    { stage: "Item terjual", value: summary.itemsSold },
    {
      stage: "Omzet (rb)",
      value: Math.round(summary.revenue / 1000),
    },
  ]
}

/** Breakdown metode pembayaran sebagai "channel". */
export function buildPaymentChannels(
  range: PeriodRange = monthToDateRange(),
  salesSource?: PosSaleRecord[],
): ChannelRow[] {
  const sales = completedSalesInRange(range, salesSource)
  const byMethod = new Map<string, { count: number; total: number }>()
  for (const sale of sales) {
    const key = (sale.paymentMethod || "other").trim() || "other"
    const prev = byMethod.get(key) ?? { count: 0, total: 0 }
    byMethod.set(key, {
      count: prev.count + 1,
      total: prev.total + (Number(sale.total) || 0),
    })
  }
  for (const ret of returnsInRange(range, salesSource)) {
    const key = (ret.sale.paymentMethod || "other").trim() || "other"
    const prev = byMethod.get(key) ?? { count: 0, total: 0 }
    byMethod.set(key, { count: prev.count, total: prev.total - ret.amount })
  }
  const rows: ChannelRow[] = []
  let i = 0
  for (const [channel, agg] of byMethod) {
    i += 1
    rows.push({
      id: `pay_${i}`,
      channel,
      sessions: agg.count,
      conversion: sales.length ? (agg.count / sales.length) * 100 : 0,
      trend: 0,
    })
  }
  return rows.sort((a, b) => b.sessions - a.sessions)
}

/** Deret harian omzet untuk area chart (desktop=revenue, mobile=tx count). */
export function buildDailySeries(
  range: PeriodRange = monthToDateRange(),
  salesSource?: PosSaleRecord[],
): Array<{ date: string; desktop: number; mobile: number }> {
  const normalized = normalizePeriodRange(range)
  const sales = completedSalesInRange(normalized, salesSource)
  const byDay = new Map<string, { revenue: number; tx: number }>()
  for (const key of eachDayKeys(normalized)) {
    byDay.set(key, { revenue: 0, tx: 0 })
  }
  for (const sale of sales) {
    // Hari lokal (sama dengan eachDayKeys), bukan tanggal UTC: jual 00.00–06.59 WIB
    // sebelumnya masuk ke hari kemarin di grafik.
    const key = toDateKey(new Date(sale.completedAt))
    const bucket = byDay.get(key)
    if (!bucket) continue
    bucket.revenue += Number(sale.total) || 0
    bucket.tx += 1
  }
  // Returns drop omzet on the day they happen (not on the receipt's day).
  for (const ret of returnsInRange(normalized, salesSource)) {
    const bucket = byDay.get(toDateKey(new Date(ret.at)))
    if (bucket) bucket.revenue -= ret.amount
  }
  return [...byDay.entries()].map(([date, v]) => ({
    date,
    desktop: Math.round(v.revenue),
    mobile: v.tx,
  }))
}

/** Ringkasan dari digest Nest (HPP + itemsSold + memberTx). */
export function summaryFromReportDigest(digest: SalesReportDigest): AnalyticsSummary {
  const cogs = Math.max(0, Number(digest.cogs) || 0)
  const revenue = Number(digest.revenue) || 0
  return {
    transactions: digest.transactions,
    revenue,
    cogs,
    grossProfit: revenue - cogs,
    avgTicket: digest.transactions ? revenue / digest.transactions : 0,
    itemsSold: Math.max(0, Number(digest.itemsSold) || 0),
    memberTx: Math.max(0, Number(digest.memberTx) || 0),
  }
}

/** Deret harian dari digest Nest, diisi nol untuk hari tanpa penjualan. */
export function dailySeriesFromReportDigest(
  range: PeriodRange,
  digest: SalesReportDigest,
): Array<{ date: string; desktop: number; mobile: number }> {
  const normalized = normalizePeriodRange(range)
  const byDay = new Map(digest.byDay.map((r) => [r.day, r]))
  return eachDayKeys(normalized).map((date) => {
    const row = byDay.get(date)
    return {
      date,
      desktop: Math.round(row?.revenue ?? 0),
      mobile: row?.transactions ?? 0,
    }
  })
}

/** Channel pembayaran dari digest Nest. */
export function paymentChannelsFromReportDigest(digest: SalesReportDigest): ChannelRow[] {
  const total = digest.transactions || 1
  return digest.byPayment.map((row, i) => ({
    id: `pay_${i + 1}`,
    channel: row.paymentMethod,
    sessions: row.transactions,
    conversion: (row.transactions / total) * 100,
    trend: 0,
  }))
}
