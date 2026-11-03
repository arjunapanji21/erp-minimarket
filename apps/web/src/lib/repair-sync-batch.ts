/**
 * One-click: atasi sync GRN/PO gagal HTTP 413 (payload terlalu besar).
 * - Hapus basis sync lokal agar delta dihitung ulang
 * - Restart sidecar Nest di PC master (limit body 25mb pada build baru)
 * - Antre ulang push koleksi gemuk dengan batch berukuran aman
 */
import {
  ALL_COLLECTION_BINDINGS,
  scheduleBindingSync,
} from "@/lib/business-collections"
import { isDesktopRuntime } from "@/lib/save-blob"
import { resolveLanDeviceRole } from "@/lib/lan-role-store"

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

  let restarted = false
  if (isDesktopRuntime() && resolveLanDeviceRole() === "master") {
    try {
      const { invoke } = await import("@tauri-apps/api/core")
      await invoke("restart_sidecar")
      restarted = true
      // Tunggu Nest siap menerima batch.
      await new Promise((r) => setTimeout(r, 2500))
    } catch {
      restarted = false
    }
  }

  for (const name of HEAVY_COLLECTIONS) {
    const binding = ALL_COLLECTION_BINDINGS.find((b) => b.collection === name)
    if (!binding) continue
    const cached = readCache(binding.storageKey)
    if (cached == null) continue
    scheduleBindingSync(binding, cached)
    queued.push(name)
  }

  return { queued, restarted }
}
