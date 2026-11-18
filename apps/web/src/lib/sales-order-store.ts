import { isSeedBlank } from "@/lib/seed-profile"
import {
  type CurrencyCode,
  CURRENCY_OPTIONS,
  formatMoney,
  loadCurrencySettings,
  roundMoney,
} from "@/lib/currency-settings"
import {
  adjustInventoryQuantity,
  findInventoryItemBySku,
  loadInventory,
  persistInventory,
  type InventoryItem,
} from "@/lib/inventory-store"
import { loadLeadStore, type Lead } from "@/lib/lead-store"
import {
  loadMovementStore,
  persistMovementStore,
  salesOutMovementsFor,
} from "@/lib/movement-store"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import {
  loadQuotationStore,
  persistQuotationStore,
  quotationTotals,
  type QuotationLine,
  type SalesQuotation,
} from "@/lib/quotation-store"
import { businessDate } from "@/lib/business-day"
import { postSalesOrderCogsToGl } from "@/lib/ops-gl-bridge"
import { loadValuationStore, unitCostFor } from "@/lib/valuation-store"

export const SALES_ORDER_STORAGE_KEY = "starter.sales.orders"

export type SalesOrderStatus =
  | "draft"
  | "confirmed"
  | "partially_delivered"
  | "delivered"
  | "completed"
  | "cancelled"

export type PaymentStatus = "unpaid" | "partial" | "paid"

export type SalesOrderLine = {
  id: string
  itemId?: string
  sku?: string
  description: string
  quantity: number
  unit: string
  unitPrice: number
  discountPercent: number
  deliveredQty: number
}

export type SalesOrder = {
  id: string
  number: string
  date: string
  deliveryDate: string
  customerName: string
  company: string
  quotationId?: string
  quotationNumber?: string
  leadId?: string
  leadName?: string
  owner: string
  status: SalesOrderStatus
  paymentStatus: PaymentStatus
  currency: CurrencyCode
  lines: SalesOrderLine[]
  discountPercent: number
  taxPercent: number
  shippingAddress?: string
  notes?: string
  /** True once stock for a fully-delivered order has been deducted exactly once. */
  fulfillmentApplied: boolean
  updatedAt: string
}

export type SalesOrderStore = { orders: SalesOrder[] }

export type SalesOrderSummary = {
  thisMonthCount: number
  thisMonthValue: number
  openCount: number
  openValue: number
  awaitingDeliveryCount: number
  deliveredThisMonthCount: number
  deliveredThisMonthValue: number
}

export const SALES_ORDER_STATUSES: { label: string; value: SalesOrderStatus }[] = [
  { label: "Draft", value: "draft" },
  { label: "Dikonfirmasi", value: "confirmed" },
  { label: "Terkirim Sebagian", value: "partially_delivered" },
  { label: "Terkirim", value: "delivered" },
  { label: "Selesai", value: "completed" },
  { label: "Dibatalkan", value: "cancelled" },
]

export const PAYMENT_STATUSES: { label: string; value: PaymentStatus }[] = [
  { label: "Belum dibayar", value: "unpaid" },
  { label: "Sebagian", value: "partial" },
  { label: "Lunas", value: "paid" },
]

export const SALES_ORDER_OWNERS = [
  "Ayu Lestari",
  "Bima Prasetyo",
  "Sari Wulandari",
  "Rizky Ramadhan",
]

export function salesOrderStatusLabel(s: SalesOrderStatus): string {
  return SALES_ORDER_STATUSES.find((i) => i.value === s)?.label ?? s
}
export function paymentStatusLabel(s: PaymentStatus): string {
  return PAYMENT_STATUSES.find((i) => i.value === s)?.label ?? s
}
export function formatSalesOrderMoney(amount: number, currency: CurrencyCode): string {
  const option = CURRENCY_OPTIONS.find((i) => i.code === currency) ?? CURRENCY_OPTIONS[0]
  return formatMoney(amount, { code: currency, locale: option.defaultLocale })
}

function today(): string { return businessDate(new Date()) }
function nowIso(): string { return new Date().toISOString() }
function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(d.getTime())) return dateStr
  d.setDate(d.getDate() + days)
  return businessDate(d)
}
function createId(prefix = "so"): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}
function isStatus(v: unknown): v is SalesOrderStatus { return SALES_ORDER_STATUSES.some((s) => s.value === v) }
function isPayment(v: unknown): v is PaymentStatus { return PAYMENT_STATUSES.some((s) => s.value === v) }
function isCurrencyCode(v: unknown): v is CurrencyCode { return CURRENCY_OPTIONS.some((o) => o.code === v) }
function clampPercent(v: unknown): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.min(100, Math.max(0, n))
}
function isSameMonth(dateStr: string, ref = new Date()): boolean {
  const d = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(d.getTime())) return false
  return d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth()
}

export function salesOrderLineGross(line: SalesOrderLine): number {
  return Math.max(0, line.quantity) * Math.max(0, line.unitPrice)
}
export function salesOrderLineTotal(line: SalesOrderLine): number {
  return salesOrderLineGross(line) * (1 - clampPercent(line.discountPercent) / 100)
}
export function salesOrderTotals(o: Pick<SalesOrder, "lines" | "discountPercent" | "taxPercent" | "currency">) {
  // Identical formula to quotations: line-discounted subtotal − global discount + tax.
  return quotationTotals(o)
}
export function salesOrderTotal(o: SalesOrder): number { return salesOrderTotals(o).total }

export function nextSalesOrderNumber(orders: SalesOrder[]): string {
  let max = 1000
  for (const item of orders) {
    const m = /^SO-(\d+)$/i.exec(item.number.trim())
    if (!m) continue
    const n = Number(m[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  return `SO-${max + 1}`
}

export function deriveFulfillmentStatus(o: Pick<SalesOrder, "status" | "lines">): SalesOrderStatus {
  if (o.status === "draft" || o.status === "cancelled" || o.status === "completed") return o.status
  const totalOrdered = o.lines.reduce((s, l) => s + Math.max(0, l.quantity), 0)
  const totalDelivered = o.lines.reduce((s, l) => s + Math.min(Math.max(0, l.deliveredQty), Math.max(0, l.quantity)), 0)
  if (totalOrdered > 0 && totalDelivered >= totalOrdered) return "delivered"
  if (totalDelivered > 0) return "partially_delivered"
  return "confirmed"
}

export function lineStockItem(line: Pick<SalesOrderLine, "itemId" | "sku" | "description">, items: InventoryItem[]): InventoryItem | undefined {
  if (line.itemId) {
    const byId = items.find((i) => i.id === line.itemId)
    if (byId) return byId
  }
  if (line.sku) {
    const bySku = findInventoryItemBySku(items, line.sku)
    if (bySku) return bySku
  }
  const needle = line.description.trim().toLowerCase()
  if (!needle) return undefined
  return items.find((i) => {
    const n = i.name.toLowerCase()
    return n === needle || n.includes(needle) || needle.includes(n)
  })
}

export function stockWarningsForOrder(o: Pick<SalesOrder, "lines">, items: InventoryItem[]): string[] {
  const warnings: string[] = []
  for (const line of o.lines) {
    const item = lineStockItem(line, items)
    if (!item) continue
    if (line.quantity > item.quantity) warnings.push(`${item.sku}: need ${line.quantity}, stock ${item.quantity}`)
  }
  return warnings
}

/** Accepted quotations not yet converted (no SO references them, status still accepted). */
export function listConvertibleQuotations(orders: SalesOrder[] = []): SalesQuotation[] {
  try {
    const convertedIds = new Set(orders.map((o) => o.quotationId).filter(Boolean))
    return loadQuotationStore().quotations
      .filter((q) => q.status === "accepted" && !convertedIds.has(q.id))
      .sort((a, b) => b.date.localeCompare(a.date))
  } catch { return [] }
}

export function listLeadsForSalesOrder(): Lead[] {
  try { return [...loadLeadStore().leads].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) } catch { return [] }
}

/** Mark a quotation Converted after an SO is created from it. No-op unless it is Accepted. Returns whether it is Converted afterwards. */
export function markQuotationConverted(quotationId: string): boolean {
  try {
    const store = loadQuotationStore()
    const target = store.quotations.find((q) => q.id === quotationId)
    if (!target) return false
    if (target.status === "converted") return true
    if (target.status !== "accepted") return false
    persistQuotationStore({
      quotations: store.quotations.map((q) => q.id === quotationId ? { ...q, status: "converted" as const, updatedAt: nowIso() } : q),
    })
    return loadQuotationStore().quotations.find((q) => q.id === quotationId)?.status === "converted"
  } catch { return false /* SO reference guard still prevents reconversion */ }
}

function quotationLinesToOrderLines(q: SalesQuotation): SalesOrderLine[] {
  return q.lines.map((l: QuotationLine) => ({
    id: createId("sol"), sku: l.sku, description: l.description, quantity: l.quantity,
    unit: l.unit, unitPrice: l.unitPrice, discountPercent: l.discountPercent, deliveredQty: 0,
  }))
}
export function orderLinesFromQuotation(q: SalesQuotation): SalesOrderLine[] { return quotationLinesToOrderLines(q) }

/** Existing SO referencing a quotation, if any (double-conversion guard). */
export function findSalesOrderForQuotation(orders: SalesOrder[], quotationId: string): SalesOrder | undefined {
  return orders.find((o) => o.quotationId === quotationId)
}

/** Convertible only when Accepted and no SO already references the quotation. */
export function canConvertQuotationToSalesOrder(q: Pick<SalesQuotation, "id" | "status">, orders: SalesOrder[]): boolean {
  return q.status === "accepted" && !findSalesOrderForQuotation(orders, q.id)
}

/**
 * Create a Draft SO prefilled from an accepted quotation — same mapping as
 * the SO sheet's accepted-quotation selector. Caller persists the order,
 * then calls markQuotationConverted().
 */
export function createSalesOrderFromQuotation(q: SalesQuotation, orders: SalesOrder[]): SalesOrder | { error: string } {
  if (q.status !== "accepted") return { error: "Hanya penawaran yang diterima yang bisa dikonversi" }
  const existing = findSalesOrderForQuotation(orders, q.id)
  if (existing) return { error: `${q.number} sudah punya pesanan penjualan ${existing.number}` }
  const date = today()
  return createSalesOrder({
    number: nextSalesOrderNumber(orders), date, deliveryDate: addDays(date, 7),
    customerName: q.customerName, company: q.company,
    quotationId: q.id, quotationNumber: q.number, leadId: q.leadId, leadName: q.leadName,
    owner: q.owner, paymentStatus: "unpaid", currency: q.currency,
    discountPercent: q.discountPercent, taxPercent: q.taxPercent, notes: q.notes,
    lines: orderLinesFromQuotation(q),
  })
}

/**
 * Deduct stock exactly once when an order first reaches fully Delivered.
 * Guarded by `fulfillmentApplied` on the order: callers must persist the
 * returned order (with the flag set) together with this side effect.
 * Partial deliveries do not deduct — deduction belongs to full delivery.
 * Unmatched (service) lines are skipped. Ledger: `sales_out` per line, ref = SO number.
 */
function deductStockForDeliveredOrder(order: SalesOrder): void {
  try {
    const items = loadInventory()
    const byKey = new Map<string, InventoryItem>()
    for (const item of items) byKey.set(item.id, item)
    let changed = false
    const changedIds = new Set<string>()
    const ledgerLines: Array<{ itemId: string; sku: string; name: string; unit: string; quantity: number }> = []
    for (const line of order.lines) {
      const item = lineStockItem(line, items)
      if (!item) continue
      const qty = Math.min(Math.max(0, line.deliveredQty), Math.max(0, line.quantity))
      if (qty <= 0) continue
      const current = byKey.get(item.id) ?? item
      byKey.set(item.id, adjustInventoryQuantity(current, -qty))
      changed = true
      changedIds.add(item.id)
      ledgerLines.push({ itemId: item.id, sku: item.sku, name: item.name, unit: item.unit, quantity: qty })
    }
    if (changed) persistInventory([...byKey.values()], { dirtyIds: [...changedIds] })
    if (ledgerLines.length > 0) {
      // Audit: the goods leaving stock are cost of sales (Persediaan → HPP), like POS sales.
      const valuation = loadValuationStore()
      const cost = ledgerLines.reduce((sum, l) => sum + l.quantity * unitCostFor(valuation, { id: l.itemId, sku: l.sku }), 0)
      postSalesOrderCogsToGl({ orderId: order.id, orderNumber: order.number, amount: Math.round(cost * 100) / 100, date: today() })
      const movementStore = loadMovementStore()
      persistMovementStore({
        ...movementStore,
        movements: [
          ...salesOutMovementsFor({ date: today(), refNumber: order.number, refId: order.id, notes: `Sales delivery ${order.number}`, lines: ledgerLines }),
          ...movementStore.movements,
        ],
      })
    }
  } catch { /* stock side effect is best-effort; flag still prevents retries from UI state */ }
}

export function createSeedSalesOrderStore(): SalesOrderStore  {
  if (isSeedBlank()) return { orders: [] }
  const currency = loadCurrencySettings().code
  // Inventory seed ids/skus: espresso beans, oat milk, croissant, mug, tote, cups, lids.
  const line = (id: string, description: string, quantity: number, unitPrice: number, extra: Partial<SalesOrderLine> = {}): SalesOrderLine => ({
    id, description, quantity, unitPrice,
    unit: extra.unit ?? "pcs", discountPercent: extra.discountPercent ?? 0,
    sku: extra.sku, itemId: extra.itemId, deliveredQty: extra.deliveredQty ?? 0,
  })
  const orders: SalesOrder[] = [
    {
      id: "so_seed_01", number: "SO-1001", date: "2026-10-06", deliveryDate: "2026-10-14",
      customerName: "Fajar Nugroho", company: "OfficeNest",
      quotationId: "qt_seed_05", quotationNumber: "QT-1005", leadId: "lead_seed_10", leadName: "Starter ERP — flagship store",
      owner: "Sari Wulandari", status: "completed", paymentStatus: "paid", currency, discountPercent: 0, taxPercent: 11,
      shippingAddress: "OfficeNest flagship store, Jakarta", notes: "Converted from QT-1005 — onboarding complete.",
      fulfillmentApplied: true,
      lines: [
        line("sol_01a", "Starter ERP flagship licence", 1, 7500, { unit: "licence", deliveredQty: 1 }),
        line("sol_01b", "Onboarding & training package", 1, 2300, { unit: "project", deliveredQty: 1 }),
      ],
      updatedAt: "2026-10-14T15:00:00.000Z",
    },
    {
      id: "so_seed_02", number: "SO-1002", date: "2026-10-20", deliveryDate: "2026-10-28",
      customerName: "Dewi Anggraini", company: "Kopi Nusantara Group", leadId: "lead_seed_01", leadName: "POS rollout for 3 cafés",
      owner: "Ayu Lestari", status: "draft", paymentStatus: "unpaid", currency, discountPercent: 0, taxPercent: 11,
      shippingAddress: "Kopi Nusantara Group, Jakarta", notes: "Draft — hardware bundle to confirm.",
      fulfillmentApplied: false,
      lines: [
        line("sol_02a", "Espresso beans (1kg)", 10, 2.5, { unit: "bag", sku: "BEV-ESP-1KG", itemId: "inv_bev_espresso" }),
        line("sol_02b", "Butter croissant", 24, 3.5, { unit: "pcs", sku: "FOOD-CRS-01", itemId: "inv_food_croissant" }),
      ],
      updatedAt: "2026-10-20T09:30:00.000Z",
    },
    {
      id: "so_seed_03", number: "SO-1003", date: "2026-10-18", deliveryDate: "2026-10-25",
      customerName: "Kadek Ari", company: "Bali Mart Retail", leadId: "lead_seed_04", leadName: "Retail checkout upgrade",
      owner: "Ayu Lestari", status: "confirmed", paymentStatus: "partial", currency, discountPercent: 0, taxPercent: 11,
      shippingAddress: "Bali Mart Retail, Denpasar", notes: "Confirmed — awaiting delivery slot.",
      fulfillmentApplied: false,
      lines: [
        line("sol_03a", "Harbor Cafe mug", 12, 16, { sku: "MRCH-MUG-01", itemId: "inv_merch_mug" }),
        line("sol_03b", "Canvas tote bag", 5, 24, { sku: "MRCH-TOTE-01", itemId: "inv_merch_tote" }),
      ],
      updatedAt: "2026-10-19T08:15:00.000Z",
    },
    {
      id: "so_seed_04", number: "SO-1004", date: "2026-10-16", deliveryDate: "2026-10-24",
      customerName: "Agus Hartono", company: "PrintHouse Bali", leadId: "lead_seed_09", leadName: "Multi-branch POS & inventory",
      owner: "Rizky Ramadhan", status: "partially_delivered", paymentStatus: "partial", currency, discountPercent: 0, taxPercent: 11,
      shippingAddress: "PrintHouse Bali, Denpasar", notes: "Cups delivered; lids pending.",
      fulfillmentApplied: false,
      lines: [
        line("sol_04a", "12oz paper cups", 20, 5.5, { unit: "sleeve", sku: "SUP-CUP-12", itemId: "inv_sup_cups", deliveredQty: 20 }),
        line("sol_04b", "Dome lids", 10, 5.5, { unit: "sleeve", sku: "SUP-LID-12", itemId: "inv_sup_lids", deliveredQty: 4 }),
      ],
      updatedAt: "2026-10-20T10:30:00.000Z",
    },
    {
      id: "so_seed_05", number: "SO-1005", date: "2026-10-12", deliveryDate: "2026-10-18",
      customerName: "Kevin Tan", company: "TechSource Asia", leadId: "lead_seed_07", leadName: "Warehouse & procurement suite",
      owner: "Bima Prasetyo", status: "delivered", paymentStatus: "unpaid", currency, discountPercent: 5, taxPercent: 11,
      shippingAddress: "TechSource Asia, Jakarta", notes: "Fully delivered — stock deducted on delivery.",
      fulfillmentApplied: true,
      lines: [
        line("sol_05a", "Espresso beans (1kg)", 6, 2.5, { unit: "bag", sku: "BEV-ESP-1KG", itemId: "inv_bev_espresso", deliveredQty: 6 }),
        line("sol_05b", "12oz paper cups", 30, 5.5, { unit: "sleeve", sku: "SUP-CUP-12", itemId: "inv_sup_cups", deliveredQty: 30 }),
      ],
      updatedAt: "2026-10-18T13:00:00.000Z",
    },
    {
      id: "so_seed_06", number: "SO-1006", date: "2026-10-10", deliveryDate: "2026-10-20",
      customerName: "Rina Prasetyo", company: "Apotek Sehat Bersama", leadId: "lead_seed_03", leadName: "Inventory system for pharmacy chain",
      owner: "Sari Wulandari", status: "cancelled", paymentStatus: "unpaid", currency, discountPercent: 0, taxPercent: 11,
      notes: "Cancelled — customer deferred.", fulfillmentApplied: false,
      lines: [line("sol_06a", "Harbor Cafe mug", 4, 16, { sku: "MRCH-MUG-01", itemId: "inv_merch_mug" })],
      updatedAt: "2026-10-14T09:00:00.000Z",
    },
    {
      id: "so_seed_07", number: "SO-1007", date: "2026-10-19", deliveryDate: "2026-10-30",
      customerName: "Linda Chen", company: "Harbour Logistics Singapore", leadId: "lead_seed_08", leadName: "Accounting migration project",
      owner: "Ayu Lestari", status: "confirmed", paymentStatus: "unpaid", currency, discountPercent: 0, taxPercent: 11,
      shippingAddress: "Harbour Logistics, Singapore", notes: "Confirmed — delivery end of month.",
      fulfillmentApplied: false,
      lines: [
        line("sol_07a", "Canvas tote bag", 4, 24, { sku: "MRCH-TOTE-01", itemId: "inv_merch_tote" }),
        line("sol_07b", "Oat milk carton", 8, 4.75, { unit: "carton", sku: "BEV-OAT-1L", itemId: "inv_bev_oat" }),
      ],
      updatedAt: "2026-10-19T11:00:00.000Z",
    },
  ]
  return { orders }
}

function normalizeLine(raw: Partial<SalesOrderLine> & { id?: string }, currency: CurrencyCode): SalesOrderLine | null {
  const description = String(raw.description || "").trim()
  if (!description) return null
  const quantity = Math.max(0, Number(raw.quantity) || 0)
  return {
    id: raw.id ? String(raw.id) : createId("sol"),
    itemId: raw.itemId ? String(raw.itemId).trim() || undefined : undefined,
    sku: raw.sku ? String(raw.sku).trim() || undefined : undefined,
    description, quantity,
    unit: String(raw.unit || "pcs").trim() || "pcs",
    unitPrice: Math.max(0, roundMoney(Number(raw.unitPrice) || 0, { code: currency, locale: "" })),
    discountPercent: clampPercent(raw.discountPercent),
    deliveredQty: Math.min(quantity, Math.max(0, Number(raw.deliveredQty) || 0)),
  }
}

function normalizeOrder(raw: Partial<SalesOrder> & { id: string }): SalesOrder | null {
  if (!raw.id || !raw.number) return null
  const currency = isCurrencyCode(raw.currency) ? raw.currency : loadCurrencySettings().code
  const lines = Array.isArray(raw.lines)
    ? raw.lines.map((l) => normalizeLine(l as Partial<SalesOrderLine>, currency)).filter((l): l is SalesOrderLine => Boolean(l))
    : []
  const date = String(raw.date || today()).slice(0, 10)
  const base: SalesOrder = {
    id: raw.id, number: String(raw.number).trim(), date,
    deliveryDate: String(raw.deliveryDate || addDays(date, 7)).slice(0, 10),
    customerName: String(raw.customerName || "").trim(), company: String(raw.company || "").trim(),
    quotationId: raw.quotationId ? String(raw.quotationId).trim() || undefined : undefined,
    quotationNumber: raw.quotationNumber ? String(raw.quotationNumber).trim() || undefined : undefined,
    leadId: raw.leadId ? String(raw.leadId).trim() || undefined : undefined,
    leadName: raw.leadName ? String(raw.leadName).trim() || undefined : undefined,
    owner: String(raw.owner || "").trim(),
    status: isStatus(raw.status) ? raw.status : "draft",
    paymentStatus: isPayment(raw.paymentStatus) ? raw.paymentStatus : "unpaid",
    currency, lines, discountPercent: clampPercent(raw.discountPercent),
    taxPercent: raw.taxPercent === undefined ? 11 : clampPercent(raw.taxPercent),
    shippingAddress: raw.shippingAddress ? String(raw.shippingAddress).trim() || undefined : undefined,
    notes: raw.notes ? String(raw.notes).trim() || undefined : undefined,
    fulfillmentApplied: Boolean(raw.fulfillmentApplied),
    updatedAt: String(raw.updatedAt || nowIso()),
  }
  // Keep stored status authoritative for draft/cancelled/completed; derive for open fulfillment states.
  if (base.status === "confirmed" || base.status === "partially_delivered" || base.status === "delivered") {
    base.status = deriveFulfillmentStatus(base)
  }
  return base
}

export function persistSalesOrderStore(store: SalesOrderStore) {
  localStorage.setItem(SALES_ORDER_STORAGE_KEY, JSON.stringify(store))
  syncStorageKeyToNest(SALES_ORDER_STORAGE_KEY, store)
}

export function loadSalesOrderStore(): SalesOrderStore {
  try {
    const raw = localStorage.getItem(SALES_ORDER_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { orders: [] }
      const seed = createSeedSalesOrderStore(); persistSalesOrderStore(seed); return seed
    }
    const parsed = JSON.parse(raw) as Partial<SalesOrderStore>
    const orders = Array.isArray(parsed.orders)
      ? parsed.orders.map((r) => normalizeOrder(r as Partial<SalesOrder> & { id: string })).filter((i): i is SalesOrder => Boolean(i))
      : []
    if (orders.length === 0) {
      if (isSeedBlank()) return { orders: [] }
      const seed = createSeedSalesOrderStore(); persistSalesOrderStore(seed); return seed
    }
    return { orders }
  } catch {
    if (isSeedBlank()) return { orders: [] }
    const seed = createSeedSalesOrderStore(); persistSalesOrderStore(seed); return seed
  }
}

export function sortSalesOrdersNewestFirst(orders: SalesOrder[]): SalesOrder[] {
  return [...orders].sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))
}

export function summarizeSalesOrders(orders: SalesOrder[], ref = new Date()): SalesOrderSummary {
  const sum = (list: SalesOrder[]) => roundMoney(list.reduce((s, o) => s + salesOrderTotal(o), 0))
  const thisMonth = orders.filter((o) => o.status !== "cancelled" && isSameMonth(o.date, ref))
  const open = orders.filter((o) => o.status === "confirmed" || o.status === "partially_delivered")
  const deliveredThisMonth = orders.filter((o) => (o.status === "delivered" || o.status === "completed") && isSameMonth(o.updatedAt, ref))
  return {
    thisMonthCount: thisMonth.length, thisMonthValue: sum(thisMonth),
    openCount: open.length, openValue: sum(open),
    awaitingDeliveryCount: open.length,
    deliveredThisMonthCount: deliveredThisMonth.length, deliveredThisMonthValue: sum(deliveredThisMonth),
  }
}

export type SalesOrderInput = {
  number: string; date: string; deliveryDate: string
  customerName: string; company: string
  quotationId?: string; quotationNumber?: string; leadId?: string; leadName?: string
  owner?: string; paymentStatus: PaymentStatus; currency: CurrencyCode
  lines: Array<{ id?: string; itemId?: string; sku?: string; description: string; quantity: number; unit: string; unitPrice: number; discountPercent: number; deliveredQty?: number }>
  discountPercent: number; taxPercent: number; shippingAddress?: string; notes?: string
}

function buildFields(input: SalesOrderInput, currency: CurrencyCode): Omit<SalesOrder, "id" | "status" | "fulfillmentApplied" | "updatedAt"> | { error: string } {
  const number = input.number.trim()
  if (!number) return { error: "Nomor pesanan penjualan wajib diisi" }
  if (!input.customerName.trim() && !input.company.trim()) return { error: "Nama pelanggan atau perusahaan wajib diisi" }
  const date = (input.date || today()).slice(0, 10)
  const deliveryDate = (input.deliveryDate || addDays(date, 7)).slice(0, 10)
  if (deliveryDate < date) return { error: "Tanggal kirim harus sama atau setelah tanggal pesanan" }
  const lines: SalesOrderLine[] = []
  for (const l of input.lines) { const n = normalizeLine(l, currency); if (n) lines.push(n) }
  if (lines.length === 0) return { error: "Tambahkan minimal satu baris item" }
  return {
    number, date, deliveryDate,
    customerName: input.customerName.trim(), company: input.company.trim(),
    quotationId: input.quotationId?.trim() || undefined, quotationNumber: input.quotationNumber?.trim() || undefined,
    leadId: input.leadId?.trim() || undefined, leadName: input.leadName?.trim() || undefined,
    owner: (input.owner || "").trim(), paymentStatus: input.paymentStatus, currency, lines,
    discountPercent: clampPercent(input.discountPercent), taxPercent: clampPercent(input.taxPercent),
    shippingAddress: input.shippingAddress?.trim() || undefined, notes: input.notes?.trim() || undefined,
  }
}

export function createSalesOrder(input: SalesOrderInput): SalesOrder | { error: string } {
  const currency = isCurrencyCode(input.currency) ? input.currency : loadCurrencySettings().code
  const fields = buildFields(input, currency)
  if ("error" in fields) return fields
  // New orders start as draft with nothing delivered.
  const lines = fields.lines.map((l) => ({ ...l, deliveredQty: 0 }))
  return { id: createId(), ...fields, lines, status: "draft", fulfillmentApplied: false, updatedAt: nowIso() }
}

export function updateSalesOrder(store: SalesOrderStore, id: string, input: SalesOrderInput): SalesOrderStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Pesanan penjualan tidak ditemukan" }
  if (existing.status !== "draft") return { error: "Hanya pesanan penjualan draf yang bisa diubah — gunakan pemenuhan untuk pesanan yang dikonfirmasi" }
  if (store.orders.some((o) => o.id !== id && o.number.trim().toLowerCase() === input.number.trim().toLowerCase())) return { error: "Nomor pesanan penjualan sudah ada" }
  const currency = isCurrencyCode(input.currency) ? input.currency : existing.currency
  const fields = buildFields(input, currency)
  if ("error" in fields) return fields
  return { orders: store.orders.map((o) => o.id === id ? { ...o, ...fields, lines: fields.lines.map((l) => ({ ...l, deliveredQty: 0 })), updatedAt: nowIso() } : o) }
}

/** Update delivered quantities (+ payment) on a confirmed/partial/delivered order. Deducts stock on first full delivery. */
export function updateFulfillment(
  store: SalesOrderStore, id: string,
  deliveredByLineId: Record<string, number>, paymentStatus?: PaymentStatus,
): SalesOrderStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Pesanan penjualan tidak ditemukan" }
  if (!(existing.status === "confirmed" || existing.status === "partially_delivered" || existing.status === "delivered")) {
    return { error: `Tidak bisa memperbarui pemenuhan pada pesanan berstatus ${salesOrderStatusLabel(existing.status).toLowerCase()}` }
  }
  if (existing.fulfillmentApplied && existing.status === "delivered") {
    // Stock already deducted — only payment may still change.
    return { orders: store.orders.map((o) => o.id === id ? { ...o, paymentStatus: paymentStatus ?? o.paymentStatus, updatedAt: nowIso() } : o) }
  }
  const lines = existing.lines.map((l) => ({
    ...l,
    deliveredQty: Math.min(Math.max(0, l.quantity), Math.max(0, Number(deliveredByLineId[l.id] ?? l.deliveredQty) || 0)),
  }))
  const nextStatus = deriveFulfillmentStatus({ status: "confirmed", lines })
  const updated: SalesOrder = { ...existing, lines, status: nextStatus, paymentStatus: paymentStatus ?? existing.paymentStatus, updatedAt: nowIso() }
  if (nextStatus === "delivered" && !existing.fulfillmentApplied) {
    deductStockForDeliveredOrder(updated)
    updated.fulfillmentApplied = true
  }
  return { orders: store.orders.map((o) => o.id === id ? updated : o) }
}

export function updatePaymentStatus(store: SalesOrderStore, id: string, paymentStatus: PaymentStatus): SalesOrderStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Pesanan penjualan tidak ditemukan" }
  return { orders: store.orders.map((o) => o.id === id ? { ...o, paymentStatus, updatedAt: nowIso() } : o) }
}

export function deleteSalesOrder(store: SalesOrderStore, id: string): SalesOrderStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Pesanan penjualan tidak ditemukan" }
  if (existing.status === "completed") return { error: "Pesanan penjualan yang selesai tidak bisa dihapus" }
  if (existing.fulfillmentApplied) return { error: "Pesanan penjualan terkirim yang stoknya sudah dipotong tidak bisa dihapus" }
  return { orders: store.orders.filter((o) => o.id !== id) }
}

function setStatus(store: SalesOrderStore, id: string, next: SalesOrderStatus, allowedFrom: SalesOrderStatus[], patch?: Partial<SalesOrder>): SalesOrderStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Pesanan penjualan tidak ditemukan" }
  if (!allowedFrom.includes(existing.status)) return { error: `Pesanan penjualan berstatus ${salesOrderStatusLabel(existing.status)} tidak bisa dipindah ke ${salesOrderStatusLabel(next)}` }
  return { orders: store.orders.map((o) => o.id === id ? { ...o, ...patch, status: next, updatedAt: nowIso() } : o) }
}

export function confirmSalesOrder(store: SalesOrderStore, id: string): SalesOrderStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Pesanan penjualan tidak ditemukan" }
  if (existing.status !== "draft") return { error: `Pesanan penjualan berstatus ${salesOrderStatusLabel(existing.status).toLowerCase()} tidak bisa dikonfirmasi` }
  if (existing.lines.length === 0) return { error: "Tambahkan minimal satu baris item sebelum konfirmasi" }
  try {
    const warnings = stockWarningsForOrder(existing, loadInventory())
    if (warnings.length > 0) return { error: `Stok tidak cukup — ${warnings.join("; ")}` }
  } catch { /* inventory unavailable: allow confirm */ }
  return setStatus(store, id, "confirmed", ["draft"])
}

/** Shortcut: mark every line fully delivered. Deducts stock exactly once via updateFulfillment. */
export function markDelivered(store: SalesOrderStore, id: string): SalesOrderStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Pesanan penjualan tidak ditemukan" }
  if (!(existing.status === "confirmed" || existing.status === "partially_delivered")) {
    return { error: `Pesanan berstatus ${salesOrderStatusLabel(existing.status).toLowerCase()} tidak bisa ditandai terkirim` }
  }
  const map: Record<string, number> = {}
  for (const l of existing.lines) map[l.id] = l.quantity
  return updateFulfillment(store, id, map, existing.paymentStatus)
}

export function completeSalesOrder(store: SalesOrderStore, id: string): SalesOrderStore | { error: string } {
  return setStatus(store, id, "completed", ["delivered"])
}
export function cancelSalesOrder(store: SalesOrderStore, id: string): SalesOrderStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Pesanan penjualan tidak ditemukan" }
  if (existing.fulfillmentApplied || existing.status === "delivered" || existing.status === "completed") {
    return { error: "Pesanan penjualan terkirim/selesai tidak bisa dibatalkan (stok sudah dipotong)" }
  }
  return setStatus(store, id, "cancelled", ["draft", "confirmed", "partially_delivered"])
}
export function reopenSalesOrder(store: SalesOrderStore, id: string): SalesOrderStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Pesanan penjualan tidak ditemukan" }
  if (existing.status === "cancelled") {
    return { orders: store.orders.map((o) => o.id === id ? { ...o, status: "draft" as const, lines: o.lines.map((l) => ({ ...l, deliveredQty: 0 })), updatedAt: nowIso() } : o) }
  }
  if (existing.status === "completed") return setStatus(store, id, "delivered", ["completed"])
  return { error: `Pesanan penjualan berstatus ${salesOrderStatusLabel(existing.status).toLowerCase()} tidak bisa dibuka lagi` }
}

export function canEditSalesOrder(o: Pick<SalesOrder, "status">): boolean { return o.status === "draft" }
export function canConfirmSalesOrder(o: Pick<SalesOrder, "status">): boolean { return o.status === "draft" }
export function canFulfillSalesOrder(o: Pick<SalesOrder, "status">): boolean {
  return o.status === "confirmed" || o.status === "partially_delivered" || o.status === "delivered"
}
export function canCompleteSalesOrder(o: Pick<SalesOrder, "status">): boolean { return o.status === "delivered" }
export function canCancelSalesOrder(o: SalesOrder): boolean {
  return !o.fulfillmentApplied && (o.status === "draft" || o.status === "confirmed" || o.status === "partially_delivered")
}
