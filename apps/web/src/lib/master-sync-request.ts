/**
 * Master "Sinkronkan sekarang" → cashier PCs sync too (no clicking on each PC).
 *
 * Master: after its own manual sync it records a sync request on the server (POST /sync/request).
 * Cashier PC: GET /sync/cursor (already polled by live refresh / auto-sync) returns the latest
 * request; a request id this PC has not handled yet runs the same outbox flush + pull as its own
 * "Sync sekarang", quietly in the background. Offline PCs see it on their next contact.
 */

export const MASTER_SYNC_REQUEST_SEEN_KEY = "starter.sync.master-request-seen"

export type MasterSyncRequest = { id: string; at: string }

export function parseMasterSyncRequest(raw: unknown): MasterSyncRequest | null {
  if (!raw || typeof raw !== "object") return null
  const { id, at } = raw as { id?: unknown; at?: unknown }
  if (typeof id !== "string" || !id || typeof at !== "string") return null
  return { id, at }
}

/** Pure: should this PC run a sync for `incoming`, given the id it handled last? */
export function shouldHandleMasterSyncRequest(seenId: string | null, incoming: MasterSyncRequest | null): boolean {
  return Boolean(incoming && incoming.id !== seenId)
}

function readSeen(): string | null {
  try {
    return localStorage.getItem(MASTER_SYNC_REQUEST_SEEN_KEY)
  } catch {
    return null
  }
}

function writeSeen(id: string): void {
  try {
    localStorage.setItem(MASTER_SYNC_REQUEST_SEEN_KEY, id)
  } catch {
    /* storage full: the request is handled again on the next poll (harmless) */
  }
}

let handling = false

/** Cashier PC: called with the `syncRequest` field of GET /sync/cursor. */
export function noteMasterSyncRequest(raw: unknown): void {
  const incoming = parseMasterSyncRequest(raw)
  if (handling || !shouldHandleMasterSyncRequest(readSeen(), incoming) || !incoming) return
  handling = true
  void (async () => {
    try {
      const { isLanSlaveDevice } = await import("@/lib/lan-role-store")
      if (!isLanSlaveDevice()) {
        // Master / standalone: nothing to do, just remember the id.
        writeSeen(incoming.id)
        return
      }
      const { runUnifiedStoreSync } = await import("@/lib/store-sync-now")
      const result = await runUnifiedStoreSync({ quiet: true, forceOutbox: true })
      // Failed (master busy / LAN drop): keep it unseen so the next poll tries again.
      if (result.ok) writeSeen(incoming.id)
    } catch (error) {
      console.warn("[sync] permintaan sinkron dari master gagal:", error)
    } finally {
      handling = false
    }
  })()
}

/** Master: ask every cashier PC to sync. false = server unreachable / not a master device. */
export async function requestSlaveSync(): Promise<boolean> {
  try {
    const { resolveKitApiBaseUrl } = await import("@/lib/kit-data-client")
    const { ensureLanDeviceToken, loadLanDeviceToken } = await import("@/lib/lan-role-store")
    const { lanUserSessionHeaders } = await import("@/lib/lan-user-session")
    const api = resolveKitApiBaseUrl()
    if (!api) return false
    const token = (await ensureLanDeviceToken().catch(() => null)) ?? loadLanDeviceToken()
    const res = await fetch(`${api}/sync/request`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { "x-device-token": token } : {}),
        ...lanUserSessionHeaders(),
      },
      body: "{}",
      cache: "no-store",
    })
    if (!res.ok) return false
    // The master itself must not react to its own request.
    const body = parseMasterSyncRequest(await res.json().catch(() => null))
    if (body) writeSeen(body.id)
    return true
  } catch {
    return false
  }
}
