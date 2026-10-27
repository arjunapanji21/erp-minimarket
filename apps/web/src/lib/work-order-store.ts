import { isSeedBlank } from "@/lib/seed-profile"
import {
  bomBatchCost,
  bomUnitCost,
  createSeedBomStore,
  effectiveQty,
  type Bom,
  type BomComponent,
} from "@/lib/bom-store"
import {
  adjustInventoryQuantity,
  loadInventory,
  persistInventory,
  type InventoryItem,
} from "@/lib/inventory-store"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import {
  loadMovementStore,
  persistMovementStore,
  productionInMovementsFor,
  productionOutMovementsFor,
} from "@/lib/movement-store"
import { businessDate } from "@/lib/business-day"

/**
 * Productions / Work Orders — frontend/localStorage only.
 *
 * A Work Order snapshots its BoM (code, version, product, outputQty and the
 * full component list incl. scrap % and unit costs) at creation time, so
 * later BoM edits never change an existing order.
 *
 * Lifecycle: Draft → In Progress → Completed, or → Cancelled (draft /
 * in-progress only). Stock is posted exactly once, at completion, guarded
 * by `stockPosted`: components are deducted (`production_out`) and the
 * finished product is received (`production_in`) against the movement
 * ledger. Starting only validates availability — nothing is deducted and
 * no reservation store exists. Consumption at completion is always the
 * planned requirement (BoM qty × (1+scrap%) × plannedQty/outputQty),
 * regardless of the good quantity actually produced.
 */
export const WORK_ORDER_STORAGE_KEY = "starter.manufacturing.work-orders"
export const WORK_ORDER_UPDATED_EVENT = "starter:work-order-updated"

export type WorkOrderStatus = "draft" | "in_progress" | "completed" | "cancelled"

export type WorkOrder = {
  id: string
  number: string
  bomId: string
  /** Snapshot of the BoM at creation — never re-read from the live BoM. */
  bomCode: string
  bomVersion: string
  productItemId: string
  productSku: string
  productName: string
  /** Finished units per BoM batch (snapshot). */
  outputQty: number
  unit: string
  /** Snapshot component lines (qty/scrap/unitCost from the BoM). */
  components: BomComponent[]
  plannedQty: number
  /** Good finished units actually received at completion. */
  producedQty?: number
  /** Rejected/scrap finished units reported at completion (display only). */
  rejectedQty?: number
  plannedStart: string
  dueDate: string
  owner: string
  status: WorkOrderStatus
  notes?: string
  /** True once completion stock posting has been applied (exactly once). */
  stockPosted: boolean
  startedAt?: string
  completedAt?: string
  createdAt: string
  updatedAt: string
}

export type WorkOrderStore = { orders: WorkOrder[] }

export const WORK_ORDER_STATUSES: { label: string; value: WorkOrderStatus }[] = [
  { label: "Draft", value: "draft" },
  { label: "In Progress", value: "in_progress" },
  { label: "Completed", value: "completed" },
  { label: "Cancelled", value: "cancelled" },
]

export const WORK_ORDER_OWNERS = [
  "Ayu Lestari",
  "Bima Prasetyo",
  "Sari Wulandari",
  "Rizky Ramadhan",
]

export function workOrderStatusLabel(status: WorkOrderStatus): string {
  return WORK_ORDER_STATUSES.find((s) => s.value === status)?.label ?? status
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
function isStatus(v: unknown): v is WorkOrderStatus {
  return v === "draft" || v === "in_progress" || v === "completed" || v === "cancelled"
}
function isSameMonth(dateStr: string, ref = new Date()): boolean {
  const d = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(d.getTime())) return false
  return d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth()
}

/* ------------------------------------------------------------------ */
/* Math (reuses bom-store helpers on the WO's snapshot)                */
/* ------------------------------------------------------------------ */

/** Planned production expressed in BoM batches (may be fractional). */
export function workOrderBatches(wo: Pick<WorkOrder, "plannedQty" | "outputQty">): number {
  return wo.outputQty > 0 ? Math.max(0, wo.plannedQty) / wo.outputQty : 0
}

/** Required qty for one snapshot component: BoM qty × (1+scrap%) × (plannedQty/outputQty). */
export function requiredQty(
  component: Pick<BomComponent, "qty" | "scrapPct">,
  wo: Pick<WorkOrder, "plannedQty" | "outputQty">,
): number {
  return effectiveQty(component) * workOrderBatches(wo)
}

/** Estimated material cost for the whole planned run (snapshot unit costs). */
export function workOrderMaterialCost(wo: Pick<WorkOrder, "components" | "outputQty" | "plannedQty">): number {
  return bomUnitCost(wo) * Math.max(0, wo.plannedQty)
}

/** Cost of one BoM batch from the snapshot (for previews). */
export function workOrderBatchCost(wo: Pick<WorkOrder, "components">): number {
  return bomBatchCost(wo)
}

export type WorkOrderLineAvailability = {
  component: BomComponent
  required: number
  stock: number
  shortage: boolean
  missing: number
}

export function workOrderRequirements(
  wo: Pick<WorkOrder, "components" | "outputQty" | "plannedQty">,
  items: InventoryItem[],
): WorkOrderLineAvailability[] {
  const byId = new Map(items.map((i) => [i.id, i]))
  return wo.components.map((component) => {
    const required = requiredQty(component, wo)
    const stock = Math.max(0, byId.get(component.itemId)?.quantity ?? 0)
    return { component, required, stock, shortage: stock < required, missing: Math.max(0, required - stock) }
  })
}

/** Human shortage lines, e.g. "MRCH-TOTE-01: need 10, stock 5". */
export function shortageLines(
  wo: Pick<WorkOrder, "components" | "outputQty" | "plannedQty">,
  items: InventoryItem[],
): string[] {
  return workOrderRequirements(wo, items)
    .filter((l) => l.shortage)
    .map((l) => `${l.component.sku}: need ${fmtQty(l.required)}, stock ${fmtQty(l.stock)}`)
}

function fmtQty(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, "")
}

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

export type WorkOrderSummary = {
  thisMonthCount: number
  inProgressCount: number
  completedThisMonthCount: number
  unitsProducedThisMonth: number
  openPlannedMaterialCost: number
  openCount: number
}

export function summarizeWorkOrders(orders: WorkOrder[], ref = new Date()): WorkOrderSummary {
  const open = orders.filter((o) => o.status === "draft" || o.status === "in_progress")
  const completedThisMonth = orders.filter(
    (o) => o.status === "completed" && isSameMonth(o.completedAt ?? o.updatedAt, ref),
  )
  return {
    thisMonthCount: orders.filter((o) => o.status !== "cancelled" && isSameMonth(o.createdAt, ref)).length,
    inProgressCount: orders.filter((o) => o.status === "in_progress").length,
    completedThisMonthCount: completedThisMonth.length,
    unitsProducedThisMonth: completedThisMonth.reduce((s, o) => s + Math.max(0, o.producedQty ?? 0), 0),
    openPlannedMaterialCost: open.reduce((s, o) => s + workOrderMaterialCost(o), 0),
    openCount: open.length,
  }
}

export function sortWorkOrdersNewestFirst(orders: WorkOrder[]): WorkOrder[] {
  return [...orders].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || b.number.localeCompare(a.number),
  )
}

export function nextWorkOrderNumber(orders: WorkOrder[]): string {
  let max = 1000
  for (const o of orders) {
    const m = /^WO-(\d+)$/i.exec(o.number.trim())
    if (!m) continue
    const n = Number(m[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  return `WO-${max + 1}`
}

export function canEditWorkOrder(o: Pick<WorkOrder, "status">): boolean {
  return o.status === "draft"
}
export function canStartWorkOrder(o: Pick<WorkOrder, "status">): boolean {
  return o.status === "draft"
}
export function canCompleteWorkOrder(o: Pick<WorkOrder, "status" | "stockPosted">): boolean {
  return o.status === "in_progress" && !o.stockPosted
}
export function canCancelWorkOrder(o: Pick<WorkOrder, "status" | "stockPosted">): boolean {
  return !o.stockPosted && (o.status === "draft" || o.status === "in_progress")
}
export function canDeleteWorkOrder(o: Pick<WorkOrder, "status" | "stockPosted">): boolean {
  return !o.stockPosted && (o.status === "draft" || o.status === "cancelled")
}

/** Deep snapshot of a BoM into WO fields (later BoM edits cannot leak in). */
export function snapshotFromBom(bom: Bom) {
  return {
    bomId: bom.id,
    bomCode: bom.code,
    bomVersion: bom.version,
    productItemId: bom.productItemId,
    productSku: bom.productSku,
    productName: bom.productName,
    outputQty: bom.outputQty,
    unit: bom.unit,
    components: bom.components.map((c) => ({ ...c })),
  }
}

/* ------------------------------------------------------------------ */
/* Seed                                                                */
/* ------------------------------------------------------------------ */

export function createSeedWorkOrderStore(): WorkOrderStore  {
  if (isSeedBlank()) return { orders: [] }
  const boms = createSeedBomStore().boms
  const byCode = (code: string) => boms.find((b) => b.code === code)!
  const wo = (
    id: string,
    number: string,
    bomCode: string,
    plannedQty: number,
    status: WorkOrderStatus,
    owner: string,
    plannedStart: string,
    dueDate: string,
    notes: string,
    extra: Partial<WorkOrder> = {},
  ): WorkOrder => ({
    id,
    number,
    ...snapshotFromBom(byCode(bomCode)),
    plannedQty,
    plannedStart,
    dueDate,
    owner,
    status,
    notes,
    stockPosted: false,
    createdAt: `${plannedStart}T08:00:00.000Z`,
    updatedAt: `${plannedStart}T09:00:00.000Z`,
    ...extra,
  })

  return {
    orders: [
      // Historical completed run — stock was posted at completion (ledger
      // entries are seeded in movement-store for WO-1001).
      wo(
        "wo_seed_01", "WO-1001", "BOM-001", 4, "completed", "Bima Prasetyo",
        "2026-10-12", "2026-10-14",
        "Mug gift sets for a corporate order. Completed and posted — components consumed, finished mugs received.",
        {
          producedQty: 4, rejectedQty: 0, stockPosted: true,
          startedAt: "2026-10-12", completedAt: "2026-10-14",
          updatedAt: "2026-10-14T15:00:00.000Z",
        },
      ),
      wo(
        "wo_seed_02", "WO-1002", "BOM-002", 4, "in_progress", "Ayu Lestari",
        "2026-10-19", "2026-10-23",
        "Merch tote bundles for the weekend retail refill.",
        { startedAt: "2026-10-19" },
      ),
      wo(
        "wo_seed_03", "WO-1003", "BOM-001", 3, "in_progress", "Sari Wulandari",
        "2026-10-20", "2026-10-24",
        "Mug gift sets for Downtown display stock.",
        { startedAt: "2026-10-20" },
      ),
      // Draft that intentionally exceeds tote stock (need 10, stock 5) so the
      // shortage state is visible and Start stays blocked until restocked.
      wo(
        "wo_seed_04", "WO-1004", "BOM-003", 10, "draft", "Rizky Ramadhan",
        "2026-10-22", "2026-10-28",
        "Home brew kits for a bulk enquiry — waiting on tote bags before it can start.",
      ),
      wo(
        "wo_seed_05", "WO-1005", "BOM-002", 2, "draft", "Ayu Lestari",
        "2026-10-21", "2026-10-26",
        "Small tote bundle run to top up Main Outlet merch.",
      ),
      // Snapshot of the archived BOM-005, kept as production history.
      wo(
        "wo_seed_06", "WO-1006", "BOM-005", 6, "cancelled", "Bima Prasetyo",
        "2026-10-10", "2026-10-15",
        "Cancelled — the croissant & coffee pairing BoM was archived and superseded by the mug gift set.",
        { updatedAt: "2026-10-11T10:00:00.000Z" },
      ),
    ],
  }
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

function normalizeComponent(raw: Partial<BomComponent>): BomComponent | null {
  const sku = String(raw.sku || "").trim()
  const name = String(raw.name || "").trim()
  if (!sku || !name) return null
  return {
    itemId: String(raw.itemId || ""),
    sku,
    name,
    unit: String(raw.unit || "pcs").trim() || "pcs",
    qty: Math.max(0, Number(raw.qty) || 0),
    scrapPct: Math.min(100, Math.max(0, Number(raw.scrapPct) || 0)),
    unitCost: Math.max(0, Number(raw.unitCost) || 0),
  }
}

function normalizeOrder(raw: Partial<WorkOrder> & { id: string }): WorkOrder | null {
  if (!raw.id || !raw.number || !raw.productName) return null
  const components = Array.isArray(raw.components)
    ? raw.components
        .map((c) => normalizeComponent(c as Partial<BomComponent>))
        .filter((c): c is BomComponent => Boolean(c))
    : []
  return {
    id: raw.id,
    number: String(raw.number).trim(),
    bomId: String(raw.bomId || ""),
    bomCode: String(raw.bomCode || ""),
    bomVersion: String(raw.bomVersion || "v1"),
    productItemId: String(raw.productItemId || ""),
    productSku: String(raw.productSku || ""),
    productName: String(raw.productName),
    outputQty: Math.max(0, Number(raw.outputQty) || 0),
    unit: String(raw.unit || "pcs"),
    components,
    plannedQty: Math.max(0, Number(raw.plannedQty) || 0),
    producedQty: raw.producedQty === undefined || raw.producedQty === null ? undefined : Math.max(0, Number(raw.producedQty) || 0),
    rejectedQty: raw.rejectedQty === undefined || raw.rejectedQty === null ? undefined : Math.max(0, Number(raw.rejectedQty) || 0),
    plannedStart: String(raw.plannedStart || today()).slice(0, 10),
    dueDate: String(raw.dueDate || raw.plannedStart || today()).slice(0, 10),
    owner: String(raw.owner || ""),
    status: isStatus(raw.status) ? raw.status : "draft",
    notes: raw.notes ? String(raw.notes) : undefined,
    stockPosted: Boolean(raw.stockPosted),
    startedAt: raw.startedAt ? String(raw.startedAt).slice(0, 10) : undefined,
    completedAt: raw.completedAt ? String(raw.completedAt).slice(0, 10) : undefined,
    createdAt: String(raw.createdAt || nowIso()),
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

export function persistWorkOrderStore(store: WorkOrderStore): boolean {
  try {
    localStorage.setItem(WORK_ORDER_STORAGE_KEY, JSON.stringify(store))
    syncStorageKeyToNest(WORK_ORDER_STORAGE_KEY, store)
  } catch {
    return false
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(WORK_ORDER_UPDATED_EVENT))
  return true
}

export function loadWorkOrderStore(): WorkOrderStore {
  try {
    const raw = localStorage.getItem(WORK_ORDER_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { orders: [] }
      const seed = createSeedWorkOrderStore()
      persistWorkOrderStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<WorkOrderStore>
    const orders = Array.isArray(parsed.orders)
      ? parsed.orders
          .map((r) => normalizeOrder(r as Partial<WorkOrder> & { id: string }))
          .filter((o): o is WorkOrder => Boolean(o))
      : []
    if (orders.length === 0) {
      if (isSeedBlank()) return { orders: [] }
      const seed = createSeedWorkOrderStore()
      persistWorkOrderStore(seed)
      return seed
    }
    return { orders }
  } catch {
    if (isSeedBlank()) return { orders: [] }
    const seed = createSeedWorkOrderStore()
    persistWorkOrderStore(seed)
    return seed
  }
}

/* ------------------------------------------------------------------ */
/* CRUD + lifecycle                                                    */
/* ------------------------------------------------------------------ */

export type WorkOrderInput = {
  bomId: string
  bomCode: string
  bomVersion: string
  productItemId: string
  productSku: string
  productName: string
  outputQty: number
  unit: string
  components: BomComponent[]
  plannedQty: number
  plannedStart: string
  dueDate: string
  owner: string
  notes?: string
}

function validateInput(input: WorkOrderInput): string | null {
  if (!input.bomId) return "Select an active BoM"
  if (!input.productItemId) return "The BoM has no finished product"
  if (!Number.isFinite(input.outputQty) || input.outputQty <= 0) return "BoM output quantity must be greater than 0"
  if (input.components.length === 0) return "The BoM has no components"
  if (!Number.isFinite(input.plannedQty) || input.plannedQty <= 0) return "Planned quantity must be greater than 0"
  const start = (input.plannedStart || today()).slice(0, 10)
  const due = (input.dueDate || start).slice(0, 10)
  if (due < start) return "Due date must be on or after the planned start"
  return null
}

function toFields(input: WorkOrderInput) {
  const start = (input.plannedStart || today()).slice(0, 10)
  return {
    bomId: input.bomId,
    bomCode: input.bomCode.trim(),
    bomVersion: input.bomVersion.trim() || "v1",
    productItemId: input.productItemId,
    productSku: input.productSku.trim(),
    productName: input.productName.trim(),
    outputQty: input.outputQty,
    unit: input.unit.trim() || "pcs",
    components: input.components.map((c) => ({ ...c })),
    plannedQty: input.plannedQty,
    plannedStart: start,
    dueDate: (input.dueDate || start).slice(0, 10),
    owner: input.owner.trim(),
    notes: input.notes?.trim() || undefined,
  }
}

export function createWorkOrder(store: WorkOrderStore, input: WorkOrderInput): WorkOrderStore | { error: string } {
  const error = validateInput(input)
  if (error) return { error }
  const order: WorkOrder = {
    id: createId("wo"),
    number: nextWorkOrderNumber(store.orders),
    ...toFields(input),
    status: "draft",
    stockPosted: false,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
  return { orders: [order, ...store.orders] }
}

export function updateWorkOrder(store: WorkOrderStore, id: string, input: WorkOrderInput): WorkOrderStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Work order not found" }
  if (!canEditWorkOrder(existing)) return { error: "Only draft work orders can be edited" }
  const error = validateInput(input)
  if (error) return { error }
  return {
    orders: store.orders.map((o) => (o.id === id ? { ...o, ...toFields(input), updatedAt: nowIso() } : o)),
  }
}

export function deleteWorkOrder(store: WorkOrderStore, id: string): WorkOrderStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Work order not found" }
  if (!canDeleteWorkOrder(existing))
    return { error: `${workOrderStatusLabel(existing.status)} work orders cannot be deleted${existing.stockPosted ? " (stock already posted)" : ""}` }
  return { orders: store.orders.filter((o) => o.id !== id) }
}

/** Draft → In Progress. Validates component availability only — no stock is deducted or reserved. */
export function startWorkOrder(store: WorkOrderStore, id: string): WorkOrderStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Work order not found" }
  if (!canStartWorkOrder(existing)) return { error: `Cannot start a ${workOrderStatusLabel(existing.status).toLowerCase()} work order` }
  if (existing.components.length === 0) return { error: "Add components via the BoM before starting" }
  try {
    const shortages = shortageLines(existing, loadInventory())
    if (shortages.length > 0) return { error: `Insufficient stock to start — ${shortages.join("; ")}` }
  } catch { /* inventory unavailable: allow start */ }
  return {
    orders: store.orders.map((o) =>
      o.id === id ? { ...o, status: "in_progress" as const, startedAt: today(), updatedAt: nowIso() } : o,
    ),
  }
}

/**
 * In Progress → Completed: the single stock-posting point (exactly once,
 * guarded by `stockPosted`). Re-validates availability, deducts the planned
 * component requirement and receives `producedQty` of the finished product,
 * writing `production_out` / `production_in` ledger entries (ref = WO number).
 * Consumption stays at the planned requirement even if produced ≠ planned.
 * Callers must persist the returned store.
 */
export function completeWorkOrder(
  store: WorkOrderStore,
  id: string,
  producedQty: number,
  rejectedQty = 0,
): WorkOrderStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Work order not found" }
  if (existing.stockPosted || existing.status === "completed") return { error: "Stock for this work order has already been posted" }
  if (existing.status !== "in_progress") return { error: `Cannot complete a ${workOrderStatusLabel(existing.status).toLowerCase()} work order` }
  if (!Number.isFinite(producedQty) || producedQty <= 0) return { error: "Produced quantity must be greater than 0" }
  if (!Number.isFinite(rejectedQty) || rejectedQty < 0) return { error: "Rejected quantity cannot be negative" }

  let items: InventoryItem[]
  try {
    items = loadInventory()
  } catch {
    return { error: "Inventory is unavailable — cannot post stock" }
  }
  const shortages = shortageLines(existing, items)
  if (shortages.length > 0) return { error: `Insufficient stock to complete — ${shortages.join("; ")}` }

  // Apply inventory side effects (components out, finished goods in).
  const byId = new Map(items.map((i) => [i.id, i]))
  const outLines: Array<{ itemId: string; sku: string; name: string; unit: string; quantity: number }> = []
  for (const line of workOrderRequirements(existing, items)) {
    if (line.required <= 0) continue
    const item = byId.get(line.component.itemId)
    if (!item) continue
    byId.set(item.id, adjustInventoryQuantity(item, -line.required))
    outLines.push({ itemId: item.id, sku: item.sku, name: item.name, unit: item.unit, quantity: line.required })
  }
  const product = byId.get(existing.productItemId)
  const inLine = product
    ? { itemId: product.id, sku: product.sku, name: product.name, unit: product.unit, quantity: producedQty }
    : { itemId: existing.productItemId, sku: existing.productSku, name: existing.productName, unit: existing.unit, quantity: producedQty }
  if (product) byId.set(product.id, adjustInventoryQuantity(product, producedQty))
  persistInventory([...byId.values()])

  try {
    const movementStore = loadMovementStore()
    persistMovementStore({
      ...movementStore,
      movements: [
        ...productionInMovementsFor({ date: today(), refNumber: existing.number, refId: existing.id, notes: `Production output ${existing.number}`, lines: [inLine] }),
        ...productionOutMovementsFor({ date: today(), refNumber: existing.number, refId: existing.id, notes: `Production consumption ${existing.number}`, lines: outLines }),
        ...movementStore.movements,
      ],
    })
  } catch { /* ledger is best-effort; stockPosted flag still prevents reposting */ }

  const completed: WorkOrder = {
    ...existing,
    status: "completed",
    producedQty,
    rejectedQty: Math.max(0, rejectedQty),
    stockPosted: true,
    completedAt: today(),
    updatedAt: nowIso(),
  }
  return { orders: store.orders.map((o) => (o.id === id ? completed : o)) }
}

export function cancelWorkOrder(store: WorkOrderStore, id: string): WorkOrderStore | { error: string } {
  const existing = store.orders.find((o) => o.id === id)
  if (!existing) return { error: "Work order not found" }
  if (!canCancelWorkOrder(existing))
    return { error: `Cannot cancel a ${workOrderStatusLabel(existing.status).toLowerCase()} work order${existing.stockPosted ? " (stock already posted)" : ""}` }
  // Nothing has been posted yet for draft / in-progress orders — no stock effect.
  return {
    orders: store.orders.map((o) => (o.id === id ? { ...o, status: "cancelled" as const, updatedAt: nowIso() } : o)),
  }
}
