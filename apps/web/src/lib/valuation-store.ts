import { buildCsvPreambleRows } from "@/lib/company-info"
import { isSeedBlank } from "@/lib/seed-profile"

import { syncStorageKeyToNest } from "@/lib/business-collections"
import {
  createSeedInventory,
  type InventoryItem,
} from "@/lib/inventory-store"

/**
 * Valuations & Reports — frontend/localStorage only.
 *
 * Item Master (`starter.inventory`) intentionally has NO cost field, so unit
 * costs live in this separate map keyed by item id (SKU as fallback on read).
 * Keeping costs here avoids migrating / overwriting the inventory schema:
 * POS and Item Master stay untouched, and this page owns cost editing.
 *
 * Valuation methods: the app tracks one global quantity per item and there
 * are no purchase cost layers (PO lines are free-text descriptions with no
 * clean SKU mapping, Goods Receipts do not persist per-receipt cost layers),
 * so FIFO / LIFO / Weighted Average all consume the single current cost
 * layer and therefore yield the same total today. The selected method is
 * persisted and labelled on every row; Weighted Average edits that layer
 * directly. If receipt layers are introduced later, FIFO/LIFO can consume
 * them without changing this store's shape.
 */
export const VALUATION_STORAGE_KEY = "starter.inventory.valuation"
export const VALUATION_UPDATED_EVENT = "starter:valuation-updated"

export type ValuationMethod = "average" | "fifo" | "lifo"

export type ValuationStore = {
  method: ValuationMethod
  /** Unit cost per inventory item id. */
  costs: Record<string, number>
  updatedAt: string
}

export const VALUATION_METHODS: { label: string; value: ValuationMethod; shortLabel: string; description: string }[] = [
  {
    label: "Rata-rata Tertimbang",
    shortLabel: "Average",
    value: "average",
    description: "Setiap unit dinilai dengan harga pokok rata-rata saat ini. Mengubah harga pokok di bawah langsung memperbarui rata-rata tersebut.",
  },
  {
    label: "FIFO (Masuk Pertama, Keluar Pertama)",
    shortLabel: "FIFO",
    value: "fifo",
    description: "Lapisan penerimaan terlama dibebankan lebih dulu. Lapisan penerimaan belum disimpan, jadi FIFO saat ini menilai stok pada satu lapisan harga pokok — totalnya sama dengan Rata-rata.",
  },
  {
    label: "LIFO (Masuk Terakhir, Keluar Pertama)",
    shortLabel: "LIFO",
    value: "lifo",
    description: "Lapisan penerimaan terbaru dibebankan lebih dulu. Lapisan penerimaan belum disimpan, jadi LIFO saat ini menilai stok pada satu lapisan harga pokok — totalnya sama dengan Rata-rata.",
  },
]

export function valuationMethodLabel(method: ValuationMethod): string {
  return VALUATION_METHODS.find((m) => m.value === method)?.label ?? method
}
export function valuationMethodShortLabel(method: ValuationMethod): string {
  return VALUATION_METHODS.find((m) => m.value === method)?.shortLabel ?? method
}

/**
 * Seed costs aligned with the unit-cost snapshots already used by the seeded
 * Stock Taking sessions (ST-1001/ST-1002), so variance values and valuation
 * totals agree across pages. Keyed by seed item id, with SKU fallback.
 */
const SEED_COSTS_BY_SKU: Record<string, number> = {
  "BEV-ESP-1KG": 18,
  "BEV-OAT-1L": 2.5,
  "FOOD-CRS-01": 1.2,
  "FOOD-BGL-01": 1.5,
  "MRCH-MUG-01": 12,
  "MRCH-TOTE-01": 8,
  "SUP-CUP-12": 4,
  "SUP-LID-12": 3,
  "EQ-GRD-BURR": 45,
  "EQ-WTR-FLT": 28,
}

export function seedCosts(): Record<string, number> {
  const costs: Record<string, number> = {}
  for (const item of createSeedInventory()) {
    const cost = SEED_COSTS_BY_SKU[item.sku.toUpperCase()]
    if (cost !== undefined) costs[item.id] = cost
  }
  return costs
}

function nowIso(): string {
  return new Date().toISOString()
}

function isMethod(v: unknown): v is ValuationMethod {
  return v === "average" || v === "fifo" || v === "lifo"
}

export function createSeedValuationStore(): ValuationStore {
  if (isSeedBlank()) return { method: "average", costs: {}, updatedAt: nowIso() }
  return { method: "average", costs: seedCosts(), updatedAt: nowIso() }
}

export function persistValuationStore(store: ValuationStore): boolean {
  try {
    localStorage.setItem(VALUATION_STORAGE_KEY, JSON.stringify(store))
    syncStorageKeyToNest(VALUATION_STORAGE_KEY, store)
  } catch {
    return false
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(VALUATION_UPDATED_EVENT))
  }
  return true
}

export function loadValuationStore(): ValuationStore {
  try {
    const raw = localStorage.getItem(VALUATION_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { method: "average", costs: {}, updatedAt: new Date().toISOString() }
      const seed = createSeedValuationStore()
      persistValuationStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<ValuationStore>
    const costs: Record<string, number> = {}
    if (parsed.costs && typeof parsed.costs === "object") {
      for (const [key, value] of Object.entries(parsed.costs)) {
        const n = Number(value)
        if (Number.isFinite(n) && n >= 0) costs[key] = n
      }
    }
    // Fill in seed costs for demo items that predate this store / were just
    // added — an explicitly saved 0 is a present key and is left alone.
    for (const [key, value] of Object.entries(seedCosts())) {
      if (!(key in costs)) costs[key] = value
    }
    return {
      method: isMethod(parsed.method) ? parsed.method : "average",
      costs,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : nowIso(),
    }
  } catch {
    if (isSeedBlank()) return { method: "average", costs: {}, updatedAt: new Date().toISOString() }
    const seed = createSeedValuationStore()
    persistValuationStore(seed)
    return seed
  }
}

export function setValuationMethod(store: ValuationStore, method: ValuationMethod): ValuationStore {
  return { ...store, method, updatedAt: nowIso() }
}

export function setItemUnitCost(store: ValuationStore, item: Pick<InventoryItem, "id">, unitCost: number): ValuationStore {
  return {
    ...store,
    costs: { ...store.costs, [item.id]: Math.max(0, Number.isFinite(unitCost) ? unitCost : 0) },
    updatedAt: nowIso(),
  }
}

/** Bulk set HPP dari impor Master Item (id → cost). */
export function mergeItemUnitCosts(
  store: ValuationStore,
  costsByItemId: Record<string, number>,
): ValuationStore {
  const costs = { ...store.costs }
  for (const [id, raw] of Object.entries(costsByItemId)) {
    const n = Number(raw)
    if (!id || !Number.isFinite(n) || n < 0) continue
    costs[id] = n
  }
  return { ...store, costs, updatedAt: nowIso() }
}

/** Unit cost for an item: by item id first, then by SKU (seed / legacy keys). */
export function unitCostFor(store: ValuationStore, item: Pick<InventoryItem, "id" | "sku">): number {
  const byId = store.costs[item.id]
  if (typeof byId === "number" && Number.isFinite(byId)) return Math.max(0, byId)
  const bySku = store.costs[item.sku] ?? store.costs[item.sku.toUpperCase()] ?? SEED_COSTS_BY_SKU[item.sku.toUpperCase()]
  return Math.max(0, Number(bySku) || 0)
}

export type ValuationRow = {
  id: string
  item: InventoryItem
  unitCost: number
  quantity: number
  totalValue: number
  method: ValuationMethod
}

export function buildValuationRows(items: InventoryItem[], store: ValuationStore): ValuationRow[] {
  return items
    .filter((item) => item.status !== "archived")
    .map((item) => {
      const unitCost = unitCostFor(store, item)
      const quantity = Math.max(0, item.quantity)
      return { id: item.id, item, unitCost, quantity, totalValue: quantity * unitCost, method: store.method }
    })
    .sort((a, b) => b.totalValue - a.totalValue || a.item.name.localeCompare(b.item.name))
}

export type ValuationSummary = {
  totalValue: number
  totalUnits: number
  skuCount: number
  lowStockCount: number
  outOfStockCount: number
  attentionCount: number
  /** Value tied up in low / out-of-stock lines (qty × cost; out-of-stock = 0). */
  lowStockValue: number
  missingCostCount: number
}

export function summarizeValuation(rows: ValuationRow[]): ValuationSummary {
  let totalValue = 0
  let totalUnits = 0
  let lowStockCount = 0
  let outOfStockCount = 0
  let lowStockValue = 0
  let missingCostCount = 0
  for (const row of rows) {
    totalValue += row.totalValue
    totalUnits += row.quantity
    if (row.unitCost <= 0) missingCostCount += 1
    if (row.item.status === "low_stock") { lowStockCount += 1; lowStockValue += row.totalValue }
    if (row.item.status === "out_of_stock") outOfStockCount += 1
  }
  return {
    totalValue,
    totalUnits,
    skuCount: rows.length,
    lowStockCount,
    outOfStockCount,
    attentionCount: lowStockCount + outOfStockCount,
    lowStockValue,
    missingCostCount,
  }
}

/**
 * Trigger a browser download of CSV text.
 *
 * Every CSV gets the shared company header preamble (company name, address,
 * phone/email/website, tax id, blank row, report title + generated date,
 * blank row — see `buildCsvPreambleRows`; CSV cannot embed the logo image,
 * so the company name is the textual header) before the column headers.
 */
export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  options?: { title?: string },
): Promise<string> {
  const escape = (v: string | number) => {
    const s = String(v ?? "")
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const fallbackTitle = filename.replace(/\.csv$/i, "").replace(/-\d{4}-\d{2}-\d{2}$/, "").replace(/-/g, " ")
  const preamble = buildCsvPreambleRows({ title: options?.title ?? fallbackTitle })
  const csv = [
    ...preamble.map((r) => r.map(escape).join(",")),
    headers.map(escape).join(","),
    ...rows.map((r) => r.map(escape).join(",")),
  ].join("\n")
  const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" })
  // Desktop Tauri: jangan andalkan <a download> blob (NSURLError -999).
  // Browser: <a download>. Error harus di-surface ke pemanggil (jangan ditelan).
  return import("@/lib/save-blob").then(({ saveBlob }) => saveBlob(blob, filename))
}
