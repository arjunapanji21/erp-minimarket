import { purchasePostingBlockedReason } from "@/lib/collection-write-policy"
import { isSeedBlank } from "@/lib/seed-profile"
import {
  adjustInventoryQuantity,
  factorToBase,
  findInventoryItemBySku,
  loadInventory,
  persistInventory,
  priceForUnit,
  toBaseQuantity,
  type InventoryItem,
} from "@/lib/inventory-store"
import { marginFromCostAndSell } from "@/lib/gr-pricing"
import {
  loadValuationStore,
  movingAverageCost,
  persistValuationCostPatch,
  unitCostFor,
  unwindMovingAverageCost,
} from "@/lib/valuation-store"
import {
  loadMovementStore,
  persistMovementStore,
  purchaseInMovementsFor,
  purchaseOutMovementsFor,
} from "@/lib/movement-store"
import {
  applyPoReceiptProgress,
  listReceivablePosForGr,
  loadPoStore,
  persistPoStore,
  type PurchaseOrder,
} from "@/lib/po-store"
import { normalizeUnitCode } from "@/lib/unit-master-store"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { businessDate } from "@/lib/business-day"
import {
  clampPurchaseTaxRate,
  inventoryUnitCost,
  isGrPurchaseTaxMode,
  type GrPurchaseTaxMode,
} from "@/lib/gr-purchase-tax"
import { loadTaxSettings } from "@/lib/tax-settings"
import { nextDocNumber, rememberDocNumbers } from "@/lib/doc-number"
import {
  grNetCostLines,
  normalizeGrDiscount,
  validateGrDiscounts,
  type GrDiscountKind,
} from "@/lib/gr-discount"

export const GR_STORAGE_KEY = "starter.procurement.gr"

/**
 * `cancelled` = a draft that was cancelled (no stock/ledger effect).
 * `reversed` = a posted receipt that was reversed: stock, GL, payment and AP bill are all reversed
 * with counter-entries; the document stays as the audit trail and can never be deleted.
 */
export type GrStatus = "draft" | "posted" | "cancelled" | "reversed"

/** Status invoice pembelian terkait GR — menggerakkan posting ke Utang Usaha. */
export type GrInvoiceStatus = "none" | "unpaid" | "partial" | "paid"

export type { GrPurchaseTaxMode }

/** Sumber dana untuk DP / pelunasan saat penerimaan barang. */
export type GrPaidFromKind = "cash" | "bank"

export function isGrPaidFromKind(value: unknown): value is GrPaidFromKind {
  return value === "cash" || value === "bank"
}

/**
 * #223: how a receipt without an AP bill (invoiceStatus `none`) is booked.
 * - cash: paid in cash outside a bill → Dr Persediaan / Cr Kas
 * - bonus: free goods / supplier bonus → Dr Persediaan / Cr Pendapatan Lain-lain
 * - consignment: goods on consignment (not owned) → no journal
 */
export type GrNoBillTreatment = "cash" | "bonus" | "consignment"

export const GR_NO_BILL_TREATMENTS: { value: GrNoBillTreatment; label: string; hint: string }[] = [
  { value: "cash", label: "Dibayar tunai", hint: "Persediaan bertambah, Kas berkurang senilai barang." },
  { value: "bonus", label: "Barang bonus / gratis", hint: "Persediaan bertambah, dicatat sebagai Pendapatan Lain-lain." },
  { value: "consignment", label: "Barang titipan (konsinyasi)", hint: "Stok bertambah tanpa jurnal — barang bukan milik toko." },
]

export function isGrNoBillTreatment(value: unknown): value is GrNoBillTreatment {
  return value === "cash" || value === "bonus" || value === "consignment"
}

export type GrLine = {
  id: string
  poLineId: string
  description: string
  unit: string
  orderedQty: number
  receivedQty: number
  /** Link ke Item Master — wajib untuk baris dengan qty diterima > 0 saat post. */
  itemId?: string
  sku?: string
  /**
   * Harga modal per satuan baris (unit di atas). Saat posting → COGS satuan dasar
   * di valuation store (dibagi faktor konversi bila satuan ≠ dasar).
   */
  unitCost?: number
  /** Margin % atas harga modal (informasi + hitung harga jual). */
  marginPercent?: number
  /**
   * Harga jual per satuan baris. Saat posting → update Item Master / konversi
   * (POS membaca sellPrice dari master).
   */
  sellPrice?: number
  /** Diskon baris: percent (% nilai baris) atau fixed (Rp untuk seluruh baris). */
  discountKind?: GrDiscountKind
  discountValue?: number
}

/** #224: one purchase return (retur pembelian / nota debet) against a posted GR. */
export type GrReturn = {
  id: string
  /** e.g. RB-GR-4001-1 — also the GL idempotency tag. */
  number: string
  date: string
  reason: string
  lines: Array<{ lineId: string; qty: number }>
  /** Value of the returned goods at the GR's bill price (incl. PPN when applicable). */
  amount: number
  createdAt: string
}

/** Snapshot of a superseded revision (kept for the "Riwayat revisi" list). */
export type GrRevisionRecord = {
  /** The revision that was replaced (1 = the original posting). */
  revision: number
  revisedAt: string
  revisedBy: string
  reason: string
  vendor: string
  date: string
  /** Receipt total (bill value) of the replaced revision. */
  total: number
  /** DP / paid at receipt of the replaced revision. */
  paid: number
  lines: Array<{
    description: string
    sku?: string
    unit: string
    qty: number
    unitCost?: number
    discountKind?: GrDiscountKind
    discountValue?: number
  }>
}

export type GoodsReceipt = {
  id: string
  number: string
  poId: string
  poNumber: string
  vendor: string
  /** Link ke Manajemen Vendor (`vnd_…`). */
  vendorId?: string
  date: string
  status: GrStatus
  /** none = jangan buat tagihan AP; unpaid/partial/paid = hubungkan ke Utang Usaha. */
  invoiceStatus?: GrInvoiceStatus
  /** Nilai tagihan (wajib untuk langsung tanpa harga PO, atau override). */
  invoiceAmount?: number
  /** DP / sudah dibayar saat terima (status partial/paid). */
  invoiceAmountPaid?: number
  /** Dibayar dari Kas atau Bank untuk DP / pelunasan saat terima (default kas). */
  paidFromKind?: GrPaidFromKind
  /** #223: booking for `invoiceStatus: none` (default cash). */
  noBillTreatment?: GrNoBillTreatment
  /**
   * PPN pembelian pada dokumen ini (bukan PPN penjualan POS).
   * Default `none`. Include/exclude menghitung DPP + PPN dari harga modal × qty.
   */
  purchaseTaxMode?: GrPurchaseTaxMode
  /** Tarif PPN pembelian % (dipakai bila mode ≠ none). */
  purchaseTaxPercent?: number
  /** Diskon akhir dokumen (setelah diskon baris, sebelum PPN); dibagi pro rata ke HPP baris. */
  discountKind?: GrDiscountKind
  discountValue?: number
  lines: GrLine[]
  notes?: string
  /** #224: purchase returns posted against this receipt. */
  returns?: GrReturn[]
  /** Revision counter (absent = 1). Journals of revision n ≥ 2 are tagged `#rn` (see `grTagNumber`). */
  revision?: number
  /** Summaries of the revisions this one replaced, oldest first. */
  revisions?: GrRevisionRecord[]
  /** Set when `status` is `reversed`. */
  reversedAt?: string
  reversedBy?: string
  reversalReason?: string
  updatedAt: string
}

export type GrStore = {
  receipts: GoodsReceipt[]
}

export type GrSummary = {
  draftCount: number
  pendingPoCount: number
  postedThisMonthCount: number
}

export const GR_STATUSES: {
  label: string
  value: GrStatus
}[] = [
  { label: "Draft", value: "draft" },
  { label: "Terposting", value: "posted" },
  { label: "Dibatalkan", value: "cancelled" },
  { label: "Dibalik (dibatalkan)", value: "reversed" },
]

export function grStatusLabel(status: GrStatus): string {
  return GR_STATUSES.find((item) => item.value === status)?.label ?? status
}

function today(): string {
  return businessDate(new Date())
}

function nowIso(): string {
  return new Date().toISOString()
}

function createGrId(): string {
  return `gr_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function createLineId(): string {
  return `grl_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function isGrStatus(value: unknown): value is GrStatus {
  return value === "draft" || value === "posted" || value === "cancelled" || value === "reversed"
}

function isGrInvoiceStatus(value: unknown): value is GrInvoiceStatus {
  return (
    value === "none" ||
    value === "unpaid" ||
    value === "partial" ||
    value === "paid"
  )
}

export const GR_INVOICE_STATUSES: {
  label: string
  value: GrInvoiceStatus
}[] = [
  { label: "Tanpa tagihan utang", value: "none" },
  { label: "Belum lunas (utang)", value: "unpaid" },
  { label: "Sebagian dibayar", value: "partial" },
  { label: "Lunas", value: "paid" },
]

export function grInvoiceStatusLabel(status: GrInvoiceStatus): string {
  return GR_INVOICE_STATUSES.find((item) => item.value === status)?.label ?? status
}

function isSameMonth(dateStr: string, reference = new Date()): boolean {
  const date = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(date.getTime())) return false
  return (
    date.getFullYear() === reference.getFullYear() &&
    date.getMonth() === reference.getMonth()
  )
}

/** #229: device-tagged, never-reused GR number (see `doc-number.ts`). */
export function nextGrNumber(receipts: GoodsReceipt[]): string {
  return nextDocNumber("GR", receipts.map((item) => item.number), 4000)
}

export function grReceivedSummary(receipt: GoodsReceipt): string {
  const received = receipt.lines.reduce(
    (sum, line) => sum + Math.max(0, line.receivedQty),
    0,
  )
  const ordered = receipt.lines.reduce(
    (sum, line) => sum + Math.max(0, line.orderedQty),
    0,
  )
  const receivedRounded = Number.isInteger(received)
    ? String(received)
    : received.toFixed(2)
  const orderedRounded = Number.isInteger(ordered)
    ? String(ordered)
    : ordered.toFixed(2)
  return `${receivedRounded} / ${orderedRounded}`
}

export function listReceivablePos(): PurchaseOrder[] {
  return listReceivablePosForGr()
}

/**
 * Qty already posted against each PO line (optionally excluding one GR).
 */
export function postedQtyByPoLine(
  receipts: GoodsReceipt[],
  poId: string,
  excludeReceiptId?: string,
): Map<string, number> {
  const map = new Map<string, number>()
  for (const receipt of receipts) {
    if (receipt.poId !== poId) continue
    if (receipt.status !== "posted") continue
    if (excludeReceiptId && receipt.id === excludeReceiptId) continue
    for (const line of receipt.lines) {
      const prev = map.get(line.poLineId) ?? 0
      map.set(line.poLineId, prev + Math.max(0, line.receivedQty))
    }
  }
  return map
}

export function remainingQtyForPoLine(
  orderedQty: number,
  alreadyPosted: number,
): number {
  return Math.max(0, orderedQty - Math.max(0, alreadyPosted))
}

export function isPoFullyReceived(
  po: PurchaseOrder,
  receipts: GoodsReceipt[],
  excludeReceiptId?: string,
): boolean {
  const posted = postedQtyByPoLine(receipts, po.id, excludeReceiptId)
  if (po.lines.length === 0) return false
  return po.lines.every((line) => {
    const got = posted.get(line.id) ?? 0
    return got >= line.quantity
  })
}

export function createSeedGrStore(): GrStore  {
  if (isSeedBlank()) return { receipts: [] }
  const receipts: GoodsReceipt[] = [
    {
      id: "gr_seed_01",
      number: "GR-4001",
      poId: "po_seed_02",
      poNumber: "PO-3002",
      vendor: "TechSource Asia",
      date: "2026-10-18",
      status: "posted",
      notes: "First shipment — 2 of 3 laptops. Docks outstanding.",
      lines: [
        {
          id: "grl_seed_01a",
          poLineId: "pol_seed_02a",
          description: 'Laptop 14" business',
          unit: "pcs",
          orderedQty: 3,
          receivedQty: 2,
        },
        {
          id: "grl_seed_01b",
          poLineId: "pol_seed_02b",
          description: "USB-C docking station",
          unit: "pcs",
          orderedQty: 3,
          receivedQty: 0,
        },
      ],
      updatedAt: "2026-10-18T14:20:00.000Z",
    },
    {
      id: "gr_seed_02",
      number: "GR-4002",
      poId: "po_seed_01",
      poNumber: "PO-3001",
      vendor: "PrintHouse Bali",
      date: "2026-10-19",
      status: "draft",
      notes: "Awaiting warehouse confirmation before posting — Item Master linked.",
      lines: [
        {
          id: "grl_seed_02a",
          poLineId: "pol_seed_01a",
          description: "12oz paper cups",
          unit: "pcs",
          orderedQty: 500,
          receivedQty: 500,
          itemId: "inv_sup_cups",
          sku: "SUP-CUP-12",
        },
        {
          id: "grl_seed_02b",
          poLineId: "pol_seed_01b",
          description: "Butter croissant",
          unit: "pcs",
          orderedQty: 48,
          receivedQty: 48,
          itemId: "inv_food_croissant",
          sku: "FOOD-CRS-01",
        },
      ],
      updatedAt: "2026-10-19T11:00:00.000Z",
    },
    {
      id: "gr_seed_03",
      number: "GR-4003",
      poId: "po_seed_03",
      poNumber: "PO-3003",
      vendor: "SafetyFirst Supplies",
      date: "2026-10-19",
      status: "posted",
      notes: "Full PPE restock received.",
      lines: [
        {
          id: "grl_seed_03a",
          poLineId: "pol_seed_03a",
          description: "Safety gloves — nitrile L",
          unit: "box",
          orderedQty: 40,
          receivedQty: 40,
        },
        {
          id: "grl_seed_03b",
          poLineId: "pol_seed_03b",
          description: "Cable ties assortment",
          unit: "pack",
          orderedQty: 20,
          receivedQty: 20,
        },
      ],
      updatedAt: "2026-10-19T09:00:00.000Z",
    },
    {
      id: "gr_seed_04",
      number: "GR-4004",
      poId: "po_seed_01",
      poNumber: "PO-3001",
      vendor: "PrintHouse Bali",
      date: "2026-10-12",
      status: "cancelled",
      notes: "Wrong warehouse dock — cancelled and re-created as GR-4002.",
      lines: [
        {
          id: "grl_seed_04a",
          poLineId: "pol_seed_01a",
          description: "12oz paper cups",
          unit: "pcs",
          orderedQty: 500,
          receivedQty: 100,
          itemId: "inv_sup_cups",
          sku: "SUP-CUP-12",
        },
      ],
      updatedAt: "2026-10-12T16:30:00.000Z",
    },
  ]

  return { receipts }
}

function optionalPositiveMoney(raw: unknown): number | undefined {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return undefined
  return n
}

function normalizeLine(
  raw: Partial<GrLine> & { id?: string },
): GrLine | null {
  const description = String(raw.description || "").trim()
  if (!description) return null
  const itemId = raw.itemId ? String(raw.itemId).trim() : ""
  const sku = raw.sku ? String(raw.sku).trim() : ""
  const unitCost = optionalPositiveMoney(raw.unitCost)
  const marginPercent = optionalPositiveMoney(raw.marginPercent)
  const sellPrice = optionalPositiveMoney(raw.sellPrice)
  return {
    id: raw.id ? String(raw.id) : createLineId(),
    poLineId: String(raw.poLineId || "").trim() || createLineId(),
    description,
    unit: normalizeUnitCode(raw.unit, "pcs"),
    orderedQty: Math.max(0, Number(raw.orderedQty) || 0),
    receivedQty: Math.max(0, Number(raw.receivedQty) || 0),
    ...(itemId ? { itemId } : {}),
    ...(sku ? { sku } : {}),
    ...(unitCost !== undefined ? { unitCost } : {}),
    ...(marginPercent !== undefined ? { marginPercent } : {}),
    ...(sellPrice !== undefined ? { sellPrice } : {}),
    ...normalizeGrDiscount(raw.discountKind, raw.discountValue),
  }
}

/** Cocokkan baris GR/PO ke Item Master: itemId → SKU → nama. */
export function resolveInventoryForGrLine(
  line: Pick<GrLine, "itemId" | "sku" | "description">,
  items: InventoryItem[] = loadInventory(),
): InventoryItem | undefined {
  if (line.itemId) {
    const byId = items.find((item) => item.id === line.itemId)
    if (byId) return byId
  }
  if (line.sku) {
    const bySku = findInventoryItemBySku(items, line.sku)
    if (bySku) return bySku
  }
  const needle = line.description.trim().toLowerCase()
  if (!needle) return undefined
  return items.find((item) => {
    const name = item.name.toLowerCase()
    return name === needle || name.includes(needle) || needle.includes(name)
  })
}

function normalizeReceipt(
  raw: Partial<GoodsReceipt> & { id: string },
): GoodsReceipt | null {
  if (!raw.id || !raw.number) return null
  const lines = Array.isArray(raw.lines)
    ? raw.lines
        .map((line) => normalizeLine(line as Partial<GrLine> & { id?: string }))
        .filter((line): line is GrLine => Boolean(line))
    : []

  const invoiceAmount = Number(raw.invoiceAmount)
  const invoiceAmountPaid = Number(raw.invoiceAmountPaid)
  const purchaseTaxMode = isGrPurchaseTaxMode(raw.purchaseTaxMode)
    ? raw.purchaseTaxMode
    : "none"
  const purchaseTaxPercent = clampPurchaseTaxRate(Number(raw.purchaseTaxPercent) || 11)
  return {
    id: raw.id,
    number: String(raw.number).trim(),
    poId: String(raw.poId || "").trim(),
    poNumber: String(raw.poNumber || "").trim() || "—",
    vendor: String(raw.vendor || "").trim() || "Unknown",
    vendorId: raw.vendorId ? String(raw.vendorId).trim() : undefined,
    date: String(raw.date || today()).slice(0, 10),
    status: isGrStatus(raw.status) ? raw.status : "draft",
    invoiceStatus: isGrInvoiceStatus(raw.invoiceStatus) ? raw.invoiceStatus : undefined,
    invoiceAmount:
      Number.isFinite(invoiceAmount) && invoiceAmount > 0 ? invoiceAmount : undefined,
    invoiceAmountPaid:
      Number.isFinite(invoiceAmountPaid) && invoiceAmountPaid > 0
        ? invoiceAmountPaid
        : undefined,
    paidFromKind: isGrPaidFromKind(raw.paidFromKind) ? raw.paidFromKind : undefined,
    noBillTreatment: isGrNoBillTreatment(raw.noBillTreatment) ? raw.noBillTreatment : undefined,
    purchaseTaxMode,
    purchaseTaxPercent: purchaseTaxMode === "none" ? undefined : purchaseTaxPercent,
    ...normalizeGrDiscount(raw.discountKind, raw.discountValue),
    lines,
    notes: raw.notes ? String(raw.notes).trim() : undefined,
    ...(Array.isArray(raw.returns) && raw.returns.length > 0
      ? { returns: raw.returns.map(normalizeReturn).filter((r): r is GrReturn => Boolean(r)) }
      : {}),
    ...(Number(raw.revision) > 1 ? { revision: Math.floor(Number(raw.revision)) } : {}),
    ...(Array.isArray(raw.revisions) && raw.revisions.length > 0
      ? { revisions: raw.revisions.map(normalizeRevisionRecord).filter((r): r is GrRevisionRecord => Boolean(r)) }
      : {}),
    ...(raw.status === "reversed"
      ? {
          reversedAt: raw.reversedAt ? String(raw.reversedAt) : undefined,
          reversedBy: raw.reversedBy ? String(raw.reversedBy) : undefined,
          reversalReason: raw.reversalReason ? String(raw.reversalReason) : undefined,
        }
      : {}),
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

function normalizeRevisionRecord(raw: Partial<GrRevisionRecord>): GrRevisionRecord | null {
  if (!raw || !Number.isFinite(Number(raw.revision))) return null
  return {
    revision: Math.max(1, Math.floor(Number(raw.revision))),
    revisedAt: String(raw.revisedAt || nowIso()),
    revisedBy: String(raw.revisedBy || ""),
    reason: String(raw.reason || ""),
    vendor: String(raw.vendor || ""),
    date: String(raw.date || today()).slice(0, 10),
    total: Math.max(0, Number(raw.total) || 0),
    paid: Math.max(0, Number(raw.paid) || 0),
    lines: Array.isArray(raw.lines)
      ? raw.lines.map((l) => ({
          description: String(l?.description || ""),
          ...(l?.sku ? { sku: String(l.sku) } : {}),
          unit: String(l?.unit || "pcs"),
          qty: Math.max(0, Number(l?.qty) || 0),
          ...(l?.unitCost !== undefined && Number.isFinite(Number(l.unitCost)) ? { unitCost: Number(l.unitCost) } : {}),
          ...normalizeGrDiscount(l?.discountKind, l?.discountValue),
        }))
      : [],
  }
}

function normalizeReturn(raw: Partial<GrReturn>): GrReturn | null {
  if (!raw || !raw.id || !raw.number) return null
  return {
    id: String(raw.id),
    number: String(raw.number),
    date: String(raw.date || today()).slice(0, 10),
    reason: String(raw.reason || ""),
    lines: Array.isArray(raw.lines)
      ? raw.lines
          .map((l) => ({ lineId: String(l?.lineId || ""), qty: Math.max(0, Number(l?.qty) || 0) }))
          .filter((l) => l.lineId && l.qty > 0)
      : [],
    amount: Math.max(0, Number(raw.amount) || 0),
    createdAt: String(raw.createdAt || nowIso()),
  }
}

export function persistGrStore(store: GrStore) {
  localStorage.setItem(GR_STORAGE_KEY, JSON.stringify(store))
  rememberDocNumbers("GR", store.receipts.map((item) => item.number))
  syncStorageKeyToNest(GR_STORAGE_KEY, store)
}

export function loadGrStore(): GrStore {
  try {
    const raw = localStorage.getItem(GR_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { receipts: [] }
      const seed = createSeedGrStore()
      persistGrStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<GrStore>
    const receipts = Array.isArray(parsed.receipts)
      ? parsed.receipts
          .map((row) =>
            normalizeReceipt(row as Partial<GoodsReceipt> & { id: string }),
          )
          .filter((item): item is GoodsReceipt => Boolean(item))
      : []

    if (receipts.length === 0) {
      if (isSeedBlank()) return { receipts: [] }
      const seed = createSeedGrStore()
      persistGrStore(seed)
      return seed
    }

    return { receipts }
  } catch {
    if (isSeedBlank()) return { receipts: [] }
    const seed = createSeedGrStore()
    persistGrStore(seed)
    return seed
  }
}

export function sortReceiptsNewestFirst(
  receipts: GoodsReceipt[],
): GoodsReceipt[] {
  return [...receipts].sort((a, b) => {
    const byDate = b.date.localeCompare(a.date)
    if (byDate !== 0) return byDate
    return b.number.localeCompare(a.number)
  })
}

export function summarizeGr(
  receipts: GoodsReceipt[],
  pendingPoCount: number,
): GrSummary {
  const draftCount = receipts.filter((item) => item.status === "draft").length
  const postedThisMonthCount = receipts.filter(
    (item) => item.status === "posted" && isSameMonth(item.updatedAt),
  ).length

  return {
    draftCount,
    pendingPoCount,
    postedThisMonthCount,
  }
}

export function linesFromPo(
  po: PurchaseOrder,
  alreadyPosted: Map<string, number>,
  inventory: InventoryItem[] = loadInventory(),
): GrLine[] {
  const valuation = loadValuationStore()
  return po.lines.map((line) => {
    const posted = alreadyPosted.get(line.id) ?? 0
    const remaining = remainingQtyForPoLine(line.quantity, posted)
    const matched = resolveInventoryForGrLine(
      {
        itemId: line.itemId,
        sku: line.sku,
        description: line.description,
      },
      inventory,
    )
    const unit = normalizeUnitCode(line.unit || matched?.unit, "pcs")
    const unitCost =
      Number(line.unitPrice) > 0
        ? Math.max(0, Number(line.unitPrice))
        : matched
          ? unitCostFor(valuation, matched) * factorToBase(matched, unit)
          : 0
    const sellPrice = matched ? priceForUnit(matched, unit) : 0
    const marginPercent =
      unitCost > 0 && sellPrice > 0 ? marginFromCostAndSell(unitCost, sellPrice) : 0
    return {
      id: createLineId(),
      poLineId: line.id,
      description: matched?.name ?? line.description,
      unit,
      orderedQty: line.quantity,
      receivedQty: remaining,
      ...(matched
        ? { itemId: matched.id, sku: matched.sku }
        : {
            ...(line.itemId ? { itemId: line.itemId } : {}),
            ...(line.sku ? { sku: line.sku } : {}),
          }),
      ...(unitCost > 0 ? { unitCost } : {}),
      ...(marginPercent > 0 ? { marginPercent } : {}),
      ...(sellPrice > 0 ? { sellPrice } : {}),
    }
  })
}

export function createGoodsReceipt(input: {
  number: string
  poId: string
  poNumber: string
  vendor: string
  vendorId?: string
  date: string
  status?: GrStatus
  invoiceStatus?: GrInvoiceStatus
  invoiceAmount?: number
  invoiceAmountPaid?: number
  paidFromKind?: GrPaidFromKind
  noBillTreatment?: GrNoBillTreatment
  purchaseTaxMode?: GrPurchaseTaxMode
  purchaseTaxPercent?: number
  lines: Array<{
    poLineId: string
    description: string
    unit: string
    orderedQty: number
    receivedQty: number
    itemId?: string
    sku?: string
    unitCost?: number
    marginPercent?: number
    sellPrice?: number
    discountKind?: GrDiscountKind
    discountValue?: number
  }>
  discountKind?: GrDiscountKind
  discountValue?: number
  notes?: string
}): GoodsReceipt | { error: string } {
  const number = input.number.trim()
  const vendor = input.vendor.trim()
  const poId = input.poId.trim()
  if (!number) return { error: "Nomor GR wajib diisi" }
  if (!vendor) return { error: "Vendor wajib diisi" }

  const lines: GrLine[] = []
  for (const line of input.lines) {
    const normalized = normalizeLine(line)
    if (!normalized) continue
    // GRN langsung (tanpa PO): ordered = received agar validasi posting konsisten.
    if (!poId && normalized.orderedQty <= 0 && normalized.receivedQty > 0) {
      normalized.orderedQty = normalized.receivedQty
    }
    lines.push(normalized)
  }
  if (lines.length === 0) {
    return { error: "Tambahkan minimal satu baris item" }
  }

  const hasReceive = lines.some((line) => line.receivedQty > 0)
  if (!hasReceive) {
    return { error: "Isi qty diterima pada minimal satu baris" }
  }
  const discountError = validateGrDiscounts(input)
  if (discountError) return { error: discountError }

  const invoiceAmount = Math.max(0, Number(input.invoiceAmount) || 0)
  const invoiceAmountPaid = Math.max(0, Number(input.invoiceAmountPaid) || 0)
  const purchaseTaxMode = isGrPurchaseTaxMode(input.purchaseTaxMode)
    ? input.purchaseTaxMode
    : "none"
  const purchaseTaxPercent = clampPurchaseTaxRate(Number(input.purchaseTaxPercent) || 11)
  return {
    id: createGrId(),
    number,
    poId,
    poNumber: poId ? input.poNumber.trim() || "—" : "—",
    vendor,
    vendorId: input.vendorId?.trim() || undefined,
    date: (input.date || today()).slice(0, 10),
    status: input.status ?? "draft",
    invoiceStatus: isGrInvoiceStatus(input.invoiceStatus) ? input.invoiceStatus : "none",
    invoiceAmount: invoiceAmount > 0 ? invoiceAmount : undefined,
    invoiceAmountPaid: invoiceAmountPaid > 0 ? invoiceAmountPaid : undefined,
    paidFromKind: isGrPaidFromKind(input.paidFromKind) ? input.paidFromKind : undefined,
    noBillTreatment: isGrNoBillTreatment(input.noBillTreatment) ? input.noBillTreatment : undefined,
    purchaseTaxMode,
    purchaseTaxPercent: purchaseTaxMode === "none" ? undefined : purchaseTaxPercent,
    ...normalizeGrDiscount(input.discountKind, input.discountValue),
    lines,
    notes: input.notes?.trim() || undefined,
    updatedAt: nowIso(),
  }
}

export type GrEditInput = {
  number: string
  poId: string
  poNumber: string
  vendor: string
  vendorId?: string
  date: string
  invoiceStatus?: GrInvoiceStatus
  invoiceAmount?: number
  invoiceAmountPaid?: number
  paidFromKind?: GrPaidFromKind
  noBillTreatment?: GrNoBillTreatment
  purchaseTaxMode?: GrPurchaseTaxMode
  purchaseTaxPercent?: number
  lines: Array<{
    id?: string
    poLineId: string
    description: string
    unit: string
    orderedQty: number
    receivedQty: number
    itemId?: string
    sku?: string
    unitCost?: number
    marginPercent?: number
    sellPrice?: number
    discountKind?: GrDiscountKind
    discountValue?: number
  }>
  discountKind?: GrDiscountKind
  discountValue?: number
  notes?: string
}

/** Validate edit input and return `existing` with the new content (status/revision untouched). */
export function applyGrEditInput(
  store: GrStore,
  existing: GoodsReceipt,
  input: GrEditInput,
): GoodsReceipt | { error: string } {
  const id = existing.id
  const number = input.number.trim()
  const vendor = input.vendor.trim()
  const poId = input.poId.trim()
  if (!number) return { error: "Nomor GR wajib diisi" }
  if (!vendor) return { error: "Vendor wajib diisi" }

  const duplicate = store.receipts.some(
    (item) =>
      item.id !== id &&
      item.number.trim().toLowerCase() === number.toLowerCase(),
  )
  if (duplicate) return { error: "Nomor GR sudah dipakai" }

  const lines: GrLine[] = []
  for (const line of input.lines) {
    const normalized = normalizeLine(line)
    if (!normalized) continue
    if (!poId && normalized.orderedQty <= 0 && normalized.receivedQty > 0) {
      normalized.orderedQty = normalized.receivedQty
    }
    lines.push(normalized)
  }
  if (lines.length === 0) {
    return { error: "Tambahkan minimal satu baris item" }
  }

  const hasReceive = lines.some((line) => line.receivedQty > 0)
  if (!hasReceive) {
    return { error: "Isi qty diterima pada minimal satu baris" }
  }
  const discountError = validateGrDiscounts(input)
  if (discountError) return { error: discountError }

  const invoiceAmount = Math.max(0, Number(input.invoiceAmount) || 0)
  const invoiceAmountPaid = Math.max(0, Number(input.invoiceAmountPaid) || 0)
  const purchaseTaxMode = isGrPurchaseTaxMode(input.purchaseTaxMode)
    ? input.purchaseTaxMode
    : "none"
  const purchaseTaxPercent = clampPurchaseTaxRate(Number(input.purchaseTaxPercent) || 11)
  return {
    ...existing,
    number,
    poId,
    poNumber: poId ? input.poNumber.trim() || "—" : "—",
    vendor,
    vendorId: input.vendorId?.trim() || undefined,
    date: (input.date || today()).slice(0, 10),
    invoiceStatus: isGrInvoiceStatus(input.invoiceStatus)
      ? input.invoiceStatus
      : existing.invoiceStatus ?? "none",
    invoiceAmount: invoiceAmount > 0 ? invoiceAmount : undefined,
    invoiceAmountPaid: invoiceAmountPaid > 0 ? invoiceAmountPaid : undefined,
    paidFromKind: isGrPaidFromKind(input.paidFromKind) ? input.paidFromKind : undefined,
    noBillTreatment: isGrNoBillTreatment(input.noBillTreatment)
      ? input.noBillTreatment
      : existing.noBillTreatment,
    purchaseTaxMode,
    purchaseTaxPercent:
      purchaseTaxMode === "none" ? undefined : purchaseTaxPercent,
    discountKind: undefined,
    discountValue: undefined,
    ...normalizeGrDiscount(input.discountKind, input.discountValue),
    lines,
    notes: input.notes?.trim() || undefined,
    updatedAt: nowIso(),
  }
}

export function updateGoodsReceipt(
  store: GrStore,
  id: string,
  input: GrEditInput,
): GrStore | { error: string } {
  const existing = store.receipts.find((item) => item.id === id)
  if (!existing) return { error: "Penerimaan barang tidak ditemukan" }
  if (existing.status !== "draft") {
    return { error: "Hanya penerimaan draf yang bisa diubah" }
  }
  const next = applyGrEditInput(store, existing, input)
  if ("error" in next) return next
  return { receipts: store.receipts.map((item) => (item.id === id ? next : item)) }
}

export function deleteGoodsReceipt(
  store: GrStore,
  id: string,
  opts: { hasPostings?: boolean } = {},
): GrStore | { error: string } {
  const existing = store.receipts.find((item) => item.id === id)
  if (!existing) return { error: "Penerimaan barang tidak ditemukan" }
  if (existing.status === "posted") {
    return { error: "Penerimaan yang sudah diposting tidak bisa dihapus" }
  }
  if (existing.status === "reversed") {
    return { error: "Penerimaan yang sudah dibalik tidak bisa dihapus — dokumennya adalah jejak jurnal pembalik." }
  }
  if (existing.status === "cancelled" && opts.hasPostings) {
    return { error: "Penerimaan ini sudah punya jurnal — tidak bisa dihapus agar jejak audit tetap ada." }
  }
  return {
    receipts: store.receipts.filter((item) => item.id !== id),
  }
}

export type PostGoodsReceiptResult =
  | {
      store: GrStore
      stockLines: number
      baseUnitsAdded: number
    }
  | { error: string }

/** Discounted unit cost (per line unit) by GR line id; see `grNetCostLines`. */
function grNetUnitCostByLine(receipt: GoodsReceipt): Map<string, number | undefined> {
  return new Map(grNetCostLines(receipt).map((line) => [line.id, line.unitCost]))
}

function applyStockFromReceipt(
  receipt: GoodsReceipt,
  direction: 1 | -1,
  opts: { notes?: string; reversalOf?: string } = {},
): { error?: string; stockLines: number; baseUnits: number } {
  const inventory = loadInventory()
  // Indeks id sekali + perubahan dikumpulkan lalu diterapkan sekali (katalog 25k SKU:
  // sebelumnya find+map penuh per baris = O(baris × SKU)); hanya baris berubah yang disimpan.
  const byId = new Map<string, InventoryItem>()
  for (const row of inventory) byId.set(row.id, row)
  const changed = new Map<string, InventoryItem>()
  let stockLines = 0
  let baseUnits = 0
  const movementLines: Array<{
    itemId: string
    sku: string
    name: string
    unit: string
    quantity: number
    unitCost?: number
    reversalOf?: string
    grRevision?: number
  }> = []
  const pkp = direction > 0 ? loadTaxSettings().pkp : false
  // FIFO layer cost is net of the line discount and the line's share of the final discount.
  const netCost = direction > 0 ? grNetUnitCostByLine(receipt) : null

  for (const line of receipt.lines) {
    if (line.receivedQty <= 0) continue
    const resolved =
      (line.itemId ? byId.get(line.itemId) : undefined) ?? resolveInventoryForGrLine(line, inventory)
    // Baris GR berikutnya untuk item yang sama harus melihat stok yang sudah disesuaikan.
    const item = resolved ? (changed.get(resolved.id) ?? resolved) : undefined
    if (!item) {
      return {
        error: `Tautkan Master Item untuk "${line.description}" sebelum posting (stok tidak bisa diperbarui tanpanya).`,
        stockLines: 0,
        baseUnits: 0,
      }
    }
    const baseQty = toBaseQuantity(item, line.receivedQty, line.unit)
    if (baseQty <= 0) continue
    // Izinkan hasil negatif saat reverse (stok boleh minus setelah jual dulu).
    changed.set(item.id, adjustInventoryQuantity(item, direction * baseQty))
    stockLines += 1
    baseUnits += baseQty
    // FIFO layer cost of this receipt (per base unit, #222 PPN treatment). A line without a
    // price sends no cost: the master then uses the latest known purchase cost.
    const factor = factorToBase(item, line.unit)
    const lineCost = netCost?.get(line.id) ?? line.unitCost
    const unitCost =
      direction > 0 && lineCost != null && lineCost >= 0 && factor > 0
        ? Math.max(0, inventoryUnitCost(lineCost, receipt.purchaseTaxMode, receipt.purchaseTaxPercent, pkp) / factor)
        : undefined
    movementLines.push({
      itemId: item.id,
      sku: item.sku,
      name: item.name,
      unit: item.unit,
      quantity: baseQty,
      ...(unitCost !== undefined ? { unitCost } : {}),
      ...(direction < 0 && opts.reversalOf ? { reversalOf: opts.reversalOf } : {}),
      ...(direction > 0 && (receipt.revision ?? 1) > 1 ? { grRevision: receipt.revision } : {}),
    })
  }

  if (movementLines.length > 0) {
    const movementStore = loadMovementStore()
    const entries =
      direction > 0
        ? purchaseInMovementsFor({
            date: receipt.date,
            refNumber: receipt.number,
            refId: receipt.id,
            notes: opts.notes ?? `Goods receipt ${receipt.number}`,
            lines: movementLines,
          })
        : purchaseOutMovementsFor({
            date: today(),
            refNumber: receipt.number,
            refId: receipt.id,
            notes: opts.notes ?? `Pembalik ${receipt.number}`,
            lines: movementLines,
          })
    persistMovementStore({
      ...movementStore,
      movements: [...entries, ...movementStore.movements],
    })
    if (direction > 0) {
      // B4: if these units fill negative stock, the master returns actual − booked HPP; the
      // correction is journaled once (no-op when there was no negative stock).
      void import("@/lib/fifo-cost-client").then((m) => {
        m.queueFifoJournal({
          kind: "deficit-correction",
          id: `fifo-minus-${receipt.id}-${entries[0]?.id ?? ""}`,
          ref: receipt.number,
          date: receipt.date,
          movements: entries,
        })
        void m.flushFifoJournals()
      })
    }
  }

  const next = changed.size > 0 ? inventory.map((row) => changed.get(row.id) ?? row) : inventory
  if (stockLines > 0 && !persistInventory(next, { dirtyIds: [...changed.keys()] })) {
    return {
      error: "Gagal menyimpan persediaan setelah pembaruan stok penerimaan barang.",
      stockLines: 0,
      baseUnits: 0,
    }
  }

  return { stockLines, baseUnits }
}

function hasAnyPostedQty(receipts: GoodsReceipt[], poId: string): boolean {
  const map = postedQtyByPoLine(receipts, poId)
  for (const qty of map.values()) {
    if (qty > 0) return true
  }
  return false
}

/** Re-count a PO's received/open state after a receipt of it changed (no-op without a PO). */
export function syncPoAfterGrReceipts(store: GrStore, poId: string): void {
  if (poId) syncPoAfterGr(store, poId)
}

function syncPoAfterGr(store: GrStore, poId: string): void {
  try {
    const poStore = loadPoStore()
    const po = poStore.orders.find((item) => item.id === poId)
    if (!po) return
    if (
      po.status === "sent" ||
      po.status === "partial" ||
      po.status === "received"
    ) {
      const fully = isPoFullyReceived(po, store.receipts)
      const anyPosted = hasAnyPostedQty(store.receipts, poId)
      const synced = applyPoReceiptProgress(poStore, po.id, fully, anyPosted)
      if (!("error" in synced)) {
        persistPoStore(synced)
      }
    }
  } catch {
    // PO sync is best-effort
  }
}

/**
 * #229: GR numbers are allocated per device (max+1). The number is also the idempotency tag of the
 * GL/AP postings, so two live receipts sharing a number would silently lose the second journal.
 */
export function isGrNumberTaken(store: GrStore, number: string, exceptId?: string): boolean {
  const key = number.trim().toLowerCase()
  if (!key) return false
  return store.receipts.some(
    (item) =>
      item.id !== exceptId &&
      item.status !== "cancelled" &&
      item.number.trim().toLowerCase() === key,
  )
}

/** PO-linked receipts: received ≤ ordered and ≤ what is still open on the PO (excluding this receipt). */
export function poQtyLimitError(store: GrStore, receipt: GoodsReceipt): string | null {
  if (!receipt.poId) return null
  for (const line of receipt.lines) {
    if (line.orderedQty > 0 && line.receivedQty > line.orderedQty) {
      return `Qty diterima "${line.description}" melebihi qty dipesan`
    }
  }
  const already = postedQtyByPoLine(store.receipts, receipt.poId, receipt.id)
  for (const line of receipt.lines) {
    const posted = already.get(line.poLineId) ?? 0
    const remaining = remainingQtyForPoLine(line.orderedQty, posted)
    if (line.receivedQty > remaining) {
      return `Qty diterima "${line.description}" melebihi sisa PO (${remaining})`
    }
  }
  return null
}

/** Every received line must resolve to an Item Master row; stamps itemId/sku/unit on the lines. */
export function stampLinesWithItems(
  lines: GrLine[],
  inventory: InventoryItem[],
): { lines: GrLine[] } | { error: string } {
  const stamped: GrLine[] = []
  for (const line of lines) {
    if (line.receivedQty <= 0) {
      stamped.push(line)
      continue
    }
    const item = resolveInventoryForGrLine(line, inventory)
    if (!item) {
      return { error: `Tautkan Item Master untuk "${line.description}" sebelum posting.` }
    }
    stamped.push({
      ...line,
      itemId: item.id,
      sku: item.sku,
      description: line.description || item.name,
      unit: normalizeUnitCode(line.unit, item.unit),
    })
  }
  return { lines: stamped }
}

export function postGoodsReceipt(
  store: GrStore,
  id: string,
  opts: {
    /** #229: true when journals already carry this GR number (e.g. a deleted, reversed GR). */
    numberHasJournal?: (number: string) => boolean
  } = {},
): PostGoodsReceiptResult {
  // Cashier PC: only an owner/admin/manager login posts purchases (master refuses a kasir login).
  const blocked = purchasePostingBlockedReason()
  if (blocked) return { error: blocked }
  const existing = store.receipts.find((item) => item.id === id)
  if (!existing) return { error: "Penerimaan barang tidak ditemukan" }
  if (existing.status !== "draft") {
    return { error: "Hanya penerimaan draf yang bisa diposting" }
  }
  if (existing.lines.length === 0) {
    return { error: "Tambahkan minimal satu baris sebelum posting" }
  }
  const hasReceive = existing.lines.some((line) => line.receivedQty > 0)
  if (!hasReceive) {
    return { error: "Isi qty diterima pada minimal satu baris" }
  }
  if (isGrNumberTaken(store, existing.number, existing.id) || opts.numberHasJournal?.(existing.number)) {
    return {
      error: `Nomor ${existing.number} sudah dipakai penerimaan lain. Ubah nomor GR sebelum posting agar jurnal tidak bentrok.`,
    }
  }

  const limitError = poQtyLimitError(store, existing)
  if (limitError) return { error: limitError }

  // Resolve & stamp item links before stock apply (persist on receipt).
  const inventory = loadInventory()
  const stampedLines = stampLinesWithItems(existing.lines, inventory)
  if ("error" in stampedLines) return { error: stampedLines.error }

  const stamped: GoodsReceipt = { ...existing, lines: stampedLines.lines }
  const stock = applyStockFromReceipt(stamped, 1)
  if (stock.error) return { error: stock.error }

  // COGS + harga jual master/POS (setelah stok berhasil). `inventory` = stok sebelum GR.
  applyPricingFromReceipt(stamped, inventory)

  const nextGr: GrStore = {
    receipts: store.receipts.map((item) =>
      item.id === id
        ? {
            ...stamped,
            status: "posted" as const,
            updatedAt: nowIso(),
          }
        : item,
    ),
  }

  if (existing.poId) syncPoAfterGr(nextGr, existing.poId)

  return {
    store: nextGr,
    stockLines: stock.stockLines,
    baseUnitsAdded: stock.baseUnits,
  }
}

export function cancelGoodsReceipt(
  store: GrStore,
  id: string,
): GrStore | { error: string } {
  const existing = store.receipts.find((item) => item.id === id)
  if (!existing) return { error: "Penerimaan barang tidak ditemukan" }
  if (existing.status !== "draft") {
    return { error: "Hanya penerimaan draf yang bisa dibatalkan" }
  }
  return {
    receipts: store.receipts.map((item) =>
      item.id === id
        ? { ...item, status: "cancelled" as const, updatedAt: nowIso() }
        : item,
    ),
  }
}

/**
 * Tag number of the journals/bills of a receipt revision: the receipt number for revision 1
 * (`[GRN-AP GRN-1]`), `GRN-1#r2` from revision 2 on (`[GRN-AP GRN-1#r2]`), so a revised receipt
 * posts new idempotent journals next to the reversed ones instead of colliding with them.
 */
export function grTagNumber(number: string, revision?: number): string {
  const rev = Math.floor(Number(revision) || 1)
  return rev > 1 ? `${number}#r${rev}` : number
}

/** `purchase_in` rows of one revision of a receipt (absent `grRevision` = revision 1). */
function purchaseInsOfRevision(receiptId: string, revision: number) {
  return loadMovementStore().movements.filter(
    (m) => m.transferId === receiptId && m.type === "purchase_in" && (m.grRevision ?? 1) === revision,
  )
}

/** Rows of this revision that were not yet reversed (= its stock is currently in). */
function pendingPurchaseIns(receiptId: string, revision: number) {
  const reversedIds = new Set(
    loadMovementStore()
      .movements.filter((m) => m.transferId === receiptId && m.type === "purchase_out" && m.reversalOf)
      .map((m) => m.reversalOf),
  )
  return purchaseInsOfRevision(receiptId, revision).filter((m) => !reversedIds.has(m.id))
}

/** Base-unit quantity per item that a receipt's lines add to stock. */
function expectedStockByItem(receipt: GoodsReceipt, inventory: InventoryItem[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const line of receipt.lines) {
    if (line.receivedQty <= 0) continue
    const item = resolveInventoryForGrLine(line, inventory)
    if (!item) continue
    const qty = toBaseQuantity(item, line.receivedQty, line.unit)
    if (qty > 0) out.set(item.id, (out.get(item.id) ?? 0) + qty)
  }
  return out
}

export type GrStockInResult =
  | { ok: true; receipt: GoodsReceipt; stockLines: number; baseUnits: number; alreadyDone: boolean }
  | { ok: false; error: string }

/**
 * Stock + cost + sell price of a revised receipt (the old revision was reversed first). Idempotent:
 * when the receipt already has un-reversed `purchase_in` rows its new stock is in, so a retried
 * revision does not add it twice.
 */
export function stockInRevisedReceipt(store: GrStore, receipt: GoodsReceipt): GrStockInResult {
  const limitError = poQtyLimitError(store, receipt)
  if (limitError) return { ok: false, error: limitError }
  const inventory = loadInventory()
  const stampedLines = stampLinesWithItems(receipt.lines, inventory)
  if ("error" in stampedLines) return { ok: false, error: stampedLines.error }
  const stamped: GoodsReceipt = { ...receipt, lines: stampedLines.lines }
  const revision = receipt.revision ?? 1
  const pendingIns = pendingPurchaseIns(receipt.id, revision)
  if (pendingIns.length > 0) {
    // An earlier, interrupted save already put this revision's stock in: only accept it when it
    // is exactly what the lines say now (otherwise the content changed between the two saves).
    const have = new Map<string, number>()
    for (const move of pendingIns) have.set(move.itemId, (have.get(move.itemId) ?? 0) + (Number(move.quantity) || 0))
    const want = expectedStockByItem(stamped, inventory)
    const same = have.size === want.size && [...want].every(([itemId, qty]) => Math.abs((have.get(itemId) ?? 0) - qty) < 1e-6)
    if (!same) {
      return {
        ok: false,
        error: "Revisi sebelumnya terhenti dengan isi barang yang berbeda dari sekarang. Simpan ulang dengan isi yang sama seperti percobaan pertama, atau batalkan penerimaan ini.",
      }
    }
    return { ok: true, receipt: stamped, stockLines: 0, baseUnits: 0, alreadyDone: true }
  }
  const stock = applyStockFromReceipt(stamped, 1, {
    notes: `Goods receipt ${receipt.number} (revisi ${receipt.revision ?? 1})`,
  })
  if (stock.error) return { ok: false, error: stock.error }
  applyPricingFromReceipt(stamped, inventory)
  return { ok: true, receipt: stamped, stockLines: stock.stockLines, baseUnits: stock.baseUnits, alreadyDone: false }
}

export type GrStockReversalResult =
  | { ok: true; stockLines: number; baseUnits: number; alreadyDone: boolean }
  | { ok: false; error: string }

/**
 * Take a posted receipt's stock and moving-average cost back out, once. Idempotent: every
 * counter movement carries `reversalOf` (the `purchase_in` it reverses), so a run that is repeated
 * after an interruption only reverses what is still pending. Does not touch status, AP or GL.
 */
export function reverseGrStockAndCost(receipt: GoodsReceipt): GrStockReversalResult {
  const revision = Math.floor(Number(receipt.revision) || 1)
  const marker = `gr:${receipt.id}#${revision}`
  const own = loadMovementStore().movements.filter((m) => m.transferId === receipt.id)
  const ins = purchaseInsOfRevision(receipt.id, revision)
  const reversedIds = new Set(own.filter((m) => m.type === "purchase_out" && m.reversalOf).map((m) => m.reversalOf))
  const pending = pendingPurchaseIns(receipt.id, revision)

  if (ins.length === 0) {
    // Original rows are gone (old data): reverse from the receipt lines once, marked by `marker`.
    if (reversedIds.has(marker)) return { ok: true, stockLines: 0, baseUnits: 0, alreadyDone: true }
    const stock = applyStockFromReceipt(receipt, -1, { notes: `Pembalik ${receipt.number}`, reversalOf: marker })
    if (stock.error) return { ok: false, error: stock.error }
    unwindReceiptCost(receipt)
    return { ok: true, stockLines: stock.stockLines, baseUnits: stock.baseUnits, alreadyDone: false }
  }
  if (pending.length === 0) return { ok: true, stockLines: 0, baseUnits: 0, alreadyDone: true }

  const inventory = loadInventory()
  const byId = new Map(inventory.map((row) => [row.id, row]))
  const changed = new Map<string, InventoryItem>()
  let baseUnits = 0
  for (const move of pending) {
    const item = changed.get(move.itemId) ?? byId.get(move.itemId)
    if (!item) {
      return {
        ok: false,
        error: `Item "${move.name}" tidak ditemukan di Item Master — pulihkan item itu dulu sebelum membalik penerimaan.`,
      }
    }
    const qty = Math.max(0, Number(move.quantity) || 0)
    if (qty <= 0) continue
    // Stock may go negative when the goods were already sold (same as before).
    changed.set(item.id, adjustInventoryQuantity(item, -qty))
    baseUnits += qty
  }
  const next = changed.size > 0 ? inventory.map((row) => changed.get(row.id) ?? row) : inventory
  if (changed.size > 0 && !persistInventory(next, { dirtyIds: [...changed.keys()] })) {
    return { ok: false, error: "Gagal menyimpan persediaan setelah pembalikan penerimaan barang." }
  }
  const entries = pending
    .filter((m) => Number(m.quantity) > 0)
    .flatMap((move) =>
      purchaseOutMovementsFor({
        date: today(),
        refNumber: receipt.number,
        refId: receipt.id,
        notes: `Pembalik ${receipt.number}`,
        lines: [
          {
            itemId: move.itemId,
            sku: move.sku,
            name: move.name,
            unit: move.unit,
            quantity: Number(move.quantity),
            reversalOf: move.id,
          },
        ],
      }),
    )
  const latest = loadMovementStore()
  persistMovementStore({ ...latest, movements: [...entries, ...latest.movements] })
  unwindReceiptCost(receipt)
  return { ok: true, stockLines: changed.size, baseUnits, alreadyDone: false }
}

/** Last step of a full reversal: the document becomes `reversed` (never deletable) and keeps who/why/when. */
export function markGoodsReceiptReversed(
  store: GrStore,
  id: string,
  info: { by: string; reason?: string },
): GrStore | { error: string } {
  const existing = store.receipts.find((item) => item.id === id)
  if (!existing) return { error: "Penerimaan barang tidak ditemukan" }
  if (existing.status !== "posted") {
    return { error: "Hanya penerimaan terposting yang bisa dibalik" }
  }
  const nextGr: GrStore = {
    receipts: store.receipts.map((item) =>
      item.id === id
        ? {
            ...item,
            status: "reversed" as const,
            reversedAt: nowIso(),
            reversedBy: info.by,
            reversalReason: info.reason?.trim() || undefined,
            updatedAt: nowIso(),
          }
        : item,
    ),
  }
  if (existing.poId) syncPoAfterGr(nextGr, existing.poId)
  return nextGr
}

/* ------------------------------------------------------------------ */
/* #224 Purchase return (retur pembelian)                              */
/* ------------------------------------------------------------------ */

/** Qty already returned per GR line id. */
export function returnedQtyByLine(receipt: GoodsReceipt): Map<string, number> {
  const map = new Map<string, number>()
  for (const ret of receipt.returns ?? []) {
    for (const line of ret.lines) map.set(line.lineId, (map.get(line.lineId) ?? 0) + line.qty)
  }
  return map
}

/** Qty still returnable per line (received − returned). */
export function returnableQty(receipt: GoodsReceipt, lineId: string): number {
  const line = receipt.lines.find((l) => l.id === lineId)
  if (!line) return 0
  return Math.max(0, line.receivedQty - (returnedQtyByLine(receipt).get(lineId) ?? 0))
}

/**
 * Value of returned qty at the bill price: Σ qty × unit cost, scaled by bill ÷ line total so
 * PPN (include/exclude) and an explicitly typed invoice amount are respected.
 */
export function grReturnValue(
  receipt: GoodsReceipt,
  lines: Array<{ lineId: string; qty: number }>,
  billAmount: number,
): number {
  // Discounted unit costs: a returned unit is worth what it really cost (line + final discount).
  const netLines = grNetCostLines(receipt)
  const lineGross = netLines.reduce(
    (sum, l) => sum + Math.max(0, l.receivedQty) * Math.max(0, Number(l.unitCost) || 0),
    0,
  )
  let returned = 0
  for (const r of lines) {
    const line = netLines.find((l) => l.id === r.lineId)
    if (!line) continue
    returned += r.qty * Math.max(0, Number(line.unitCost) || 0)
  }
  if (lineGross <= 0 || returned <= 0) return 0
  const scale = billAmount > 0 ? billAmount / lineGross : 1
  return Math.round(returned * scale * 100) / 100
}

export function nextReturnNumber(receipt: GoodsReceipt): string {
  return `RB-${receipt.number}-${(receipt.returns?.length ?? 0) + 1}`
}

export type PurchaseReturnResult =
  | { store: GrStore; receipt: GoodsReceipt; ret: GrReturn; stockLines: number }
  | { error: string }

/**
 * #224: take returned goods out of stock and record the return on the GR. Money (AP / Kas /
 * GL) is settled separately by `postPurchaseReturnToAp` in gr-ap-bridge.
 */
export function createPurchaseReturn(
  store: GrStore,
  id: string,
  input: { date?: string; reason: string; lines: Array<{ lineId: string; qty: number }>; billAmount: number },
): PurchaseReturnResult {
  const existing = store.receipts.find((item) => item.id === id)
  if (!existing) return { error: "Penerimaan barang tidak ditemukan" }
  if (existing.status !== "posted") return { error: "Retur hanya untuk penerimaan yang sudah diposting" }
  const reason = input.reason.trim()
  if (!reason) return { error: "Isi alasan retur" }
  const lines = input.lines
    .map((l) => ({ lineId: l.lineId, qty: Math.max(0, Number(l.qty) || 0) }))
    .filter((l) => l.qty > 0)
  if (lines.length === 0) return { error: "Isi qty retur pada minimal satu baris" }
  for (const l of lines) {
    const line = existing.lines.find((x) => x.id === l.lineId)
    if (!line) return { error: "Baris retur tidak ditemukan pada penerimaan" }
    const max = returnableQty(existing, l.lineId)
    if (l.qty > max + 1e-9) return { error: `Qty retur "${line.description}" melebihi sisa yang bisa diretur (${max})` }
  }

  const number = nextReturnNumber(existing)
  const stockReceipt: GoodsReceipt = {
    ...existing,
    number,
    lines: lines.map((l) => ({ ...existing.lines.find((x) => x.id === l.lineId)!, receivedQty: l.qty })),
  }
  const stock = applyStockFromReceipt(stockReceipt, -1, { notes: `Retur pembelian ${number} (GR ${existing.number})` })
  if (stock.error) return { error: stock.error }

  const ret: GrReturn = {
    id: `grr_${Math.random().toString(36).slice(2, 10)}`,
    number,
    date: (input.date || today()).slice(0, 10),
    reason,
    lines,
    amount: grReturnValue(existing, lines, input.billAmount),
    createdAt: nowIso(),
  }
  const receipt: GoodsReceipt = { ...existing, returns: [...(existing.returns ?? []), ret], updatedAt: nowIso() }
  return {
    store: { receipts: store.receipts.map((item) => (item.id === id ? receipt : item)) },
    receipt,
    ret,
    stockLines: stock.stockLines,
  }
}

/** Buat baris kosong untuk GRN langsung (tanpa PO). */
export function createManualGrLine(partial?: {
  description?: string
  unit?: string
  receivedQty?: number
  itemId?: string
  sku?: string
  unitCost?: number
  marginPercent?: number
  sellPrice?: number
}): GrLine {
  const receivedQty = Math.max(0, partial?.receivedQty ?? 0)
  const unitCost = optionalPositiveMoney(partial?.unitCost)
  const marginPercent = optionalPositiveMoney(partial?.marginPercent)
  const sellPrice = optionalPositiveMoney(partial?.sellPrice)
  return {
    id: createLineId(),
    poLineId: createLineId(),
    description: partial?.description?.trim() || "",
    unit: normalizeUnitCode(partial?.unit, "pcs"),
    orderedQty: receivedQty,
    receivedQty,
    ...(partial?.itemId ? { itemId: partial.itemId } : {}),
    ...(partial?.sku ? { sku: partial.sku } : {}),
    ...(unitCost !== undefined ? { unitCost } : {}),
    ...(marginPercent !== undefined ? { marginPercent } : {}),
    ...(sellPrice !== undefined ? { sellPrice } : {}),
  }
}

/**
 * Saat posting: tulis COGS (valuation) + update harga jual Item Master/POS.
 * Harga pada baris = per satuan baris; dikonversi ke satuan dasar bila perlu.
 */
/** Received base quantity and inventory value per item for lines that carry a unit cost. */
function receiptCostIn(
  receipt: GoodsReceipt,
  inventory: InventoryItem[],
): Map<string, { qty: number; value: number }> {
  const pkp = loadTaxSettings().pkp
  const byId = new Map(inventory.map((row) => [row.id, row]))
  const out = new Map<string, { qty: number; value: number }>()
  for (const line of grNetCostLines(receipt)) {
    if (line.receivedQty <= 0 || !line.itemId) continue
    const item = byId.get(line.itemId)
    if (!item || line.unitCost == null || line.unitCost < 0) continue
    const factor = factorToBase(item, line.unit)
    if (!(factor > 0)) continue
    // #222: inventory cost follows the PPN treatment (non-PKP: PPN is part of cost; PKP: DPP).
    // Discounts are already in `unitCost` (grNetCostLines).
    const costPerBase =
      inventoryUnitCost(line.unitCost, receipt.purchaseTaxMode, receipt.purchaseTaxPercent, pkp) / factor
    const qty = toBaseQuantity(item, line.receivedQty, line.unit)
    if (!(qty > 0)) continue
    const prev = out.get(item.id) ?? { qty: 0, value: 0 }
    out.set(item.id, { qty: prev.qty + qty, value: prev.value + qty * Math.max(0, costPerBase) })
  }
  return out
}

/** GR reversal: take the receipt's value back out of the moving-average HPP (#253 A6). */
function unwindReceiptCost(receipt: GoodsReceipt): void {
  const inventory = loadInventory()
  const valuation = loadValuationStore()
  const patch: Record<string, number> = {}
  for (const [itemId, layer] of receiptCostIn(receipt, inventory)) {
    const item = inventory.find((row) => row.id === itemId)
    if (!item) continue
    const current = unitCostFor(valuation, item)
    patch[itemId] = unwindMovingAverageCost(item.quantity, current, layer.qty, layer.value)
  }
  if (Object.keys(patch).length > 0) persistValuationCostPatch(patch)
}

function applyPricingFromReceipt(
  receipt: GoodsReceipt,
  inventoryBefore: InventoryItem[],
): { costsUpdated: number; pricesUpdated: number } {
  let pricesUpdated = 0
  const costPatch: Record<string, number> = {}
  let inventory = loadInventory()
  let inventoryDirty = false
  const inventoryDirtyIds = new Set<string>()

  // #253 A6: method "Rata-rata Tertimbang" → moving average over the stock before this GR.
  const valuation = loadValuationStore()
  const beforeById = new Map(inventoryBefore.map((row) => [row.id, row]))
  for (const [itemId, layer] of receiptCostIn(receipt, inventory)) {
    const before = beforeById.get(itemId)
    const current = before ? unitCostFor(valuation, before) : 0
    costPatch[itemId] = movingAverageCost(before?.quantity ?? 0, current, layer.qty, layer.value)
  }

  for (const line of receipt.lines) {
    if (line.receivedQty <= 0 || !line.itemId) continue
    const item = inventory.find((row) => row.id === line.itemId)
    if (!item) continue
    const factor = factorToBase(item, line.unit)

    if (line.sellPrice != null && line.sellPrice >= 0) {
      const needle = line.unit.trim().toLowerCase()
      const baseUnit = item.unit.trim().toLowerCase()
      if (!needle || needle === baseUnit) {
        if (item.sellPrice !== line.sellPrice) {
          inventory = inventory.map((row) =>
            row.id === item.id ? { ...row, sellPrice: line.sellPrice!, updatedAt: today() } : row,
          )
          inventoryDirty = true
          inventoryDirtyIds.add(item.id)
          pricesUpdated += 1
        }
      } else {
        const hasConv = item.conversions.some((c) => c.unit.trim().toLowerCase() === needle)
        const nextConversions = hasConv
          ? item.conversions.map((c) =>
              c.unit.trim().toLowerCase() === needle
                ? { ...c, sellPrice: line.sellPrice! > 0 ? line.sellPrice! : undefined }
                : c,
            )
          : [
              ...item.conversions,
              {
                unit: line.unit,
                factorToBase: factor > 0 ? factor : 1,
                ...(line.sellPrice! > 0 ? { sellPrice: line.sellPrice! } : {}),
              },
            ]
        inventory = inventory.map((row) =>
          row.id === item.id
            ? { ...row, conversions: nextConversions, updatedAt: today() }
            : row,
        )
        inventoryDirty = true
        inventoryDirtyIds.add(item.id)
        pricesUpdated += 1
      }
    }
  }

  const costsUpdated = Object.keys(costPatch).length
  if (costsUpdated > 0) persistValuationCostPatch(costPatch)
  if (inventoryDirty) persistInventory(inventory, { dirtyIds: [...inventoryDirtyIds] })
  return { costsUpdated, pricesUpdated }
}

export function canEditGr(status: GrStatus): boolean {
  return status === "draft"
}

export function canPostGr(status: GrStatus): boolean {
  return status === "draft"
}

export function canCancelGr(status: GrStatus): boolean {
  return status === "draft"
}

export function canReverseGr(status: GrStatus): boolean {
  return status === "posted"
}

/**
 * Only a draft, or a cancelled draft, may be deleted. A `reversed` receipt is the source of
 * journals and counter-entries, and an older cancelled receipt that already has journals
 * (`hasPostings`, e.g. cancelled before reversals were journaled) keeps its audit trail too.
 */
export function canDeleteGr(status: GrStatus, opts: { hasPostings?: boolean } = {}): boolean {
  if (status === "draft") return true
  if (status === "cancelled") return !opts.hasPostings
  return false
}
