/**
 * Shared read-model + coalesced invalidation (perf Fase 2).
 *
 * Banyak halaman mem-parse inventory / POS sales dari localStorage pada setiap
 * event. Modul ini:
 * - menaikkan revision sekali per "batch" event (microtask + rAF)
 * - memberi hook yang mem-memo hasil `loadInventory` / `loadPosSales` per revision
 */
import { useEffect, useMemo, useState } from "react"
import {
  INVENTORY_STORAGE_KEY,
  INVENTORY_UPDATED_EVENT,
  loadInventory,
  type InventoryItem,
} from "@/lib/inventory-store"
import {
  loadPosSales,
  POS_SALES_KEY,
  POS_SALES_UPDATED_EVENT,
  type PosSaleRecord,
} from "@/lib/pos-sales-store"

export type StoreRevisions = {
  inventoryRev: number
  salesRev: number
}

let inventoryRev = 0
let salesRev = 0
let wired = false
let flushScheduled = false
const listeners = new Set<() => void>()

function notify() {
  flushScheduled = false
  const snapshot = { inventoryRev, salesRev }
  for (const listener of listeners) listener()
  void snapshot
}

function scheduleNotify() {
  if (flushScheduled) return
  flushScheduled = true
  queueMicrotask(() => {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(notify)
    } else {
      notify()
    }
  })
}

function bumpInventory() {
  inventoryRev += 1
  scheduleNotify()
}

function bumpSales() {
  salesRev += 1
  scheduleNotify()
}

/** Dipanggil sekali saat ada subscriber React (aman di SSR: no-op). */
export function ensureStoreSnapshotWiring(): void {
  if (wired || typeof window === "undefined") return
  wired = true
  window.addEventListener(INVENTORY_UPDATED_EVENT, bumpInventory)
  window.addEventListener(POS_SALES_UPDATED_EVENT, bumpSales)
  window.addEventListener("storage", (event: StorageEvent) => {
    if (event.key === null || event.key === INVENTORY_STORAGE_KEY) bumpInventory()
    if (event.key === null || event.key === POS_SALES_KEY) bumpSales()
  })
}

export function getStoreRevisions(): StoreRevisions {
  return { inventoryRev, salesRev }
}

/** Subscribe ke revision (sudah di-coalesce). Dipakai hook; juga self-check. */
export function subscribeStoreRevisions(listener: () => void): () => void {
  ensureStoreSnapshotWiring()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useStoreRevisions(): StoreRevisions {
  ensureStoreSnapshotWiring()
  const [revs, setRevs] = useState<StoreRevisions>(() => getStoreRevisions())
  useEffect(() => {
    return subscribeStoreRevisions(() => setRevs(getStoreRevisions()))
  }, [])
  return revs
}

export function useInventorySnapshot(): InventoryItem[] {
  const { inventoryRev } = useStoreRevisions()
  return useMemo(() => {
    void inventoryRev
    return loadInventory()
  }, [inventoryRev])
}

export function usePosSalesSnapshot(): PosSaleRecord[] {
  const { salesRev } = useStoreRevisions()
  return useMemo(() => {
    void salesRev
    return loadPosSales()
  }, [salesRev])
}
