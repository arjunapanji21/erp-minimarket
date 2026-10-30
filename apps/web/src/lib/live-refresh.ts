/**
 * Refresh harga/stok/promo berkala dari master (slave & master).
 *
 * Inkremental: GET /sync/pull?entities=… sejak cursor terakhir, lalu hanya
 * baris yang berubah yang diterapkan ke cache lokal (bukan unduh ulang 20k
 * item). Jalan tiap 30 dtk saat jendela terlihat, saat online/reconnect/fokus,
 * dan saat POS dibuka. Cursor disimpan per alamat master; master yang
 * dipulihkan dari backup (cursor mundur) → hydrate penuh lalu mulai lagi.
 */
import {
  adoptIncrementalHydration,
  applyRemoteCollectionChanges,
  hasHydrationBase,
  hydrateBusinessCollection,
} from "@/lib/business-collections"
import type { RemoteChange } from "@/lib/collection-sync-plan"
import { resolveKitApiBaseUrl } from "@/lib/kit-data-client"
import { ensureLanDeviceToken, loadLanDeviceToken } from "@/lib/lan-role-store"
import { getLanStatus, LAN_RECONNECTED_EVENT } from "@/lib/lan-status"
import { lanUserSessionHeaders } from "@/lib/lan-user-session"

export const LIVE_COLLECTIONS = [
  "inventory",
  "promos",
  "members",
  "voucher_programs",
  "pos_security_policy",
  "unit_master",
  "approvals",
  "roles",
  "company_profile",
  "license_status",
] as const

const CURSOR_KEY = "starter.sync.live-cursor"
const FULL_AT_KEY = "starter.sync.live-full-at"
/** Jaring pengaman: hydrate penuh koleksi live paling lambat tiap 12 jam. */
const FULL_EVERY_MS = 12 * 60 * 60_000
const INTERVAL_MS = 30_000
/** Cap halaman pull per tick (perf Fase 5) — tertinggal jauh → fullResync. */
const MAX_PAGES = 6
const PAGE_LIMIT = 1000

type CursorState = { api: string; cursor: string }
type PullResponse = {
  changes?: Array<RemoteChange & { entity?: string }>
  nextCursor?: string
  hasMore?: boolean
}

function loadCursor(api: string): string | null {
  try {
    const raw = localStorage.getItem(CURSOR_KEY)
    if (!raw) return null
    const state = JSON.parse(raw) as CursorState
    return state && state.api === api && typeof state.cursor === "string" ? state.cursor : null
  } catch {
    return null
  }
}

function saveCursor(api: string, cursor: string): void {
  try {
    localStorage.setItem(CURSOR_KEY, JSON.stringify({ api, cursor } satisfies CursorState))
  } catch {
    /* ignore */
  }
}

async function headers(): Promise<Record<string, string>> {
  const token = (await ensureLanDeviceToken()) ?? loadLanDeviceToken()
  return token ? { "x-device-token": token, ...lanUserSessionHeaders() } : {}
}

async function getJson<T>(url: string): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8_000)
  try {
    const res = await fetch(url, { headers: await headers(), cache: "no-store", signal: controller.signal })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

function markFull(): void {
  try {
    localStorage.setItem(FULL_AT_KEY, String(Date.now()))
  } catch {
    /* ignore */
  }
}

function lastFullAt(): number {
  try {
    return Number(localStorage.getItem(FULL_AT_KEY)) || 0
  } catch {
    return 0
  }
}

async function fullResync(api: string): Promise<void> {
  // Cursor diambil SEBELUM hydrate: perubahan selama hydrate ikut di poll berikutnya.
  const { cursor } = await getJson<{ cursor: string }>(`${api}/sync/cursor`)
  for (const collection of LIVE_COLLECTIONS) await hydrateBusinessCollection(collection)
  saveCursor(api, cursor)
  markFull()
}

export type BootSyncPlan = { mode: "incremental" } | { mode: "full"; primed: string | null }

/**
 * Boot: bila perangkat sudah punya cursor + data penuh < 12 jam, cukup tarik
 * perubahan (katalog 20k item tidak diunduh ulang tiap buka aplikasi). Selain
 * itu hydrate penuh dengan cursor yang diambil sebelum hydrate.
 */
export async function planBootSync(): Promise<BootSyncPlan> {
  const api = resolveKitApiBaseUrl()
  if (!api) return { mode: "full", primed: null }
  let latest: string | null = null
  try {
    latest = (await getJson<{ cursor: string }>(`${api}/sync/cursor`)).cursor
  } catch {
    return { mode: "full", primed: null }
  }
  const stored = loadCursor(api)
  const fresh = Date.now() - lastFullAt() < FULL_EVERY_MS
  if (stored && fresh && Number(latest) >= Number(stored)) {
    verifiedApi = api
    return { mode: "incremental" }
  }
  return { mode: "full", primed: latest }
}

/** Boot inkremental: tarik perubahan lalu tandai koleksi live sudah segar. */
export function runIncrementalBootSync(): Promise<boolean> {
  const ready = LIVE_COLLECTIONS.filter((c) => hasHydrationBase(c))
  const run = refreshLiveCollections().then((n) => n >= 0)
  adoptIncrementalHydration(ready, run)
  return run
}

/** Setelah hydrate penuh saat boot: simpan cursor yang diambil sebelum hydrate. */
export function commitFullBootSync(primed: string | null): void {
  const api = resolveKitApiBaseUrl()
  if (!api || !primed) return
  saveCursor(api, primed)
  verifiedApi = api
  markFull()
}

let verifiedApi: string | null = null

let running: Promise<number> | null = null

/**
 * Tarik perubahan sejak cursor. Mengembalikan jumlah perubahan yang diterapkan
 * (-1 = gagal/offline). Aman dipanggil berulang (satu proses sekaligus).
 */
export function refreshLiveCollections(): Promise<number> {
  if (running) return running
  running = (async () => {
    const api = resolveKitApiBaseUrl()
    if (!api) return -1
    try {
      let cursor: string | null = loadCursor(api)
      if (cursor && verifiedApi !== api) {
        // Sekali per sesi: master dipulihkan/diganti (cursor server lebih kecil)?
        const latest = await getJson<{ cursor: string }>(`${api}/sync/cursor`)
        if (Number(latest.cursor) < Number(cursor)) cursor = null
        verifiedApi = api
      }
      if (!cursor) {
        await fullResync(api)
        verifiedApi = api
        return 0
      }
      let applied = 0
      for (let page = 0; page < MAX_PAGES; page++) {
        const url: string = `${api}/sync/pull?sinceCursor=${encodeURIComponent(cursor)}&limit=${PAGE_LIMIT}&entities=${LIVE_COLLECTIONS.join(",")}`
        const body: PullResponse = await getJson<PullResponse>(url)
        const byCollection = new Map<string, RemoteChange[]>()
        for (const change of body.changes ?? []) {
          const entity = String(change.entity ?? "")
          if (!entity) continue
          const list = byCollection.get(entity) ?? []
          list.push({ entityId: String(change.entityId ?? ""), operation: String(change.operation ?? ""), payload: change.payload ?? null })
          byCollection.set(entity, list)
        }
        for (const [collection, changes] of byCollection) {
          if (!applyRemoteCollectionChanges(collection, changes)) await hydrateBusinessCollection(collection)
          applied += changes.length
        }
        cursor = String(body.nextCursor ?? cursor)
        saveCursor(api, cursor)
        if (!body.hasMore) return applied
      }
      // Tertinggal sangat jauh → hydrate penuh lebih murah dari ratusan halaman.
      await fullResync(api)
      return applied
    } catch (error) {
      console.warn("[live-refresh] gagal — pakai cache lokal:", error)
      return -1
    }
  })().finally(() => {
    running = null
  })
  return running
}

let started = false
let timer: ReturnType<typeof setInterval> | null = null

export function startLiveRefresh(): void {
  if (started || typeof window === "undefined") return
  started = true
  const tick = () => {
    if (document.visibilityState === "hidden") return
    if (getLanStatus() === "offline") return
    void refreshLiveCollections()
  }
  timer = setInterval(tick, INTERVAL_MS)
  window.addEventListener("online", () => void refreshLiveCollections())
  window.addEventListener(LAN_RECONNECTED_EVENT, () => void refreshLiveCollections())
  window.addEventListener("focus", tick)
  document.addEventListener("visibilitychange", tick)
  void refreshLiveCollections()
}

export function stopLiveRefreshForTests(): void {
  if (timer) clearInterval(timer)
  timer = null
  started = false
}
