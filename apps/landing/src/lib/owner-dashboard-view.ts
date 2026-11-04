import type {
  PublicOwnerDailyPoint,
  PublicOwnerDashboard,
  PublicOwnerRecentSale,
  PublicSiteData,
} from "@/lib/public-site"
import {
  isWithinPeriod,
  monthToDateRange,
  normalizePeriodRange,
  toDateKey,
  type PeriodRange,
} from "@/lib/period-range"

/** Ambil agregat owner; null jika belum dipublish. */
export function getOwnerDashboard(
  site: PublicSiteData,
): PublicOwnerDashboard | null {
  return site.ownerDashboard ?? null
}

export type OwnerModuleKind =
  | "overview"
  | "analytics"
  | "finance"
  | "procurement"
  | "inventory"
  | "sales"
  | "shifts"
  | "other"

export function classifyOwnerSlug(slug: string): OwnerModuleKind {
  if (!slug || slug === "dashboard" || slug.startsWith("dashboard/")) {
    return "overview"
  }
  if (slug === "analytics" || slug.startsWith("analytics/")) return "analytics"
  if (slug === "sales/reports" || slug.startsWith("sales/reports")) {
    return "analytics"
  }
  if (slug.startsWith("finance/") || slug === "finance") return "finance"
  if (slug.startsWith("procurement/") || slug === "procurement") {
    return "procurement"
  }
  if (slug.startsWith("inventory") || slug === "inventory") return "inventory"
  if (slug === "sales/shifts" || slug.startsWith("sales/shifts")) return "shifts"
  // POS tidak dimonitor di cloud — jangan klasifikasikan sebagai sales KPI.
  if (slug === "pos" || slug.startsWith("pos/")) return "other"
  // Promo / member / pelanggan = snapshot CRM, bukan omzet periode.
  if (
    slug === "sales/promotions" ||
    slug === "sales/members" ||
    slug === "sales/customers" ||
    slug.startsWith("sales/")
  ) {
    return "sales"
  }
  return "other"
}

/** Modul yang KPI-nya mengikuti picker rentang tanggal. */
export function isPeriodAwareOwnerModule(kind: OwnerModuleKind): boolean {
  return kind === "analytics" || kind === "overview" || kind === "shifts"
}

export type OwnerPeriodRollup = {
  revenue: number
  transactions: number
  voidCount: number
  refundCount: number
  itemsSold: number
  avgTicket: number
  series: PublicOwnerDailyPoint[]
  recentSales: PublicOwnerRecentSale[]
  /** true bila rollup memakai dailySeries (bukan fallback today/mtd). */
  fromSeries: boolean
}

function sumSeries(points: PublicOwnerDailyPoint[]): Omit<
  OwnerPeriodRollup,
  "series" | "recentSales" | "fromSeries" | "avgTicket"
> {
  let revenue = 0
  let transactions = 0
  let voidCount = 0
  let refundCount = 0
  let itemsSold = 0
  for (const p of points) {
    revenue += Number(p.revenue) || 0
    transactions += Number(p.transactions) || 0
    voidCount += Number(p.voidCount) || 0
    refundCount += Number(p.refundCount) || 0
    itemsSold += Number(p.itemsSold) || 0
  }
  return { revenue, transactions, voidCount, refundCount, itemsSold }
}

/**
 * Rollup KPI penjualan dari dailySeries dalam rentang.
 * Snapshot lama (series pendek / tanpa void): fallback today/mtd.
 */
export function rollupOwnerDashboard(
  dash: PublicOwnerDashboard,
  range: PeriodRange,
): OwnerPeriodRollup {
  const normalized = normalizePeriodRange(range)
  const fromKey = toDateKey(normalized.from)
  const toKey = toDateKey(normalized.to)
  const series = (dash.dailySeries ?? []).filter(
    (p) => p.date >= fromKey && p.date <= toKey,
  )

  const recentSales = (dash.sales.recentSales ?? []).filter((s) =>
    isWithinPeriod(s.completedAt, normalized),
  )

  if (series.length > 0) {
    const totals = sumSeries(series)
    return {
      ...totals,
      avgTicket: totals.transactions
        ? totals.revenue / totals.transactions
        : 0,
      series,
      recentSales,
      fromSeries: true,
    }
  }

  // Fallback publish lama: hanya today/mtd tanpa deret panjang.
  const mtd = monthToDateRange()
  const useMtd =
    toDateKey(normalized.from) === toDateKey(mtd.from) &&
    toDateKey(normalized.to) === toDateKey(mtd.to)
  if (useMtd) {
    return {
      revenue: dash.mtd.revenue,
      transactions: dash.mtd.transactions,
      voidCount: 0,
      refundCount: 0,
      itemsSold: dash.mtd.itemsSold,
      avgTicket: dash.mtd.avgTicket,
      series: dash.dailySeries ?? [],
      recentSales,
      fromSeries: false,
    }
  }

  const todayKey = toDateKey(new Date())
  const isToday =
    fromKey === todayKey && toKey === todayKey
  if (isToday) {
    return {
      revenue: dash.today.revenue,
      transactions: dash.today.transactions,
      voidCount: dash.today.voidCount,
      refundCount: dash.today.refundCount,
      itemsSold: 0,
      avgTicket: dash.today.transactions
        ? dash.today.revenue / dash.today.transactions
        : 0,
      series: [],
      recentSales,
      fromSeries: false,
    }
  }

  return {
    revenue: 0,
    transactions: 0,
    voidCount: 0,
    refundCount: 0,
    itemsSold: 0,
    avgTicket: 0,
    series: [],
    recentSales,
    fromSeries: false,
  }
}
