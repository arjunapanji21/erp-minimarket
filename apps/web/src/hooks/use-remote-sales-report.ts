import { useMemo } from "react"
import { useMasterData } from "@/hooks/use-master-data"
import { fetchSalesBreakdown, fetchSalesPageFromMaster } from "@/lib/master-reports"
import type { MasterErrorKind } from "@/lib/master-read"
import type { PosSaleRecord } from "@/lib/pos-sales-store"
import {
  categoryRowFromTotals,
  groupRowsFromCategories,
  type SalesCashierRow,
  type SalesCategoryRow,
  type SalesGroupRow,
  type SalesPaymentRow,
  type SalesProductRow,
} from "@/lib/sales-report"

/** Nota periode diunduh ke memori (bukan penyimpanan lokal); jumlahnya dibatasi, angka lengkap lewat rincian dari master. */
export const REMOTE_REPORT_SALES_CAP = 5_000
const SALES_PAGE = 500
const ALL_FROM = "2000-01-01"
const ALL_TO = "2100-12-31"

export type RemoteSalesReportInput = {
  enabled: boolean
  /** YYYY-MM-DD; diabaikan bila `allTime`. */
  from: string
  to: string
  allTime: boolean
  cashier?: string
  paymentMethod?: string
  search?: string
  tab: "transactions" | "product" | "group" | "category" | "cashier" | "payment"
  /** Naik saat data lokal/master berubah → muat ulang. */
  tick: number
}

export type RemoteSalesReport = {
  sales: PosSaleRecord[]
  /** Nota periode belum seluruhnya terunduh (melebihi batas memori). */
  truncated: boolean
  salesReady: boolean
  products: SalesProductRow[] | null
  byCategory: SalesCategoryRow[] | null
  byGroup: SalesGroupRow[] | null
  byCashier: SalesCashierRow[] | null
  byPayment: SalesPaymentRow[] | null
  cashierOptions: string[]
  paymentOptions: string[]
  partial: boolean
  error: MasterErrorKind | null
  reload: () => void
}

const NONE: never[] = []

/**
 * Laporan penjualan klien jarak jauh: semua angka dari master (`/pos/sales` berhalaman + `report-breakdown`),
 * hanya di memori — tidak membaca atau menulis salinan nota lokal.
 */
export function useRemoteSalesReport(input: RemoteSalesReportInput): RemoteSalesReport {
  const from = input.allTime ? ALL_FROM : input.from
  const to = input.allTime ? ALL_TO : input.to
  const { enabled, cashier, paymentMethod, search, tab, tick } = input

  const salesQuery = useMasterData(
    async () => {
      if (!enabled) return { rows: [] as PosSaleRecord[], truncated: false }
      const rows: PosSaleRecord[] = []
      let truncated = false
      for (let offset = 0; ; offset += SALES_PAGE) {
        const page = await fetchSalesPageFromMaster({
          limit: SALES_PAGE,
          offset,
          from,
          to,
          q: search,
          cashier,
          paymentMethod,
        })
        rows.push(...page.rows)
        if (rows.length >= page.total || page.rows.length < SALES_PAGE) break
        if (rows.length >= REMOTE_REPORT_SALES_CAP) {
          truncated = true
          break
        }
      }
      return { rows, truncated }
    },
    [enabled, from, to, cashier, paymentMethod, search, tick],
  )

  const optionsQuery = useMasterData(
    async () => {
      if (!enabled) return { cashiers: [] as string[], payments: [] as string[] }
      const [c, p] = await Promise.all([
        fetchSalesBreakdown("cashier", { from, to, limit: 500 }),
        fetchSalesBreakdown("payment", { from, to, limit: 500 }),
      ])
      return {
        cashiers: c.rows.map((r) => r.cashier).sort((a, b) => a.localeCompare(b)),
        payments: p.rows.map((r) => r.paymentMethod).sort((a, b) => a.localeCompare(b)),
      }
    },
    [enabled, from, to, tick],
  )

  const cashierQuery = useMasterData(
    async () => (enabled ? fetchSalesBreakdown("cashier", { from, to, cashier, paymentMethod, limit: 500 }) : null),
    [enabled, from, to, cashier, paymentMethod, tick],
  )
  const wantsPayment = tab === "payment"
  const paymentQuery = useMasterData(
    async () => (enabled && wantsPayment ? fetchSalesBreakdown("payment", { from, to, cashier, paymentMethod, limit: 500 }) : null),
    [enabled, wantsPayment, from, to, cashier, paymentMethod, tick],
  )
  const wantsProduct = tab === "product"
  const productQuery = useMasterData(
    async () => (enabled && wantsProduct ? fetchSalesBreakdown("product", { from, to, cashier, paymentMethod, limit: 500 }) : null),
    [enabled, wantsProduct, from, to, cashier, paymentMethod, tick],
  )
  const wantsCategory = tab === "category" || tab === "group"
  const categoryQuery = useMasterData(
    async () => (enabled && wantsCategory ? fetchSalesBreakdown("category", { from, to, cashier, paymentMethod, limit: 500 }) : null),
    [enabled, wantsCategory, from, to, cashier, paymentMethod, tick],
  )

  const byCategory = useMemo(
    () => categoryQuery.data?.rows.map((r) => categoryRowFromTotals(r.categoryCode, r)) ?? null,
    [categoryQuery.data],
  )
  const byGroup = useMemo(() => (byCategory ? groupRowsFromCategories(byCategory) : null), [byCategory])

  const queries = [salesQuery, optionsQuery, cashierQuery, paymentQuery, productQuery, categoryQuery]
  const failed = queries.find((q) => q.status !== "ready" && q.status !== "loading")
  const reload = () => queries.forEach((q) => q.reload())

  return {
    sales: salesQuery.data?.rows ?? NONE,
    truncated: salesQuery.data?.truncated === true,
    salesReady: salesQuery.status === "ready",
    products: productQuery.data?.rows ?? null,
    byCategory,
    byGroup,
    byCashier: cashierQuery.data?.rows ?? null,
    byPayment: paymentQuery.data?.rows ?? null,
    cashierOptions: optionsQuery.data?.cashiers ?? NONE,
    paymentOptions: optionsQuery.data?.payments ?? NONE,
    partial: [cashierQuery.data, paymentQuery.data, productQuery.data, categoryQuery.data].some((d) => d?.partial === true),
    error: failed ? (failed.status as MasterErrorKind) : null,
    reload,
  }
}
