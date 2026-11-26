/**
 * Katalog "baca langsung dari master" untuk klien browser server-only (HP/laptop/kasir browser):
 * tidak ada hydrate 30k item. Hasil pencarian/scan ditulis ke penyimpanan baris lokal sebagai
 * himpunan kerja kecil (hanya item yang pernah dilihat), sehingga seluruh UI yang membaca
 * `loadInventory()` tetap berfungsi tanpa perubahan.
 */
import { resolveKitApiBaseUrl } from "@/lib/kit-data-client"
import { ensureLanDeviceToken, isLanSlaveDevice, loadLanDeviceToken } from "@/lib/lan-role-store"
import { getLanStatus } from "@/lib/lan-status"
import { lanUserSessionHeaders } from "@/lib/lan-user-session"
import { isBrowserServerOnly } from "@/lib/runtime-mode"
import { clearInventoryRows, writeInventoryHydratePage } from "@/lib/inventory-row-storage"
import { INVENTORY_UPDATED_EVENT, invalidateInventoryParsedCache, normalizeInventoryRows, type InventoryItem } from "@/lib/inventory-store"

export const REMOTE_CATALOG_TIMEOUT_MS = 8_000
const SEARCH_LIMIT = 60

/** Hanya klien browser server-only yang membaca katalog langsung dari master. */
export function usesRemoteCatalog(): boolean {
  return isBrowserServerOnly()
}

/**
 * Pencarian/scan bertanya ke master bila terjangkau: klien server-only selalu; PC kasir (slave) hanya saat
 * master online — salinan lokal tetap jadi cadangan (offline-first) dan ikut diperbarui oleh hasilnya.
 */
export function readsCatalogFromMaster(): boolean {
  return usesRemoteCatalog() || (isLanSlaveDevice() && getLanStatus() === "online")
}

async function authHeaders(): Promise<Record<string, string>> {
  const token = (await ensureLanDeviceToken().catch(() => null)) ?? loadLanDeviceToken()
  return token ? { "x-device-token": token, ...lanUserSessionHeaders() } : {}
}

async function getJson<T>(path: string): Promise<{ status: number; body: T | null }> {
  const api = resolveKitApiBaseUrl()
  if (!api) return { status: 0, body: null }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REMOTE_CATALOG_TIMEOUT_MS)
  try {
    const res = await fetch(`${api}${path}`, { headers: await authHeaders(), cache: "no-store", signal: controller.signal })
    return { status: res.status, body: res.ok ? ((await res.json()) as T) : null }
  } catch {
    return { status: 0, body: null }
  } finally {
    clearTimeout(timer)
  }
}

function stripSyncMeta(row: Record<string, unknown>): Record<string, unknown> & { id: string } {
  const { __base, _base, ...rest } = row as Record<string, unknown>
  void __base
  void _base
  return rest as Record<string, unknown> & { id: string }
}

/** Gabungkan baris dari master ke himpunan kerja lokal (menimpa salinan lama) dan beri tahu UI. */
export function mergeRemoteCatalogRows(rows: Array<Record<string, unknown>>): number {
  const valid = rows.filter((r) => r && typeof r.id === "string").map(stripSyncMeta)
  if (valid.length === 0) return 0
  if (!writeInventoryHydratePage(valid)) return 0
  invalidateInventoryParsedCache()
  if (typeof window !== "undefined") window.dispatchEvent(new Event(INVENTORY_UPDATED_EVENT))
  return valid.length
}

/** Cari katalog di master (nama/SKU/barcode); hasil ikut masuk himpunan kerja. null = master tak terjangkau. */
export async function searchCatalogRemote(query: string, limit = SEARCH_LIMIT): Promise<InventoryItem[] | null> {
  const res = await getJson<Array<Record<string, unknown>>>(
    `/pos/catalog?q=${encodeURIComponent(query.trim())}&limit=${limit}`,
  )
  if (!res.body) return null
  mergeRemoteCatalogRows(res.body)
  return res.body as unknown as InventoryItem[]
}

/** Scan satu kode: item bila ada, `undefined` bila tidak dikenal, `null` bila master tak terjangkau. */
export async function scanCatalogRemote(code: string): Promise<InventoryItem | undefined | null> {
  const res = await getJson<Record<string, unknown>>(`/pos/catalog/scan/${encodeURIComponent(code.trim())}`)
  if (res.status === 404) return undefined
  if (!res.body) return null
  mergeRemoteCatalogRows([res.body])
  return res.body as unknown as InventoryItem
}

/** Ambil satu/lebih item berdasarkan id (mis. item keranjang yang belum ada di himpunan kerja). */
export async function ensureCatalogItemsRemote(ids: string[]): Promise<void> {
  for (const id of ids) {
    const res = await getJson<Record<string, unknown>>(`/collections/inventory/${encodeURIComponent(id)}`)
    if (res.body) mergeRemoteCatalogRows([res.body])
  }
}

/** Awal sesi: buang himpunan kerja lama agar tidak membawa stok/harga basi. */
export function resetRemoteCatalogWorkingSet(): void {
  if (!usesRemoteCatalog()) return
  clearInventoryRows()
  invalidateInventoryParsedCache()
  // Baris dibuang: hydrate inventori sesi ini (bila pernah selesai) tak lagi berlaku.
  void import("@/lib/business-collections").then((m) => m.markInventoryCatalogDiscarded())
}

export type RemoteStockStats = { total: number; low: number; out: number; attentionIds: string[] }

/** Ringkasan stok dari master (dasbor); item "perlu perhatian" ikut masuk himpunan kerja untuk pratinjau. */
export async function fetchRemoteStockStats(opts: { merge?: boolean } = {}): Promise<RemoteStockStats | null> {
  const res = await getJson<RemoteStockStats & { attention?: Array<Record<string, unknown>> }>("/pos/catalog/stats")
  if (!res.body) return null
  if (opts.merge !== false && res.body.attention?.length) mergeRemoteCatalogRows(res.body.attention)
  const { total, low, out, attentionIds } = res.body
  return { total, low, out, attentionIds }
}

export type CatalogPageQuery = {
  q: string
  categories: string[]
  statuses: string[]
  stocks: string[]
  offset: number
  limit: number
  /** `field` / `field:desc` (see CATALOG_SORT_FIELDS); the master sorts the full list before paging. */
  sort?: string
}

/** Master Item column id → field the master sorts by (backend `CATALOG_SORT_FIELDS`). */
export const CATALOG_SORT_FIELDS: Readonly<Record<string, string>> = {
  name: "name",
  category: "category",
  quantity: "quantity",
  status: "status",
  updatedAt: "updatedAt",
}

export type CatalogPage = {
  items: InventoryItem[]
  total: number
  facets: { category: Record<string, number>; status: Record<string, number>; stock: Record<string, number> }
  /** Sort the master applied; null = default order or an older master that ignores `sort`. */
  sort: string | null
}

/**
 * Satu halaman Master Item dari master (filter + facet dihitung server). Tidak masuk himpunan kerja:
 * daftar milik halaman, supaya tidak memicu refresh berantai lewat INVENTORY_UPDATED_EVENT.
 */
export async function fetchCatalogPageRemote(query: CatalogPageQuery): Promise<CatalogPage | null> {
  const params = new URLSearchParams({ offset: String(query.offset), limit: String(query.limit) })
  if (query.q.trim()) params.set("q", query.q.trim())
  if (query.categories.length) params.set("category", query.categories.join(","))
  if (query.statuses.length) params.set("status", query.statuses.join(","))
  if (query.stocks.length) params.set("stock", query.stocks.join(","))
  if (query.sort) params.set("sort", query.sort)
  const res = await getJson<{ items: Array<Record<string, unknown>>; total: number; facets: CatalogPage["facets"]; sort?: unknown }>(
    `/pos/catalog/page?${params.toString()}`,
  )
  if (!res.body) return null
  const items = normalizeInventoryRows(res.body.items.map(stripSyncMeta) as Array<Partial<InventoryItem> & { id: string }>)
  return { items, total: res.body.total, facets: res.body.facets, sort: typeof res.body.sort === "string" ? res.body.sort : null }
}

const FULL_PAGE = 200

/**
 * Seluruh katalog dari master, per halaman — hanya untuk aksi eksplisit (ekspor/impor/laporan).
 * Tidak menyentuh himpunan kerja. null = master tak terjangkau di tengah jalan.
 */
export async function loadFullCatalogRemote(onProgress?: (done: number, total: number) => void): Promise<InventoryItem[] | null> {
  const all: InventoryItem[] = []
  let total = Infinity
  while (all.length < total) {
    const page = await fetchCatalogPageRemote({ q: "", categories: [], statuses: [], stocks: [], offset: all.length, limit: FULL_PAGE })
    if (!page) return null
    total = page.total
    if (page.items.length === 0) break
    all.push(...page.items)
    onProgress?.(all.length, total)
  }
  return all
}

/** Cek kode unik terhadap master: kembalikan baris yang memakai salah satu kode (sku/barcode/konversi). */
export async function findCatalogCodeHolders(codes: string[]): Promise<InventoryItem[] | null> {
  const found = new Map<string, InventoryItem>()
  for (const code of new Set(codes.map((c) => c.trim()).filter(Boolean))) {
    const res = await getJson<Record<string, unknown>>(`/pos/catalog/scan/${encodeURIComponent(code)}`)
    if (res.status === 404) continue
    if (!res.body) return null
    for (const row of normalizeInventoryRows([stripSyncMeta(res.body)] as Array<Partial<InventoryItem> & { id: string }>)) {
      found.set(row.id, row)
    }
  }
  return [...found.values()]
}

export type RemoteValuationSummary = {
  totalValue: number
  totalUnits: number
  skuCount: number
  lowStockCount: number
  outOfStockCount: number
  lowStockValue: number
  missingCostCount: number
}
export type RemoteValuationGroup = { key: string; skuCount: number; units: number; value: number; share: number }
export type RemoteValuationLine = {
  id: string
  sku: string
  name: string
  category: string
  unit: string
  status: string
  quantity: number
  unitCost: number
  totalValue?: number
  threshold?: number
  shortage?: number
  reorderQty?: number
  value?: number
}
export type RemoteValuationReport = {
  summary: RemoteValuationSummary
  byCategory: RemoteValuationGroup[]
  byStatus: RemoteValuationGroup[]
  total: number
  filteredValue: number
  facets: Record<string, number>
  lowStockTotal: number
  items: RemoteValuationLine[]
  /** Sort the master applied; missing/null on an older master that ignores `sort`. */
  sort?: string | null
}
export type RemoteValuationQuery = {
  view: "valuation" | "low-stock"
  q: string
  filter: string[]
  offset: number
  limit: number
  /** `field` / `field:desc`, see VALUATION_SORT_FIELDS / LOW_STOCK_SORT_FIELDS. */
  sort?: string
}

/** Report column id → field the master sorts by (backend `valuation-report.ts`). */
export const VALUATION_SORT_FIELDS: Readonly<Record<string, string>> = {
  category: "category",
  quantity: "quantity",
  unitCost: "unitCost",
  totalValue: "totalValue",
}
export const LOW_STOCK_SORT_FIELDS: Readonly<Record<string, string>> = {
  qty: "quantity",
  threshold: "threshold",
  shortage: "shortage",
  reorderQty: "reorderQty",
  value: "value",
}

/** Laporan valuasi dihitung di master (ringkasan penuh + satu halaman baris). null = master tak terjangkau. */
export async function fetchValuationReportRemote(query: RemoteValuationQuery): Promise<RemoteValuationReport | null> {
  const params = new URLSearchParams({ view: query.view, offset: String(query.offset), limit: String(query.limit) })
  if (query.q.trim()) params.set("q", query.q.trim())
  if (query.filter.length) params.set("filter", query.filter.join(","))
  if (query.sort) params.set("sort", query.sort)
  return (await getJson<RemoteValuationReport>(`/pos/valuation/report?${params.toString()}`)).body
}

/** Seluruh baris laporan (ekspor/cetak) per 500 baris; null bila master putus di tengah jalan. */
export async function fetchValuationLinesAllRemote(view: "valuation" | "low-stock"): Promise<RemoteValuationLine[] | null> {
  const out: RemoteValuationLine[] = []
  let total = Infinity
  while (out.length < total) {
    const page = await fetchValuationReportRemote({ view, q: "", filter: [], offset: out.length, limit: 500 })
    if (!page) return null
    total = page.total
    if (!page.items.length) break
    out.push(...page.items)
  }
  return out
}
