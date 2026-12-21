/**
 * Laporan Penjualan — agregasi lokal dari POS (+ opsional Pesanan Penjualan).
 *
 * Preferensi performa: caller sebaiknya preload `sales` + `categoryByProduct`
 * (idle / async) agar filter/render tidak memicu `loadPosSales()` + `loadInventory()`
 * sinkron berulang. Agregat utama di UI memakai `fetchSalesReportDigest`.
 */

import { businessDate } from "@/lib/business-day"
import {
  findProductCategory,
  groupForCategory,
  groupLabel,
  masterCategoryLabel,
} from "@/lib/category-master-store"
import { isWithinPeriod, type PeriodRange } from "@/lib/period-range"
import { countsAsGrossSale, saleReturnEvents, type SaleReturnEvent } from "@/lib/pos-returns"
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

export type SalesCategoryRow = {
  id: string
  categoryCode: string
  categoryName: string
  groupId: string
  groupName: string
  qty: number
  amount: number
  txnCount: number
}

export type SalesGroupRow = {
  id: string
  groupId: string
  groupName: string
  qty: number
  amount: number
  txnCount: number
  categoryCount: number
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

/** Return rows of a receipt: one negative transaction per return, on the return's business day. */
export const POS_RETURN_STATUS = "returned"

function returnBusinessDate(event: SaleReturnEvent): string {
  return businessDate(event.at) || event.at.slice(0, 10)
}

/** Payment label of a tukar-barang row (return + replacement receipt shown as one transaction). */
export const POS_EXCHANGE_PAYMENT = "tukar barang"

/**
 * Tukar barang: the replacement receipt row absorbs its return (net = selisih) and the return
 * gets no row of its own. Returns the returns to fold, keyed by return id.
 */
function exchangeFolds(sales: readonly PosSaleRecord[]): Map<string, { amount: number; quantity: number }> {
  const wanted = new Map<string, number>()
  for (const sale of sales) {
    if (sale.exchangeReturnId) wanted.set(sale.exchangeReturnId, Number(sale.exchangeCredit) || 0)
  }
  const folds = new Map<string, { amount: number; quantity: number }>()
  if (wanted.size === 0) return folds
  for (const sale of sales) {
    for (const event of saleReturnEvents(sale)) {
      if (!wanted.has(event.id)) continue
      folds.set(event.id, { amount: event.amount, quantity: event.lines.reduce((s, l) => s + l.quantity, 0) })
    }
  }
  // Original receipt not on this PC: fold the credit recorded on the replacement receipt.
  for (const [id, credit] of wanted) if (!folds.has(id)) folds.set(id, { amount: credit, quantity: 0 })
  return folds
}

/** Rows that count in omzet totals (voids are listed only; returns are negative rows). */
function countsInTotals(status: string): boolean {
  return status !== "voided"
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
  /**
   * Sertakan nota void (default: false; ditampilkan saja, tidak dihitung omzet). Nota yang
   * di-refund/diretur selalu dihitung kotor di hari jualnya; returnya baris negatif di hari retur.
   */
  includeVoided?: boolean
  /**
   * Ledger POS yang sudah di-preload (idle). Jika diisi, builder tidak memanggil
   * `loadPosSales()` lagi — hindari parse/iterasi berulang per filter.
   */
  sales?: readonly PosSaleRecord[]
  /**
   * Peta productId / `sku:…` → category code. Jika diisi (termasuk Map kosong),
   * builder tidak memanggil `loadInventory()`. Map kosong = skip join (kategori "—").
   */
  categoryByProduct?: Map<string, string>
}

function resolveSales(filters: SalesReportFilters): readonly PosSaleRecord[] {
  return filters.sales ?? loadPosSales()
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

/** Bangun peta kategori dari item inventory (async-loaded) — tanpa `loadInventory()` sync. */
export function buildInventoryCategoryMap(
  items: ReadonlyArray<{ id: string; sku?: string; category: string }>,
): Map<string, string> {
  const map = new Map<string, string>()
  for (const item of items) {
    map.set(item.id, item.category)
    if (item.sku) map.set(`sku:${item.sku}`, item.category)
  }
  return map
}

export function buildSalesTransactions(filters: SalesReportFilters): SalesTxnRow[] {
  const cashierNeedle = filters.cashier?.trim().toLowerCase() ?? ""
  const payNeedle = filters.paymentMethod?.trim().toLowerCase() ?? ""
  const search = filters.search?.trim() ?? ""
  const rows: SalesTxnRow[] = []

  if (filters.source !== "so") {
    const allSales = resolveSales(filters)
    const folds = exchangeFolds(allSales)
    for (const sale of allSales) {
      if (cashierNeedle) {
        const hay = `${sale.cashierUsername} ${sale.cashierName}`.toLowerCase()
        if (!hay.includes(cashierNeedle)) continue
      }
      const fold = sale.exchangeReturnId ? folds.get(sale.exchangeReturnId) : undefined
      const shownPayment = fold ? POS_EXCHANGE_PAYMENT : sale.paymentMethod
      if (payNeedle && !shownPayment.toLowerCase().includes(payNeedle)) continue
      const customer =
        sale.memberName?.trim() ||
        sale.memberCode?.trim() ||
        (sale.memberId ? "Member" : "Umum")
      const cashier = sale.cashierName || sale.cashierUsername || "—"
      const date = saleBusinessDate(sale)
      // Gross receipt on its sale day (same as master report-digest); a void is listed only.
      if (inRange(date, filters.period) && (countsAsGrossSale(sale) || filters.includeVoided)) {
        const itemCount = sale.itemCount || sale.lines.reduce((s, l) => s + (l.quantity || 0), 0)
        // Tukar barang: one transaction = replacement receipt minus the returned goods (selisih).
        const row: SalesTxnRow = {
          id: `pos:${sale.id}`,
          kind: "pos",
          date,
          number: fold ? `${sale.saleNo} · tukar ${sale.exchangeFromSaleNo ?? ""}`.trim() : sale.saleNo,
          customer,
          cashier,
          paymentMethod: shownPayment || "—",
          status: sale.status,
          itemCount: itemCount - (fold?.quantity ?? 0),
          subtotal: sale.subtotal - (fold?.amount ?? 0),
          discount: sale.discount,
          tax: sale.tax,
          total: sale.total - (fold?.amount ?? 0),
        }
        if (matchesSearch(row, search)) rows.push(row)
      }
      // Each return / refund is its own negative transaction on the day it happened.
      for (const event of saleReturnEvents(sale)) {
        // Folded into its tukar-barang replacement receipt (one transaction).
        if (folds.has(event.id)) continue
        const returnDate = returnBusinessDate(event)
        if (!inRange(returnDate, filters.period)) continue
        const row: SalesTxnRow = {
          id: `ret:${sale.id}:${event.id}`,
          kind: "pos",
          date: returnDate,
          number: `${sale.saleNo} · retur`,
          customer,
          cashier,
          paymentMethod: sale.paymentMethod || "—",
          status: POS_RETURN_STATUS,
          itemCount: -event.lines.reduce((s, l) => s + l.quantity, 0),
          subtotal: -event.amount,
          discount: 0,
          tax: 0,
          total: -event.amount,
        }
        if (matchesSearch(row, search)) rows.push(row)
      }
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
    for (const sale of resolveSales(filters)) {
      if (cashierNeedle) {
        const hay = `${sale.cashierUsername} ${sale.cashierName}`.toLowerCase()
        if (!hay.includes(cashierNeedle)) continue
      }
      if (payNeedle && !sale.paymentMethod.toLowerCase().includes(payNeedle)) continue
      const rowFor = (line: (typeof sale.lines)[number]) => {
        const sku = (line.sku || "").trim() || "—"
        const name = line.name.trim() || sku
        return touch(line.productId || `${sku}::${name}`, sku, name)
      }
      if (inRange(saleBusinessDate(sale), filters.period) && countsAsGrossSale(sale)) {
        for (const line of sale.lines) {
          const row = rowFor(line)
          row.qty += Number(line.quantity) || 0
          row.amount += Number(line.lineTotal) || 0
          row.txns.add(sale.id)
        }
      }
      // Returned units leave the product's omzet on the return day.
      for (const event of saleReturnEvents(sale)) {
        if (!inRange(returnBusinessDate(event), filters.period)) continue
        for (const l of event.lines) {
          const line = sale.lines[l.lineIndex]
          if (!line) continue
          const row = rowFor(line)
          row.qty -= l.quantity
          row.amount -= l.amount
        }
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

function resolveLineCategory(
  line: { productId?: string; sku?: string; itemId?: string },
  byProduct: Map<string, string>,
): string {
  const productId = String(line.productId ?? line.itemId ?? "").trim()
  if (productId && byProduct.has(productId)) return byProduct.get(productId)!
  const sku = String(line.sku ?? "").trim()
  if (sku && byProduct.has(`sku:${sku}`)) return byProduct.get(`sku:${sku}`)!
  return "—"
}

/** Omzet per kategori (join baris penjualan → category map → master). */
export function buildSalesByCategory(filters: SalesReportFilters): SalesCategoryRow[] {
  const cashierNeedle = filters.cashier?.trim().toLowerCase() ?? ""
  const payNeedle = filters.paymentMethod?.trim().toLowerCase() ?? ""
  // Jangan panggil loadInventory() — caller preload map async, atau skip join (Map kosong).
  const byProduct = filters.categoryByProduct ?? new Map<string, string>()
  const map = new Map<string, SalesCategoryRow & { txns: Set<string> }>()

  const touch = (categoryCode: string) => {
    const cat = findProductCategory(categoryCode)
    const group = groupForCategory(categoryCode)
    const key = cat?.code ?? categoryCode
    const row =
      map.get(key) ??
      ({
        id: key,
        categoryCode: key,
        categoryName: masterCategoryLabel(key),
        groupId: group?.id ?? "—",
        groupName: group ? group.name : groupLabel("umum"),
        qty: 0,
        amount: 0,
        txnCount: 0,
        txns: new Set<string>(),
      })
    if (!group && key !== "—") {
      row.groupName = "—"
      row.groupId = "—"
    }
    map.set(key, row)
    return row
  }

  if (filters.source !== "so") {
    for (const sale of resolveSales(filters)) {
      if (cashierNeedle) {
        const hay = `${sale.cashierUsername} ${sale.cashierName}`.toLowerCase()
        if (!hay.includes(cashierNeedle)) continue
      }
      if (payNeedle && !sale.paymentMethod.toLowerCase().includes(payNeedle)) continue
      if (inRange(saleBusinessDate(sale), filters.period) && countsAsGrossSale(sale)) {
        for (const line of sale.lines) {
          const row = touch(resolveLineCategory(line, byProduct))
          row.qty += Number(line.quantity) || 0
          row.amount += Number(line.lineTotal) || 0
          row.txns.add(sale.id)
        }
      }
      for (const event of saleReturnEvents(sale)) {
        if (!inRange(returnBusinessDate(event), filters.period)) continue
        for (const l of event.lines) {
          const line = sale.lines[l.lineIndex]
          if (!line) continue
          const row = touch(resolveLineCategory(line, byProduct))
          row.qty -= l.quantity
          row.amount -= l.amount
        }
      }
    }
  }

  if (filters.source !== "pos") {
    for (const order of loadSalesOrderStore().orders) {
      if (!inRange(order.date, filters.period)) continue
      if (order.status === "cancelled") continue
      if (cashierNeedle && !order.owner.toLowerCase().includes(cashierNeedle)) continue
      for (const line of order.lines) {
        const categoryCode = resolveLineCategory(line, byProduct)
        const row = touch(categoryCode)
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

/** Omzet per grup barang (agregasi dari kategori). */
export function buildSalesByGroup(filters: SalesReportFilters): SalesGroupRow[] {
  return groupRowsFromCategories(buildSalesByCategory(filters))
}

/** Satu baris kategori dari kode kategori + angka agregat master (nama kategori/grup dari master kategori lokal). */
export function categoryRowFromTotals(
  categoryCode: string,
  totals: { qty: number; amount: number; txnCount: number },
): SalesCategoryRow {
  const cat = findProductCategory(categoryCode)
  const group = groupForCategory(categoryCode)
  const key = cat?.code ?? categoryCode
  return {
    id: key,
    categoryCode: key,
    categoryName: masterCategoryLabel(key),
    groupId: group?.id ?? "—",
    groupName: group ? group.name : key === "—" ? groupLabel("umum") : "—",
    ...totals,
  }
}

/** Agregasi baris kategori menjadi baris grup. */
export function groupRowsFromCategories(byCategory: SalesCategoryRow[]): SalesGroupRow[] {
  const map = new Map<string, SalesGroupRow & { categories: Set<string>; txns: number }>()
  for (const row of byCategory) {
    const key = row.groupId || "—"
    const agg =
      map.get(key) ??
      ({
        id: key,
        groupId: key,
        groupName: row.groupName || "—",
        qty: 0,
        amount: 0,
        txnCount: 0,
        categoryCount: 0,
        categories: new Set<string>(),
        txns: 0,
      })
    agg.qty += row.qty
    agg.amount += row.amount
    agg.txns += row.txnCount
    agg.categories.add(row.categoryCode)
    map.set(key, agg)
  }
  return [...map.values()]
    .map(({ categories, txns, ...rest }) => ({
      ...rest,
      categoryCount: categories.size,
      txnCount: txns,
    }))
    .sort((a, b) => b.amount - a.amount)
}

export function buildSalesByCashier(txns: SalesTxnRow[]): SalesCashierRow[] {
  const map = new Map<string, SalesCashierRow>()
  for (const txn of txns) {
    if (txn.kind !== "pos") continue
    if (!countsInTotals(txn.status)) continue
    const isReturn = txn.status === POS_RETURN_STATUS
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
    if (!isReturn) row.txnCount += 1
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
    if (!countsInTotals(txn.status)) continue
    const key = txn.paymentMethod || "—"
    const row =
      map.get(key) ??
      ({
        id: key,
        paymentMethod: key,
        txnCount: 0,
        total: 0,
      } satisfies SalesPaymentRow)
    if (txn.status !== POS_RETURN_STATUS) row.txnCount += 1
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
    if (!countsInTotals(txn.status)) {
      voidedCount += 1
      continue
    }
    // Return rows reduce the totals of their day but are not new transactions (as on the master).
    if (txn.status !== POS_RETURN_STATUS) {
      txnCount += 1
      if (txn.kind === "pos") posCount += 1
      else soCount += 1
    }
    itemCount += txn.itemCount
    subtotal += txn.subtotal
    discount += txn.discount
    tax += txn.tax
    total += txn.total
  }
  return { txnCount, posCount, soCount, itemCount, subtotal, discount, tax, total, voidedCount }
}

/** Daftar unik kasir dari ledger POS (untuk filter). */
export function listPosCashiers(sales?: readonly PosSaleRecord[]): string[] {
  const set = new Set<string>()
  for (const sale of sales ?? loadPosSales()) {
    const name = sale.cashierName || sale.cashierUsername
    if (name) set.add(name)
  }
  return [...set].sort((a, b) => a.localeCompare(b))
}

export function listPosPaymentMethods(sales?: readonly PosSaleRecord[]): string[] {
  const set = new Set<string>()
  for (const sale of sales ?? loadPosSales()) {
    if (sale.paymentMethod) set.add(sale.paymentMethod)
  }
  return [...set].sort((a, b) => a.localeCompare(b))
}
