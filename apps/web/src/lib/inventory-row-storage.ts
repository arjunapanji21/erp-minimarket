import { isBrowserServerOnly } from "@/lib/runtime-mode"
/**
 * Penyimpanan inventori per-id (fase 2b):
 * - `starter.inventory.meta` → { version, ids, stockStats? }
 * - `starter.inventory.row.<id>` → JSON satu SKU
 * - `starter.inventory` → pointer `{ __rows: true }` (bukan blob 8MB)
 *
 * Edit 1 SKU hanya menulis 1–2 key KV; hydrate menulis page rows saja.
 * `stockStats` memungkinkan Dasbor Ringkasan tanpa full-parse 25k+ SKU.
 */

export const INVENTORY_STORAGE_KEY = "starter.inventory"
export const INVENTORY_META_KEY = "starter.inventory.meta"
export const INVENTORY_ROW_PREFIX = "starter.inventory.row."
/** Event ringan saat hanya stockStats meta berubah (bukan full katalog). */
export const INVENTORY_STOCK_STATS_UPDATED_EVENT = "starter:inventory-stock-stats-updated"

export type InventoryStockStats = {
  total: number
  low: number
  out: number
  /** Preview id (out dulu, lalu low) — max ATTENTION_PREVIEW_CAP. */
  attentionIds: string[]
}

export type InventoryMeta = {
  version: 1
  ids: string[]
  stockStats?: InventoryStockStats
}

export type InventoryPersistDirty = {
  dirtyIds?: string[]
  deletedIds?: string[]
}

const POINTER = JSON.stringify({ __rows: true, version: 1 })
const ATTENTION_PREVIEW_CAP = 24

export function inventoryRowKey(id: string): string {
  return `${INVENTORY_ROW_PREFIX}${id}`
}

export function isInventoryRowKey(key: string): boolean {
  return key.startsWith(INVENTORY_ROW_PREFIX)
}

export function isInventoryStorageKey(key: string): boolean {
  return (
    key === INVENTORY_STORAGE_KEY ||
    key === INVENTORY_META_KEY ||
    isInventoryRowKey(key)
  )
}

/**
 * Parse meta di-cache per isi mentah: hydrate menulis meta tiap page dan membacanya
 * ulang dua kali per page (readMeta + writeMeta) → parse O(n) berulang (kuadratik di 50k SKU).
 */
let metaCache: { raw: string; meta: InventoryMeta } | null = null

function readMeta(): InventoryMeta | null {
  try {
    const raw = localStorage.getItem(INVENTORY_META_KEY)
    if (!raw) return null
    if (metaCache && metaCache.raw === raw) return metaCache.meta
    const meta = parseMeta(raw)
    if (meta) metaCache = { raw, meta }
    return meta
  } catch {
    return null
  }
}

function parseMeta(raw: string): InventoryMeta | null {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object") return null
    const ids = (parsed as { ids?: unknown }).ids
    if (!Array.isArray(ids)) return null
    const stockStats = normalizeStockStats((parsed as { stockStats?: unknown }).stockStats)
    return {
      version: 1,
      ids: ids.filter((id): id is string => typeof id === "string" && id.length > 0),
      ...(stockStats ? { stockStats } : {}),
    }
  } catch {
    return null
  }
}

function normalizeStockStats(raw: unknown): InventoryStockStats | null {
  if (!raw || typeof raw !== "object") return null
  const row = raw as Record<string, unknown>
  const attentionIds = Array.isArray(row.attentionIds)
    ? row.attentionIds.filter((id): id is string => typeof id === "string" && id.length > 0)
    : []
  return {
    total: Math.max(0, Number(row.total) || 0),
    low: Math.max(0, Number(row.low) || 0),
    out: Math.max(0, Number(row.out) || 0),
    attentionIds: attentionIds.slice(0, ATTENTION_PREVIEW_CAP),
  }
}

/** `stockStats: null` menghapus cache; `undefined` mempertahankan nilai lama. */
function writeMeta(ids: string[], stockStats?: InventoryStockStats | null): void {
  const prev = readMeta()
  const nextStats =
    stockStats === null ? undefined : (stockStats ?? prev?.stockStats)
  const meta: InventoryMeta = {
    version: 1,
    ids,
    ...(nextStats ? { stockStats: nextStats } : {}),
  }
  const raw = JSON.stringify(meta)
  localStorage.setItem(INVENTORY_META_KEY, raw)
  metaCache = { raw, meta }
}

/** Kosongkan himpunan kerja katalog (klien server-only, awal sesi). Pointer row tetap ada. */
export function clearInventoryRows(): void {
  try {
    const prev = readMeta()
    for (const id of prev?.ids ?? []) localStorage.removeItem(inventoryRowKey(id))
    writeMeta([], null)
    writePointer()
  } catch {
    /* best-effort */
  }
}

function writePointer(): void {
  localStorage.setItem(INVENTORY_STORAGE_KEY, POINTER)
}

function isPointerRaw(raw: string | null): boolean {
  if (!raw) return false
  try {
    const parsed = JSON.parse(raw) as { __rows?: unknown }
    return Boolean(parsed && typeof parsed === "object" && parsed.__rows === true)
  } catch {
    return false
  }
}

/** True bila katalog sudah (atau sedang) dalam bentuk row KV. */
export function inventoryUsesRowStorage(): boolean {
  if (readMeta()) return true
  return isPointerRaw(localStorage.getItem(INVENTORY_STORAGE_KEY))
}

export function inventoryRowCount(): number {
  const meta = readMeta()
  if (meta) return meta.ids.length
  try {
    const raw = localStorage.getItem(INVENTORY_STORAGE_KEY)
    if (!raw || isPointerRaw(raw)) return 0
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.length : 0
  } catch {
    return 0
  }
}

/** Id katalog dari meta — O(1) parse meta, tanpa load row. */
export function inventoryMetaIds(): string[] {
  return readMeta()?.ids ?? []
}

/**
 * Finalisasi hydrate progressive: set daftar id akhir + hapus row yatim.
 * Tidak menulis ulang isi setiap row (sudah ditulis per page).
 */
export function finalizeInventoryHydrateIds(ids: string[]): boolean {
  try {
    const nextIds = ids.filter((id) => typeof id === "string" && id.length > 0)
    const prev = readMeta()
    const nextSet = new Set(nextIds)
    if (prev) {
      for (const id of prev.ids) {
        if (!nextSet.has(id)) localStorage.removeItem(inventoryRowKey(id))
      }
    }
    writeMeta(nextIds, null)
    writePointer()
    return true
  } catch {
    return false
  }
}

export function loadInventoryStockStats(): InventoryStockStats | null {
  return readMeta()?.stockStats ?? null
}

type StockStatSource = {
  id: string
  status?: unknown
  quantity?: unknown
  lowStockThreshold?: unknown
}

function resolveRowStatus(row: StockStatSource): string {
  const status = typeof row.status === "string" ? row.status : ""
  if (status === "archived") return "archived"
  const qty = Number(row.quantity)
  const threshold = Number(row.lowStockThreshold)
  if (Number.isFinite(qty)) {
    if (qty <= 0) return "out_of_stock"
    if (Number.isFinite(threshold) && qty <= threshold) return "low_stock"
    if (status === "low_stock" || status === "out_of_stock" || status === "in_stock") {
      return status
    }
    return "in_stock"
  }
  if (status === "low_stock" || status === "out_of_stock" || status === "in_stock") {
    return status
  }
  return "in_stock"
}

/** Hitung counter stok dari array item (saat sudah di memori). */
export function computeInventoryStockStats(
  items: StockStatSource[],
): InventoryStockStats {
  let total = 0
  let low = 0
  let out = 0
  const attention: Array<{ id: string; quantity: number; rank: number }> = []
  for (const item of items) {
    if (!item?.id) continue
    const status = resolveRowStatus(item)
    if (status === "archived") continue
    total += 1
    if (status === "out_of_stock") {
      out += 1
      attention.push({ id: item.id, quantity: Number(item.quantity) || 0, rank: 0 })
    } else if (status === "low_stock") {
      low += 1
      attention.push({ id: item.id, quantity: Number(item.quantity) || 0, rank: 1 })
    }
  }
  attention.sort((a, b) => a.rank - b.rank || a.quantity - b.quantity)
  return {
    total,
    low,
    out,
    attentionIds: attention.slice(0, ATTENTION_PREVIEW_CAP).map((row) => row.id),
  }
}

/** Patch hanya stockStats di meta (ids tetap). */
export function persistInventoryStockStats(stats: InventoryStockStats): boolean {
  const meta = readMeta()
  if (!meta) return false
  try {
    writeMeta(meta.ids, stats)
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(INVENTORY_STOCK_STATS_UPDATED_EVENT))
    }
    return true
  } catch {
    return false
  }
}

/** Muat beberapa row by id (preview dashboard) — tanpa parse seluruh katalog. */
export function loadInventoryRowsByIds<T extends { id: string }>(ids: string[]): T[] {
  const items: T[] = []
  for (const id of ids) {
    if (!id) continue
    try {
      const raw = localStorage.getItem(inventoryRowKey(id))
      if (!raw) continue
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === "object" && (parsed as { id?: unknown }).id === id) {
        items.push(parsed as T)
      }
    } catch {
      /* skip corrupt row */
    }
  }
  return items
}

/**
 * Scan row keys berchunk (yield ke event loop) lalu tulis stockStats.
 * Dipakai Dasbor bila meta belum punya counter — tidak memblok first paint.
 */
export async function refreshInventoryStockStatsAsync(
  yieldEvery = 250,
): Promise<InventoryStockStats | null> {
  // Klien server-only: master yang menghitung (tanpa katalog lengkap di perangkat).
  if (isBrowserServerOnly()) {
    const { fetchRemoteStockStats } = await import("@/lib/inventory-remote")
    const remote = await fetchRemoteStockStats()
    if (remote) {
      persistInventoryStockStats(remote)
      return remote
    }
    // B7: the local rows are only a working subset here; counting them would report "no SKU".
    return null
  }
  const meta = readMeta()
  if (!meta) return null
  const items: StockStatSource[] = []
  for (let i = 0; i < meta.ids.length; i += 1) {
    const id = meta.ids[i]
    try {
      const raw = localStorage.getItem(inventoryRowKey(id))
      if (!raw) continue
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === "object" && (parsed as { id?: unknown }).id === id) {
        items.push(parsed as StockStatSource)
      }
    } catch {
      /* skip */
    }
    if (yieldEvery > 0 && i > 0 && i % yieldEvery === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }
  const stats = computeInventoryStockStats(items)
  persistInventoryStockStats(stats)
  return stats
}

function parseInventoryRow<T extends { id: string }>(id: string): T | null {
  try {
    const raw = localStorage.getItem(inventoryRowKey(id))
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === "object" && (parsed as { id?: unknown }).id === id) {
      return parsed as T
    }
  } catch {
    /* skip corrupt row */
  }
  return null
}

/** Muat semua item dari row keys (+ migrasi array legasi bila ada). */
export function loadInventoryRows<T extends { id: string }>(): T[] | null {
  const meta = readMeta()
  if (meta) {
    const items: T[] = []
    for (const id of meta.ids) {
      const row = parseInventoryRow<T>(id)
      if (row) items.push(row)
    }
    return items
  }

  // Migrasi one-shot dari blob array legasi.
  try {
    const raw = localStorage.getItem(INVENTORY_STORAGE_KEY)
    if (!raw || isPointerRaw(raw)) return null
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return null
    const items = parsed.filter(
      (row): row is T =>
        Boolean(row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string"),
    )
    if (items.length === 0) return items
    migrateLegacyArrayToRows(items)
    return items
  } catch {
    return null
  }
}

/**
 * Sama seperti `loadInventoryRows`, tetapi yield ke event loop tiap `yieldEvery`
 * baris agar WebView tetap responsif saat katalog 25k+.
 */
export async function loadInventoryRowsAsync<T extends { id: string }>(
  yieldEvery = 250,
): Promise<T[] | null> {
  const meta = readMeta()
  if (!meta) return loadInventoryRows<T>()
  const items: T[] = []
  for (let i = 0; i < meta.ids.length; i += 1) {
    const row = parseInventoryRow<T>(meta.ids[i]!)
    if (row) items.push(row)
    if (yieldEvery > 0 && i > 0 && i % yieldEvery === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }
  return items
}

/** Tulis ulang seluruh katalog sebagai rows (import / hydrate final). */
export function persistInventoryRowsFull<T extends { id: string }>(items: T[]): boolean {
  try {
    const nextIds = items.map((item) => item.id)
    const prev = readMeta()
    const nextSet = new Set(nextIds)

    for (const item of items) {
      localStorage.setItem(inventoryRowKey(item.id), JSON.stringify(item))
    }
    if (prev) {
      for (const id of prev.ids) {
        if (!nextSet.has(id)) localStorage.removeItem(inventoryRowKey(id))
      }
    }

    const stockStats = computeInventoryStockStats(items as StockStatSource[])
    writeMeta(nextIds, stockStats)
    writePointer()
    return true
  } catch {
    return false
  }
}

/**
 * Persist inkremental: hanya row kotor + update meta bila create/delete.
 * Tanpa dirty → full rewrite rows.
 */
export function persistInventoryRows<T extends { id: string }>(
  items: T[],
  dirty?: InventoryPersistDirty,
): boolean {
  const dirtyIds = dirty?.dirtyIds?.filter(Boolean) ?? []
  const deletedIds = dirty?.deletedIds?.filter(Boolean) ?? []
  if (dirtyIds.length === 0 && deletedIds.length === 0) {
    return persistInventoryRowsFull(items)
  }

  try {
    const byId = new Map(items.map((item) => [item.id, item]))
    for (const id of dirtyIds) {
      const item = byId.get(id)
      if (!item) continue
      localStorage.setItem(inventoryRowKey(id), JSON.stringify(item))
    }
    for (const id of deletedIds) {
      localStorage.removeItem(inventoryRowKey(id))
    }

    const prev = readMeta()
    const idSet = new Set(prev?.ids ?? [])
    for (const id of dirtyIds) idSet.add(id)
    for (const id of deletedIds) idSet.delete(id)
    // Pastikan urutan meta mengikuti array in-memory bila tersedia.
    const ordered = items.map((item) => item.id)
    const orderedSet = new Set(ordered)
    for (const id of idSet) {
      if (!orderedSet.has(id)) ordered.push(id)
    }
    const finalIds = ordered.filter((id) => idSet.has(id) || byId.has(id))
    // Dirty path: jangan hitung stockStats dari subset items (salah).
    // Pertahankan stats lama; pemanggil boleh `refreshInventoryStockStatsAsync`.
    writeMeta(finalIds.length ? finalIds : [...idSet], undefined)
    writePointer()
    return true
  } catch {
    return false
  }
}

/** Hydrate: tulis hanya baris pada page (tanpa stringify seluruh katalog). */
export function writeInventoryHydratePage<T extends { id: string }>(
  pageRows: T[],
  replaceAllIds?: string[],
): boolean {
  try {
    for (const row of pageRows) {
      if (!row?.id) continue
      localStorage.setItem(inventoryRowKey(row.id), JSON.stringify(row))
    }
    if (replaceAllIds) {
      const prev = readMeta()
      const nextSet = new Set(replaceAllIds)
      if (prev) {
        for (const id of prev.ids) {
          if (!nextSet.has(id)) localStorage.removeItem(inventoryRowKey(id))
        }
      }
      // Stats dihitung ulang setelah hydrate final (persist full).
      writeMeta(replaceAllIds, null)
    } else {
      const prev = readMeta()
      const ids = new Set(prev?.ids ?? [])
      for (const row of pageRows) {
        if (row?.id) ids.add(row.id)
      }
      writeMeta([...ids])
    }
    writePointer()
    return true
  } catch {
    return false
  }
}

function migrateLegacyArrayToRows<T extends { id: string }>(items: T[]): void {
  persistInventoryRowsFull(items)
}
