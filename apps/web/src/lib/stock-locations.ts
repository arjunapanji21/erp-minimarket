/**
 * Lokasi stok (Toko/Gudang) untuk opname & transfer (E15).
 * localStorage `starter.inventory.locations` + sync Nest koleksi `stock_locations`.
 * Master membuat lokasi default saat start (migrasi idempoten); klien memakai
 * default yang sama (id identik) selama data master belum ter-hydrate, sehingga
 * daftar lokasi tidak pernah kosong.
 */
import { getSession } from "@/lib/auth"
import { syncStorageKeyToNest } from "@/lib/business-collections"

export const STOCK_LOCATIONS_STORAGE_KEY = "starter.inventory.locations"
export const STOCK_LOCATIONS_EVENT = "starter:stock-locations-updated"

export type StockLocation = {
  id: string
  name: string
  description: string
}

export const DEFAULT_STOCK_LOCATIONS: StockLocation[] = [
  { id: "loc-toko", name: "Toko", description: "Area penjualan / rak toko" },
  { id: "loc-gudang", name: "Gudang", description: "Gudang penyimpanan" },
]

let cacheRaw: string | null | undefined
let cacheList: StockLocation[] = DEFAULT_STOCK_LOCATIONS

export function normalizeStockLocations(raw: unknown): StockLocation[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: StockLocation[] = []
  for (const row of raw) {
    if (!row || typeof row !== "object") continue
    const r = row as Record<string, unknown>
    const id = typeof r.id === "string" ? r.id.trim() : ""
    const name = typeof r.name === "string" ? r.name.trim() : ""
    if (!id || !name || seen.has(id) || r.deletedAt) continue
    seen.add(id)
    out.push({ id, name, description: typeof r.description === "string" ? r.description : "" })
  }
  return out
}

/** Daftar lokasi aktif; kosong/belum ada → default Toko & Gudang. */
export function loadStockLocations(): StockLocation[] {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(STOCK_LOCATIONS_STORAGE_KEY)
  } catch {
    return DEFAULT_STOCK_LOCATIONS
  }
  if (raw === cacheRaw) return cacheList
  let list: StockLocation[] = []
  try {
    list = raw ? normalizeStockLocations(JSON.parse(raw)) : []
  } catch {
    list = []
  }
  cacheRaw = raw
  cacheList = list.length > 0 ? list : DEFAULT_STOCK_LOCATIONS
  return cacheList
}

/** Id lama dari data contoh sebelum E15. */
const LEGACY_LOCATION_LABELS: Record<string, string> = { warehouse: "Gudang", main: "Toko" }

export function stockLocationLabel(id: string): string {
  return loadStockLocations().find((loc) => loc.id === id)?.name ?? LEGACY_LOCATION_LABELS[id] ?? id
}

/** Nama pengguna yang sedang login untuk kolom "Dihitung/Dibuat oleh". */
export function currentActorName(): string {
  const session = getSession()
  return session?.name?.trim() || session?.email || ""
}

function defaultLocationId(prefer: string): string {
  const list = loadStockLocations()
  return list.find((l) => l.id === prefer)?.id ?? list[0]?.id ?? ""
}

export function defaultCountLocationId(): string {
  return defaultLocationId("loc-toko")
}

export function defaultTransferLocations(): { from: string; to: string } {
  const list = loadStockLocations()
  const from = defaultLocationId("loc-gudang")
  const to = list.find((l) => l.id === "loc-toko" && l.id !== from)?.id ?? list.find((l) => l.id !== from)?.id ?? ""
  return { from, to }
}

export function isKnownStockLocation(id: string): boolean {
  return loadStockLocations().some((loc) => loc.id === id)
}

function slug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
}

/** Tambah lokasi baru (nama unik, tanpa membedakan huruf besar/kecil). */
export function addStockLocation(input: { name: string; description?: string }): StockLocation | { error: string } {
  const name = input.name.trim().replace(/\s+/g, " ")
  if (name.length < 2) return { error: "Nama lokasi minimal 2 karakter" }
  if (name.length > 60) return { error: "Nama lokasi maksimal 60 karakter" }
  const current = loadStockLocations()
  if (current.some((l) => l.name.toLowerCase() === name.toLowerCase())) {
    return { error: `Lokasi "${name}" sudah ada` }
  }
  let id = `loc-${slug(name) || "lokasi"}`
  if (current.some((l) => l.id === id)) id = `${id}-${Math.random().toString(36).slice(2, 6)}`
  const location: StockLocation = { id, name, description: (input.description ?? "").trim().slice(0, 200) }
  const next = [...current, location]
  try {
    localStorage.setItem(STOCK_LOCATIONS_STORAGE_KEY, JSON.stringify(next))
  } catch {
    return { error: "Penyimpanan penuh — lokasi tidak tersimpan" }
  }
  syncStorageKeyToNest(STOCK_LOCATIONS_STORAGE_KEY, next)
  try {
    window.dispatchEvent(new CustomEvent(STOCK_LOCATIONS_EVENT))
  } catch {
    /* non-browser */
  }
  return location
}
