/**
 * Laporan Pembelian — agregasi lokal dari Pesanan Pembelian + Penerimaan Barang.
 */

import { isWithinPeriod, type PeriodRange } from "@/lib/period-range"
import { resolveGrInvoiceAmount } from "@/lib/gr-ap-bridge"
import {
  grStatusLabel,
  loadGrStore,
  type GoodsReceipt,
  type GrStatus,
} from "@/lib/gr-store"
import {
  loadPoStore,
  poStatusLabel,
  poTotal,
  type PoStatus,
  type PurchaseOrder,
} from "@/lib/po-store"

export type PurchaseDocKind = "po" | "gr"

export type PurchaseDocRow = {
  id: string
  kind: PurchaseDocKind
  date: string
  number: string
  vendor: string
  status: string
  statusRaw: string
  amount: number
  qty: number
  lineCount: number
  linkedPo?: string
}

export type PurchaseVendorRow = {
  id: string
  vendor: string
  poCount: number
  grCount: number
  poAmount: number
  grAmount: number
  qtyReceived: number
}

export type PurchaseProductRow = {
  id: string
  sku: string
  name: string
  qtyOrdered: number
  qtyReceived: number
  poAmount: number
  receiptCount: number
}

export type PurchaseReportSummary = {
  poCount: number
  poAmount: number
  grCount: number
  grPostedCount: number
  grAmount: number
  qtyOrdered: number
  qtyReceived: number
  vendorCount: number
}

function poQty(order: PurchaseOrder): number {
  return order.lines.reduce((s, l) => s + (Number(l.quantity) || 0), 0)
}

function grQty(receipt: GoodsReceipt): number {
  return receipt.lines.reduce((s, l) => s + (Number(l.receivedQty) || 0), 0)
}

function inRange(dateIso: string, period: PeriodRange | null): boolean {
  if (!period) return true
  return isWithinPeriod(dateIso, period)
}

export type PurchaseReportFilters = {
  period: PeriodRange | null
  vendor?: string
  /** all | po | gr */
  source?: "all" | "po" | "gr"
  poStatus?: PoStatus | "all"
  grStatus?: GrStatus | "all"
}

export function buildPurchaseDocuments(filters: PurchaseReportFilters): PurchaseDocRow[] {
  const vendorNeedle = filters.vendor?.trim().toLowerCase() ?? ""
  const rows: PurchaseDocRow[] = []

  if (filters.source !== "gr") {
    for (const po of loadPoStore().orders) {
      if (!inRange(po.date, filters.period)) continue
      if (filters.poStatus && filters.poStatus !== "all" && po.status !== filters.poStatus) continue
      if (vendorNeedle && !po.vendor.toLowerCase().includes(vendorNeedle)) continue
      if (po.status === "cancelled") continue
      rows.push({
        id: `po:${po.id}`,
        kind: "po",
        date: po.date,
        number: po.number,
        vendor: po.vendor,
        status: poStatusLabel(po.status),
        statusRaw: po.status,
        amount: poTotal(po),
        qty: poQty(po),
        lineCount: po.lines.length,
      })
    }
  }

  if (filters.source !== "po") {
    for (const gr of loadGrStore().receipts) {
      if (!inRange(gr.date, filters.period)) continue
      if (filters.grStatus && filters.grStatus !== "all" && gr.status !== filters.grStatus) continue
      if (vendorNeedle && !gr.vendor.toLowerCase().includes(vendorNeedle)) continue
      if (gr.status === "cancelled" || gr.status === "reversed") continue
      rows.push({
        id: `gr:${gr.id}`,
        kind: "gr",
        date: gr.date,
        number: gr.number,
        vendor: gr.vendor,
        status: grStatusLabel(gr.status),
        statusRaw: gr.status,
        amount: resolveGrInvoiceAmount(gr),
        qty: grQty(gr),
        lineCount: gr.lines.length,
        linkedPo: gr.poNumber || undefined,
      })
    }
  }

  return rows.sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))
}

export function buildPurchaseByVendor(docs: PurchaseDocRow[]): PurchaseVendorRow[] {
  const map = new Map<string, PurchaseVendorRow>()
  for (const doc of docs) {
    const key = doc.vendor.trim() || "(Tanpa vendor)"
    const row =
      map.get(key) ??
      ({
        id: key,
        vendor: key,
        poCount: 0,
        grCount: 0,
        poAmount: 0,
        grAmount: 0,
        qtyReceived: 0,
      } satisfies PurchaseVendorRow)
    if (doc.kind === "po") {
      row.poCount += 1
      row.poAmount += doc.amount
    } else {
      row.grCount += 1
      row.grAmount += doc.amount
      row.qtyReceived += doc.qty
    }
    map.set(key, row)
  }
  return [...map.values()].sort((a, b) => b.grAmount + b.poAmount - (a.grAmount + a.poAmount))
}

export function buildPurchaseByProduct(filters: PurchaseReportFilters): PurchaseProductRow[] {
  const vendorNeedle = filters.vendor?.trim().toLowerCase() ?? ""
  const map = new Map<string, PurchaseProductRow>()

  const touch = (key: string, sku: string, name: string) => {
    const row =
      map.get(key) ??
      ({
        id: key,
        sku,
        name,
        qtyOrdered: 0,
        qtyReceived: 0,
        poAmount: 0,
        receiptCount: 0,
      } satisfies PurchaseProductRow)
    map.set(key, row)
    return row
  }

  if (filters.source !== "gr") {
    for (const po of loadPoStore().orders) {
      if (!inRange(po.date, filters.period)) continue
      if (filters.poStatus && filters.poStatus !== "all" && po.status !== filters.poStatus) continue
      if (vendorNeedle && !po.vendor.toLowerCase().includes(vendorNeedle)) continue
      if (po.status === "cancelled") continue
      for (const line of po.lines) {
        const sku = (line.sku || "").trim() || "—"
        const name = line.description.trim() || sku
        const key = line.itemId || `${sku}::${name}`
        const row = touch(key, sku, name)
        row.qtyOrdered += Number(line.quantity) || 0
        row.poAmount += (Number(line.quantity) || 0) * (Number(line.unitPrice) || 0)
      }
    }
  }

  if (filters.source !== "po") {
    for (const gr of loadGrStore().receipts) {
      if (!inRange(gr.date, filters.period)) continue
      if (filters.grStatus && filters.grStatus !== "all" && gr.status !== filters.grStatus) continue
      if (vendorNeedle && !gr.vendor.toLowerCase().includes(vendorNeedle)) continue
      if (gr.status === "cancelled" || gr.status === "reversed") continue
      let touched = false
      for (const line of gr.lines) {
        const qty = Number(line.receivedQty) || 0
        if (qty <= 0) continue
        const sku = (line.sku || "").trim() || "—"
        const name = line.description.trim() || sku
        const key = line.itemId || `${sku}::${name}`
        const row = touch(key, sku, name)
        row.qtyReceived += qty
        touched = true
      }
      if (touched) {
        // receiptCount per dokumen, bukan per baris — hitung sekali via set di bawah
      }
    }
    // Hitung receiptCount per produk dengan pass kedua sederhana
    const counts = new Map<string, Set<string>>()
    for (const gr of loadGrStore().receipts) {
      if (!inRange(gr.date, filters.period)) continue
      if (filters.grStatus && filters.grStatus !== "all" && gr.status !== filters.grStatus) continue
      if (vendorNeedle && !gr.vendor.toLowerCase().includes(vendorNeedle)) continue
      if (gr.status === "cancelled" || gr.status === "reversed") continue
      for (const line of gr.lines) {
        if ((Number(line.receivedQty) || 0) <= 0) continue
        const sku = (line.sku || "").trim() || "—"
        const name = line.description.trim() || sku
        const key = line.itemId || `${sku}::${name}`
        const set = counts.get(key) ?? new Set<string>()
        set.add(gr.id)
        counts.set(key, set)
      }
    }
    for (const [key, set] of counts) {
      const row = map.get(key)
      if (row) row.receiptCount = set.size
    }
  }

  return [...map.values()].sort((a, b) => b.qtyReceived - a.qtyReceived || b.poAmount - a.poAmount)
}

export function summarizePurchaseReport(docs: PurchaseDocRow[]): PurchaseReportSummary {
  const vendors = new Set<string>()
  let poCount = 0
  let poAmount = 0
  let grCount = 0
  let grPostedCount = 0
  let grAmount = 0
  let qtyOrdered = 0
  let qtyReceived = 0
  for (const doc of docs) {
    vendors.add(doc.vendor)
    if (doc.kind === "po") {
      poCount += 1
      poAmount += doc.amount
      qtyOrdered += doc.qty
    } else {
      grCount += 1
      grAmount += doc.amount
      qtyReceived += doc.qty
      if (doc.statusRaw === "posted") grPostedCount += 1
    }
  }
  return {
    poCount,
    poAmount,
    grCount,
    grPostedCount,
    grAmount,
    qtyOrdered,
    qtyReceived,
    vendorCount: vendors.size,
  }
}
