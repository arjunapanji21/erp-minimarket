/**
 * Laporan Penjualan — agregasi lokal dari POS (+ opsional Pesanan Penjualan).
 */

import { businessDate } from "@/lib/business-day"
import { isWithinPeriod, type PeriodRange } from "@/lib/period-range"
import { loadPosSales, type PosSaleRecord } from "@/lib/pos-sales-store"
import {
  loadSalesOrderStore,
  salesOrderLineTotal,
  salesOrderTotal,
} from "@/lib/sales-order-store"

export type SalesTxnKind = "pos" | "so"

export type SalesTxnRow = {
  id: string
  kind: SalesTxnKind
  date: string
  number: string
  customer: string
  cashier: string
  paymentMethod: string
  status: string
  itemCount: number
  subtotal: number
  discount: number
  tax: number
  total: number
}

export type SalesProductRow = {
  id: string
  sku: string
  name: string
  qty: number
  amount: number
  txnCount: number
}

export type SalesCashierRow = {
  id: string
  cashier: string
  txnCount: number
  itemCount: number
  total: number
  discount: number
}

export type SalesPaymentRow = {
  id: string
  paymentMethod: string
  txnCount: number
  total: number
}

export type SalesReportSummary = {
  txnCount: number
  posCount: number
  soCount: number
  itemCount: number
  subtotal: number
  discount: number
  tax: number
  total: number
  voidedCount: number
}

function saleBusinessDate(sale: PosSaleRecord): string {
  // Hari toko = Asia/Jakarta, bukan potongan UTC dari ISO (00.00–06.59 WIB
  // tadinya jatuh ke tanggal sebelumnya sehingga laporan master kosong).
  return businessDate(sale.completedAt) || sale.completedAt?.slice(0, 10) || ""
}

function inRange(dateIso: string, period: PeriodRange | null): boolean {
  if (!period) return true
  return isWithinPeriod(dateIso, period)
}

export type SalesReportFilters = {
  period: PeriodRange | null
  source?: "all" | "pos" | "so"
  cashier?: string
  paymentMethod?: string
  search?: string
  /** Sertakan voided/refunded POS (default: false). */
  includeVoided?: boolean
}

function matchesSearch(row: { number: string; customer: string; cashier: string }, q: string): boolean {
  if (!q) return true
  const needle = q.toLowerCase()
  return (
    row.number.toLowerCase().includes(needle) ||
    row.customer.toLowerCase().includes(needle) ||
    row.cashier.toLowerCase().includes(needle)
  )
}

export function buildSalesTransactions(filters: SalesReportFilters): SalesTxnRow[] {
  const cashierNeedle = filters.cashier?.trim().toLowerCase() ?? ""
  const payNeedle = filters.paymentMethod?.trim().toLowerCase() ?? ""
  const search = filters.search?.trim() ?? ""
  const rows: SalesTxnRow[] = []

  if (filters.source !== "so") {
    for (const sale of loadPosSales()) {
      const date = saleBusinessDate(sale)
      if (!inRange(date, filters.period)) continue
      const isVoid = sale.status === "voided" || sale.status === "refunded"
      if (isVoid && !filters.includeVoided) continue
      if (cashierNeedle) {
        const hay = `${sale.cashierUsername} ${sale.cashierName}`.toLowerCase()
        if (!hay.includes(cashierNeedle)) continue
      }
      if (payNeedle && !sale.paymentMethod.toLowerCase().includes(payNeedle)) continue
      const customer =
        sale.memberName?.trim() ||
        sale.memberCode?.trim() ||
        (sale.memberId ? "Member" : "Umum")
      const row: SalesTxnRow = {
        id: `pos:${sale.id}`,
        kind: "pos",
        date,
        number: sale.saleNo,
        customer,
        cashier: sale.cashierName || sale.cashierUsername || "—",
        paymentMethod: sale.paymentMethod || "—",
        status: sale.status,
        itemCount: sale.itemCount || sale.lines.reduce((s, l) => s + (l.quantity || 0), 0),
        subtotal: sale.subtotal,
        discount: sale.discount,
        tax: sale.tax,
        total: sale.total,
      }
      if (!matchesSearch(row, search)) continue
      rows.push(row)
    }
  }

  if (filters.source !== "pos") {
    for (const order of loadSalesOrderStore().orders) {
      if (!inRange(order.date, filters.period)) continue
      if (order.status === "cancelled") continue
      if (cashierNeedle) {
        const hay = order.owner.toLowerCase()
        if (!hay.includes(cashierNeedle)) continue
      }
      if (payNeedle && !order.paymentStatus.toLowerCase().includes(payNeedle)) continue
      const qty = order.lines.reduce((s, l) => s + (Number(l.quantity) || 0), 0)
      const lineGross = order.lines.reduce((s, l) => s + salesOrderLineTotal(l), 0)
      const totals = salesOrderTotal(order)
      const row: SalesTxnRow = {
        id: `so:${order.id}`,
        kind: "so",
        date: order.date,
        number: order.number,
        customer: order.customerName || order.company || "—",
        cashier: order.owner || "—",
        paymentMethod: order.paymentStatus,
        status: order.status,
        itemCount: qty,
        subtotal: lineGross,
        discount: Math.max(0, lineGross - totals),
        tax: 0,
        total: totals,
      }
      if (!matchesSearch(row, search)) continue
      rows.push(row)
    }
  }

  return rows.sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))
}

export function buildSalesByProduct(filters: SalesReportFilters): SalesProductRow[] {
  const cashierNeedle = filters.cashier?.trim().toLowerCase() ?? ""
  const payNeedle = filters.paymentMethod?.trim().toLowerCase() ?? ""
  const map = new Map<string, SalesProductRow & { txns: Set<string> }>()

  const touch = (key: string, sku: string, name: string) => {
    const row =
      map.get(key) ??
      ({
        id: key,
        sku,
        name,
        qty: 0,
        amount: 0,
        txnCount: 0,
        txns: new Set<string>(),
      })
    map.set(key, row)
    return row
  }

  if (filters.source !== "so") {
    for (const sale of loadPosSales()) {
      const date = saleBusinessDate(sale)
      if (!inRange(date, filters.period)) continue
      if ((sale.status === "voided" || sale.status === "refunded") && !filters.includeVoided) continue
      if (cashierNeedle) {
        const hay = `${sale.cashierUsername} ${sale.cashierName}`.toLowerCase()
        if (!hay.includes(cashierNeedle)) continue
      }
      if (payNeedle && !sale.paymentMethod.toLowerCase().includes(payNeedle)) continue
      for (const line of sale.lines) {
        const sku = (line.sku || "").trim() || "—"
        const name = line.name.trim() || sku
        const key = line.productId || `${sku}::${name}`
        const row = touch(key, sku, name)
        row.qty += Number(line.quantity) || 0
        row.amount += Number(line.lineTotal) || 0
        row.txns.add(sale.id)
      }
    }
  }

  if (filters.source !== "pos") {
    for (const order of loadSalesOrderStore().orders) {
      if (!inRange(order.date, filters.period)) continue
      if (order.status === "cancelled") continue
      if (cashierNeedle && !order.owner.toLowerCase().includes(cashierNeedle)) continue
      for (const line of order.lines) {
        const sku = (line.sku || "").trim() || "—"
        const name = line.description.trim() || sku
        const key = line.itemId || `${sku}::${name}`
        const row = touch(key, sku, name)
        row.qty += Number(line.quantity) || 0
        row.amount += salesOrderLineTotal(line)
        row.txns.add(order.id)
      }
    }
  }

  return [...map.values()]
    .map(({ txns, ...rest }) => ({ ...rest, txnCount: txns.size }))
    .sort((a, b) => b.amount - a.amount)
}

export function buildSalesByCashier(txns: SalesTxnRow[]): SalesCashierRow[] {
  const map = new Map<string, SalesCashierRow>()
  for (const txn of txns) {
    if (txn.kind !== "pos") continue
    if (txn.status === "voided" || txn.status === "refunded") continue
    const key = txn.cashier || "—"
    const row =
      map.get(key) ??
      ({
        id: key,
        cashier: key,
        txnCount: 0,
        itemCount: 0,
        total: 0,
        discount: 0,
      } satisfies SalesCashierRow)
    row.txnCount += 1
    row.itemCount += txn.itemCount
    row.total += txn.total
    row.discount += txn.discount
    map.set(key, row)
  }
  return [...map.values()].sort((a, b) => b.total - a.total)
}

export function buildSalesByPayment(txns: SalesTxnRow[]): SalesPaymentRow[] {
  const map = new Map<string, SalesPaymentRow>()
  for (const txn of txns) {
    if (txn.kind !== "pos") continue
    if (txn.status === "voided" || txn.status === "refunded") continue
    const key = txn.paymentMethod || "—"
    const row =
      map.get(key) ??
      ({
        id: key,
        paymentMethod: key,
        txnCount: 0,
        total: 0,
      } satisfies SalesPaymentRow)
    row.txnCount += 1
    row.total += txn.total
    map.set(key, row)
  }
  return [...map.values()].sort((a, b) => b.total - a.total)
}

export function summarizeSalesReport(txns: SalesTxnRow[]): SalesReportSummary {
  let txnCount = 0
  let posCount = 0
  let soCount = 0
  let itemCount = 0
  let subtotal = 0
  let discount = 0
  let tax = 0
  let total = 0
  let voidedCount = 0
  for (const txn of txns) {
    if (txn.status === "voided" || txn.status === "refunded") {
      voidedCount += 1
      continue
    }
    txnCount += 1
    if (txn.kind === "pos") posCount += 1
    else soCount += 1
    itemCount += txn.itemCount
    subtotal += txn.subtotal
    discount += txn.discount
    tax += txn.tax
    total += txn.total
  }
  return { txnCount, posCount, soCount, itemCount, subtotal, discount, tax, total, voidedCount }
}

/** Daftar unik kasir dari ledger POS (untuk filter). */
export function listPosCashiers(): string[] {
  const set = new Set<string>()
  for (const sale of loadPosSales()) {
    const name = sale.cashierName || sale.cashierUsername
    if (name) set.add(name)
  }
  return [...set].sort((a, b) => a.localeCompare(b))
}

export function listPosPaymentMethods(): string[] {
  const set = new Set<string>()
  for (const sale of loadPosSales()) {
    if (sale.paymentMethod) set.add(sale.paymentMethod)
  }
  return [...set].sort((a, b) => a.localeCompare(b))
}
