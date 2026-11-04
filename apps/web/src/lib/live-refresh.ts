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
  bindingsForModules,
  CORE_MODULE,
  forceHydrateBusinessCollections,
  hasHydrationBase,
  hydrateBusinessCollection,
  type HydrateCollectionReport,
} from "@/lib/business-collections"
import type { RemoteChange } from "@/lib/collection-sync-plan"
import { readLocalCache } from "@/lib/collection-bridge"
import { loadEnabledModules } from "@/lib/erp-modules"
import { resolveKitApiBaseUrl } from "@/lib/kit-data-client"
import { ensureLanDeviceToken, loadLanDeviceToken } from "@/lib/lan-role-store"
import { getLanStatus, LAN_RECONNECTED_EVENT } from "@/lib/lan-status"
import { lanUserSessionHeaders } from "@/lib/lan-user-session"

/**
 * Koleksi yang di-stream inkremental (slave = read-replica Nest).
 * Lebih luas dari katalog saja agar GR, PO, keuangan, dan CRM ikut konsisten.
 */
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
  "erp_modules",
  "loyalty_config",
  "outlets",
  "vendors",
  "purchase_orders",
  "purchase_requisitions",
  "rfqs",
  "goods_receipts",
  "stock_movements",
  "stock_locations",
  "valuations",
  "stock_taking",
  "customers",
  "leads",
  "quotations",
  "sales_orders",
  "delivery_orders",
  "cash_bank",
  "gl",
  "ap",
  "ar",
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
  const { yieldToUi } = await import("@/lib/heavy-work")
  for (let i = 0; i < LIVE_COLLECTIONS.length; i++) {
    await hydrateBusinessCollection(LIVE_COLLECTIONS[i])
    // Lepas giliran UI antar koleksi (katalog + GR + finance bisa berat).
    if (i % 2 === 1) await yieldToUi()
  }
  try {
    const { hydratePosSalesFromMaster } = await import("@/lib/pos-master-sync")
    await hydratePosSalesFromMaster()
  } catch {
    /* best-effort */
  }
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
      const { yieldToUi } = await import("@/lib/heavy-work")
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
          await yieldToUi()
        }
        cursor = String(body.nextCursor ?? cursor)
        saveCursor(api, cursor)
        if (!body.hasMore) return applied
        await yieldToUi()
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

/** Batalkan cursor inkremental → boot/sync berikutnya wajib hydrate penuh. */
export function invalidateLiveSyncState(): void {
  try {
    localStorage.removeItem(CURSOR_KEY)
    localStorage.removeItem(FULL_AT_KEY)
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

function gapStale(local: number, remote: number | null): boolean {
  return remote != null && remote > 0 && local < Math.floor(remote * 0.9)
}

/** Bandingkan jumlah SKU lokal vs Nest (X-Total-Count). */
export async function checkCatalogSyncHealth(): Promise<CatalogSyncHealth> {
  const localRaw = readLocalCache<unknown>("starter.inventory", [])
  const local = Array.isArray(localRaw) ? localRaw.length : 0
  const remote = await fetchCollectionTotal("inventory")
  return { local, remote, stale: gapStale(local, remote) }
}

/** Kesehatan sync toko: katalog + GR + penjualan (untuk owner di slave). */
export async function checkStoreSyncHealth(): Promise<StoreSyncHealth> {
  const catalog = await checkCatalogSyncHealth()
  const grLocal = wrapCount(readLocalCache<unknown>("starter.procurement.gr", null))
  const grRemote = await fetchCollectionTotal("goods_receipts")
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
    catalog.stale || gapStale(grLocal, grRemote) || gapStale(salesLocal, salesRemote)
  return {
    ...catalog,
    goodsReceiptsLocal: grLocal,
    goodsReceiptsRemote: grRemote,
    salesLocal,
    salesRemote,
    reportStale,
  }
}

async function fetchCollectionTotal(collection: string): Promise<number | null> {
  const api = resolveKitApiBaseUrl()
  if (!api) return null
  try {
    const token = (await ensureLanDeviceToken()) ?? loadLanDeviceToken()
    const res = await fetch(
      `${api}/collections/${encodeURIComponent(collection)}?limit=1`,
      {
        headers: token
          ? { "x-device-token": token, ...lanUserSessionHeaders() }
          : { ...lanUserSessionHeaders() },
        cache: "no-store",
      },
    )
    if (!res.ok) return null
    const header = res.headers.get("X-Total-Count")
    if (header != null && header !== "") {
      const n = Number(header)
      return Number.isFinite(n) ? n : null
    }
    // Server lama tanpa header: hitung dari body limit=1 tidak cukup — fallback null.
    return null
  } catch {
    return null
  }
}

export type ForceFullResyncResult = {
  ok: boolean
  inventoryLocal: number
  inventoryRemote: number | null
  failed: string[]
  reports: HydrateCollectionReport[]
  error?: string
}

/**
 * Slave: unduh ulang seluruh data master (katalog + modul aktif).
 * Dipakai bila sync sebelumnya gagal / katalog lokal jauh lebih sedikit dari Nest.
 */
export async function forceFullResyncFromMaster(): Promise<ForceFullResyncResult> {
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

  const { endHeavyWork, startHeavyWork, updateHeavyWork } = await import("@/lib/heavy-work")
  const workId = startHeavyWork({
    title: "Ulang sync dari master",
    detail: "Mengunduh ulang katalog dan data modul — jangan tutup aplikasi.",
    percent: 0,
  })

  invalidateLiveSyncState()
  // Ambil cursor SEBELUM hydrate agar perubahan selama unduh ikut poll berikutnya.
  let primed: string | null = null
  try {
    primed = (await getJson<{ cursor: string }>(`${api}/sync/cursor`)).cursor
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Gagal menghubungi master"
    endHeavyWork(workId, { ok: false, title: "Ulang sync gagal", detail: msg })
    return {
      ok: false,
      inventoryLocal: 0,
      inventoryRemote: null,
      failed: [],
      reports: [],
      error: msg,
    }
  }

  const enabled = Object.entries(loadEnabledModules())
    .filter(([, on]) => on)
    .map(([id]) => id)
  const bindings = bindingsForModules([CORE_MODULE, ...enabled])
  let reports: HydrateCollectionReport[] = []
  try {
    updateHeavyWork(workId, {
      detail: `Mengunduh ${bindings.length} koleksi dari master…`,
      percent: 15,
    })
    reports = await forceHydrateBusinessCollections(bindings)
    updateHeavyWork(workId, {
      detail: "Mengunduh penjualan POS dari master…",
      percent: 78,
    })
    try {
      const { hydratePosSalesFromMaster } = await import("@/lib/pos-master-sync")
      await hydratePosSalesFromMaster()
    } catch {
      /* best-effort — koleksi lain tetap */
    }
    updateHeavyWork(workId, { detail: "Menyimpan cache lokal…", percent: 90 })
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Hydrate gagal"
    endHeavyWork(workId, { ok: false, title: "Ulang sync gagal", detail: msg })
    return {
      ok: false,
      inventoryLocal: 0,
      inventoryRemote: null,
      failed: [],
      reports: [],
      error: msg,
    }
  }

  try {
    const { flushBigStorage } = await import("@/lib/big-storage")
    await flushBigStorage()
  } catch {
    /* best-effort */
  }

  if (primed) {
    saveCursor(api, primed)
    verifiedApi = api
    markFull()
  }

  const health = await checkStoreSyncHealth()
  const failed = reports
    .filter((r) => r.outcome === "failed")
    .map((r) => r.collection)
  const ok = failed.length === 0 && !health.reportStale

  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(
        new CustomEvent("starter:catalog-resync", {
          detail: { ...health, ok, failed },
        }),
      )
      window.dispatchEvent(new Event("starter:inventory-updated"))
      window.dispatchEvent(new Event("starter:pos-sales-updated"))
      window.dispatchEvent(new Event("starter:hydrated"))
    } catch {
      /* ignore */
    }
  }

  const error = ok
    ? undefined
    : health.reportStale
      ? `Data belum lengkap — SKU ${health.local}/${health.remote ?? "?"} · GR ${health.goodsReceiptsLocal}/${health.goodsReceiptsRemote ?? "?"} · jual ${health.salesLocal}/${health.salesRemote ?? "?"}. Di master dan slave: tekan Sync sekarang (atau tunggu auto-sync).`
      : failed.length
        ? `Gagal menulis koleksi: ${failed.join(", ")}`
        : "Sync tidak lengkap"

  endHeavyWork(workId, {
    ok,
    title: ok ? "Ulang sync selesai" : "Ulang sync belum lengkap",
    detail:
      error ??
      `${health.local.toLocaleString("id-ID")} SKU · ${health.salesLocal.toLocaleString("id-ID")} nota · ${health.goodsReceiptsLocal.toLocaleString("id-ID")} GR`,
  })

  return {
    ok,
    inventoryLocal: health.local,
    inventoryRemote: health.remote,
    failed,
    reports,
    error,
  }
}
