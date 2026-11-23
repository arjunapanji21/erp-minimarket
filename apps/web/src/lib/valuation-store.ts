import { buildCsvPreambleRows } from "@/lib/company-info"
import { isSeedBlank } from "@/lib/seed-profile"

import { syncStorageKeyToNest } from "@/lib/business-collections"
import { scheduleCollectionSync } from "@/lib/collection-bridge"
import { mayPushCollectionToMaster } from "@/lib/collection-write-policy"
import {
  createSeedInventory,
  type InventoryItem,
} from "@/lib/inventory-store"

/**
 * Valuations & Reports — frontend/localStorage only.
 *
 * Owner policy (#253 follow-up): stock value, COGS (HPP) and every Persediaan journal use FIFO
 * actual purchase cost. The master keeps the FIFO layers (one per goods receipt) and publishes a
 * per-item summary here as `fifo` (rows `fifo_<itemId>`, written only by the master).
 *
 * `costs` (rows `vc_<itemId>`) is the moving-average HPP: a HELPER for display and for the
 * "harga jual di bawah HPP rata-rata" warning only. It must never feed a journal, a stock value or a
 * COGS amount (guard: apps/web/scripts/fifo-average-guard-self-check.ts). It also seeds the single
 * opening layer of legacy stock that has no receipt history (master side).
 */
export const VALUATION_STORAGE_KEY = "starter.inventory.valuation"
export const VALUATION_UPDATED_EVENT = "starter:valuation-updated"

export type ValuationMethod = "average" | "fifo" | "lifo"

/** Master-published FIFO summary of one item (base unit). */
export type FifoSummary = { qty: number; value: number; lastCost: number }

export type ValuationStore = {
  method: ValuationMethod
  /** Moving-average HPP per inventory item id (helper only — never for journals/stock value). */
  costs: Record<string, number>
  /** FIFO layers summary per item id, published by the master (read-only on clients). */
  fifo?: Record<string, FifoSummary>
  updatedAt: string
}

export const VALUATION_METHODS: { label: string; value: ValuationMethod; shortLabel: string; description: string }[] = [
  {
    label: "FIFO (Masuk Pertama, Keluar Pertama)",
    shortLabel: "FIFO",
    value: "fifo",
    description:
      "HPP dan nilai persediaan memakai harga beli aktual per penerimaan barang: lapisan terlama dibebankan lebih dulu. HPP rata-rata hanya ditampilkan sebagai bantuan menentukan harga jual.",
  },
]

export function valuationMethodLabel(method: ValuationMethod): string {
  return VALUATION_METHODS.find((m) => m.value === method)?.label ?? VALUATION_METHODS[0].label
}
export function valuationMethodShortLabel(method: ValuationMethod): string {
  return VALUATION_METHODS.find((m) => m.value === method)?.shortLabel ?? VALUATION_METHODS[0].shortLabel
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

function parseFifoSummaries(raw: unknown): Record<string, FifoSummary> | null {
  if (!raw || typeof raw !== "object") return null
  const out: Record<string, FifoSummary> = {}
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const row = v as Partial<FifoSummary> | null
    const qty = Number(row?.qty)
    const value = Number(row?.value)
    if (!id || !Number.isFinite(qty) || !Number.isFinite(value)) continue
    out[id] = { qty, value, lastCost: Math.max(0, Number(row?.lastCost) || 0) }
  }
  return out
}

export function createSeedValuationStore(): ValuationStore {
  if (isSeedBlank()) return { method: "fifo", costs: {}, updatedAt: nowIso() }
  return { method: "fifo", costs: seedCosts(), updatedAt: nowIso() }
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

/**
 * Phase 4: tulis HPP hanya untuk item yang berubah + dirty Nest upsert
 * (`vc_<itemId>` + meta), tanpa membangun 28k baris `toRows` tiap edit.
 */
export function persistValuationCostPatch(costsByItemId: Record<string, number>): boolean {
  const store = loadValuationStore()
  const patch: Record<string, number> = {}
  for (const [id, raw] of Object.entries(costsByItemId)) {
    const n = Math.max(0, Number(raw) || 0)
    if (!id || !Number.isFinite(n)) continue
    if ((store.costs[id] ?? 0) === n) continue
    patch[id] = n
  }
  if (Object.keys(patch).length === 0) return true
  const next = mergeItemUnitCosts(store, patch)
  try {
    localStorage.setItem(VALUATION_STORAGE_KEY, JSON.stringify(next))
    if (mayPushCollectionToMaster("valuations")) {
      const upsertIds = [
        "valuation_current",
        ...Object.keys(patch).map((id) => `vc_${id}`),
      ]
      const rows = [
        {
          id: "valuation_current",
          method: next.method,
          updatedAt: next.updatedAt,
          _kind: "meta",
        },
        ...Object.entries(patch).map(([itemId, unitCost]) => ({
          id: `vc_${itemId}`,
          itemId,
          unitCost,
          _kind: "cost",
        })),
      ]
      void scheduleCollectionSync("valuations", rows, { dirty: { upsertIds } })
    }
  } catch {
    return false
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(VALUATION_UPDATED_EVENT))
  }
  return true
}

const roundCost = (n: number): number => Math.round(n * 100) / 100

/**
 * Perpetual weighted (moving) average after a receipt (#253 A6): the value already on hand
 * plus the received value, spread over the new quantity. With no positive stock or no known
 * cost, the received unit cost becomes the new cost.
 */
export function movingAverageCost(onHandBefore: number, currentCost: number, qtyIn: number, valueIn: number): number {
  if (!(qtyIn > 0)) return Math.max(0, currentCost)
  const incoming = Math.max(0, valueIn) / qtyIn
  if (!(onHandBefore > 0) || !(currentCost > 0)) return roundCost(incoming)
  return roundCost((onHandBefore * currentCost + Math.max(0, valueIn)) / (onHandBefore + qtyIn))
}

/**
 * Reverse a receipt out of the moving average: remove its value from the stock it was added
 * to. Keeps the current cost when nothing positive remains to value.
 */
export function unwindMovingAverageCost(onHandAfter: number, currentCost: number, qtyOut: number, valueOut: number): number {
  if (!(qtyOut > 0) || !(onHandAfter > 0)) return Math.max(0, currentCost)
  const remainingValue = (onHandAfter + qtyOut) * Math.max(0, currentCost) - Math.max(0, valueOut)
  if (!(remainingValue > 0)) return Math.max(0, currentCost)
  return roundCost(remainingValue / onHandAfter)
}

export function loadValuationStore(): ValuationStore {
  try {
    const raw = localStorage.getItem(VALUATION_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { method: "fifo", costs: {}, updatedAt: new Date().toISOString() }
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
    const fifo = parseFifoSummaries(parsed.fifo)
    return {
      // Only FIFO is used for stock value / COGS; older saved choices are read as FIFO.
      method: "fifo",
      costs,
      ...(fifo ? { fifo } : {}),
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : nowIso(),
    }
  } catch {
    if (isSeedBlank()) return { method: "fifo", costs: {}, updatedAt: new Date().toISOString() }
    const seed = createSeedValuationStore()
    persistValuationStore(seed)
    return seed
  }
}

export function setValuationMethod(store: ValuationStore, _method: ValuationMethod): ValuationStore {
  // Owner policy: FIFO only (the choice is kept for API compatibility).
  return { ...store, method: "fifo", updatedAt: nowIso() }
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

/** Parse `… · HPP 10400 · …` dari catatan migrasi saldo awal. */
export function parseHppFromMovementNotes(notes: string | null | undefined): number | null {
  const text = String(notes ?? "")
  const match = text.match(/\bHPP\s+([0-9]+(?:[.,][0-9]+)?)/i)
  if (!match) return null
  const n = Number(String(match[1]).replace(",", "."))
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Isi HPP kosong dari catatan `opening_balance` (migrasi Alfarizqi).
 * Rata-rata tertimbang per item bila ada beberapa batch; tidak menimpa HPP > 0.
 */
export function collectHppFromOpeningBalances(
  movements: Array<{
    type?: string
    itemId?: string
    quantity?: number
    notes?: string | null
  }>,
): Record<string, number> {
  const acc = new Map<string, { costSum: number; qtySum: number; max: number }>()
  for (const move of movements) {
    if (move.type !== "opening_balance") continue
    const itemId = String(move.itemId ?? "").trim()
    const hpp = parseHppFromMovementNotes(move.notes)
    if (!itemId || hpp == null) continue
    const qty = Math.max(0, Number(move.quantity) || 0)
    const prev = acc.get(itemId) ?? { costSum: 0, qtySum: 0, max: 0 }
    if (qty > 0) {
      prev.costSum += hpp * qty
      prev.qtySum += qty
    }
    prev.max = Math.max(prev.max, hpp)
    acc.set(itemId, prev)
  }
  const out: Record<string, number> = {}
  for (const [id, row] of acc) {
    out[id] = Math.round((row.qtySum > 0 ? row.costSum / row.qtySum : row.max) * 100) / 100
  }
  return out
}

/** Gabungkan HPP dari saldo awal ke store — hanya id yang masih kosong/0. */
export function fillMissingCostsFromOpeningBalances(
  store: ValuationStore,
  movements: Array<{
    type?: string
    itemId?: string
    quantity?: number
    notes?: string | null
  }>,
): { store: ValuationStore; filled: number; candidates: number } {
  const fromNotes = collectHppFromOpeningBalances(movements)
  const patch: Record<string, number> = {}
  for (const [id, hpp] of Object.entries(fromNotes)) {
    const current = Number(store.costs[id]) || 0
    if (current > 0) continue
    if (hpp > 0) patch[id] = hpp
  }
  return {
    store: Object.keys(patch).length ? mergeItemUnitCosts(store, patch) : store,
    filled: Object.keys(patch).length,
    candidates: Object.keys(fromNotes).length,
  }
}

/**
 * Stock value per base unit at FIFO actual cost (master layers). Items without a FIFO summary yet
 * (no movement since FIFO started) use the recorded cost — exactly their future opening layer.
 */
export function stockUnitCostFor(store: ValuationStore, item: Pick<InventoryItem, "id" | "sku">): number {
  const f = store.fifo?.[item.id]
  if (f) {
    if (f.qty > 0) return Math.max(0, f.value / f.qty)
    if (f.lastCost > 0) return f.lastCost
  }
  return unitCostFor(store, item)
}

/**
 * Moving-average HPP (helper for display / below-cost warning only): by item id first, then by SKU
 * (seed / legacy keys). Never use it for journals, stock value or COGS.
 */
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
      // Stock value = FIFO layers (owner policy), never the average helper.
      const unitCost = stockUnitCostFor(store, item)
      const quantity = Math.max(0, item.quantity)
      return { id: item.id, item, unitCost, quantity, totalValue: quantity * unitCost, method: "fifo" as const }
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
