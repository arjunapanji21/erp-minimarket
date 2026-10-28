import { effectiveQty } from "@/lib/bom-store"
import { isSeedBlank } from "@/lib/seed-profile"

import { createSeedInventory } from "@/lib/inventory-store"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { businessDate } from "@/lib/business-day"

/**
 * Material Issuance — frontend/localStorage only. Model (B): a picking /
 * warehouse-handover document.
 *
 * Posting an issuance records that the warehouse handed materials to
 * production. It deliberately writes NO inventory or movement-ledger
 * entries (`stockPosted` stays `false`): inventory is a single global
 * quantity with no WIP location, so deducting at handover would either
 * double-count or strand stock. Actual stock consumption happens once,
 * when the Work Order completes (Work Orders post `production_out` for the
 * full planned requirement). Per-WO issued totals here are a read-only
 * derivation from posted (issued, non-cancelled) issuances — Work Orders
 * are never mutated by this module.
 */
export const MATERIAL_ISSUANCE_STORAGE_KEY = "starter.manufacturing.material-issuances"
export const MATERIAL_ISSUANCE_UPDATED_EVENT = "starter:material-issuance-updated"

export type MaterialIssuanceStatus = "draft" | "issued" | "cancelled"
export type MaterialIssuanceType = "work-order" | "manual"

export type MaterialIssuanceLine = {
  id: string
  itemId: string
  sku: string
  name: string
  unit: string
  /** WO snapshot requirement for this component (work-order type only). */
  requiredQty?: number
  issuedQty: number
  /** Optional short per-line reason (manual issues, e.g. samples). */
  reason?: string
}

export type MaterialIssuance = {
  id: string
  number: string
  type: MaterialIssuanceType
  workOrderId?: string
  workOrderNumber?: string
  productName?: string
  date: string
  issuedBy: string
  receivedBy: string
  status: MaterialIssuanceStatus
  notes?: string
  lines: MaterialIssuanceLine[]
  /** Always false under model (B) — see header. Stock posts at WO completion. */
  stockPosted: false
  createdAt: string
  updatedAt: string
}

export type MaterialIssuanceStore = { issuances: MaterialIssuance[] }

/** Minimal WO shape issuance needs (matches work-order-store's snapshot model). */
export type WorkOrderLike = {
  id: string
  number: string
  productName: string
  plannedQty: number
  outputQty: number
  status: string
  components: Array<{
    itemId: string
    sku: string
    name: string
    unit: string
    qty: number
    scrapPct: number
  }>
}

export const MATERIAL_ISSUANCE_STATUSES: { label: string; value: MaterialIssuanceStatus }[] = [
  { label: "Draft", value: "draft" },
  { label: "Issued", value: "issued" },
  { label: "Dibatalkan", value: "cancelled" },
]

export const MATERIAL_ISSUANCE_TYPES: { label: string; value: MaterialIssuanceType }[] = [
  { label: "Work Order", value: "work-order" },
  { label: "Manual / No WO", value: "manual" },
]

export function materialIssuanceStatusLabel(s: MaterialIssuanceStatus): string {
  return MATERIAL_ISSUANCE_STATUSES.find((x) => x.value === s)?.label ?? s
}
export function materialIssuanceTypeLabel(t: MaterialIssuanceType): string {
  return MATERIAL_ISSUANCE_TYPES.find((x) => x.value === t)?.label ?? t
}

function today(): string { return businessDate(new Date()) }
function nowIso(): string { return new Date().toISOString() }
function createId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}
function isStatus(v: unknown): v is MaterialIssuanceStatus {
  return v === "draft" || v === "issued" || v === "cancelled"
}
function isSameMonth(dateStr: string, ref = new Date()): boolean {
  const d = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  return !Number.isNaN(d.getTime()) && d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth()
}
export function fmtMiQty(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, "")
}

/* ------------------------------------------------------------------ */
/* WO requirement math (snapshot: qty × (1+scrap%) × planned/output)   */
/* ------------------------------------------------------------------ */

export function requiredQtyForWoLine(
  component: { qty: number; scrapPct: number },
  wo: Pick<WorkOrderLike, "plannedQty" | "outputQty">,
): number {
  const batches = wo.outputQty > 0 ? Math.max(0, wo.plannedQty) / wo.outputQty : 0
  return effectiveQty(component) * batches
}

export function linesFromWorkOrder(
  wo: WorkOrderLike,
  alreadyIssued: Map<string, number>,
): MaterialIssuanceLine[] {
  return wo.components.map((c) => {
    const requiredQty = requiredQtyForWoLine(c, wo)
    const remaining = Math.max(0, requiredQty - (alreadyIssued.get(c.itemId) ?? 0))
    return {
      id: createId("mil"),
      itemId: c.itemId, sku: c.sku, name: c.name, unit: c.unit,
      requiredQty, issuedQty: remaining,
    }
  })
}

/** Posted (issued, non-cancelled) qty per itemId for one WO. Cancelled/drafts excluded. */
export function issuedQtyByItemForWo(
  issuances: MaterialIssuance[],
  workOrderId: string,
  excludeIssuanceId?: string,
): Map<string, number> {
  const map = new Map<string, number>()
  for (const doc of issuances) {
    if (doc.type !== "work-order" || doc.workOrderId !== workOrderId) continue
    if (doc.status !== "issued") continue
    if (excludeIssuanceId && doc.id === excludeIssuanceId) continue
    for (const line of doc.lines) {
      map.set(line.itemId, (map.get(line.itemId) ?? 0) + Math.max(0, line.issuedQty))
    }
  }
  return map
}

export function remainingQtyForWoLine(requiredQty: number, alreadyIssued: number): number {
  return Math.max(0, requiredQty - Math.max(0, alreadyIssued))
}

/** In-progress WOs that still have unissued required qty, with remaining units. */
export function openWorkOrderNeeds(
  issuances: MaterialIssuance[],
  workOrders: WorkOrderLike[],
): { wo: WorkOrderLike; remainingUnits: number; remainingLines: number }[] {
  const out: { wo: WorkOrderLike; remainingUnits: number; remainingLines: number }[] = []
  for (const wo of workOrders) {
    if (wo.status !== "in_progress") continue
    const issued = issuedQtyByItemForWo(issuances, wo.id)
    let remainingUnits = 0
    let remainingLines = 0
    for (const c of wo.components) {
      const remaining = remainingQtyForWoLine(requiredQtyForWoLine(c, wo), issued.get(c.itemId) ?? 0)
      if (remaining > 0) { remainingUnits += remaining; remainingLines += 1 }
    }
    if (remainingLines > 0) out.push({ wo, remainingUnits, remainingLines })
  }
  return out
}

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

export type MaterialIssuanceSummary = {
  issuedTodayCount: number
  issuedThisMonthCount: number
  draftCount: number
  unitsIssuedThisMonth: number
  openWoNeedsCount: number
  openWoRemainingUnits: number
}

export function summarizeIssuances(
  issuances: MaterialIssuance[],
  openNeeds?: { remainingUnits: number }[],
): MaterialIssuanceSummary {
  const todayStr = today()
  const issued = issuances.filter((d) => d.status === "issued")
  return {
    issuedTodayCount: issued.filter((d) => d.date === todayStr).length,
    issuedThisMonthCount: issued.filter((d) => isSameMonth(d.date)).length,
    draftCount: issuances.filter((d) => d.status === "draft").length,
    unitsIssuedThisMonth: issued
      .filter((d) => isSameMonth(d.date))
      .reduce((s, d) => s + d.lines.reduce((a, l) => a + Math.max(0, l.issuedQty), 0), 0),
    openWoNeedsCount: openNeeds?.length ?? 0,
    openWoRemainingUnits: openNeeds?.reduce((s, n) => s + n.remainingUnits, 0) ?? 0,
  }
}

export function issuanceQtySummary(doc: MaterialIssuance): string {
  const units = doc.lines.reduce((s, l) => s + Math.max(0, l.issuedQty), 0)
  return `${doc.lines.length} item${doc.lines.length === 1 ? "" : "s"} · ${fmtMiQty(units)} units`
}
export function issuanceTotalQty(doc: MaterialIssuance): number {
  return doc.lines.reduce((s, l) => s + Math.max(0, l.issuedQty), 0)
}

export function nextIssuanceNumber(issuances: MaterialIssuance[]): string {
  let max = 1000
  for (const d of issuances) {
    const m = /^MI-(\d+)$/i.exec(d.number.trim())
    if (!m) continue
    const n = Number(m[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  return `MI-${max + 1}`
}

export function sortIssuancesNewestFirst(issuances: MaterialIssuance[]): MaterialIssuance[] {
  return [...issuances].sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))
}

export function canEditIssuance(s: MaterialIssuanceStatus) { return s === "draft" }
export function canPostIssuance(s: MaterialIssuanceStatus) { return s === "draft" }
export function canCancelIssuance(s: MaterialIssuanceStatus) { return s === "draft" || s === "issued" }
export function canDeleteIssuance(s: MaterialIssuanceStatus) { return s === "draft" }

/* ------------------------------------------------------------------ */
/* Seed — consistent with WO seeds WO-1002 / WO-1003 (if still present) */
/* ------------------------------------------------------------------ */

export function createSeedMaterialIssuanceStore(): MaterialIssuanceStore  {
  if (isSeedBlank()) return { issuances: [] }
  const items = createSeedInventory()
  const bySku = (sku: string) => items.find((i) => i.sku === sku)!
  const line = (
    id: string, sku: string, issuedQty: number,
    extra: Partial<MaterialIssuanceLine> = {},
  ): MaterialIssuanceLine => {
    const item = bySku(sku)
    return { id, itemId: item.id, sku: item.sku, name: item.name, unit: item.unit, issuedQty, ...extra }
  }
  const doc = (d: Omit<MaterialIssuance, "stockPosted" | "createdAt"> & { createdAt?: string }): MaterialIssuance => ({
    ...d, stockPosted: false, createdAt: d.createdAt ?? `${d.date}T08:00:00.000Z`,
  })

  return {
    issuances: [
      // WO-1002 (BOM-002, planned 4): mug required 4, croissant required 4 × 1.05 = 4.2.
      doc({
        id: "mi_seed_01", number: "MI-1001", type: "work-order",
        workOrderId: "wo_seed_02", workOrderNumber: "WO-1002",
        productName: "Canvas tote bag",
        date: "2026-10-20", issuedBy: "Warehouse Admin", receivedBy: "Ayu Lestari",
        status: "issued", notes: "Full kit handed to production for the weekend tote run.",
        lines: [
          line("mil_s01a", "MRCH-MUG-01", 4, { requiredQty: 4 }),
          line("mil_s01b", "FOOD-CRS-01", 4.2, { requiredQty: 4.2 }),
        ],
        updatedAt: "2026-10-20T09:00:00.000Z",
      }),
      // WO-1003 (BOM-001, planned 3): tote required 3, croissant required 2 × 1.05 × 3 = 6.3.
      doc({
        id: "mi_seed_02", number: "MI-1002", type: "work-order",
        workOrderId: "wo_seed_03", workOrderNumber: "WO-1003",
        productName: "Harbor Cafe mug",
        date: "2026-10-20", issuedBy: "Warehouse Admin", receivedBy: "Sari Wulandari",
        status: "draft", notes: "Partial pick prepared — awaiting croissant top-up.",
        lines: [
          line("mil_s02a", "MRCH-TOTE-01", 2, { requiredQty: 3 }),
          line("mil_s02b", "FOOD-CRS-01", 3, { requiredQty: 6.3 }),
        ],
        updatedAt: "2026-10-20T10:00:00.000Z",
      }),
      doc({
        id: "mi_seed_03", number: "MI-1003", type: "manual",
        date: "2026-10-19", issuedBy: "Warehouse Admin", receivedBy: "Main Outlet Lead",
        status: "issued", notes: "Cafe service consumables for Main Outlet.",
        lines: [
          line("mil_s03a", "SUP-CUP-12", 10, { reason: "Cafe service" }),
          line("mil_s03b", "SUP-LID-12", 5, { reason: "Cafe service" }),
        ],
        updatedAt: "2026-10-19T15:00:00.000Z",
      }),
      doc({
        id: "mi_seed_04", number: "MI-1004", type: "manual",
        date: "2026-10-18", issuedBy: "Warehouse Admin", receivedBy: "Bima Prasetyo",
        status: "cancelled", notes: "Duplicate request — cancelled.",
        lines: [line("mil_s04a", "BEV-OAT-1L", 2, { reason: "Samples" })],
        updatedAt: "2026-10-18T11:00:00.000Z",
      }),
      doc({
        id: "mi_seed_05", number: "MI-1005", type: "manual",
        date: "2026-10-17", issuedBy: "Warehouse Admin", receivedBy: "Rizky Ramadhan",
        status: "issued", notes: "Grinder maintenance spares.",
        lines: [line("mil_s05a", "EQ-GRD-BURR", 1, { reason: "Maintenance" })],
        updatedAt: "2026-10-17T13:00:00.000Z",
      }),
    ],
  }
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

function normalizeLine(raw: Partial<MaterialIssuanceLine>): MaterialIssuanceLine | null {
  const sku = String(raw.sku || "").trim()
  const name = String(raw.name || "").trim()
  if (!sku || !name) return null
  return {
    id: raw.id ? String(raw.id) : createId("mil"),
    itemId: String(raw.itemId || ""),
    sku, name,
    unit: String(raw.unit || "pcs").trim() || "pcs",
    requiredQty: raw.requiredQty === undefined || raw.requiredQty === null ? undefined : Math.max(0, Number(raw.requiredQty) || 0),
    issuedQty: Math.max(0, Number(raw.issuedQty) || 0),
    reason: raw.reason ? String(raw.reason).trim() || undefined : undefined,
  }
}

function normalizeDoc(raw: Partial<MaterialIssuance> & { id: string }): MaterialIssuance | null {
  if (!raw.id || !raw.number) return null
  const lines = Array.isArray(raw.lines)
    ? raw.lines.map((l) => normalizeLine(l as Partial<MaterialIssuanceLine>)).filter((l): l is MaterialIssuanceLine => Boolean(l))
    : []
  return {
    id: raw.id,
    number: String(raw.number).trim(),
    type: raw.type === "manual" ? "manual" : "work-order",
    workOrderId: raw.workOrderId ? String(raw.workOrderId) : undefined,
    workOrderNumber: raw.workOrderNumber ? String(raw.workOrderNumber) : undefined,
    productName: raw.productName ? String(raw.productName) : undefined,
    date: String(raw.date || today()).slice(0, 10),
    issuedBy: String(raw.issuedBy || "").trim(),
    receivedBy: String(raw.receivedBy || "").trim(),
    status: isStatus(raw.status) ? raw.status : "draft",
    notes: raw.notes ? String(raw.notes).trim() : undefined,
    lines,
    stockPosted: false,
    createdAt: String(raw.createdAt || nowIso()),
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

export function persistMaterialIssuanceStore(store: MaterialIssuanceStore): boolean {
  try {
    localStorage.setItem(MATERIAL_ISSUANCE_STORAGE_KEY, JSON.stringify(store))
    syncStorageKeyToNest(MATERIAL_ISSUANCE_STORAGE_KEY, store)
  } catch { return false }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(MATERIAL_ISSUANCE_UPDATED_EVENT))
  return true
}

export function loadMaterialIssuanceStore(): MaterialIssuanceStore {
  try {
    const raw = localStorage.getItem(MATERIAL_ISSUANCE_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { issuances: [] }
      const seed = createSeedMaterialIssuanceStore()
      persistMaterialIssuanceStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<MaterialIssuanceStore>
    const issuances = Array.isArray(parsed.issuances)
      ? parsed.issuances.map((r) => normalizeDoc(r as Partial<MaterialIssuance> & { id: string })).filter((d): d is MaterialIssuance => Boolean(d))
      : []
    if (issuances.length === 0) {
      if (isSeedBlank()) return { issuances: [] }
      const seed = createSeedMaterialIssuanceStore()
      persistMaterialIssuanceStore(seed)
      return seed
    }
    return { issuances }
  } catch {
    if (isSeedBlank()) return { issuances: [] }
    const seed = createSeedMaterialIssuanceStore()
    persistMaterialIssuanceStore(seed)
    return seed
  }
}

/* ------------------------------------------------------------------ */
/* CRUD + lifecycle (no inventory / movement mutation — model B)       */
/* ------------------------------------------------------------------ */

export type MaterialIssuanceInput = {
  number: string
  type: MaterialIssuanceType
  workOrderId?: string
  workOrderNumber?: string
  productName?: string
  date: string
  issuedBy: string
  receivedBy: string
  notes?: string
  lines: Array<{
    id?: string
    itemId: string
    sku: string
    name: string
    unit: string
    requiredQty?: number
    issuedQty: number
    reason?: string
  }>
}

function validateInput(
  store: MaterialIssuanceStore,
  input: MaterialIssuanceInput,
  excludeId?: string,
): string | null {
  if (!input.number.trim()) return "Issuance number is required"
  if (store.issuances.some((d) => d.id !== excludeId && d.number.trim().toLowerCase() === input.number.trim().toLowerCase()))
    return "Issuance number already exists"
  if (input.type === "work-order" && !input.workOrderId) return "Select a work order"
  if (!input.issuedBy.trim()) return "Issued by is required"
  if (!input.receivedBy.trim()) return "Received by is required"
  if (input.lines.length === 0) return "Add at least one line item"
  const seen = new Set<string>()
  for (const line of input.lines) {
    if (!line.itemId || !line.sku.trim() || !line.name.trim()) return "Each line needs an inventory item"
    if (seen.has(line.itemId)) return `"${line.name}" is already on this issuance — increase its quantity instead`
    seen.add(line.itemId)
    if (!Number.isFinite(line.issuedQty) || line.issuedQty < 0)
      return `Issue qty for "${line.name}" cannot be negative`
    if (input.type === "work-order" && line.requiredQty !== undefined && line.issuedQty > line.requiredQty + 1e-9)
      return `Issue qty for "${line.name}" exceeds WO required qty (${fmtMiQty(line.requiredQty)}) — over-issue is not allowed`
  }
  if (!input.lines.some((l) => l.issuedQty > 0)) return "Enter an issue quantity on at least one line"
  return null
}

function toLines(input: MaterialIssuanceInput): MaterialIssuanceLine[] {
  return input.lines.map((l) => ({
    id: l.id ? String(l.id) : createId("mil"),
    itemId: l.itemId, sku: l.sku.trim(), name: l.name.trim(),
    unit: l.unit.trim() || "pcs",
    requiredQty: input.type === "work-order" ? l.requiredQty : undefined,
    issuedQty: Math.max(0, l.issuedQty),
    reason: l.reason?.trim() || undefined,
  }))
}

function toDocFields(input: MaterialIssuanceInput) {
  return {
    number: input.number.trim(),
    type: input.type,
    workOrderId: input.type === "work-order" ? input.workOrderId : undefined,
    workOrderNumber: input.type === "work-order" ? input.workOrderNumber : undefined,
    productName: input.type === "work-order" ? input.productName : undefined,
    date: (input.date || today()).slice(0, 10),
    issuedBy: input.issuedBy.trim(),
    receivedBy: input.receivedBy.trim(),
    notes: input.notes?.trim() || undefined,
    lines: toLines(input),
  }
}

export function createIssuance(
  store: MaterialIssuanceStore,
  input: MaterialIssuanceInput,
): MaterialIssuanceStore | { error: string } {
  const error = validateInput(store, input)
  if (error) return { error }
  const doc: MaterialIssuance = {
    id: createId("mi"),
    ...toDocFields(input),
    status: "draft",
    stockPosted: false,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
  return { issuances: [doc, ...store.issuances] }
}

export function updateIssuance(
  store: MaterialIssuanceStore,
  id: string,
  input: MaterialIssuanceInput,
): MaterialIssuanceStore | { error: string } {
  const existing = store.issuances.find((d) => d.id === id)
  if (!existing) return { error: "Material issuance not found" }
  if (!canEditIssuance(existing.status)) return { error: "Only draft issuances can be edited" }
  // WO link is locked after creation so required-qty snapshots stay coherent.
  if (existing.type === "work-order" && input.workOrderId && input.workOrderId !== existing.workOrderId)
    return { error: "The linked work order cannot be changed — cancel and re-create instead" }
  const error = validateInput(store, input, id)
  if (error) return { error }
  return {
    issuances: store.issuances.map((d) =>
      d.id === id ? { ...d, ...toDocFields(input), updatedAt: nowIso() } : d,
    ),
  }
}

export function deleteIssuance(
  store: MaterialIssuanceStore,
  id: string,
): MaterialIssuanceStore | { error: string } {
  const existing = store.issuances.find((d) => d.id === id)
  if (!existing) return { error: "Material issuance not found" }
  if (!canDeleteIssuance(existing.status)) return { error: "Only draft issuances can be deleted" }
  return { issuances: store.issuances.filter((d) => d.id !== id) }
}

/**
 * Draft → Issued. Validates (a) qty ≤ remaining WO requirement (posted
 * issuances for that WO, this draft excluded) and (b) qty ≤ current global
 * stock — the warehouse cannot hand over what does not exist. Writes NO
 * inventory/movement entries (model B).
 * `stockByItemId` maps itemId → global qty on hand.
 */
export function postIssuance(
  store: MaterialIssuanceStore,
  id: string,
  stockByItemId: Map<string, number>,
): MaterialIssuanceStore | { error: string } {
  const existing = store.issuances.find((d) => d.id === id)
  if (!existing) return { error: "Material issuance not found" }
  if (!canPostIssuance(existing.status)) return { error: "Only draft issuances can be issued" }
  if (existing.lines.length === 0) return { error: "Add at least one line item before issuing" }
  if (!existing.lines.some((l) => l.issuedQty > 0)) return { error: "Enter an issue quantity on at least one line" }

  const already = existing.type === "work-order" && existing.workOrderId
    ? issuedQtyByItemForWo(store.issuances, existing.workOrderId, existing.id)
    : new Map<string, number>()

  const shortages: string[] = []
  for (const line of existing.lines) {
    if (line.issuedQty <= 0) continue
    if (existing.type === "work-order" && line.requiredQty !== undefined) {
      const remaining = remainingQtyForWoLine(line.requiredQty, already.get(line.itemId) ?? 0)
      if (line.issuedQty > remaining + 1e-9)
        return { error: `Issue qty for "${line.name}" exceeds remaining WO requirement (${fmtMiQty(remaining)} ${line.unit})` }
    }
    const stock = stockByItemId.get(line.itemId)
    if (stock !== undefined && line.issuedQty > stock + 1e-9) {
      shortages.push(`${line.sku}: issue ${fmtMiQty(line.issuedQty)}, stock ${fmtMiQty(stock)}`)
    }
  }
  if (shortages.length > 0)
    return { error: `Insufficient stock to issue — ${shortages.join("; ")}` }

  return {
    issuances: store.issuances.map((d) =>
      d.id === id ? { ...d, status: "issued" as const, stockPosted: false as const, updatedAt: nowIso() } : d,
    ),
  }
}

/** Draft/Issued → Cancelled. No reversal needed under model (B): cancelled docs are excluded from issued totals. */
export function cancelIssuance(
  store: MaterialIssuanceStore,
  id: string,
): MaterialIssuanceStore | { error: string } {
  const existing = store.issuances.find((d) => d.id === id)
  if (!existing) return { error: "Material issuance not found" }
  if (!canCancelIssuance(existing.status))
    return { error: `Cannot cancel a ${materialIssuanceStatusLabel(existing.status).toLowerCase()} issuance` }
  return {
    issuances: store.issuances.map((d) =>
      d.id === id ? { ...d, status: "cancelled" as const, updatedAt: nowIso() } : d,
    ),
  }
}
