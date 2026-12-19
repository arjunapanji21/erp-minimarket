import { businessDate } from "@/lib/business-day"
import type { GrNoBillTreatment, GrPaidFromKind, GrPurchaseTaxMode, GrStatus } from "@/lib/gr-store"
import type { GrPayMode } from "@/lib/gr-payment"
import { findVendorByIdOrName } from "@/lib/vendor-store"
import type { PurchaseOrder } from "@/lib/po-store"
import { isGrDiscountKind, type GrDiscountKind } from "@/lib/gr-discount"

export const GR_NONE_PO = "__none__"
export const GR_NONE_ITEM = "__none__"

export type GrLineFormState = {
  key: string
  id?: string
  poLineId: string
  description: string
  unit: string
  orderedQty: string
  receivedQty: string
  remainingHint: number
  itemId: string
  sku: string
  /** Harga modal per satuan baris (string input). */
  unitCost: string
  /** Margin % (string input). */
  marginPercent: string
  /** Harga jual per satuan baris (string input). */
  sellPrice: string
  /** Diskon baris: % atau Rp (untuk seluruh baris). */
  discountKind: GrDiscountKind
  discountValue: string
}

export type GrFormState = {
  number: string
  poKey: string
  vendorId: string
  vendor: string
  date: string
  status: GrStatus
  /** Cara bayar; status invoice diturunkan darinya saat simpan (lihat gr-payment.ts). */
  payMode: GrPayMode
  /**
   * Nilai tagihan pemasok LAMA (GRN lama). Tidak bisa diketik; hanya dipertahankan bila ada
   * dan bisa dilepas ke total dari baris. Kosong = total dihitung dari baris.
   */
  invoiceAmount: string
  /** DP / bayar dimuka (hanya untuk Tempo). */
  invoiceAmountPaid: string
  /** Dibayar dari Kas atau Bank. */
  paidFromKind: GrPaidFromKind
  /** #223: booking when there is no AP bill. */
  noBillTreatment: GrNoBillTreatment
  /** Default none — PPN pembelian hanya di form GR. */
  purchaseTaxMode: GrPurchaseTaxMode
  purchaseTaxPercent: string
  /** Diskon akhir (setelah diskon baris, sebelum PPN). */
  discountKind: GrDiscountKind
  discountValue: string
  notes: string
  lines: GrLineFormState[]
}

export function emptyGrForm(number = ""): GrFormState {
  return {
    number,
    poKey: GR_NONE_PO,
    vendorId: "",
    vendor: "",
    date: businessDate(new Date()),
    status: "draft",
    payMode: "none",
    invoiceAmount: "",
    invoiceAmountPaid: "",
    paidFromKind: "cash",
    noBillTreatment: "cash",
    purchaseTaxMode: "none",
    purchaseTaxPercent: "11",
    discountKind: "percent",
    discountValue: "",
    notes: "",
    lines: [],
  }
}

/** Map baris store → state form (termasuk harga modal / margin / jual). */
export function toLineFormState(line: {
  id?: string
  key?: string
  poLineId: string
  description: string
  unit: string
  orderedQty: number | string
  receivedQty: number | string
  remainingHint?: number
  itemId?: string
  sku?: string
  unitCost?: number | string
  marginPercent?: number | string
  sellPrice?: number | string
  discountKind?: string
  discountValue?: number | string
}): GrLineFormState {
  const money = (v: number | string | undefined) => {
    if (v === undefined || v === null || v === "") return ""
    const n = Number(v)
    if (!Number.isFinite(n) || n <= 0) return ""
    return String(n)
  }
  return {
    key: line.key || line.id || `tmp_${Math.random().toString(36).slice(2, 9)}`,
    id: line.id,
    poLineId: line.poLineId,
    description: line.description,
    unit: line.unit,
    orderedQty: String(line.orderedQty ?? ""),
    receivedQty: String(line.receivedQty ?? ""),
    remainingHint: line.remainingHint ?? 0,
    itemId: line.itemId ?? "",
    sku: line.sku ?? "",
    unitCost: money(line.unitCost),
    marginPercent: money(line.marginPercent),
    sellPrice: money(line.sellPrice),
    discountKind: isGrDiscountKind(line.discountKind) ? line.discountKind : "percent",
    discountValue: money(line.discountValue),
  }
}

export function resolveVendorId(vendorId: string | undefined, vendorName: string): string {
  if (vendorId) return vendorId
  return findVendorByIdOrName(vendorName)?.id ?? ""
}

export function poKeyFor(po: PurchaseOrder): string {
  return `${po.id}::${po.number}`
}

export function resolvePoLink(poKey: string): { poId: string; poNumber: string } {
  if (!poKey || poKey === GR_NONE_PO) return { poId: "", poNumber: "" }
  const [poId, ...rest] = poKey.split("::")
  const poNumber = rest.join("::")
  if (!poId || !poNumber) return { poId: "", poNumber: "" }
  return { poId, poNumber }
}

/**
 * Kolom navigasi keyboard (pola erp-master create GRN).
 * Baris kosong di bawah memakai "add-sku" / "add-name".
 */
export const GR_LINE_NAV_COLS = [
  "sku",
  "name",
  "unit",
  "unitCost",
  "margin",
  "sellPrice",
  "received",
  "discount",
] as const

export type GrLineNavCol = (typeof GR_LINE_NAV_COLS)[number]

export const GR_ADD_ROW_COLS = ["add-sku", "add-name"] as const
export type GrAddRowCol = (typeof GR_ADD_ROW_COLS)[number]

export function grCellSelector(row: number, col: GrLineNavCol | GrAddRowCol): string {
  return `[data-gr-cell="${row}:${col}"]`
}
