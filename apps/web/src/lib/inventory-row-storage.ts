/**
 * Penyimpanan inventori per-id (fase 2b):
 * - `starter.inventory.meta` → { version, ids }
 * - `starter.inventory.row.<id>` → JSON satu SKU
 * - `starter.inventory` → pointer `{ __rows: true }` (bukan blob 8MB)
 *
 * Edit 1 SKU hanya menulis 1–2 key KV; hydrate menulis page rows saja.
 */

export const INVENTORY_STORAGE_KEY = "starter.inventory"
export const INVENTORY_META_KEY = "starter.inventory.meta"
export const INVENTORY_ROW_PREFIX = "starter.inventory.row."

export type InventoryMeta = {
  version: 1
  ids: string[]
}

export type InventoryPersistDirty = {
  dirtyIds?: string[]
  deletedIds?: string[]
}

const POINTER = JSON.stringify({ __rows: true, version: 1 })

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

function readMeta(): InventoryMeta | null {
  try {
    const raw = localStorage.getItem(INVENTORY_META_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object") return null
    const ids = (parsed as { ids?: unknown }).ids
    if (!Array.isArray(ids)) return null
    return {
      version: 1,
      ids: ids.filter((id): id is string => typeof id === "string" && id.length > 0),
    }
  } catch {
    return null
  }
}

function writeMeta(ids: string[]): void {
  const meta: InventoryMeta = { version: 1, ids }
  localStorage.setItem(INVENTORY_META_KEY, JSON.stringify(meta))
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

/** Muat semua item dari row keys (+ migrasi array legasi bila ada). */
export function loadInventoryRows<T extends { id: string }>(): T[] | null {
  const meta = readMeta()
  if (meta) {
    const items: T[] = []
    for (const id of meta.ids) {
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

/** Tulis ulang seluruh katalog sebagai rows (import / hydrate final). */
export function persistInventoryRowsFull<T extends { id: string }>(items: T[]): boolean {
  try {
    const nextIds = items.map((item) => item.id)
    const prev = readMeta()
    const prevSet = new Set(prev?.ids ?? [])
    const nextSet = new Set(nextIds)

    for (const item of items) {
      localStorage.setItem(inventoryRowKey(item.id), JSON.stringify(item))
    }
    if (prev) {
      for (const id of prev.ids) {
        if (!nextSet.has(id)) localStorage.removeItem(inventoryRowKey(id))
      }
    }
    // Hapus sisa row yatim dari prevSet yang tidak di meta (best-effort).
    void prevSet

    writeMeta(nextIds)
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
    writeMeta(finalIds.length ? finalIds : [...idSet])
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
      writeMeta(replaceAllIds)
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
