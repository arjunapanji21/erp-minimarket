import { isSeedBlank } from "@/lib/seed-profile"
import {
  type CurrencyCode,
  CURRENCY_OPTIONS,
  formatMoney,
  loadCurrencySettings,
  roundMoney,
} from "@/lib/currency-settings"
import {
  loadPrStore,
  type PurchaseRequisition,
} from "@/lib/pr-store"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import {
  loadRfqStore,
  type RequestForQuotation,
} from "@/lib/rfq-store"
import { businessDate } from "@/lib/business-day"
import { nextDocNumber, rememberDocNumbers } from "@/lib/doc-number"

export const PO_STORAGE_KEY = "starter.procurement.po"

export type PoStatus =
  | "draft"
  | "sent"
  | "partial"
  | "received"
  | "closed"
  | "cancelled"

export type PoLine = {
  id: string
  description: string
  quantity: number
  unit: string
  unitPrice: number
  /** Optional link ke Item Master — dipakai GRN untuk mutasi stok. */
  itemId?: string
  sku?: string
}

export type PurchaseOrder = {
  id: string
  number: string
  vendor: string
  date: string
  status: PoStatus
  currency: CurrencyCode
  prId?: string
  prNumber?: string
  rfqId?: string
  rfqNumber?: string
  lines: PoLine[]
  notes?: string
  updatedAt: string
}

export type PoStore = {
  orders: PurchaseOrder[]
}

export type PoSummary = {
  openCount: number
  awaitingReceiptCount: number
  receivedThisMonthCount: number
}

export const PO_STATUSES: {
  label: string
  value: PoStatus
}[] = [
  { label: "Draft", value: "draft" },
  { label: "Terkirim", value: "sent" },
  { label: "Sebagian", value: "partial" },
  { label: "Diterima", value: "received" },
  { label: "Ditutup", value: "closed" },
  { label: "Dibatalkan", value: "cancelled" },
]

export function poStatusLabel(status: PoStatus): string {
  return PO_STATUSES.find((item) => item.value === status)?.label ?? status
}

export function formatPoMoney(
  amount: number,
  currency: CurrencyCode,
): string {
  const option =
    CURRENCY_OPTIONS.find((item) => item.code === currency) ??
    CURRENCY_OPTIONS[0]
  return formatMoney(amount, {
    code: currency,
    locale: option.defaultLocale,
  })
}

export function poLineTotal(line: PoLine): number {
  return Math.max(0, line.quantity) * Math.max(0, line.unitPrice)
}

export function poTotal(order: PurchaseOrder): number {
  const sum = order.lines.reduce((acc, line) => acc + poLineTotal(line), 0)
  return roundMoney(sum, { code: order.currency, locale: "" })
}

function today(): string {
  return businessDate(new Date())
}

function nowIso(): string {
  return new Date().toISOString()
}

function createPoId(): string {
  return `po_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function createLineId(): string {
  return `pol_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function isPoStatus(value: unknown): value is PoStatus {
  return (
    value === "draft" ||
    value === "sent" ||
    value === "partial" ||
    value === "received" ||
    value === "closed" ||
    value === "cancelled"
  )
}

function isCurrencyCode(value: unknown): value is CurrencyCode {
  return CURRENCY_OPTIONS.some((option) => option.code === value)
}

function isSameMonth(dateStr: string, reference = new Date()): boolean {
  const date = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(date.getTime())) return false
  return (
    date.getFullYear() === reference.getFullYear() &&
    date.getMonth() === reference.getMonth()
  )
}

/** #229: device-tagged, never-reused PO number (see `doc-number.ts`). */
export function nextPoNumber(orders: PurchaseOrder[]): string {
  return nextDocNumber("PO", orders.map((item) => item.number), 3000)
}

export function listApprovedPrsForPo(): PurchaseRequisition[] {
  try {
    const store = loadPrStore()
    return store.requisitions
      .filter((item) => item.status === "approved" || item.status === "ordered")
      .sort((a, b) => b.number.localeCompare(a.number))
  } catch {
    return []
  }
}

export function listAwardedRfqsForPo(): RequestForQuotation[] {
  try {
    const store = loadRfqStore()
    return store.rfqs
      .filter((item) => item.status === "awarded")
      .sort((a, b) => b.number.localeCompare(a.number))
  } catch {
    return []
  }
}

/** POs that can still receive goods (sent or partially received). */
export function listReceivablePosForGr(): PurchaseOrder[] {
  try {
    const store = loadPoStore()
    return store.orders
      .filter((item) => item.status === "sent" || item.status === "partial")
      .sort((a, b) => b.number.localeCompare(a.number))
  } catch {
    return []
  }
}

export function createSeedPoStore(): PoStore  {
  if (isSeedBlank()) return { orders: [] }
  const currency = loadCurrencySettings().code

  const orders: PurchaseOrder[] = [
    {
      id: "po_seed_01",
      number: "PO-3001",
      vendor: "PrintHouse Bali",
      date: "2026-10-10",
      status: "sent",
      currency,
      prId: "pr_seed_04",
      prNumber: "PR-1004",
      rfqId: "rfq_seed_04",
      rfqNumber: "RFQ-2004",
      notes: "Seeded retail restock — receive via Goods Receipt (links Item Master).",
      lines: [
        {
          id: "pol_seed_01a",
          description: "12oz paper cups",
          quantity: 500,
          unit: "pcs",
          unitPrice: 0.1,
          itemId: "inv_sup_cups",
          sku: "SUP-CUP-12",
        },
        {
          id: "pol_seed_01b",
          description: "Butter croissant",
          quantity: 48,
          unit: "pcs",
          unitPrice: 2.5,
          itemId: "inv_food_croissant",
          sku: "FOOD-CRS-01",
        },
      ],
      updatedAt: "2026-10-10T10:00:00.000Z",
    },
    {
      id: "po_seed_02",
      number: "PO-3002",
      vendor: "TechSource Asia",
      date: "2026-10-16",
      status: "partial",
      currency,
      prId: "pr_seed_02",
      prNumber: "PR-1002",
      notes: "Two laptops received; docks still outstanding.",
      lines: [
        {
          id: "pol_seed_02a",
          description: 'Laptop 14" business',
          quantity: 3,
          unit: "pcs",
          unitPrice: 1_120,
        },
        {
          id: "pol_seed_02b",
          description: "USB-C docking station",
          quantity: 3,
          unit: "pcs",
          unitPrice: 185,
        },
      ],
      updatedAt: "2026-10-18T14:20:00.000Z",
    },
    {
      id: "po_seed_03",
      number: "PO-3003",
      vendor: "SafetyFirst Supplies",
      date: "2026-10-12",
      status: "received",
      currency,
      notes: "PPE restock — fully received this month.",
      lines: [
        {
          id: "pol_seed_03a",
          description: "Safety gloves — nitrile L",
          quantity: 40,
          unit: "box",
          unitPrice: 17.5,
        },
        {
          id: "pol_seed_03b",
          description: "Cable ties assortment",
          quantity: 20,
          unit: "pack",
          unitPrice: 6,
        },
      ],
      updatedAt: "2026-10-19T09:00:00.000Z",
    },
    {
      id: "po_seed_04",
      number: "PO-3004",
      vendor: "Warehouse Pro",
      date: "2026-10-19",
      status: "draft",
      currency,
      notes: "Draft pallet wrap order",
      lines: [
        {
          id: "pol_seed_04a",
          description: "Pallet wrap film 500mm",
          quantity: 12,
          unit: "roll",
          unitPrice: 40,
        },
      ],
      updatedAt: "2026-10-19T16:00:00.000Z",
    },
    {
      id: "po_seed_05",
      number: "PO-3005",
      vendor: "OfficeNest",
      date: "2026-09-20",
      status: "closed",
      currency,
      notes: "Q3 stationery — closed after receipt",
      lines: [
        {
          id: "pol_seed_05a",
          description: "Copy paper A4 ream",
          quantity: 50,
          unit: "ream",
          unitPrice: 4.5,
        },
      ],
      updatedAt: "2026-09-28T11:00:00.000Z",
    },
    {
      id: "po_seed_06",
      number: "PO-3006",
      vendor: "IndoProtect",
      date: "2026-10-08",
      status: "cancelled",
      currency,
      notes: "Duplicate of PO-3003 — cancelled",
      lines: [
        {
          id: "pol_seed_06a",
          description: "Safety gloves — nitrile L",
          quantity: 40,
          unit: "box",
          unitPrice: 18,
        },
      ],
      updatedAt: "2026-10-09T08:30:00.000Z",
    },
  ]

  return { orders }
}

function normalizeLine(
  raw: Partial<PoLine> & { id?: string },
  currency: CurrencyCode,
): PoLine | null {
  const description = String(raw.description || "").trim()
  if (!description) return null
  const quantity = Math.max(0, Number(raw.quantity) || 0)
  const unitPrice = Math.max(
    0,
    roundMoney(Number(raw.unitPrice) || 0, {
      code: currency,
      locale: "",
    }),
  )
  const itemId = raw.itemId ? String(raw.itemId).trim() : ""
  const sku = raw.sku ? String(raw.sku).trim() : ""
  return {
    id: raw.id ? String(raw.id) : createLineId(),
    description,
    quantity,
    unit: String(raw.unit || "pcs").trim() || "pcs",
    unitPrice,
    ...(itemId ? { itemId } : {}),
    ...(sku ? { sku } : {}),
  }
}

function normalizeOrder(
  raw: Partial<PurchaseOrder> & { id: string },
): PurchaseOrder | null {
  if (!raw.id || !raw.number) return null
  const currency = isCurrencyCode(raw.currency)
    ? raw.currency
    : loadCurrencySettings().code
  const lines = Array.isArray(raw.lines)
    ? raw.lines
        .map((line) =>
          normalizeLine(line as Partial<PoLine> & { id?: string }, currency),
        )
        .filter((line): line is PoLine => Boolean(line))
    : []

  return {
    id: raw.id,
    number: String(raw.number).trim(),
    vendor: String(raw.vendor || "").trim() || "Unknown",
    date: String(raw.date || today()).slice(0, 10),
    status: isPoStatus(raw.status) ? raw.status : "draft",
    currency,
    prId: raw.prId ? String(raw.prId).trim() : undefined,
    prNumber: raw.prNumber ? String(raw.prNumber).trim() : undefined,
    rfqId: raw.rfqId ? String(raw.rfqId).trim() : undefined,
    rfqNumber: raw.rfqNumber ? String(raw.rfqNumber).trim() : undefined,
    lines,
    notes: raw.notes ? String(raw.notes).trim() : undefined,
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

export function persistPoStore(store: PoStore) {
  localStorage.setItem(PO_STORAGE_KEY, JSON.stringify(store))
  rememberDocNumbers("PO", store.orders.map((item) => item.number))
  syncStorageKeyToNest(PO_STORAGE_KEY, store)
}

export function loadPoStore(): PoStore {
  try {
    const raw = localStorage.getItem(PO_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { orders: [] }
      const seed = createSeedPoStore()
      persistPoStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<PoStore>
    const orders = Array.isArray(parsed.orders)
      ? parsed.orders
          .map((row) =>
            normalizeOrder(row as Partial<PurchaseOrder> & { id: string }),
          )
          .filter((item): item is PurchaseOrder => Boolean(item))
      : []

    if (orders.length === 0) {
      if (isSeedBlank()) return { orders: [] }
      const seed = createSeedPoStore()
      persistPoStore(seed)
      return seed
    }

    return { orders }
  } catch {
    if (isSeedBlank()) return { orders: [] }
    const seed = createSeedPoStore()
    persistPoStore(seed)
    return seed
  }
}

export function sortOrdersNewestFirst(
  orders: PurchaseOrder[],
): PurchaseOrder[] {
  return [...orders].sort((a, b) => {
    const byDate = b.date.localeCompare(a.date)
    if (byDate !== 0) return byDate
    return b.number.localeCompare(a.number)
  })
}

export function summarizePo(orders: PurchaseOrder[]): PoSummary {
  const open = orders.filter(
    (item) =>
      item.status === "draft" ||
      item.status === "sent" ||
      item.status === "partial",
  )
  const awaiting = orders.filter(
    (item) => item.status === "sent" || item.status === "partial",
  )
  const receivedThisMonth = orders.filter(
    (item) => item.status === "received" && isSameMonth(item.updatedAt),
  )

  return {
    openCount: open.length,
    awaitingReceiptCount: awaiting.length,
    receivedThisMonthCount: receivedThisMonth.length,
  }
}

export function createPurchaseOrder(input: {
  number: string
  vendor: string
  date: string
  status?: PoStatus
  currency: CurrencyCode
  prId?: string
  prNumber?: string
  rfqId?: string
  rfqNumber?: string
  lines: Array<{
    description: string
    quantity: number
    unit: string
    unitPrice: number
    itemId?: string
    sku?: string
  }>
  notes?: string
}): PurchaseOrder | { error: string } {
  const number = input.number.trim()
  const vendor = input.vendor.trim()
  if (!number) return { error: "Nomor PO wajib diisi" }
  if (!vendor) return { error: "Pemasok wajib diisi" }

  const currency = isCurrencyCode(input.currency)
    ? input.currency
    : loadCurrencySettings().code

  const lines: PoLine[] = []
  for (const line of input.lines) {
    const normalized = normalizeLine(line, currency)
    if (normalized) lines.push(normalized)
  }
  if (lines.length === 0) {
    return { error: "Tambahkan minimal satu baris item" }
  }

  return {
    id: createPoId(),
    number,
    vendor,
    date: (input.date || today()).slice(0, 10),
    status: input.status ?? "draft",
    currency,
    prId: input.prId?.trim() || undefined,
    prNumber: input.prNumber?.trim() || undefined,
    rfqId: input.rfqId?.trim() || undefined,
    rfqNumber: input.rfqNumber?.trim() || undefined,
    lines,
    notes: input.notes?.trim() || undefined,
    updatedAt: nowIso(),
  }
}

export function updatePurchaseOrder(
  store: PoStore,
  id: string,
  input: {
    number: string
    vendor: string
    date: string
    currency: CurrencyCode
    prId?: string
    prNumber?: string
    rfqId?: string
    rfqNumber?: string
    lines: Array<{
      id?: string
      description: string
      quantity: number
      unit: string
      unitPrice: number
      itemId?: string
      sku?: string
    }>
    notes?: string
  },
): PoStore | { error: string } {
  const existing = store.orders.find((item) => item.id === id)
  if (!existing) return { error: "Pesanan pembelian tidak ditemukan" }
  if (existing.status !== "draft") {
    return { error: "Hanya PO draf yang bisa diubah" }
  }

  const number = input.number.trim()
  const vendor = input.vendor.trim()
  if (!number) return { error: "Nomor PO wajib diisi" }
  if (!vendor) return { error: "Pemasok wajib diisi" }

  const duplicate = store.orders.some(
    (item) =>
      item.id !== id &&
      item.number.trim().toLowerCase() === number.toLowerCase(),
  )
  if (duplicate) return { error: "Nomor PO sudah ada" }

  const currency = isCurrencyCode(input.currency)
    ? input.currency
    : existing.currency

  const lines: PoLine[] = []
  for (const line of input.lines) {
    const normalized = normalizeLine(line, currency)
    if (normalized) lines.push(normalized)
  }
  if (lines.length === 0) {
    return { error: "Tambahkan minimal satu baris item" }
  }

  return {
    orders: store.orders.map((item) =>
      item.id === id
        ? {
            ...item,
            number,
            vendor,
            date: (input.date || today()).slice(0, 10),
            currency,
            prId: input.prId?.trim() || undefined,
            prNumber: input.prNumber?.trim() || undefined,
            rfqId: input.rfqId?.trim() || undefined,
            rfqNumber: input.rfqNumber?.trim() || undefined,
            lines,
            notes: input.notes?.trim() || undefined,
            updatedAt: nowIso(),
          }
        : item,
    ),
  }
}

export function deletePurchaseOrder(
  store: PoStore,
  id: string,
): PoStore | { error: string } {
  const existing = store.orders.find((item) => item.id === id)
  if (!existing) return { error: "Pesanan pembelian tidak ditemukan" }
  if (
    existing.status === "received" ||
    existing.status === "closed" ||
    existing.status === "partial"
  ) {
    return {
      error: `PO berstatus ${poStatusLabel(existing.status)} tidak bisa dihapus`,
    }
  }
  return {
    orders: store.orders.filter((item) => item.id !== id),
  }
}

function setPoStatus(
  store: PoStore,
  id: string,
  nextStatus: PoStatus,
  allowedFrom: PoStatus[],
): PoStore | { error: string } {
  const existing = store.orders.find((item) => item.id === id)
  if (!existing) return { error: "Pesanan pembelian tidak ditemukan" }
  if (!allowedFrom.includes(existing.status)) {
    return {
      error: `PO berstatus ${poStatusLabel(existing.status)} tidak bisa dipindah ke ${poStatusLabel(nextStatus)}`,
    }
  }
  return {
    orders: store.orders.map((item) =>
      item.id === id
        ? { ...item, status: nextStatus, updatedAt: nowIso() }
        : item,
    ),
  }
}

export function sendPurchaseOrder(
  store: PoStore,
  id: string,
): PoStore | { error: string } {
  const existing = store.orders.find((item) => item.id === id)
  if (!existing) return { error: "Pesanan pembelian tidak ditemukan" }
  if (!existing.vendor.trim()) {
    return { error: "Pemasok wajib diisi sebelum mengirim" }
  }
  if (existing.lines.length === 0) {
    return { error: "Tambahkan minimal satu baris item sebelum mengirim" }
  }
  return setPoStatus(store, id, "sent", ["draft"])
}

export function markPurchaseOrderPartial(
  store: PoStore,
  id: string,
): PoStore | { error: string } {
  return setPoStatus(store, id, "partial", ["sent"])
}

export function markPurchaseOrderReceived(
  store: PoStore,
  id: string,
): PoStore | { error: string } {
  return setPoStatus(store, id, "received", ["sent", "partial"])
}

/**
 * Sync PO receipt status after a goods receipt is posted.
 * Does not change closed/cancelled/draft POs. Keeps partial when already partial.
 */
/**
 * Sinkron status PO setelah GRN post/reverse.
 * @param fullyReceived semua baris PO sudah terpenuhi
 * @param anyPosted masih ada qty ter-post (false → kembali ke `sent`)
 */
export function applyPoReceiptProgress(
  store: PoStore,
  poId: string,
  fullyReceived: boolean,
  anyPosted = true,
): PoStore | { error: string } {
  const existing = store.orders.find((item) => item.id === poId)
  if (!existing) return { error: "Pesanan pembelian tidak ditemukan" }

  if (
    existing.status === "draft" ||
    existing.status === "closed" ||
    existing.status === "cancelled"
  ) {
    return {
      error: `Tidak bisa memperbarui penerimaan pada PO berstatus ${poStatusLabel(existing.status)}`,
    }
  }

  if (fullyReceived) {
    if (existing.status === "received") return store
    return setPoStatus(store, poId, "received", ["sent", "partial"])
  }

  if (!anyPosted) {
    if (existing.status === "partial" || existing.status === "received") {
      return setPoStatus(store, poId, "sent", ["partial", "received"])
    }
    return store
  }

  if (existing.status === "received") {
    return setPoStatus(store, poId, "partial", ["received"])
  }
  if (existing.status === "partial") return store

  return setPoStatus(store, poId, "partial", ["sent"])
}

export function closePurchaseOrder(
  store: PoStore,
  id: string,
): PoStore | { error: string } {
  return setPoStatus(store, id, "closed", ["received"])
}

export function cancelPurchaseOrder(
  store: PoStore,
  id: string,
): PoStore | { error: string } {
  return setPoStatus(store, id, "cancelled", ["draft", "sent", "partial"])
}

export function canEditPo(status: PoStatus): boolean {
  return status === "draft"
}

export function canSendPo(status: PoStatus): boolean {
  return status === "draft"
}

export function canMarkPartial(status: PoStatus): boolean {
  return status === "sent"
}

export function canMarkReceived(status: PoStatus): boolean {
  return status === "sent" || status === "partial"
}

export function canClosePo(status: PoStatus): boolean {
  return status === "received"
}

export function canCancelPo(status: PoStatus): boolean {
  return status === "draft" || status === "sent" || status === "partial"
}
