import { loadInventory } from "@/lib/inventory-store"
import { isSeedBlank } from "@/lib/seed-profile"

import { syncStorageKeyToNest } from "@/lib/business-collections"
import {
  lineStockItem,
  loadSalesOrderStore,
  persistSalesOrderStore,
  updateFulfillment,
  type SalesOrder,
  type SalesOrderLine,
} from "@/lib/sales-order-store"
import { businessDate } from "@/lib/business-day"

/**
 * Delivery Orders (Sales & CRM) — frontend/localStorage only.
 *
 * Fulfilment model (chosen to align with `sales-order-store.ts`, which was
 * already implemented when this module was built):
 * - DO statuses: draft → shipped → delivered, plus cancelled.
 * - SHIP is dispatch only: goods leave for the customer, but there is NO
 *   stock deduction and NO Sales Order change yet. Shipped (in-transit) qty
 *   only reserves the SO's remaining qty so another DO cannot over-ship it.
 * - DELIVERED is the single posting point. Confirming delivery drives the
 *   linked SO through the SO store's own `updateFulfillment` helper with the
 *   DO's quantities added to each SO line's deliveredQty. The SO store then
 *   derives confirmed → partially_delivered → delivered itself, and — exactly
 *   once, guarded by the SO's `fulfillmentApplied` flag — deducts global
 *   inventory and writes `sales_out` ledger entries (ref = SO number) when
 *   the SO first becomes fully delivered. Partial deliveries deduct nothing
 *   (that is the SO store's documented rule). This DO module therefore never
 *   touches inventory or the movement ledger directly, so stock can never be
 *   deducted twice. `stockApplied` on a DO mirrors the linked SO's
 *   `fulfillmentApplied` after delivery ("stock applied via SO").
 * - CANCEL: draft/shipped → no stock or SO effect. Delivered → reverts the
 *   SO deliveredQty via `updateFulfillment`, UNLESS the linked SO already
 *   applied stock (`fulfillmentApplied`): the SO store offers no stock
 *   reversal, so cancelling such a DO is blocked instead of silently
 *   corrupting stock. Unlink/manual SO fulfilment is likewise guarded by
 *   taking max(SO deliveredQty, delivered-via-DOs) wherever remaining qty is
 *   computed, so manual SO fulfilment is never double-counted.
 * - DOs whose SO number has no record in the SO store (seeded text refs, or
 *   the SO key was cleared) stand alone: delivery simply flips DO status.
 */
export const DO_STORAGE_KEY = "starter.sales.delivery-orders"
export const SO_STORAGE_KEY = "starter.sales.orders"

export type DoStatus = "draft" | "shipped" | "delivered" | "cancelled"

export type DoLine = {
  id: string
  soLineId: string
  itemId?: string
  sku?: string
  description: string
  unit: string
  orderedQty: number
  shipQty: number
}

export type DeliveryOrder = {
  id: string
  number: string
  soId: string
  soNumber: string
  customerName: string
  company: string
  date: string
  status: DoStatus
  deliveryAddress: string
  courier: string
  driver: string
  vehiclePlate: string
  trackingNo: string
  lines: DoLine[]
  notes?: string
  /** Mirrors linked SO `fulfillmentApplied` after delivery (stock via SO path). */
  stockApplied: boolean
  /** True while this DO's quantities are counted on the linked SO (set at Delivered). */
  soSynced: boolean
  updatedAt: string
}

export type DoStore = { orders: DeliveryOrder[] }

export type DoSummary = {
  todayCount: number
  thisMonthCount: number
  inTransitCount: number
  pendingShipmentCount: number
  deliveredThisMonthCount: number
}

export const DO_STATUSES: { label: string; value: DoStatus }[] = [
  { label: "Draft", value: "draft" },
  { label: "Dikirim", value: "shipped" },
  { label: "Terkirim", value: "delivered" },
  { label: "Dibatalkan", value: "cancelled" },
]

export function doStatusLabel(status: DoStatus): string {
  return DO_STATUSES.find((i) => i.value === status)?.label ?? status
}

function today(): string {
  return businessDate(new Date())
}
function nowIso(): string {
  return new Date().toISOString()
}
function createId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}
function isDoStatus(v: unknown): v is DoStatus {
  return v === "draft" || v === "shipped" || v === "delivered" || v === "cancelled"
}
function isSameMonth(dateStr: string, ref = new Date()): boolean {
  const d = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(d.getTime())) return false
  return d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth()
}
function fmtQty(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2)
}

export function nextDoNumber(orders: DeliveryOrder[]): string {
  let max = 1000
  for (const o of orders) {
    const m = /^DO-(\d+)$/i.exec(o.number.trim())
    if (!m) continue
    const n = Number(m[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  return `DO-${max + 1}`
}

export function doQtySummary(order: DeliveryOrder): string {
  const shipped = order.lines.reduce((s, l) => s + Math.max(0, l.shipQty), 0)
  const ordered = order.lines.reduce((s, l) => s + Math.max(0, l.orderedQty), 0)
  return `${fmtQty(shipped)} / ${fmtQty(ordered)}`
}

/* ------------------------------------------------------------------ */
/* Sales Order link (via the real SO store — read/update only)         */
/* ------------------------------------------------------------------ */

export type SalesOrderSnapshot = SalesOrder

/** All sales orders via the SO store (seeds itself when absent). */
export function loadSalesOrders(): SalesOrder[] {
  try {
    return loadSalesOrderStore().orders
  } catch {
    return []
  }
}

export function findSalesOrder(soId: string): SalesOrder | undefined {
  if (!soId) return undefined
  return loadSalesOrders().find((o) => o.id === soId)
}

/** Qty fulfilled on an SO line by delivered DOs only (in-transit does not count). */
export function deliveredQtyBySoLine(orders: DeliveryOrder[], soId: string, excludeDoId?: string): Map<string, number> {
  const map = new Map<string, number>()
  for (const o of orders) {
    if (o.soId !== soId || o.status !== "delivered" || o.id === excludeDoId) continue
    for (const l of o.lines) map.set(l.soLineId, (map.get(l.soLineId) ?? 0) + Math.max(0, l.shipQty))
  }
  return map
}

/** Qty in transit (shipped, not yet delivered) — reserves remaining against over-shipping. */
export function shippedQtyBySoLine(orders: DeliveryOrder[], soId: string, excludeDoId?: string): Map<string, number> {
  const map = new Map<string, number>()
  for (const o of orders) {
    if (o.soId !== soId || o.status !== "shipped" || o.id === excludeDoId) continue
    for (const l of o.lines) map.set(l.soLineId, (map.get(l.soLineId) ?? 0) + Math.max(0, l.shipQty))
  }
  return map
}

/** Effective delivered = max(SO deliveredQty, delivered-via-DOs): manual SO fulfilment is never double-counted. */
export function effectiveDeliveredQty(soLine: SalesOrderLine, deliveredMap: Map<string, number>): number {
  return Math.max(soLine.deliveredQty, deliveredMap.get(soLine.id) ?? 0)
}

export function remainingQtyForSoLine(soLine: SalesOrderLine, deliveredMap: Map<string, number>, shippedMap?: Map<string, number>): number {
  const inTransit = shippedMap?.get(soLine.id) ?? 0
  return Math.max(0, soLine.quantity - effectiveDeliveredQty(soLine, deliveredMap) - inTransit)
}

/** Confirmed / partially-delivered SOs that still have qty to ship. */
export function listShippableSalesOrders(orders: DeliveryOrder[]): SalesOrder[] {
  return loadSalesOrders()
    .filter((so) => so.status === "confirmed" || so.status === "partially_delivered")
    .filter((so) => {
      const delivered = deliveredQtyBySoLine(orders, so.id)
      const shipped = shippedQtyBySoLine(orders, so.id)
      return so.lines.some((l) => remainingQtyForSoLine(l, delivered, shipped) > 0)
    })
    .sort((a, b) => b.number.localeCompare(a.number))
}

export function linesFromSalesOrder(so: SalesOrder, orders: DeliveryOrder[], excludeDoId?: string): DoLine[] {
  const delivered = deliveredQtyBySoLine(orders, so.id, excludeDoId)
  const shipped = shippedQtyBySoLine(orders, so.id, excludeDoId)
  return so.lines.map((l) => ({
    id: createId("dol"),
    soLineId: l.id,
    itemId: l.itemId,
    sku: l.sku,
    description: l.description,
    unit: l.unit,
    orderedQty: l.quantity,
    shipQty: remainingQtyForSoLine(l, delivered, shipped),
  }))
}

/** Target deliveredQty per SO line if `order` counts as delivered (max-guarded, capped at ordered). */
function deliveredTargetsFor(so: SalesOrder, orders: DeliveryOrder[], order: DeliveryOrder): Record<string, number> {
  const delivered = deliveredQtyBySoLine(orders, so.id)
  const withThis = new Map(delivered)
  if (order.status !== "delivered") {
    for (const l of order.lines) withThis.set(l.soLineId, (withThis.get(l.soLineId) ?? 0) + Math.max(0, l.shipQty))
  }
  const targets: Record<string, number> = {}
  for (const l of so.lines) {
    targets[l.id] = Math.min(l.quantity, Math.max(l.deliveredQty, withThis.get(l.id) ?? 0))
  }
  return targets
}

/* ------------------------------------------------------------------ */
/* Seed / load / persist                                               */
/* ------------------------------------------------------------------ */

export function createSeedDoStore(): DoStore  {
  if (isSeedBlank()) return { orders: [] }
  const line = (id: string, soLineId: string, itemId: string, sku: string, description: string, unit: string, orderedQty: number, shipQty: number): DoLine => ({
    id, soLineId, itemId, sku, description, unit, orderedQty, shipQty,
  })
  const orders: DeliveryOrder[] = [
    {
      // The delivery behind SO-1005 (delivered in the SO store, stock applied via SO).
      id: "do_seed_01", number: "DO-1001", soId: "so_seed_05", soNumber: "SO-1005",
      customerName: "Kevin Tan", company: "TechSource Asia", date: "2026-10-18", status: "delivered",
      deliveryAddress: "TechSource Asia, Jakarta", courier: "Internal Fleet", driver: "Made Wirawan", vehiclePlate: "DK 1234 AB", trackingNo: "",
      lines: [
        line("dol_s01a", "sol_05a", "inv_bev_espresso", "BEV-ESP-1KG", "Espresso beans (1kg)", "bag", 6, 6),
        line("dol_s01b", "sol_05b", "inv_sup_cups", "SUP-CUP-12", "12oz paper cups", "sleeve", 30, 30),
      ],
      notes: "Full delivery for SO-1005 — signed by customer warehouse.",
      stockApplied: true, soSynced: true, updatedAt: "2026-10-18T13:00:00.000Z",
    },
    {
      // Remaining lids for partially-delivered SO-1004, currently in transit.
      id: "do_seed_02", number: "DO-1002", soId: "so_seed_04", soNumber: "SO-1004",
      customerName: "Agus Hartono", company: "PrintHouse Bali", date: "2026-10-20", status: "shipped",
      deliveryAddress: "PrintHouse Bali, Denpasar", courier: "JNE", driver: "", vehiclePlate: "", trackingNo: "JNE-8829104471",
      lines: [line("dol_s02a", "sol_04b", "inv_sup_lids", "SUP-LID-12", "Dome lids", "sleeve", 10, 6)],
      notes: "Final lids shipment — in transit, SO syncs on delivery confirmation.",
      stockApplied: false, soSynced: false, updatedAt: "2026-10-20T09:30:00.000Z",
    },
    {
      id: "do_seed_03", number: "DO-1003", soId: "so_seed_03", soNumber: "SO-1003",
      customerName: "Kadek Ari", company: "Bali Mart Retail", date: "2026-10-20", status: "draft",
      deliveryAddress: "Bali Mart Retail, Denpasar", courier: "Internal Fleet", driver: "Kadek Ari", vehiclePlate: "DK 5678 CD", trackingNo: "",
      lines: [
        line("dol_s03a", "sol_03a", "inv_merch_mug", "MRCH-MUG-01", "Harbor Cafe mug", "pcs", 12, 12),
        line("dol_s03b", "sol_03b", "inv_merch_tote", "MRCH-TOTE-01", "Canvas tote bag", "pcs", 5, 5),
      ],
      notes: "Draft — awaiting warehouse pick confirmation.",
      stockApplied: false, soSynced: false, updatedAt: "2026-10-20T08:15:00.000Z",
    },
    {
      id: "do_seed_04", number: "DO-1004", soId: "so_seed_07", soNumber: "SO-1007",
      customerName: "Linda Chen", company: "Harbour Logistics Singapore", date: "2026-10-19", status: "draft",
      deliveryAddress: "Harbour Logistics, Singapore", courier: "", driver: "", vehiclePlate: "", trackingNo: "",
      lines: [
        line("dol_s04a", "sol_07a", "inv_merch_tote", "MRCH-TOTE-01", "Canvas tote bag", "pcs", 4, 2),
        line("dol_s04b", "sol_07b", "inv_bev_oat", "BEV-OAT-1L", "Oat milk carton", "carton", 8, 8),
      ],
      notes: "Partial first shipment planned; totes split across two trips.",
      stockApplied: false, soSynced: false, updatedAt: "2026-10-19T11:30:00.000Z",
    },
    {
      // The delivered portion behind partially-delivered SO-1004 (no stock yet: SO not fully delivered).
      id: "do_seed_05", number: "DO-1005", soId: "so_seed_04", soNumber: "SO-1004",
      customerName: "Agus Hartono", company: "PrintHouse Bali", date: "2026-10-16", status: "delivered",
      deliveryAddress: "PrintHouse Bali, Denpasar", courier: "SiCepat", driver: "", vehiclePlate: "", trackingNo: "SC-0091827364",
      lines: [
        line("dol_s05a", "sol_04a", "inv_sup_cups", "SUP-CUP-12", "12oz paper cups", "sleeve", 20, 20),
        line("dol_s05b", "sol_04b", "inv_sup_lids", "SUP-LID-12", "Dome lids", "sleeve", 10, 4),
      ],
      notes: "Cups in full, lids partial — signed by PrintHouse receiving.",
      stockApplied: false, soSynced: true, updatedAt: "2026-10-16T14:00:00.000Z",
    },
    {
      id: "do_seed_06", number: "DO-1006", soId: "so_seed_03", soNumber: "SO-1003",
      customerName: "Kadek Ari", company: "Bali Mart Retail", date: "2026-10-12", status: "cancelled",
      deliveryAddress: "Bali Mart Retail, Denpasar", courier: "Internal Fleet", driver: "", vehiclePlate: "", trackingNo: "",
      lines: [line("dol_s06a", "sol_03a", "inv_merch_mug", "MRCH-MUG-01", "Harbor Cafe mug", "pcs", 12, 4)],
      notes: "Duplicate draft — cancelled before dispatch, replaced by DO-1003.",
      stockApplied: false, soSynced: false, updatedAt: "2026-10-12T11:00:00.000Z",
    },
  ]
  return { orders }
}

function normalizeLine(raw: Partial<DoLine> & { id?: string }): DoLine | null {
  const description = String(raw.description || "").trim()
  if (!description) return null
  return {
    id: raw.id ? String(raw.id) : createId("dol"),
    soLineId: String(raw.soLineId || "").trim() || createId("sol"),
    itemId: raw.itemId ? String(raw.itemId) : undefined,
    sku: raw.sku ? String(raw.sku).trim() || undefined : undefined,
    description,
    unit: String(raw.unit || "pcs").trim() || "pcs",
    orderedQty: Math.max(0, Number(raw.orderedQty) || 0),
    shipQty: Math.max(0, Number(raw.shipQty) || 0),
  }
}

function normalizeOrder(raw: Partial<DeliveryOrder> & { id: string }): DeliveryOrder | null {
  if (!raw.id || !raw.number) return null
  const lines = Array.isArray(raw.lines)
    ? raw.lines.map((l) => normalizeLine(l as Partial<DoLine>)).filter((l): l is DoLine => Boolean(l))
    : []
  return {
    id: raw.id,
    number: String(raw.number).trim(),
    soId: String(raw.soId || "").trim(),
    soNumber: String(raw.soNumber || "").trim(),
    customerName: String(raw.customerName || "").trim(),
    company: String(raw.company || "").trim(),
    date: String(raw.date || today()).slice(0, 10),
    status: isDoStatus(raw.status) ? raw.status : "draft",
    deliveryAddress: String(raw.deliveryAddress || "").trim(),
    courier: String(raw.courier || "").trim(),
    driver: String(raw.driver || "").trim(),
    vehiclePlate: String(raw.vehiclePlate || "").trim(),
    trackingNo: String(raw.trackingNo || "").trim(),
    lines,
    notes: raw.notes ? String(raw.notes).trim() || undefined : undefined,
    stockApplied: Boolean(raw.stockApplied),
    soSynced: Boolean(raw.soSynced),
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

export function persistDoStore(store: DoStore) {
  localStorage.setItem(DO_STORAGE_KEY, JSON.stringify(store))
  syncStorageKeyToNest(DO_STORAGE_KEY, store)
}

export function loadDoStore(): DoStore {
  try {
    const raw = localStorage.getItem(DO_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { orders: [] }
      const seed = createSeedDoStore()
      persistDoStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<DoStore>
    const orders = Array.isArray(parsed.orders)
      ? parsed.orders.map((r) => normalizeOrder(r as Partial<DeliveryOrder> & { id: string })).filter((o): o is DeliveryOrder => Boolean(o))
      : []
    if (orders.length === 0) {
      if (isSeedBlank()) return { orders: [] }
      const seed = createSeedDoStore()
      persistDoStore(seed)
      return seed
    }
    return { orders }
  } catch {
    if (isSeedBlank()) return { orders: [] }
    const seed = createSeedDoStore()
    persistDoStore(seed)
    return seed
  }
}

export function sortDosNewestFirst(orders: DeliveryOrder[]): DeliveryOrder[] {
  return [...orders].sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))
}

export function summarizeDos(orders: DeliveryOrder[]): DoSummary {
  const t = today()
  const live = orders.filter((o) => o.status !== "cancelled")
  return {
    todayCount: live.filter((o) => o.date === t).length,
    thisMonthCount: live.filter((o) => isSameMonth(o.date)).length,
    inTransitCount: orders.filter((o) => o.status === "shipped").length,
    pendingShipmentCount: orders.filter((o) => o.status === "draft").length,
    deliveredThisMonthCount: orders.filter((o) => o.status === "delivered" && isSameMonth(o.updatedAt)).length,
  }
}

/* ------------------------------------------------------------------ */
/* CRUD + transitions                                                  */
/* ------------------------------------------------------------------ */

export type DoInput = {
  number: string
  soId: string
  soNumber: string
  customerName: string
  company: string
  date: string
  deliveryAddress: string
  courier: string
  driver: string
  vehiclePlate: string
  trackingNo: string
  notes?: string
  lines: Array<{ id?: string; soLineId: string; itemId?: string; sku?: string; description: string; unit: string; orderedQty: number; shipQty: number }>
}

function validateLines(store: DoStore, input: DoInput, excludeDoId?: string): DoLine[] | { error: string } {
  const lines: DoLine[] = []
  for (const l of input.lines) {
    const n = normalizeLine(l)
    if (n) lines.push(n)
  }
  if (lines.length === 0) return { error: "Tambahkan minimal satu baris item" }
  if (!lines.some((l) => l.shipQty > 0)) return { error: "Isi qty kirim pada minimal satu baris" }
  if (input.soId) {
    const so = findSalesOrder(input.soId)
    if (so) {
      const delivered = deliveredQtyBySoLine(store.orders, so.id, excludeDoId)
      const shipped = shippedQtyBySoLine(store.orders, so.id, excludeDoId)
      for (const line of lines) {
        const soLine = so.lines.find((s) => s.id === line.soLineId)
        if (!soLine) continue
        const remaining = remainingQtyForSoLine(soLine, delivered, shipped)
        if (line.shipQty > remaining) {
          return { error: `Qty kirim untuk "${line.description}" melebihi sisa (${fmtQty(remaining)})` }
        }
      }
    }
  }
  return lines
}

function buildOrder(input: DoInput, lines: DoLine[]): Omit<DeliveryOrder, "id" | "status" | "stockApplied" | "soSynced" | "updatedAt"> {
  return {
    number: input.number.trim(),
    soId: input.soId.trim(),
    soNumber: input.soNumber.trim(),
    customerName: input.customerName.trim(),
    company: input.company.trim(),
    date: (input.date || today()).slice(0, 10),
    deliveryAddress: input.deliveryAddress.trim(),
    courier: input.courier.trim(),
    driver: input.driver.trim(),
    vehiclePlate: input.vehiclePlate.trim(),
    trackingNo: input.trackingNo.trim(),
    lines,
    notes: input.notes?.trim() || undefined,
  }
}

export function createDeliveryOrder(store: DoStore, input: DoInput): DeliveryOrder | { error: string } {
  if (!input.number.trim()) return { error: "Nomor surat jalan wajib diisi" }
  if (!input.customerName.trim() && !input.company.trim()) return { error: "Nama pelanggan atau perusahaan wajib diisi" }
  if (store.orders.some((o) => o.number.trim().toLowerCase() === input.number.trim().toLowerCase())) {
    return { error: "Nomor surat jalan sudah ada" }
  }
  const lines = validateLines(store, input)
  if ("error" in lines) return lines
  return { id: createId("do"), ...buildOrder(input, lines), status: "draft", stockApplied: false, soSynced: false, updatedAt: nowIso() }
}

export function updateDeliveryOrder(store: DoStore, id: string, input: DoInput): DoStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Surat jalan tidak ditemukan" }
  if (existing.status !== "draft") return { error: "Hanya surat jalan draf yang bisa diubah" }
  if (!input.number.trim()) return { error: "Nomor surat jalan wajib diisi" }
  if (!input.customerName.trim() && !input.company.trim()) return { error: "Nama pelanggan atau perusahaan wajib diisi" }
  if (store.orders.some((o) => o.id !== id && o.number.trim().toLowerCase() === input.number.trim().toLowerCase())) {
    return { error: "Nomor surat jalan sudah ada" }
  }
  const lines = validateLines(store, input, id)
  if ("error" in lines) return lines
  return { orders: store.orders.map((o) => (o.id === id ? { ...o, ...buildOrder(input, lines), updatedAt: nowIso() } : o)) }
}

export function deleteDeliveryOrder(store: DoStore, id: string): DoStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Surat jalan tidak ditemukan" }
  if (existing.status !== "draft") return { error: "Hanya surat jalan draf yang bisa dihapus" }
  return { orders: store.orders.filter((o) => o.id !== id) }
}

/** Matched-item shortage list for shipping `order`'s quantities (unmatched lines skip stock). */
function stockShortages(order: DeliveryOrder): string[] {
  try {
    const items = loadInventory()
    const shortages: string[] = []
    for (const line of order.lines) {
      if (line.shipQty <= 0) continue
      const item = lineStockItem(line, items)
      if (!item) continue
      if (item.quantity < line.shipQty) shortages.push(`${item.name} (${item.sku}): need ${fmtQty(line.shipQty)}, have ${fmtQty(item.quantity)}`)
    }
    return shortages
  } catch {
    return []
  }
}

/** draft → shipped. Dispatch only: no stock deduction, no SO sync (both happen via SO at Delivered). */
export function shipDeliveryOrder(store: DoStore, id: string): DoStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Surat jalan tidak ditemukan" }
  if (existing.status !== "draft") return { error: "Hanya surat jalan draf yang bisa dikirim" }
  if (existing.lines.length === 0 || !existing.lines.some((l) => l.shipQty > 0)) {
    return { error: "Isi qty kirim pada minimal satu baris" }
  }
  const linesCheck = validateLines(store, { ...existing, notes: existing.notes }, id)
  if ("error" in linesCheck) return linesCheck
  const shortages = stockShortages(existing)
  if (shortages.length > 0) return { error: `Stok tidak cukup untuk dikirim — ${shortages.join("; ")}` }
  return { orders: store.orders.map((o) => (o.id === id ? { ...o, status: "shipped" as const, updatedAt: nowIso() } : o)) }
}

/**
 * shipped → delivered. Posting point: drives SO `updateFulfillment` (which
 * deducts stock exactly once when the SO becomes fully delivered). If this
 * delivery would complete the SO, stock for the SO's full delivered qty is
 * checked first so inventory is never silently clamped negative.
 */
export function deliverDeliveryOrder(store: DoStore, id: string): DoStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Surat jalan tidak ditemukan" }
  if (existing.status !== "shipped") return { error: "Hanya surat jalan yang sudah dikirim yang bisa dikonfirmasi diterima" }

  let stockApplied = existing.stockApplied
  if (existing.soId && !existing.soSynced) {
    const soStore = loadSalesOrderStore()
    const so = soStore.orders.find((o) => o.id === existing.soId)
    if (so) {
      const targets = deliveredTargetsFor(so, store.orders, existing)
      const completesSo = so.lines.length > 0 && so.lines.every((l) => (targets[l.id] ?? 0) >= l.quantity)
      if (completesSo && !so.fulfillmentApplied) {
        try {
          const items = loadInventory()
          const shortages: string[] = []
          for (const l of so.lines) {
            const item = lineStockItem(l, items)
            if (!item) continue
            const need = targets[l.id] ?? 0
            if (item.quantity < need) shortages.push(`${item.name} (${item.sku}): need ${fmtQty(need)}, have ${fmtQty(item.quantity)}`)
          }
          if (shortages.length > 0) return { error: `Stok tidak cukup untuk menyelesaikan ${so.number} — ${shortages.join("; ")}` }
        } catch { /* inventory unavailable: SO helper still guards exactly-once */ }
      }
      const result = updateFulfillment(soStore, so.id, targets)
      if ("error" in result) return result
      persistSalesOrderStore(result)
      stockApplied = result.orders.find((o) => o.id === so.id)?.fulfillmentApplied ?? stockApplied
    }
  }
  return {
    orders: store.orders.map((o) =>
      o.id === id ? { ...o, status: "delivered" as const, soSynced: existing.soId ? true : o.soSynced, stockApplied, updatedAt: nowIso() } : o,
    ),
  }
}

/**
 * Cancel from draft/shipped/delivered. Delivered DOs revert SO deliveredQty
 * via the SO helper — blocked when the SO already applied stock, because the
 * SO store has no stock-reversal path and stock must stay exactly-once.
 */
export function cancelDeliveryOrder(store: DoStore, id: string): DoStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Surat jalan tidak ditemukan" }
  if (existing.status === "cancelled") return { error: "Surat jalan sudah dibatalkan" }
  if (existing.status === "delivered" && existing.soSynced && existing.soId) {
    const soStore = loadSalesOrderStore()
    const so = soStore.orders.find((o) => o.id === existing.soId)
    if (so?.fulfillmentApplied) {
      return {
        error: `${so.number} sudah terkirim penuh dan stok sudah dipotong lewat pesanan penjualan — batalkan atau sesuaikan dulu di Pesanan Penjualan / stok`,
      }
    }
    if (so) {
      const targets: Record<string, number> = {}
      for (const l of so.lines) {
        const doLine = existing.lines.find((dl) => dl.soLineId === l.id)
        targets[l.id] = Math.max(0, l.deliveredQty - Math.max(0, doLine?.shipQty ?? 0))
      }
      const result = updateFulfillment(soStore, so.id, targets)
      if ("error" in result) return result
      persistSalesOrderStore(result)
    }
  }
  return {
    orders: store.orders.map((o) =>
      o.id === id ? { ...o, status: "cancelled" as const, soSynced: false, updatedAt: nowIso() } : o,
    ),
  }
}

export function canEditDo(s: DoStatus) { return s === "draft" }
export function canShipDo(s: DoStatus) { return s === "draft" }
export function canDeliverDo(s: DoStatus) { return s === "shipped" }
export function canCancelDo(s: DoStatus) { return s !== "cancelled" }
export function canDeleteDo(s: DoStatus) { return s === "draft" }
