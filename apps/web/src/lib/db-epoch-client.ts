/**
 * Samakan epoch lokal dengan master. Cache snapshot yang lebih tua dibuang
 * sebelum ada push, supaya hasil restore tidak tertimpa. Outbox nota tetap.
 */
import { bigStorageKeys, flushBigStorage } from "@/lib/big-storage"
import { DB_EPOCH_STORAGE_KEY, keysToDropForEpoch, shouldDropForEpoch } from "@/lib/db-epoch"
import { lanUserSessionHeaders } from "@/lib/lan-user-session"

let pushGate: "blocked" | "open" = "blocked"

export function snapshotsMayPush(): boolean {
  return pushGate === "open"
}

export function blockSnapshotPush(): void {
  pushGate = "blocked"
}

export function openSnapshotPush(): void {
  pushGate = "open"
}

export function readStoredDbEpoch(): number | null {
  try {
    const raw = localStorage.getItem(DB_EPOCH_STORAGE_KEY)
    if (raw == null || raw === "") return null
    const epoch = Number(raw)
    return Number.isFinite(epoch) ? epoch : null
  } catch {
    return null
  }
}

export function writeStoredDbEpoch(epoch: number): void {
  try {
    localStorage.setItem(DB_EPOCH_STORAGE_KEY, String(epoch))
  } catch {
    /* kuota — epoch dicek lagi boot berikutnya */
  }
}

function storageKeys(): string[] {
  const keys = new Set<string>()
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key) keys.add(key)
    }
  } catch {
    /* ignore */
  }
  try {
    for (const key of bigStorageKeys()) keys.add(key)
  } catch {
    /* belum ada backend */
  }
  return [...keys]
}

/** Buang snapshot master (katalog, basis sync, cursor). Outbox dan nota lokal tetap. */
export async function dropStaleMasterSnapshots(): Promise<string[]> {
  const { ALL_COLLECTION_BINDINGS } = await import("@/lib/business-collections")
  const collectionKeys = new Set(ALL_COLLECTION_BINDINGS.map((binding) => binding.storageKey))
  const drop = keysToDropForEpoch(storageKeys(), collectionKeys)
  for (const key of drop) {
    try {
      localStorage.removeItem(key)
    } catch {
      /* ignore */
    }
  }
  try {
    localStorage.removeItem(DB_EPOCH_STORAGE_KEY)
  } catch {
    /* ditulis ulang setelah epoch master diketahui */
  }
  try {
    await flushBigStorage(true)
  } catch {
    /* penghapusan tetap ada di memori sampai flush berikutnya */
  }
  return drop
}

export function kitRequestHeaders(): Record<string, string> {
  const headers = { ...lanUserSessionHeaders() }
  const epoch = readStoredDbEpoch()
  if (epoch != null) headers["x-db-epoch"] = String(epoch)
  return headers
}

export async function reconcileDbEpochFromMaster(): Promise<{ ok: boolean; dropped: boolean; epoch: number | null }> {
  const { resolveKitApiBaseUrl } = await import("@/lib/kit-data-client")
  const { ensureLanDeviceToken, loadLanDeviceToken } = await import("@/lib/lan-role-store")
  const api = resolveKitApiBaseUrl()
  if (!api) {
    openSnapshotPush()
    return { ok: true, dropped: false, epoch: null }
  }
  const token = (await ensureLanDeviceToken().catch(() => null)) ?? loadLanDeviceToken()
  try {
    const res = await fetch(`${api}/sync/cursor`, {
      headers: token ? { "x-device-token": token, ...lanUserSessionHeaders() } : { ...lanUserSessionHeaders() },
      cache: "no-store",
    })
    if (!res.ok) return { ok: false, dropped: false, epoch: null }
    const body = (await res.json()) as { epoch?: unknown }
    const master = Number(body.epoch)
    if (!Number.isFinite(master) || master < 1) {
      openSnapshotPush()
      return { ok: true, dropped: false, epoch: null }
    }
    const local = readStoredDbEpoch()
    const drop = shouldDropForEpoch(local, master)
    if (drop) {
      blockSnapshotPush()
      await dropStaleMasterSnapshots()
    }
    writeStoredDbEpoch(master)
    openSnapshotPush()
    return { ok: true, dropped: drop, epoch: master }
  } catch {
    return { ok: false, dropped: false, epoch: null }
  }
}

/** Setelah pemulihan sukses: buang cache lalu muat ulang seluruh aplikasi. */
export async function reloadAppAfterRestore(): Promise<void> {
  blockSnapshotPush()
  await dropStaleMasterSnapshots()
  if (typeof window !== "undefined") window.location.reload()
}
