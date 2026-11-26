import { useCallback, useEffect, useState } from "react"
import {
  INVENTORY_STORAGE_KEY,
  INVENTORY_UPDATED_EVENT,
  loadInventoryAsync,
  loadInventoryRowsByIds,
  type InventoryItem,
} from "@/lib/inventory-store"
import { ensureCatalogItemsRemote, readsCatalogFromMaster } from "@/lib/inventory-remote"

export type SheetInventoryStatus = "idle" | "loading" | "ready" | "error"

/**
 * Inventory rows for a create/edit sheet (SO, quotation): loaded only while the sheet is open, with
 * an explicit loading / error state so the form never reads "not in stock" while rows are missing
 * (#253 follow-up). Reloads when the inventory changes (remote search results merged, etc.).
 */
export function useSheetInventory(open: boolean): {
  items: InventoryItem[]
  status: SheetInventoryStatus
  retry: () => void
} {
  const [items, setItems] = useState<InventoryItem[]>([])
  const [status, setStatus] = useState<SheetInventoryStatus>("idle")
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!open) {
      setItems([])
      setStatus("idle")
      return
    }
    let cancelled = false
    const load = (initial: boolean) => {
      if (initial) setStatus("loading")
      loadInventoryAsync().then(
        (rows) => {
          if (cancelled) return
          setItems(rows)
          setStatus("ready")
        },
        () => {
          // Keep rows already shown; only a sheet with nothing loaded shows the error.
          if (!cancelled) setStatus((prev) => (prev === "ready" ? prev : "error"))
        },
      )
    }
    load(true)
    const onInventory = () => load(false)
    const onStorage = (event: StorageEvent) => {
      if (event.key === INVENTORY_STORAGE_KEY || event.key === null) load(false)
    }
    window.addEventListener(INVENTORY_UPDATED_EVENT, onInventory)
    window.addEventListener("storage", onStorage)
    return () => {
      cancelled = true
      window.removeEventListener(INVENTORY_UPDATED_EVENT, onInventory)
      window.removeEventListener("storage", onStorage)
    }
  }, [open, tick])

  const retry = useCallback(() => setTick((n) => n + 1), [])
  return { items, status, retry }
}

/**
 * Row for an item picked in the shared picker: loaded rows, then the local working set, then (client
 * reading the catalog from the master) one fetch from the master. null = could not be loaded.
 */
export async function resolvePickedItem(itemId: string, loaded: readonly InventoryItem[]): Promise<InventoryItem | null> {
  const local = () => loaded.find((i) => i.id === itemId) ?? loadInventoryRowsByIds<InventoryItem>([itemId])[0] ?? null
  const found = local()
  if (found || !readsCatalogFromMaster()) return found
  try {
    await ensureCatalogItemsRemote([itemId])
  } catch {
    return null
  }
  return loadInventoryRowsByIds<InventoryItem>([itemId])[0] ?? null
}
