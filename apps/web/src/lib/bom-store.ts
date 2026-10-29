import { isSeedBlank } from "@/lib/seed-profile"
import {
  createSeedInventory,
  primaryImage,
  type InventoryItem,
} from "@/lib/inventory-store"
import { loadValuationStore, unitCostFor } from "@/lib/valuation-store"
import { syncStorageKeyToNest } from "@/lib/business-collections"

/**
 * Bill of Materials — frontend/localStorage only.
 *
 * A BoM is a *definition* only: it describes which components (inventory
 * items) are needed to produce `outputQty` of a finished product. It never
 * deducts or adds stock — production execution (Production Orders) is a
 * separate module that will consume Active BoMs later.
 *
 * Component `unitCost` is a snapshot taken from Valuations
 * (`starter.inventory.valuation`) when the line is added; it stays editable
 * per line so a BoM can be priced even when valuation has no cost yet.
 */
export const BOM_STORAGE_KEY = "starter.manufacturing.boms"
export const BOM_UPDATED_EVENT = "starter:bom-updated"

export type BomStatus = "draft" | "active" | "archived"

export type BomComponent = {
  itemId: string
  sku: string
  name: string
  unit: string
  /** Quantity needed per output batch, before scrap. */
  qty: number
  /** Waste allowance 0–100 (%). Effective qty = qty × (1 + scrapPct/100). */
  scrapPct: number
  /** Unit cost snapshot (from valuation at add time; editable per line). */
  unitCost: number
}

export type Bom = {
  id: string
  code: string
  productItemId: string
  productSku: string
  productName: string
  /** Finished units produced per batch. */
  outputQty: number
  unit: string
  version: string
  status: BomStatus
  notes?: string
  components: BomComponent[]
  createdAt: string
  updatedAt: string
}

export type BomStore = { boms: Bom[] }

export const BOM_STATUSES: { label: string; value: BomStatus }[] = [
  { label: "Draft", value: "draft" },
  { label: "Active", value: "active" },
  { label: "Diarsipkan", value: "archived" },
]

export function bomStatusLabel(status: BomStatus): string {
  return BOM_STATUSES.find((s) => s.value === status)?.label ?? status
}

function nowIso(): string {
  return new Date().toISOString()
}
function createId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}
function isStatus(v: unknown): v is BomStatus {
  return v === "draft" || v === "active" || v === "archived"
}

/* ------------------------------------------------------------------ */
/* Cost & buildability math                                            */
/* ------------------------------------------------------------------ */

export function effectiveQty(component: Pick<BomComponent, "qty" | "scrapPct">): number {
  return Math.max(0, component.qty) * (1 + Math.min(100, Math.max(0, component.scrapPct)) / 100)
}

export function componentLineCost(component: BomComponent): number {
  return effectiveQty(component) * Math.max(0, component.unitCost)
}

/** Total material cost to produce one batch (`outputQty` finished units). */
export function bomBatchCost(bom: Pick<Bom, "components">): number {
  return bom.components.reduce((sum, c) => sum + componentLineCost(c), 0)
}

/** Material cost per single finished unit: Σ(qty×(1+scrap%)×unitCost) / outputQty. */
export function bomUnitCost(bom: Pick<Bom, "components" | "outputQty">): number {
  const output = Math.max(0, bom.outputQty)
  return output > 0 ? bomBatchCost(bom) / output : 0
}

export type BomLineAvailability = {
  component: BomComponent
  stock: number
  needPerBatch: number
  /** Whole batches this line alone can support. */
  buildableBatches: number
  shortage: boolean
}

export type BomBuildable = {
  lines: BomLineAvailability[]
  /** Max whole batches buildable now = min over lines of floor(stock / need). */
  maxBatches: number
  /** Finished units that corresponds to (maxBatches × outputQty). */
  maxUnits: number
  hasShortage: boolean
}

/**
 * Read-only "Can Build" computation against current inventory stock.
 * Lines whose item no longer exists count as stock 0 (shortage). A line with
 * zero effective need does not constrain buildability.
 */
export function bomBuildable(
  bom: Pick<Bom, "components" | "outputQty">,
  items: InventoryItem[],
): BomBuildable {
  const byId = new Map(items.map((i) => [i.id, i]))
  const lines: BomLineAvailability[] = bom.components.map((component) => {
    const stock = Math.max(0, byId.get(component.itemId)?.quantity ?? 0)
    const needPerBatch = effectiveQty(component)
    const buildableBatches =
      needPerBatch > 0 ? Math.floor(stock / needPerBatch) : Number.POSITIVE_INFINITY
    return {
      component,
      stock,
      needPerBatch,
      buildableBatches,
      shortage: stock < needPerBatch,
    }
  })
  const finite = lines.map((l) => l.buildableBatches).filter((n) => Number.isFinite(n))
  const maxBatches = lines.length === 0 ? 0 : finite.length > 0 ? Math.min(...finite) : 0
  return {
    lines,
    maxBatches: Number.isFinite(maxBatches) ? maxBatches : 0,
    maxUnits: (Number.isFinite(maxBatches) ? maxBatches : 0) * Math.max(0, bom.outputQty),
    hasShortage: lines.some((l) => l.shortage),
  }
}

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

export type BomSummary = {
  total: number
  active: number
  finishedProductsCovered: number
  totalComponents: number
  /** Mean per-unit material cost across Active BoMs (0 when none). */
  averageActiveUnitCost: number
}

export function summarizeBoms(boms: Bom[]): BomSummary {
  const active = boms.filter((b) => b.status === "active")
  const covered = new Set(boms.filter((b) => b.status !== "archived").map((b) => b.productItemId))
  return {
    total: boms.length,
    active: active.length,
    finishedProductsCovered: covered.size,
    totalComponents: boms.reduce((sum, b) => sum + b.components.length, 0),
    averageActiveUnitCost:
      active.length > 0
        ? active.reduce((sum, b) => sum + bomUnitCost(b), 0) / active.length
        : 0,
  }
}

export function sortBomsNewestFirst(boms: Bom[]): Bom[] {
  return [...boms].sort(
    (a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.code.localeCompare(a.code),
  )
}

export function nextBomCode(boms: Bom[]): string {
  let max = 0
  for (const b of boms) {
    const m = /^BOM-(\d+)$/i.exec(b.code.trim())
    if (!m) continue
    const n = Number(m[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  return `BOM-${String(max + 1).padStart(3, "0")}`
}

/** Bump a trailing version number: "v1" → "v2", "2" → "3", other text → "<text> v2". */
export function bumpVersion(version: string): string {
  const trimmed = version.trim()
  const m = /^(.*?)(\d+)\s*$/.exec(trimmed)
  if (m && m[2]) return `${m[1]}${Number(m[2]) + 1}`
  return trimmed ? `${trimmed} v2` : "v2"
}

/* ------------------------------------------------------------------ */
/* Seed                                                                */
/* ------------------------------------------------------------------ */

export function createSeedBomStore(): BomStore  {
  if (isSeedBlank()) return { boms: [] }
  const items = createSeedInventory()
  const valuation = loadValuationStoreSafe()
  const bySku = (sku: string) => items.find((i) => i.sku === sku)!
  const comp = (sku: string, qty: number, scrapPct = 0): BomComponent => {
    const item = bySku(sku)
    return {
      itemId: item.id,
      sku: item.sku,
      name: item.name,
      unit: item.unit,
      qty,
      scrapPct,
      unitCost: valuation ? unitCostFor(valuation, item) : 0,
    }
  }
  const bom = (
    id: string,
    code: string,
    productSku: string,
    outputQty: number,
    version: string,
    status: BomStatus,
    notes: string,
    components: BomComponent[],
    updatedAt: string,
  ): Bom => {
    const product = bySku(productSku)
    return {
      id,
      code,
      productItemId: product.id,
      productSku: product.sku,
      productName: product.name,
      outputQty,
      unit: product.unit,
      version,
      status,
      notes,
      components,
      createdAt: `${updatedAt}T08:00:00.000Z`,
      updatedAt: `${updatedAt}T09:00:00.000Z`,
    }
  }

  return {
    boms: [
      bom(
        "bom_seed_01", "BOM-001", "MRCH-MUG-01", 1, "v2", "active",
        "Mug gift set kit — one finished mug packed as a gift bundle with a tote and croissants. BoM is a definition only; stock is deducted by Production Orders.",
        [comp("MRCH-TOTE-01", 1, 0), comp("FOOD-CRS-01", 2, 5)],
        "2026-10-18",
      ),
      bom(
        "bom_seed_02", "BOM-002", "MRCH-TOTE-01", 1, "v1", "active",
        "Merch tote bundle — tote sold filled with a mug and a croissant for cafe retail bundles.",
        [comp("MRCH-MUG-01", 1, 0), comp("FOOD-CRS-01", 1, 5)],
        "2026-10-17",
      ),
      bom(
        "bom_seed_03", "BOM-003", "BEV-ESP-1KG", 1, "v1", "active",
        "Home brew kit — a 1kg espresso bag kitted with a mug and tote for retail sale.",
        [comp("MRCH-MUG-01", 1, 0), comp("MRCH-TOTE-01", 1, 0)],
        "2026-10-16",
      ),
      bom(
        "bom_seed_04", "BOM-004", "SUP-CUP-12", 1, "v1", "draft",
        "Oat latte service pack (draft) — materials allocated per sleeve of 12oz cups for latte service: beans, oat milk, and lids.",
        [comp("BEV-ESP-1KG", 0.5, 2), comp("BEV-OAT-1L", 2, 5), comp("SUP-LID-12", 1, 0)],
        "2026-10-19",
      ),
      bom(
        "bom_seed_05", "BOM-005", "FOOD-CRS-01", 6, "v1", "archived",
        "Croissant & coffee pairing (archived) — superseded by the mug gift set. Kept for history; duplicate it to revive as a draft.",
        [comp("BEV-ESP-1KG", 0.25, 2), comp("BEV-OAT-1L", 0.5, 5), comp("SUP-CUP-12", 0.05, 0)],
        "2026-10-10",
      ),
    ],
  }
}

/** Valuation may not be seeded yet on first BoM load; fall back gracefully. */
function loadValuationStoreSafe() {
  try {
    return loadValuationStore()
  } catch {
    return null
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

function normalizeBom(raw: Partial<Bom> & { id: string }): Bom | null {
  if (!raw.id || !raw.code || !raw.productName) return null
  const components = Array.isArray(raw.components)
    ? raw.components
        .map((c) => normalizeComponent(c as Partial<BomComponent>))
        .filter((c): c is BomComponent => Boolean(c))
    : []
  return {
    id: raw.id,
    code: String(raw.code).trim(),
    productItemId: String(raw.productItemId || ""),
    productSku: String(raw.productSku || ""),
    productName: String(raw.productName),
    outputQty: Math.max(0, Number(raw.outputQty) || 0),
    unit: String(raw.unit || "pcs"),
    version: String(raw.version || "v1"),
    status: isStatus(raw.status) ? raw.status : "draft",
    notes: raw.notes ? String(raw.notes) : undefined,
    components,
    createdAt: String(raw.createdAt || nowIso()),
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

export function persistBomStore(store: BomStore): boolean {
  try {
    localStorage.setItem(BOM_STORAGE_KEY, JSON.stringify(store))
    syncStorageKeyToNest(BOM_STORAGE_KEY, store)
  } catch {
    return false
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(BOM_UPDATED_EVENT))
  return true
}

export function loadBomStore(): BomStore {
  try {
    const raw = localStorage.getItem(BOM_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { boms: [] }
      const seed = createSeedBomStore()
      persistBomStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<BomStore>
    const boms = Array.isArray(parsed.boms)
      ? parsed.boms
          .map((r) => normalizeBom(r as Partial<Bom> & { id: string }))
          .filter((b): b is Bom => Boolean(b))
      : []
    if (boms.length === 0) {
      if (isSeedBlank()) return { boms: [] }
      const seed = createSeedBomStore()
      persistBomStore(seed)
      return seed
    }
    return { boms }
  } catch {
    if (isSeedBlank()) return { boms: [] }
    const seed = createSeedBomStore()
    persistBomStore(seed)
    return seed
  }
}

/* ------------------------------------------------------------------ */
/* CRUD                                                                */
/* ------------------------------------------------------------------ */

export type BomInput = {
  code: string
  productItemId: string
  productSku: string
  productName: string
  outputQty: number
  unit: string
  version: string
  notes?: string
  components: Array<{
    itemId: string
    sku: string
    name: string
    unit: string
    qty: number
    scrapPct: number
    unitCost: number
  }>
}

function validateInput(store: BomStore, input: BomInput, excludeId?: string): string | null {
  if (!input.code.trim()) return "BoM code is required"
  if (store.boms.some((b) => b.id !== excludeId && b.code.trim().toLowerCase() === input.code.trim().toLowerCase()))
    return "BoM code already exists"
  if (!input.productItemId) return "Select a finished product"
  if (!Number.isFinite(input.outputQty) || input.outputQty <= 0) return "Output quantity must be greater than 0"
  if (input.components.length === 0) return "Add at least one component"
  const seen = new Set<string>()
  for (const c of input.components) {
    if (!c.itemId || !c.sku.trim() || !c.name.trim()) return "Each component needs an inventory item"
    if (c.itemId === input.productItemId)
      return `"${c.name}" is the finished product — a BoM cannot contain itself`
    if (seen.has(c.itemId)) return `Component "${c.name}" is already in this BoM — increase its quantity instead`
    seen.add(c.itemId)
    if (!Number.isFinite(c.qty) || c.qty <= 0) return `Quantity for "${c.name}" must be greater than 0`
    if (!Number.isFinite(c.scrapPct) || c.scrapPct < 0 || c.scrapPct > 100)
      return `Scrap % for "${c.name}" must be between 0 and 100`
    if (!Number.isFinite(c.unitCost) || c.unitCost < 0) return `Unit cost for "${c.name}" cannot be negative`
  }
  return null
}

function toComponents(input: BomInput): BomComponent[] {
  return input.components.map((c) => ({
    itemId: c.itemId,
    sku: c.sku.trim(),
    name: c.name.trim(),
    unit: c.unit.trim() || "pcs",
    qty: c.qty,
    scrapPct: Math.min(100, Math.max(0, c.scrapPct)),
    unitCost: Math.max(0, c.unitCost),
  }))
}

export function createBom(store: BomStore, input: BomInput): BomStore | { error: string } {
  const error = validateInput(store, input)
  if (error) return { error }
  const bom: Bom = {
    id: createId("bom"),
    code: input.code.trim(),
    productItemId: input.productItemId,
    productSku: input.productSku.trim(),
    productName: input.productName.trim(),
    outputQty: input.outputQty,
    unit: input.unit.trim() || "pcs",
    version: input.version.trim() || "v1",
    status: "draft",
    notes: input.notes?.trim() || undefined,
    components: toComponents(input),
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
  return { boms: [bom, ...store.boms] }
}

export function canEditBom(status: BomStatus): boolean {
  return status !== "archived"
}

export function updateBom(store: BomStore, id: string, input: BomInput): BomStore | { error: string } {
  const existing = store.boms.find((b) => b.id === id)
  if (!existing) return { error: "BoM not found" }
  if (!canEditBom(existing.status)) return { error: "Archived BoMs are read-only — duplicate it to make changes" }
  const error = validateInput(store, input, id)
  if (error) return { error }
  return {
    boms: store.boms.map((b) =>
      b.id === id
        ? {
            ...b,
            code: input.code.trim(),
            productItemId: input.productItemId,
            productSku: input.productSku.trim(),
            productName: input.productName.trim(),
            outputQty: input.outputQty,
            unit: input.unit.trim() || "pcs",
            version: input.version.trim() || b.version,
            notes: input.notes?.trim() || undefined,
            components: toComponents(input),
            updatedAt: nowIso(),
          }
        : b,
    ),
  }
}

export function setBomStatus(store: BomStore, id: string, status: BomStatus): BomStore | { error: string } {
  const existing = store.boms.find((b) => b.id === id)
  if (!existing) return { error: "BoM not found" }
  if (status === "active" && existing.status === "archived")
    return { error: "Archived BoMs cannot be activated — duplicate it as a draft first" }
  if (status === "active" && existing.components.length === 0)
    return { error: "Add at least one component before activating" }
  return { boms: store.boms.map((b) => (b.id === id ? { ...b, status, updatedAt: nowIso() } : b)) }
}

export function duplicateBom(store: BomStore, id: string): BomStore | { error: string } {
  const existing = store.boms.find((b) => b.id === id)
  if (!existing) return { error: "BoM not found" }
  const copy: Bom = {
    ...existing,
    id: createId("bom"),
    code: nextBomCode(store.boms),
    version: bumpVersion(existing.version),
    status: "draft",
    components: existing.components.map((c) => ({ ...c })),
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
  return { boms: [copy, ...store.boms] }
}

export function deleteBom(store: BomStore, id: string): BomStore | { error: string } {
  if (!store.boms.some((b) => b.id === id)) return { error: "BoM not found" }
  return { boms: store.boms.filter((b) => b.id !== id) }
}

/** Finished-product thumbnail helper (kept here so the page stays lean). */
export function bomProductImage(bom: Pick<Bom, "productItemId">, items: InventoryItem[]): string {
  const item = items.find((i) => i.id === bom.productItemId)
  return item ? primaryImage(item) : ""
}