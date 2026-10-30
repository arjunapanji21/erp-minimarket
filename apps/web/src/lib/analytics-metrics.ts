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
import { loadPosSales, type PosSaleRecord } from "@/lib/pos-sales-store"

/** @deprecated Gunakan PeriodRange; tetap diekspor agar import lama tidak putus. */
export type AnalyticsRange = PeriodRange

function completedSalesInRange(
  range: PeriodRange,
  sales: PosSaleRecord[] = loadPosSales(),
): PosSaleRecord[] {
  const normalized = normalizePeriodRange(range)
  return sales.filter((sale) => {
    if (sale.status !== "completed") return false
    return isWithinPeriod(sale.completedAt, normalized)
  })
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

/** Omzet bersih satu nota: total dikurangi retur sebagian (refund/void tidak masuk karena bukan "completed"). */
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
  const revenue = sales.reduce((s, row) => s + netSaleTotal(row), 0)
  const cogs = sales.reduce((s, row) => s + saleCogs(row), 0)
  const itemsSold = sales.reduce((s, row) => s + (Number(row.itemCount) || 0), 0)
  const memberTx = sales.filter((row) => row.memberId).length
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
  const summary = buildAnalyticsSummary(range, salesSource)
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
      total: prev.total + netSaleTotal(sale),
    })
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
    bucket.revenue += netSaleTotal(sale)
    bucket.tx += 1
  }
  return [...byDay.entries()].map(([date, v]) => ({
    date,
    desktop: Math.round(v.revenue),
    mobile: v.tx,
  }))
}
