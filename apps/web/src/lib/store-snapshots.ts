/**
 * Shared read-model + coalesced invalidation (perf Fase 2).
 *
 * Banyak halaman mem-parse inventory / POS sales dari localStorage pada setiap
 * event. Modul ini:
 * - menaikkan revision sekali per "batch" event (microtask + rAF)
 * - memberi hook yang mem-memo hasil `loadInventory` / `loadPosSales` per revision
 * - `useCoalescedStore` untuk store ops lain (GR, GL, party, movements)
 */
import { useEffect, useMemo, useRef, useState } from "react"
import {
  INVENTORY_STORAGE_KEY,
  INVENTORY_UPDATED_EVENT,
  loadInventory,
  loadInventoryAsync,
  type InventoryItem,
} from "@/lib/inventory-store"
import {
  buildInventoryCatalogIndex,
  type InventoryCatalogIndex,
} from "@/lib/inventory-search-index"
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

/** Channel generik untuk useCoalescedStore. */
const channelRev = new Map<string, number>()
const channelListeners = new Map<string, Set<() => void>>()
const channelWatch = new Map<
  string,
  { storageKeys: Set<string>; events: Set<string> }
>()
let channelBusWired = false
let channelFlushScheduled = false
const pendingChannelBump = new Set<string>()

function notify() {
  flushScheduled = false
  for (const listener of listeners) listener()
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

function flushChannelBumps() {
  channelFlushScheduled = false
  const ids = [...pendingChannelBump]
  pendingChannelBump.clear()
  for (const id of ids) {
    channelRev.set(id, (channelRev.get(id) ?? 0) + 1)
    const set = channelListeners.get(id)
    if (!set) continue
    for (const listener of set) listener()
  }
}

function scheduleChannelBump(id: string) {
  pendingChannelBump.add(id)
  if (channelFlushScheduled) return
  channelFlushScheduled = true
  queueMicrotask(() => {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(flushChannelBumps)
    } else {
      flushChannelBumps()
    }
  })
}

function ensureChannelBus() {
  if (channelBusWired || typeof window === "undefined") return
  channelBusWired = true
  window.addEventListener("storage", (event: StorageEvent) => {
    for (const [id, watch] of channelWatch) {
      if (event.key === null || watch.storageKeys.has(event.key)) {
        scheduleChannelBump(id)
      }
    }
  })
}

function registerChannel(
  id: string,
  opts: { storageKeys?: string[]; events?: string[] },
) {
  ensureChannelBus()
  let watch = channelWatch.get(id)
  if (!watch) {
    watch = { storageKeys: new Set(), events: new Set() }
    channelWatch.set(id, watch)
  }
  for (const key of opts.storageKeys ?? []) watch.storageKeys.add(key)
  for (const eventName of opts.events ?? []) {
    if (watch.events.has(eventName)) continue
    watch.events.add(eventName)
    window.addEventListener(eventName, () => scheduleChannelBump(id))
  }
  if (!channelRev.has(id)) channelRev.set(id, 0)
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

/**
 * Snapshot inventori non-blocking: [] sampai cold parse selesai (berchunk).
 * Stale-while-revalidate: revisi berikutnya menjaga `items` lama sampai async
 * selesai (hindari flash “Memuat…” di picker/POS/Master Item setelah sale/hydrate).
 * `ready` hanya false saat first load (items masih kosong).
 */
/**
 * Satu unduhan/parse katalog per revisi, dibagi semua pemakai hook (mis. satu picker
 * per baris PO). Tanpa ini tiap picker memuat dan mengindeks ulang 20k+ SKU → UI freeze.
 */
let sharedInventory: { rev: number; promise: Promise<InventoryItem[]> } | null = null
function sharedInventoryFor(rev: number): Promise<InventoryItem[]> {
  if (sharedInventory && sharedInventory.rev === rev) return sharedInventory.promise
  const promise = loadInventoryAsync()
  sharedInventory = { rev, promise }
  return promise
}

const catalogIndexCache = new WeakMap<InventoryItem[], InventoryCatalogIndex>()
/** Indeks katalog dibangun sekali per array item; dipakai bersama semua komponen. */
export function sharedCatalogIndex(items: InventoryItem[]): InventoryCatalogIndex {
  let index = catalogIndexCache.get(items)
  if (!index) {
    index = buildInventoryCatalogIndex(items)
    catalogIndexCache.set(items, index)
  }
  return index
}

export function useDeferredInventorySnapshot(): {
  items: InventoryItem[]
  ready: boolean
} {
  const { inventoryRev } = useStoreRevisions()
  const [items, setItems] = useState<InventoryItem[]>([])
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    // Jangan clear items / flip ready=false pada reload — SWR.
    void sharedInventoryFor(inventoryRev).then((next) => {
      if (cancelled) return
      setItems(next)
      setReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [inventoryRev])

  return { items, ready }
}

/** Indeks katalog bersama (haystack + scan map) — Wave 1. */
export function useInventoryCatalogIndex(): InventoryCatalogIndex {
  const items = useInventorySnapshot()
  return useMemo(() => sharedCatalogIndex(items), [items])
}

/** Indeks dari snapshot deferred — aman untuk first paint. */
export function useDeferredInventoryCatalogIndex(): {
  index: InventoryCatalogIndex
  items: InventoryItem[]
  ready: boolean
} {
  const { items, ready } = useDeferredInventorySnapshot()
  const index = useMemo(() => sharedCatalogIndex(items), [items])
  return { index, items, ready }
}

export function usePosSalesSnapshot(): PosSaleRecord[] {
  const { salesRev } = useStoreRevisions()
  return useMemo(() => {
    void salesRev
    return loadPosSales()
  }, [salesRev])
}

/**
 * Store ops dengan invalidasi coalesced (storage + event kustom).
 * `loader` boleh inline — dipegang via ref; revision yang memicu reload.
 */
export function useCoalescedStore<T>(
  id: string,
  loader: () => T,
  opts: { storageKeys?: string[]; events?: string[] } = {},
): T {
  const loaderRef = useRef(loader)
  loaderRef.current = loader
  if (typeof window !== "undefined") {
    registerChannel(id, opts)
  }
  const [rev, setRev] = useState(() => channelRev.get(id) ?? 0)
  useEffect(() => {
    registerChannel(id, opts)
    let set = channelListeners.get(id)
    if (!set) {
      set = new Set()
      channelListeners.set(id, set)
    }
    const onBump = () => setRev(channelRev.get(id) ?? 0)
    set.add(onBump)
    return () => {
      set!.delete(onBump)
    }
    // opts.storageKeys/events registered via registerChannel (idempotent add).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  return useMemo(() => {
    void rev
    return loaderRef.current()
  }, [rev])
}

/** Paksa refresh channel (setelah persist same-tab tanpa event). */
export function bumpCoalescedStore(id: string): void {
  if (typeof window === "undefined") return
  scheduleChannelBump(id)
}
