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
  hydrateBusinessCollectionSettled,
  localCollectionRowCount,
  type HydrateCollectionReport,
} from "@/lib/business-collections"
import type { RemoteChange } from "@/lib/collection-sync-plan"
import { readLocalCache, shareRead } from "@/lib/collection-bridge"
import { resolveKitApiBaseUrl } from "@/lib/kit-data-client"
import { ensureLanDeviceToken, isBrowserServerOnly, isLanSlaveDevice, loadLanDeviceToken } from "@/lib/lan-role-store"
import { getLanStatus, LAN_RECONNECTED_EVENT } from "@/lib/lan-status"
import { hasManagerLanSession, lanUserSessionHeaders } from "@/lib/lan-user-session"
import { subscribeCashierPresence } from "@/lib/cashier-presence"
import {
  MASTER_CHANGED_EVENT,
  PROBE_INTERVAL_MS,
  PROBE_SALES_LIMIT,
  createChangeProbe,
  type ProbeCursorBody,
} from "@/lib/change-probe"
import { DB_EPOCH_STORAGE_KEY } from "@/lib/db-epoch"
import { limitsSyncToCashierData } from "@/lib/sync-scope"
import {
  CASHIER_LIVE_COLLECTIONS,
  CRITICAL_CATCHUP_COLLECTIONS,
  REMOTE_CRITICAL_CATCHUP_COLLECTIONS,
  REMOTE_LIVE_COLLECTIONS,
  SALES_LOCAL_CAP,
  catchupCollectionsFor,
  isCashierLiveCollection,
  isRemoteLiveCollection,
  isCountGap,
  isCriticalCatchupCollection,
} from "@/lib/store-sync-policy"

/**
 * Koleksi yang di-stream inkremental (slave = read-replica Nest).
 * Phase 3: dipersempit — dokumen sales/stock-taking + keuangan
 * di-hydrate lewat ModuleDataGate saat modul dibuka (bukan live full).
 */
export const LIVE_COLLECTIONS = [
  "inventory",
  "promos",
  "members",
  "voucher_programs",
  "pos_security_policy",
  "unit_master",
  "product_groups",
  "product_categories",
  "approvals",
  "roles",
  "company_profile",
  "license_status",
  "erp_modules",
  "loyalty_config",
  "tax_settings",
  "currency_settings",
  "pos_payment_accounts",
  "theme_settings",
  "branding_settings",
  "outlets",
  "vendors",
  "purchase_orders",
  "goods_receipts",
  "stock_movements",
  "stock_locations",
  "customers",
  // Browser/server-only + dasbor: warisi saldo kas dari master (#69/#71).
  // valuations tetap on-demand (berat per-SKU); HPP dasbor dari digest Nest.
  "cash_bank",
  // on-demand: valuations/gl/ap/ar, leads/quotations/SO/DO, stock_taking — ModuleDataGate.
] as const

/**
 * Koleksi yang di-stream untuk perangkat ini: PC master memakai seluruh set; klien jarak jauh hanya paket data
 * kasir + konfigurasi shell (ADR-017) — data transaksi/back-office dibaca langsung dari master.
 */
export function liveCollectionsForClient(): readonly string[] {
  return isLanSlaveDevice() ? REMOTE_LIVE_COLLECTIONS : LIVE_COLLECTIONS
}

function criticalCatchupForClient(): readonly string[] {
  return isLanSlaveDevice() ? REMOTE_CRITICAL_CATCHUP_COLLECTIONS : CRITICAL_CATCHUP_COLLECTIONS
}

/** Naikkan bila set LIVE_COLLECTIONS berubah — invalidasi cursor lama. */
export const LIVE_COLLECTIONS_REV = 5
const LIVE_REV_KEY = "starter.sync.live-collections-rev"

const CURSOR_KEY = "starter.sync.live-cursor"
/** Cursor terpisah: tarikan POS tidak boleh melompati perubahan GR/keuangan. */
const CASHIER_CURSOR_KEY = "starter.sync.cashier-cursor"
const FULL_AT_KEY = "starter.sync.live-full-at"
/** Jaring pengaman: hydrate penuh koleksi live paling lambat tiap 12 jam. */
const FULL_EVERY_MS = 12 * 60 * 60_000
/** Penyegaran delta tiap ~5 menit (jitter ±20% agar klien tidak serempak ke master). */
const INTERVAL_MS = 5 * 60_000
/** Saat layar kasir (/pos) terbuka: delta ringan lebih sering agar stok kasir lain tidak basi. */
const POS_INTERVAL_MS = 30_000
/** Panggilan beruntun dalam jendela ini memakai hasil siklus yang baru selesai (hindari siklus ganda). */
const COALESCE_WINDOW_MS = 3_000
/** Cek jumlah koleksi kritis (mahal: puluhan request) tetap tiap ~10 menit. */
const CATCHUP_EVERY_MS = 10 * 60_000
/** Fokus/visibility hanya memicu bila penyegaran terakhir lebih tua dari ini. */
const FOCUS_MIN_GAP_MS = 60_000
/** Data dianggap usang untuk banner bila penyegaran sukses terakhir lebih tua dari ini. */
export const LIVE_STALE_AFTER_MS = 10 * 60_000
export const LIVE_REFRESH_EVENT = "starter:live-refresh"

let lastRefreshOkAt = 0
let lastRefreshAttemptAt = 0

/** Waktu penyegaran sukses terakhir (ms epoch); 0 = belum pernah di sesi ini. */
export function getLastLiveRefreshOkAt(): number {
  return lastRefreshOkAt
}

function markRefreshOk(): void {
  lastRefreshOkAt = Date.now()
  if (typeof window !== "undefined") window.dispatchEvent(new Event(LIVE_REFRESH_EVENT))
}
/** Halaman pull per tick. Admin/manager tidak menguras log sekaligus. */
const CASHIER_PAGE_BUDGET = 2
const STORE_PAGE_BUDGET = 2
const PAGE_LIMIT = 1000
const STORE_PAGE_LIMIT = 200
const STORE_CHUNK_KEY = "starter.sync.store-chunk"
const STORE_CHUNK_CURSOR_KEY = "starter.sync.store-chunk-cursor"
const STORE_CHUNK_SIZE = 2

type CursorState = { api: string; cursor: string }
type PullResponse = {
  changes?: Array<RemoteChange & { entity?: string }>
  nextCursor?: string
  hasMore?: boolean
  /** Master memangkas log melewati cursor ini: perubahan hilang, wajib hydrate penuh (#172). */
  gap?: boolean
}

function loadCursor(api: string, key = CURSOR_KEY): string | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const state = JSON.parse(raw) as CursorState
    return state && state.api === api && typeof state.cursor === "string" ? state.cursor : null
  } catch {
    return null
  }
}

function saveCursor(api: string, cursor: string, key = CURSOR_KEY): void {
  try {
    localStorage.setItem(key, JSON.stringify({ api, cursor } satisfies CursorState))
  } catch {
    /* ignore */
  }
}

async function headers(): Promise<Record<string, string>> {
  const token = (await ensureLanDeviceToken()) ?? loadLanDeviceToken()
  return token ? { "x-device-token": token, ...lanUserSessionHeaders() } : {}
}

let pullAbort: AbortController | null = null

if (typeof window !== "undefined") {
  let wasLimited = false
  subscribeCashierPresence(() => {
    const limited = limitsSyncToCashierData()
    if (limited) pullAbort?.abort()
    // Manager selesai bayar: lanjut satu batch, bukan unduh seluruh toko.
    if (wasLimited && !limited) {
      void import("@/lib/heavy-work").then(({ scheduleBackgroundTask }) => {
        scheduleBackgroundTask("store-scope-resume", async () => {
          if (limitsSyncToCashierData()) return
          await refreshLiveCollections()
        })
      })
    }
    wasLimited = limited
  })
}

function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  // Tanpa signal (cursor/health) boleh berbagi request yang sama dalam jendela pendek.
  return signal ? getJsonNow<T>(url, signal) : shareRead(`json:${url}`, () => getJsonNow<T>(url))
}

async function getJsonNow<T>(url: string, signal?: AbortSignal): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8_000)
  const onAbort = () => controller.abort()
  signal?.addEventListener("abort", onAbort)
  try {
    const res = await fetch(url, { headers: await headers(), cache: "no-store", signal: controller.signal })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", onAbort)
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

function isCashierLiveList(collections: readonly string[]): boolean {
  if (collections.length !== CASHIER_LIVE_COLLECTIONS.length) return false
  return collections.every((name, i) => name === CASHIER_LIVE_COLLECTIONS[i])
}

/** Bila set LIVE berubah (rev), buang cursor agar koleksi baru ikut full/catch-up. */
export function ensureLiveCollectionsRev(): boolean {
  try {
    const prev = Number(localStorage.getItem(LIVE_REV_KEY)) || 0
    if (prev === LIVE_COLLECTIONS_REV) return false
    localStorage.setItem(LIVE_REV_KEY, String(LIVE_COLLECTIONS_REV))
    localStorage.removeItem(CURSOR_KEY)
    localStorage.removeItem(CASHIER_CURSOR_KEY)
    localStorage.removeItem(FULL_AT_KEY)
    localStorage.removeItem(STORE_CHUNK_KEY)
    localStorage.removeItem(STORE_CHUNK_CURSOR_KEY)
    return true
  } catch {
    return false
  }
}

async function hydrateNamed(
  api: string,
  collections: readonly string[],
  cursorKey: string,
): Promise<void> {
  // Cursor diambil SEBELUM hydrate: perubahan selama hydrate ikut di poll berikutnya.
  const { cursor } = await getJson<{ cursor: string }>(`${api}/sync/cursor`)
  const { yieldToUi } = await import("@/lib/heavy-work")
  for (let i = 0; i < collections.length; i++) {
    if (limitsSyncToCashierData() && !isCashierLiveList(collections)) return
    await hydrateBusinessCollection(collections[i])
    if (i % 2 === 1) await yieldToUi()
  }
  // Klien jarak jauh tidak lagi menyalin riwayat nota dari master (dibaca langsung saat dibutuhkan).
  if (!limitsSyncToCashierData() && !isLanSlaveDevice()) {
    try {
      const { hydratePosSalesFromMaster } = await import("@/lib/pos-master-sync")
      await hydratePosSalesFromMaster()
    } catch {
      /* best-effort */
    }
  }
  saveCursor(api, cursor, cursorKey)
  if (cursorKey === CURSOR_KEY) {
    saveCursor(api, cursor, CASHIER_CURSOR_KEY)
    markFull()
  }
}

function loadStoreChunk(api: string): number {
  try {
    const raw = localStorage.getItem(STORE_CHUNK_KEY)
    if (!raw) return 0
    const state = JSON.parse(raw) as { api?: string; index?: number }
    const index = state.index
    if (state.api !== api || !Number.isInteger(index) || index == null) return 0
    if (index < 0 || index >= liveCollectionsForClient().length) return 0
    return index
  } catch {
    return 0
  }
}

function saveStoreChunk(api: string, index: number): void {
  try {
    localStorage.setItem(STORE_CHUNK_KEY, JSON.stringify({ api, index }))
  } catch {
    /* ignore */
  }
}

/**
 * Dua koleksi per panggilan. Cursor live baru disimpan setelah satu putaran,
 * memakai cursor di awal putaran supaya perubahan selama unduh tidak terlewat.
 *
 * Jangan majukan indeks / kunci cursor bila koleksi kritis gagal diunduh —
 * kalau tidak Nest penuh + UI kosong bisa terkunci selamanya.
 */
async function hydrateStoreChunk(api: string): Promise<void> {
  if (limitsSyncToCashierData()) return
  const start = loadStoreChunk(api)
  if (start === 0) {
    try {
      const { cursor } = await getJson<{ cursor: string }>(`${api}/sync/cursor`)
      localStorage.setItem(STORE_CHUNK_CURSOR_KEY, JSON.stringify({ api, cursor }))
    } catch {
      /* cursor disimpan di akhir bila master sempat menjawab */
    }
  }
  const { yieldToUi } = await import("@/lib/heavy-work")
  const names = liveCollectionsForClient()
  const slice = names.slice(start, start + STORE_CHUNK_SIZE)
  let criticalFailed = false
  for (const name of slice) {
    if (limitsSyncToCashierData()) return
    const ok = await hydrateBusinessCollection(name)
    if (!ok && isCriticalCatchupCollection(name)) {
      const gap = await collectionCountGap(name)
      if (gap.stale) {
        criticalFailed = true
        console.warn(
          `[live-refresh] hydrate ${name} gagal (${gap.local}/${gap.remote}) — chunk tidak dimajukan`,
        )
        break
      }
    }
    await yieldToUi()
  }
  if (criticalFailed) {
    saveStoreChunk(api, 0)
    return
  }
  const next = start + slice.length >= names.length ? 0 : start + slice.length
  saveStoreChunk(api, next)
  if (next !== 0 || loadCursor(api)) return
  const catchup = await listStaleCriticalCollections()
  if (catchup.length > 0) {
    console.warn(`[live-refresh] kritis stale [${catchup.join(",")}] — cursor belum dikunci`)
    saveStoreChunk(api, 0)
    return
  }
  try {
    const raw = localStorage.getItem(STORE_CHUNK_CURSOR_KEY)
    const pending = raw ? (JSON.parse(raw) as { api?: string; cursor?: string }) : null
    if (pending?.api === api && pending.cursor) {
      saveCursor(api, pending.cursor, CURSOR_KEY)
      saveCursor(api, pending.cursor, CASHIER_CURSOR_KEY)
      markFull()
      localStorage.removeItem(STORE_CHUNK_CURSOR_KEY)
    }
  } catch {
    /* putaran berikutnya mencoba lagi */
  }
}

async function fullResync(api: string): Promise<void> {
  if (isLanSlaveDevice() && !limitsSyncToCashierData()) {
    // Klien jarak jauh (owner/admin/manager): satu putaran paket kasir + konfigurasi shell, bukan seluruh toko per batch.
    await hydrateNamed(api, REMOTE_LIVE_COLLECTIONS, CURSOR_KEY)
    const catalog = await checkCatalogSyncHealth()
    if (catalog.stale) {
      console.warn("[live-refresh] fullResync klien jarak jauh: inventory belum lengkap")
      invalidateLiveSyncState()
    }
    return
  }
  if (limitsSyncToCashierData()) {
    await hydrateNamed(api, CASHIER_LIVE_COLLECTIONS, CASHIER_CURSOR_KEY)
    const catalog = await checkCatalogSyncHealth()
    if (catalog.stale) {
      console.warn("[live-refresh] fullResync kasir: inventory belum lengkap")
      invalidateLiveSyncState()
    }
    return
  }
  const stale = await listStaleCriticalCollections()
  if (stale.length > 0) {
    for (const name of stale) await hydrateBusinessCollection(name)
    const still = await listStaleCriticalCollections()
    if (still.length > 0) {
      console.warn(`[live-refresh] fullResync: masih stale [${still.join(",")}] — chunk ditunda`)
      saveStoreChunk(api, 0)
      return
    }
  }
  await hydrateStoreChunk(api)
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
  // LIVE_COLLECTIONS_REV naik → wajib full/catch-up (koleksi baru tidak ada di cursor lama).
  if (ensureLiveCollectionsRev()) return { mode: "full", primed: null }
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
  const ready = liveCollectionsForClient().filter((c) => hasHydrationBase(c))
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
let lastFinishedAt = 0
let lastResult = 0

/**
 * Tarik perubahan sejak cursor. Mengembalikan jumlah perubahan yang diterapkan
 * (-1 = gagal/offline). Aman dipanggil berulang (satu proses sekaligus).
 */
/** #119: pengaturan toko dari master lewat bundle ber-ETag (304 bila tidak berubah). Hanya slave/browser. */
async function syncSettingsBundle(api: string): Promise<void> {
  if (!isLanSlaveDevice() && !isBrowserServerOnly()) return
  try {
    const { refreshSettingsBundle, SETTINGS_BUNDLE_ETAGS_KEY } = await import("@/lib/settings-bundle-sync")
    await refreshSettingsBundle({
      fetchBundle: async (ifNoneMatch) => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 8_000)
        try {
          const res = await fetch(`${api}/sync/settings-bundle`, {
            headers: { ...(await headers()), ...(ifNoneMatch ? { "if-none-match": ifNoneMatch } : {}) },
            cache: "no-store",
            signal: controller.signal,
          })
          return { status: res.status, body: res.status === 200 ? await res.json() : null }
        } finally {
          clearTimeout(timer)
        }
      },
      hydrate: (collection) => hydrateBusinessCollectionSettled(collection),
      load: () => {
        try {
          return localStorage.getItem(SETTINGS_BUNDLE_ETAGS_KEY)
        } catch {
          return null
        }
      },
      save: (value) => {
        try {
          localStorage.setItem(SETTINGS_BUNDLE_ETAGS_KEY, value)
        } catch {
          /* kuota penuh — dicoba lagi siklus berikutnya */
        }
      },
    })
  } catch (error) {
    console.warn("[live-refresh] settings bundle gagal:", error)
  }
}

export function refreshLiveCollections(): Promise<number> {
  if (running) return running
  // Siklus baru saja selesai (mis. flush outbox + mount POS berurutan): pakai hasilnya.
  if (lastResult >= 0 && Date.now() - lastFinishedAt < COALESCE_WINDOW_MS) return Promise.resolve(lastResult)
  running = (async () => {
    const api = resolveKitApiBaseUrl()
    if (!api) return -1
    const { reconcileDbEpochFromMaster } = await import("@/lib/db-epoch-client")
    const epoch = await reconcileDbEpochFromMaster()
    if (epoch.dropped) {
      await fullResync(api)
      verifiedApi = api
      return 0
    }
    await syncSettingsBundle(api)
    const cashier = limitsSyncToCashierData()
    const remote = isLanSlaveDevice()
    const entities = cashier ? CASHIER_LIVE_COLLECTIONS : liveCollectionsForClient()
    const cursorKey = cashier ? CASHIER_CURSOR_KEY : CURSOR_KEY
    try {
      let cursor: string | null = loadCursor(api, cursorKey)
      if (cashier && !cursor) cursor = loadCursor(api, CURSOR_KEY)
      if (cursor && !cashier && verifiedApi !== api) {
        // Sekali per sesi: master dipulihkan/diganti (cursor server lebih kecil)?
        const latest = await getJson<{ cursor: string }>(`${api}/sync/cursor`)
        if (Number(latest.cursor) < Number(cursor)) cursor = null
        verifiedApi = api
      }
      if (!cursor) {
        await fullResync(api)
        if (!cashier) verifiedApi = api
        return 0
      }
      let applied = 0
      const { yieldToUi } = await import("@/lib/heavy-work")
      const pageBudget = cashier ? CASHIER_PAGE_BUDGET : STORE_PAGE_BUDGET
      const pageLimit = cashier ? PAGE_LIMIT : STORE_PAGE_LIMIT
      pullAbort = new AbortController()
      const signal = pullAbort.signal
      try {
      for (let page = 0; page < pageBudget; page++) {
        if (signal.aborted || limitsSyncToCashierData() !== cashier) return applied
        const url: string = `${api}/sync/pull?sinceCursor=${encodeURIComponent(cursor)}&limit=${pageLimit}&entities=${entities.join(",")}`
        const body: PullResponse = await getJson<PullResponse>(url, signal)
        if (body.gap) {
          console.warn("[live-refresh] cursor tertinggal melewati log yang dipangkas — hydrate penuh")
          // Jumlah baris bisa sama (edit/hapus hilang) → unduh ulang penuh, bukan pembanding jumlah.
          invalidateLiveSyncState()
          const full = await forceFullResyncFromMaster()
          if (full.ok && !cashier) verifiedApi = api
          return full.ok ? 0 : -1
        }
        const byCollection = new Map<string, RemoteChange[]>()
        for (const change of body.changes ?? []) {
          const entity = String(change.entity ?? "")
          if (!entity || (cashier && !isCashierLiveCollection(entity)) || (remote && !isRemoteLiveCollection(entity))) continue
          const list = byCollection.get(entity) ?? []
          list.push({ entityId: String(change.entityId ?? ""), operation: String(change.operation ?? ""), payload: change.payload ?? null })
          byCollection.set(entity, list)
        }
        let criticalHydrateFailed = false
        for (const [collection, changes] of byCollection) {
          let ok = applyRemoteCollectionChanges(collection, changes)
          if (!ok) ok = await hydrateBusinessCollection(collection)
          if (!ok && isCriticalCatchupCollection(collection)) {
            const gap = await collectionCountGap(collection)
            if (gap.stale) criticalHydrateFailed = true
          }
          applied += changes.length
          await yieldToUi()
        }
        // Jangan majukan cursor bila koleksi kritis gagal di-hydrate — data Nest terlewat.
        if (criticalHydrateFailed) {
          console.warn("[live-refresh] pull: hydrate kritis gagal — cursor tidak dimajukan")
          return applied
        }
        cursor = String(body.nextCursor ?? cursor)
        saveCursor(api, cursor, cursorKey)
        if (!cashier) saveCursor(api, cursor, CASHIER_CURSOR_KEY)
        if (!body.hasMore) return applied
        await yieldToUi()
      }
      } catch (error) {
        if (signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return applied
        throw error
      } finally {
        if (pullAbort?.signal === signal) pullAbort = null
      }
      // Sisa halaman dilanjutkan tick berikutnya. Jangan unduh seluruh toko
      // hanya karena anggaran halaman habis.
      return applied
    } catch (error) {
      console.warn("[live-refresh] gagal — pakai cache lokal:", error)
      return -1
    }
  })()
    .then((n) => {
      if (n >= 0) markRefreshOk()
      lastResult = n
      lastFinishedAt = Date.now()
      return n
    })
    .finally(() => {
      running = null
    })
  return running
}

let started = false
let timer: ReturnType<typeof setTimeout> | null = null
let probeTimer: ReturnType<typeof setTimeout> | null = null
let probeStarted = false

function readLocalCursorForProbe(api: string): string | null {
  const cashier = limitsSyncToCashierData()
  if (!cashier) return loadCursor(api, CURSOR_KEY)
  return loadCursor(api, CASHIER_CURSOR_KEY) ?? loadCursor(api, CURSOR_KEY)
}

function readStoredEpochForProbe(): number | null {
  try {
    const raw = localStorage.getItem(DB_EPOCH_STORAGE_KEY)
    if (raw == null || raw === "") return null
    const epoch = Number(raw)
    return Number.isFinite(epoch) ? epoch : null
  } catch {
    return null
  }
}

/**
 * Every ~5 s ask the master only for its cursor (one tiny request). When it moved,
 * pull the deltas right away so a sale/return/cash entry on the master shows up on
 * this device in seconds. Quiet on failure; paused while hidden/offline.
 */
export function startChangeProbe(): void {
  if (probeStarted || typeof window === "undefined") return
  probeStarted = true
  const probe = createChangeProbe({
    now: () => Date.now(),
    isVisible: () => document.visibilityState !== "hidden",
    isOffline: () => getLanStatus() === "offline",
    fetchCursor: async () => {
      const api = resolveKitApiBaseUrl()
      if (!api) return null
      return getJson<ProbeCursorBody>(`${api}/sync/cursor`)
    },
    localCursor: () => {
      const api = resolveKitApiBaseUrl()
      return api ? readLocalCursorForProbe(api) : null
    },
    storedEpoch: readStoredEpochForProbe,
    refresh: () => refreshLiveCollections(),
    hydrateSales: async () => {
      const { hydratePosSalesFromMaster } = await import("@/lib/pos-master-sync")
      return hydratePosSalesFromMaster({ limit: PROBE_SALES_LIMIT })
    },
    // Klien jarak jauh tidak menyimpan riwayat nota: tidak ada tarikan nota terbaru.
    salesEnabled: () => !limitsSyncToCashierData() && !isLanSlaveDevice(),
    invalidate: invalidateLiveSyncState,
    noteSyncRequest: (raw) => {
      void import("@/lib/master-sync-request").then((m) => m.noteMasterSyncRequest(raw))
    },
    notifyChanged: () => {
      try {
        window.dispatchEvent(new Event(MASTER_CHANGED_EVENT))
      } catch {
        /* ignore */
      }
    },
  })
  const loop = () => {
    // Small jitter so many devices do not hit the master on the same beat.
    const delay = PROBE_INTERVAL_MS * (0.9 + Math.random() * 0.2)
    probeTimer = setTimeout(() => {
      void probe.tick()
      loop()
    }, delay)
  }
  loop()
  // Coming back to the app: check right away instead of waiting for the next beat.
  document.addEventListener("visibilitychange", () => void probe.tick())
}

export function startLiveRefresh(): void {
  if (started || typeof window === "undefined") return
  started = true
  let lastCatchUpAt = 0
  const onPosScreen = () => window.location.pathname.replace(/\/+$/, "") === "/pos"
  const tick = (event?: Event) => {
    if (document.visibilityState === "hidden") return
    if (getLanStatus() === "offline") return
    // Fokus/visibility berulang tidak boleh membebani master: minimal jeda 60 dtk.
    const timed = !event
    if (!timed && Date.now() - lastRefreshAttemptAt < FOCUS_MIN_GAP_MS) return
    if (timed) {
      const due = onPosScreen() ? POS_INTERVAL_MS * 0.8 : INTERVAL_MS * (0.8 + Math.random() * 0.4)
      if (Date.now() - lastRefreshAttemptAt < due) return
    }
    lastRefreshAttemptAt = Date.now()
    // Tiap ~10 menit: cek selisih count Nest vs cache, hydrate bila stale.
    if (lastCatchUpAt === 0 || Date.now() - lastCatchUpAt >= CATCHUP_EVERY_MS - 30_000) {
      lastCatchUpAt = Date.now()
      void ensureCollectionsCaughtUp().then((result) => {
        if (!result.ok) console.warn("[live-refresh] catch-up belum lengkap:", result.failed)
      })
    }
    void refreshLiveCollections()
  }
  const schedule = () => {
    // Detak dasar 30 dtk; di luar layar kasir siklus hanya jalan bila sudah lewat ~5 menit (jitter ±20%).
    const jitter = POS_INTERVAL_MS * (0.9 + Math.random() * 0.2)
    timer = setTimeout(() => {
      tick()
      schedule()
    }, jitter)
  }
  schedule()
  window.addEventListener("online", () => void refreshLiveCollections())
  window.addEventListener(LAN_RECONNECTED_EVENT, () => void refreshLiveCollections())
  window.addEventListener("focus", tick)
  document.addEventListener("visibilitychange", tick)
  void refreshLiveCollections()
  startChangeProbe()
}

export function stopLiveRefreshForTests(): void {
  if (timer) clearTimeout(timer)
  timer = null
  started = false
  if (probeTimer) clearTimeout(probeTimer)
  probeTimer = null
  probeStarted = false
}

/** Batalkan cursor inkremental → boot/sync berikutnya wajib hydrate penuh. */
export function invalidateLiveSyncState(): void {
  try {
    localStorage.removeItem(CURSOR_KEY)
    localStorage.removeItem(CASHIER_CURSOR_KEY)
    localStorage.removeItem(FULL_AT_KEY)
    localStorage.removeItem(STORE_CHUNK_KEY)
    localStorage.removeItem(STORE_CHUNK_CURSOR_KEY)
    localStorage.removeItem("starter.sync.settings-bundle-etags")
  } catch {
    /* ignore */
  }
  verifiedApi = null
}

export type CatalogSyncHealth = {
  local: number
  remote: number | null
  /** true bila remote diketahui dan local jauh lebih sedikit (< 90%). */
  stale: boolean
}

export type StoreSyncHealth = CatalogSyncHealth & {
  goodsReceiptsLocal: number
  goodsReceiptsRemote: number | null
  salesLocal: number
  salesRemote: number | null
  /** Ada gap signifikan di SKU, GR, atau penjualan. */
  reportStale: boolean
}

function wrapCount(cached: unknown): number {
  if (Array.isArray(cached)) return cached.length
  if (cached && typeof cached === "object") {
    const receipts = (cached as { receipts?: unknown }).receipts
    if (Array.isArray(receipts)) return receipts.length
  }
  return 0
}

function gapStale(local: number, remote: number | null, cap?: number): boolean {
  return isCountGap(local, remote, cap)
}

/** Bandingkan jumlah SKU lokal vs Nest (X-Total-Count). */
export async function checkCatalogSyncHealth(): Promise<CatalogSyncHealth> {
  // Server-only tidak menyimpan salinan penuh: tidak ada selisih yang perlu "diperbaiki".
  if (isBrowserServerOnly()) return { local: 0, remote: null, stale: false }
  const localRaw = readLocalCache<unknown>("starter.inventory", [])
  const local = Array.isArray(localRaw) ? localRaw.length : 0
  const remote = await fetchCollectionTotal("inventory")
  return { local, remote, stale: gapStale(local, remote) }
}

/** Kesehatan sync toko: katalog + GR + penjualan (untuk owner di slave). */
export async function checkStoreSyncHealth(): Promise<StoreSyncHealth> {
  const catalog = await checkCatalogSyncHealth()
  const grLocal = wrapCount(readLocalCache<unknown>("starter.procurement.gr", null))
  // GR = data back-office: kasir tanpa sesi manager ditolak master (403), jadi jangan ditanyakan.
  const grReadable = !(isLanSlaveDevice() || isBrowserServerOnly()) || hasManagerLanSession()
  const grRemote = grReadable ? await fetchCollectionTotal("goods_receipts") : null
  let salesLocal = 0
  try {
    const { loadPosSales } = await import("@/lib/pos-sales-store")
    salesLocal = loadPosSales().filter((s) => s.status === "completed").length
  } catch {
    salesLocal = 0
  }
  let salesRemote: number | null = null
  try {
    const { fetchPosSalesTotalFromMaster } = await import("@/lib/pos-master-sync")
    salesRemote = await fetchPosSalesTotalFromMaster()
  } catch {
    salesRemote = null
  }
  const reportStale =
    catalog.stale ||
    gapStale(grLocal, grRemote) ||
    gapStale(salesLocal, salesRemote, SALES_LOCAL_CAP)
  return {
    ...catalog,
    goodsReceiptsLocal: grLocal,
    goodsReceiptsRemote: grRemote,
    salesLocal,
    salesRemote,
    reportStale,
  }
}

/** Hasil batch `_counts`; dipakai sekali per koleksi agar hitung ulang pasca-hydrate selalu segar. */
const prefetchedTotals = new Map<string, number>()
/** Nama yang diminta ke `_counts` tetapi dilewati server (tidak boleh dibaca peran ini): jangan di-`limit=1` → 403. */
const unreadableTotals = new Set<string>()

/** Satu request untuk semua jumlah koleksi (menggantikan puluhan `?limit=1`). Gagal → per-koleksi seperti sebelumnya. */
async function prefetchCollectionTotals(names: readonly string[]): Promise<void> {
  prefetchedTotals.clear()
  unreadableTotals.clear()
  if (names.length < 2) return
  const { peekCollectionTotals } = await import("@/lib/collection-bridge")
  const totals = await peekCollectionTotals(names)
  if (!totals) return
  for (const [k, v] of Object.entries(totals)) prefetchedTotals.set(k, v)
  for (const name of names) if (!(name in totals)) unreadableTotals.add(name)
}

async function fetchCollectionTotal(collection: string): Promise<number | null> {
  const cached = prefetchedTotals.get(collection)
  if (cached !== undefined) {
    prefetchedTotals.delete(collection)
    return cached
  }
  if (unreadableTotals.has(collection)) return null
  const { peekCollectionTotal } = await import("@/lib/collection-bridge")
  return peekCollectionTotal(collection)
}

export type ForceFullResyncResult = {
  ok: boolean
  inventoryLocal: number
  inventoryRemote: number | null
  failed: string[]
  reports: HydrateCollectionReport[]
  error?: string
}

let lastPosCatalogHydrateAt = 0
const POS_CATALOG_HYDRATE_COOLDOWN_MS = 10 * 60_000

/**
 * Slave: unduh ulang seluruh data master (katalog + modul aktif).
 * Dipakai bila sync sebelumnya gagal / katalog lokal jauh lebih sedikit dari Nest.
 * Di layar POS hanya harga/stok — unduhan GR dan riwayat ditunda.
 */
export async function forceFullResyncFromMaster(
  opts: {
    /** #125: sync latar belakang — pertahankan cursor delta; hydrate hanya bila jumlah baris berselisih. */
    incremental?: boolean
  } = {},
): Promise<ForceFullResyncResult> {
  const api = resolveKitApiBaseUrl()
  if (!api) {
    return {
      ok: false,
      inventoryLocal: 0,
      inventoryRemote: null,
      failed: [],
      reports: [],
      error: "API master tidak tersedia — cek IP master dan pairing.",
    }
  }
  if (!loadLanDeviceToken()) {
    return {
      ok: false,
      inventoryLocal: 0,
      inventoryRemote: null,
      failed: [],
      reports: [],
      error: "Belum dipasangkan ke master — pair dulu.",
    }
  }

  // Klien jarak jauh: hanya paket data kasir + konfigurasi shell (bukan seluruh toko).
  if (limitsSyncToCashierData() || isLanSlaveDevice()) {
    const applied = await refreshLiveCollections()
    let health = await checkCatalogSyncHealth()
    if (health.stale && Date.now() - lastPosCatalogHydrateAt > POS_CATALOG_HYDRATE_COOLDOWN_MS) {
      lastPosCatalogHydrateAt = Date.now()
      try {
        await hydrateBusinessCollection("inventory")
        health = await checkCatalogSyncHealth()
      } catch {
        /* tick berikutnya mencoba lagi */
      }
    }
    const offline = applied < 0
    return {
      ok: !offline && !health.stale,
      inventoryLocal: health.local,
      inventoryRemote: health.remote,
      failed: [],
      reports: [],
      error: offline
        ? "Master tidak terjangkau"
        : health.stale
          ? `Katalog belum lengkap — SKU ${health.local}/${health.remote ?? "?"}. Akun kasir hanya menarik harga, stok, dan promo.`
          : undefined,
    }
  }

  if (!opts.incremental) invalidateLiveSyncState()
  const catchup = await ensureCollectionsCaughtUp()
  const catalog = await checkCatalogSyncHealth()
  const applied = await refreshLiveCollections()
  if (applied < 0 && catalog.local === 0) {
    return {
      ok: false,
      inventoryLocal: 0,
      inventoryRemote: catalog.remote,
      failed: catchup.failed,
      reports: [],
      error: "Master tidak terjangkau",
    }
  }
  const health = await checkStoreSyncHealth()
  const ok = !health.reportStale && catchup.ok
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent("starter:catalog-resync", { detail: { ...health, ok, failed: catchup.failed } }))
      window.dispatchEvent(new Event("starter:inventory-updated"))
      window.dispatchEvent(new Event("starter:hydrated"))
    } catch {
      /* ignore */
    }
  }
  return {
    ok,
    inventoryLocal: health.local,
    inventoryRemote: health.remote,
    failed: catchup.failed,
    reports: [],
    error: catchup.ok
      ? undefined
      : `Data lokal belum lengkap (${catchup.failed.join(", ") || "kritis"}). Coba Sync lagi.`,
  }
}

export type CollectionCountGap = {
  collection: string
  local: number
  remote: number | null
  stale: boolean
}

export type CatchupResult = {
  ok: boolean
  failed: string[]
  gaps: CollectionCountGap[]
}

async function collectionCountGap(collection: string): Promise<CollectionCountGap> {
  const local = localCollectionRowCount(collection)
  const remote = await fetchCollectionTotal(collection)
  return { collection, local, remote, stale: gapStale(local, remote) }
}

async function listStaleCriticalCollections(): Promise<string[]> {
  const critical = catchupCollectionsFor(criticalCatchupForClient(), { serverOnly: isBrowserServerOnly() })
  const names = limitsSyncToCashierData()
    ? critical.filter((name) => isCashierLiveCollection(name))
    : [...critical]
  const stale: string[] = []
  await prefetchCollectionTotals(names)
  for (const name of names) {
    const gap = await collectionCountGap(name)
    if (gap.stale) stale.push(name)
  }
  return stale
}

/**
 * Bila Nest punya jauh lebih banyak baris daripada cache lokal untuk koleksi
 * kritis, unduh ulang sampai selisih hilang.
 * Mitigasi impor: 3 percobaan; percobaan berikutnya memakai page size lebih kecil.
 */
export async function ensureCollectionsCaughtUp(
  collections: readonly string[] = criticalCatchupForClient(),
): Promise<CatchupResult> {
  // Server-only: katalog tidak disalin penuh, selisih SKU bukan "stale" (kalau tidak, tiap putaran membatalkan cursor
  // dan mengunduh ulang seluruh paket — badai request saat idle).
  const eligible = catchupCollectionsFor(collections, { serverOnly: isBrowserServerOnly() })
  const wanted = limitsSyncToCashierData()
    ? eligible.filter((name) => isCashierLiveCollection(name))
    : isLanSlaveDevice()
      ? eligible.filter((name) => isRemoteLiveCollection(name))
      : eligible
  let gaps: CollectionCountGap[] = []
  await prefetchCollectionTotals(wanted)
  for (const name of wanted) gaps.push(await collectionCountGap(name))
  let stale = gaps.filter((gap) => gap.stale)
  if (stale.length === 0) return { ok: true, failed: [], gaps }

  console.warn(
    `[live-refresh] catch-up stale: ${stale.map((g) => `${g.collection} ${g.local}/${g.remote}`).join(", ")}`,
  )
  invalidateLiveSyncState()
  const pageSizes: Array<number | undefined> = [undefined, 200, 100]
  for (let attempt = 0; attempt < pageSizes.length && stale.length > 0; attempt++) {
    const pageSize = pageSizes[attempt]
    for (const gap of stale) {
      try {
        await hydrateBusinessCollection(
          gap.collection,
          pageSize != null ? { pageSize } : {},
        )
      } catch (error) {
        console.warn(`[live-refresh] catch-up hydrate ${gap.collection} throw:`, error)
      }
    }
    try {
      const { flushBigStorage } = await import("@/lib/big-storage")
      await flushBigStorage(true)
    } catch {
      /* lanjut hitung ulang */
    }
    gaps = []
    await prefetchCollectionTotals(wanted)
    for (const name of wanted) gaps.push(await collectionCountGap(name))
    stale = gaps.filter((gap) => gap.stale)
  }

  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new Event("starter:inventory-updated"))
      window.dispatchEvent(new Event("starter:hydrated"))
      window.dispatchEvent(
        new CustomEvent("starter:catalog-resync", {
          detail: { ok: stale.length === 0, failed: stale.map((g) => g.collection) },
        }),
      )
    } catch {
      /* ignore */
    }
  }

  return {
    ok: stale.length === 0,
    failed: stale.map((gap) => gap.collection),
    gaps,
  }
}

/** Master/slave: selaraskan inventory (+ alias ke catch-up kritis). */
export async function ensureCatalogCaughtUp(): Promise<CatalogSyncHealth> {
  const catchup = await ensureCollectionsCaughtUp([
    "inventory",
    "promos",
    "members",
    "unit_master",
    "product_groups",
    "product_categories",
  ])
  const health = await checkCatalogSyncHealth()
  if (!catchup.ok && !health.stale) {
    /* inventory OK tapi koleksi lain gagal — tetap laporkan health inventory */
  }
  return health
}
