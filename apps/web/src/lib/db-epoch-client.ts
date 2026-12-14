/**
 * Samakan epoch lokal dengan master. Cache snapshot yang lebih tua dibuang
 * sebelum ada push, supaya hasil restore tidak tertimpa. Outbox nota tetap.
 *
 * Impor SQL legacy: buang hanya cache katalog — jangan pakai jalur restore penuh
 * (itu menghapus auth dan memaksa onboarding ulang).
 */
import { bigStorageKeys, flushBigStorage } from "@/lib/big-storage"
import {
  DB_EPOCH_STORAGE_KEY,
  keysToDropForEpoch,
  keysToDropForLegacyImport,
  shouldDropForEpoch,
} from "@/lib/db-epoch"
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

async function removeKeys(drop: string[]): Promise<string[]> {
  for (const key of drop) {
    try {
      localStorage.removeItem(key)
    } catch {
      /* ignore */
    }
  }
  try {
    await flushBigStorage(true)
  } catch {
    /* penghapusan tetap ada di memori sampai flush berikutnya */
  }
  return drop
}

/** Buang snapshot master (katalog, basis sync, cursor). Outbox dan nota lokal tetap. */
export async function dropStaleMasterSnapshots(): Promise<string[]> {
  const { ALL_COLLECTION_BINDINGS } = await import("@/lib/business-collections")
  const collectionKeys = new Set(ALL_COLLECTION_BINDINGS.map((binding) => binding.storageKey))
  const drop = keysToDropForEpoch(storageKeys(), collectionKeys)
  await removeKeys(drop)
  try {
    localStorage.removeItem(DB_EPOCH_STORAGE_KEY)
  } catch {
    /* ditulis ulang setelah epoch master diketahui */
  }
  return drop
}

/**
 * Setelah impor Software Minimarket / iPOS5: buang cache katalog saja.
 * Auth, setup, company, outlets, session tetap — hindari onboarding ulang.
 */
export async function dropLegacyImportSnapshots(): Promise<string[]> {
  const { ALL_COLLECTION_BINDINGS } = await import("@/lib/business-collections")
  const byCollection = new Map(
    ALL_COLLECTION_BINDINGS.map((binding) => [binding.collection, binding.storageKey] as const),
  )
  const drop = keysToDropForLegacyImport(storageKeys(), byCollection)
  return removeKeys(drop)
}

export function kitRequestHeaders(): Record<string, string> {
  const headers = { ...lanUserSessionHeaders() }
  const epoch = readStoredDbEpoch()
  if (epoch != null) headers["x-db-epoch"] = String(epoch)
  return headers
}

async function hydrateIdentityAfterEpochDrop(): Promise<void> {
  try {
    const { hydrateBusinessCollection } = await import("@/lib/business-collections")
    await hydrateBusinessCollection("auth_accounts")
    await hydrateBusinessCollection("company_profile")
    await hydrateBusinessCollection("outlets")
  } catch {
    /* boot tetap lanjut; needsSetup bisa pulih lewat login hydrate */
  }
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
    const body = (await res.json()) as { epoch?: unknown; syncRequest?: unknown }
    if (body.syncRequest) {
      // Master pressed "Sinkronkan sekarang": this cashier PC syncs too (master-sync-request.ts).
      void import("@/lib/master-sync-request").then((m) => m.noteMasterSyncRequest(body.syncRequest))
    }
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
      writeStoredDbEpoch(master)
      // Pulihkan identitas dulu supaya setup.completed + auth tidak memicu wizard.
      await hydrateIdentityAfterEpochDrop()
      openSnapshotPush()
      return { ok: true, dropped: true, epoch: master }
    }
    writeStoredDbEpoch(master)
    openSnapshotPush()
    return { ok: true, dropped: false, epoch: master }
  } catch {
    return { ok: false, dropped: false, epoch: null }
  }
}

/** Setelah pemulihan file .db sukses: buang snapshot, hydrate identitas+katalog, lalu reload. */
export async function reloadAppAfterRestore(): Promise<void> {
  blockSnapshotPush()
  await dropStaleMasterSnapshots()
  try {
    await hydrateIdentityAfterEpochDrop()
    const { ensureCollectionsCaughtUp, invalidateLiveSyncState } = await import("@/lib/live-refresh")
    invalidateLiveSyncState()
    await ensureCollectionsCaughtUp()
    const { flushBigStorage } = await import("@/lib/big-storage")
    await flushBigStorage(true)
  } catch (error) {
    console.warn("[restore] pre-hydrate gagal — boot akan mencoba lagi:", error)
  }
  openSnapshotPush()
  if (typeof window !== "undefined") window.location.reload()
}

/**
 * Setelah impor SQL legacy sukses: buang cache katalog, catat epoch baru,
 * unduh ulang katalog dari Nest (bukan hanya reload kosong), lalu muat ulang UI.
 * Tanpa langkah hydrate, dashboard tetap "Belum ada SKU" walau Nest sudah penuh.
 */
export async function reloadAppAfterLegacyImport(): Promise<void> {
  blockSnapshotPush()
  await dropLegacyImportSnapshots()
  try {
    const { resolveKitApiBaseUrl } = await import("@/lib/kit-data-client")
    const { ensureLanDeviceToken, loadLanDeviceToken } = await import("@/lib/lan-role-store")
    const api = resolveKitApiBaseUrl()
    if (api) {
      const token = (await ensureLanDeviceToken().catch(() => null)) ?? loadLanDeviceToken()
      const res = await fetch(`${api}/sync/cursor`, {
        headers: token
          ? { "x-device-token": token, ...lanUserSessionHeaders() }
          : { ...lanUserSessionHeaders() },
        cache: "no-store",
      })
      if (res.ok) {
        const body = (await res.json()) as { epoch?: unknown }
        const master = Number(body.epoch)
        if (Number.isFinite(master) && master >= 1) writeStoredDbEpoch(master)
      }
    }
  } catch {
    /* epoch ditulis ulang saat boot */
  }

  // Tarik koleksi kritis SEBELUM reload agar UI tidak menampilkan kosong.
  try {
    const { ensureCollectionsCaughtUp, invalidateLiveSyncState } = await import("@/lib/live-refresh")
    invalidateLiveSyncState()
    const catchup = await ensureCollectionsCaughtUp()
    try {
      const { flushBigStorage } = await import("@/lib/big-storage")
      await flushBigStorage(true)
    } catch {
      /* best-effort */
    }
    if (!catchup.ok) {
      console.warn(`[legacy-import] masih stale setelah hydrate: ${catchup.failed.join(",")}`)
    }
  } catch (error) {
    console.warn("[legacy-import] hydrate katalog gagal — boot akan mencoba lagi:", error)
  }

  openSnapshotPush()
  if (typeof window !== "undefined") window.location.reload()
}
