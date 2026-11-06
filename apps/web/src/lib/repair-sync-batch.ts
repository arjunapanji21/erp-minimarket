/**
 * Kirim ulang koleksi gemuk dalam potongan kecil setelah HTTP 413.
 * Tidak menjalankan ulang sidecar: batas body sudah 25mb, dan restart
 * bersamaan dengan watchdog membuat dua proses berebut port 8787.
 */
import {
  ALL_COLLECTION_BINDINGS,
  scheduleBindingSync,
} from "@/lib/business-collections"

const HEAVY_COLLECTIONS = [
  "goods_receipts",
  "purchase_orders",
  "purchase_invoices",
  "stock_movements",
] as const

function clearBridgeBase(collection: string): void {
  try {
    localStorage.removeItem(`starter.bridge.base.${collection}`)
  } catch {
    /* ignore */
  }
}

function readCache(storageKey: string): unknown {
  try {
    const raw = localStorage.getItem(storageKey)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export async function repairOversizedCollectionSync(): Promise<{
  queued: string[]
  restarted: boolean
}> {
  const queued: string[] = []
  for (const name of HEAVY_COLLECTIONS) clearBridgeBase(name)

  for (const name of HEAVY_COLLECTIONS) {
    const binding = ALL_COLLECTION_BINDINGS.find((b) => b.collection === name)
    if (!binding) continue
    const cached = readCache(binding.storageKey)
    if (cached == null) continue
    scheduleBindingSync(binding, cached)
    queued.push(name)
  }

  return { queued, restarted: false }
}
