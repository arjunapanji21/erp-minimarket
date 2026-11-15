import { isBrowserServerOnly } from "@/lib/runtime-mode"
import { ensureUnitsExist, normalizeUnitCode } from "@/lib/unit-master-store"
import {
  ensureCategoryExists,
  masterCategoryLabel,
} from "@/lib/category-master-store"
import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { businessDate } from "@/lib/business-day"


import {
  INVENTORY_META_KEY,
  INVENTORY_STORAGE_KEY as INVENTORY_ROW_STORAGE_KEY,
  loadInventoryRows,
  loadInventoryRowsAsync,
  loadInventoryRowsByIds,
  loadInventoryStockStats,
  persistInventoryRows,
  refreshInventoryStockStatsAsync,
  type InventoryStockStats,
  type InventoryPersistDirty as RowPersistDirty,
} from "@/lib/inventory-row-storage"

export const INVENTORY_STORAGE_KEY = INVENTORY_ROW_STORAGE_KEY
/** Dispatched (same-tab) whenever inventory is persisted, so POS / public views can refresh. */
export const INVENTORY_UPDATED_EVENT = "starter:inventory-updated"

export type { InventoryStockStats }
export {
  loadInventoryStockStats,
  refreshInventoryStockStatsAsync,
  loadInventoryRowsByIds,
}

/** Kategori bebas (teks); preset UI tetap ditawarkan. */
export type InventoryCategory = string

export type InventoryStatus = "in_stock" | "low_stock" | "out_of_stock" | "archived"

/**
 * Satuan jual/beli alternatif. Stok `quantity` selalu dalam satuan dasar (`unit`).
 * Contoh: unit dasar "pcs", konversi { unit: "dus", factorToBase: 24 } → 1 dus = 24 pcs.
 */
export type InventoryUnitConversion = {
  unit: string
  /** Berapa unit dasar per 1 satuan ini (> 0). */
  factorToBase: number
  /**
   * Harga jual per 1 satuan ini. Kosong/0 = proporsional
   * `sellPrice (dasar) × factorToBase`.
   */
  sellPrice?: number
  /** Barcode khusus satuan ini (scan dus/pack). */
  barcode?: string
}

export type InventoryItem = {
  id: string
  name: string
  sku: string
  category: InventoryCategory
  /** Stok on-hand selalu dalam satuan dasar (`unit`). */
  quantity: number
  /** Harga jual per satuan dasar — sumber harga POS (0 = tidak dijual di POS). */
  sellPrice: number
  /** Satuan dasar stok (pcs, ml, …). */
  unit: string
  /** Satuan alternatif + faktor konversi ke satuan dasar. */
  conversions: InventoryUnitConversion[]
  lowStockThreshold: number
  status: InventoryStatus
  updatedAt: string
  /**
   * Primary product picture (external URL or downscaled data URL).
   * Kept in sync with `images[0]` — POS reads this field (`image` alias there)
   * and public pages should use this as the cover picture.
   */
  imageUrl: string
  /** All product pictures; `images[0]` is the primary / cover picture. */
  images: string[]
  /** Opt-in flag for a future public / landing product showcase. */
  showOnPublic: boolean
  /** Barcode satuan dasar (EAN/UPC/kode toko). */
  barcode: string
  /** Barcode lain yang tetap bisa dipindai (impor aplikasi lama). */
  extraBarcodes?: string[]
  /** Tingkat harga selain harga jual dasar, bila sumber memilikinya. */
  priceLevels?: Record<string, number>
  brand: string
  description: string
}

/** Preset kategori UI — nilai lain (teks bebas) tetap valid. */
export const INVENTORY_CATEGORIES: {
  label: string
  value: string
}[] = [
  { label: "Minuman", value: "beverages" },
  { label: "Makanan", value: "food" },
  { label: "Merchandise", value: "merch" },
  { label: "Perlengkapan", value: "supplies" },
  { label: "Peralatan", value: "equipment" },
]

export const INVENTORY_STATUSES: {
  label: string
  value: InventoryStatus
}[] = [
  { label: "Tersedia", value: "in_stock" },
  { label: "Stok menipis", value: "low_stock" },
  { label: "Stok habis", value: "out_of_stock" },
  { label: "Diarsipkan", value: "archived" },
]

const CATEGORY_ALIASES: Record<string, string> = {
  beverages: "beverages",
  beverage: "beverages",
  minuman: "beverages",
  food: "food",
  makanan: "food",
  merch: "merch",
  merchandise: "merch",
  supplies: "supplies",
  perlengkapan: "supplies",
  equipment: "equipment",
  peralatan: "equipment",
}

export function categoryLabel(category: InventoryCategory): string {
  const key = String(category ?? "").trim()
  if (!key || key === "-") return "—"
  const fromMaster = masterCategoryLabel(key)
  if (fromMaster && fromMaster !== key) return fromMaster
  return (
    INVENTORY_CATEGORIES.find((item) => item.value === key)?.label ?? key
  )
}

export function normalizeCategory(raw: unknown, fallback = "supplies"): string {
  const key = String(raw ?? "").trim()
  if (!key || key === "-") return fallback
  // Pastikan masuk master kategori (grup Umum bila baru).
  try {
    return ensureCategoryExists(key)
  } catch {
    /* storage belum siap */
  }
  const byValue = INVENTORY_CATEGORIES.find((c) => c.value === key)
  if (byValue) return byValue.value
  const byLabel = INVENTORY_CATEGORIES.find(
    (c) => c.label.toLowerCase() === key.toLowerCase(),
  )
  if (byLabel) return byLabel.value
  const aliased = CATEGORY_ALIASES[key.toLowerCase()]
  if (aliased) return aliased
  return key
}

export function statusLabel(status: InventoryStatus): string {
  return (
    INVENTORY_STATUSES.find((item) => item.value === status)?.label ?? status
  )
}

export function deriveInventoryStatus(
  quantity: number,
  lowStockThreshold: number,
  current?: InventoryStatus,
): InventoryStatus {
  if (current === "archived") return "archived"
  if (quantity <= 0) return "out_of_stock"
  if (quantity <= lowStockThreshold) return "low_stock"
  return "in_stock"
}

function normalizeUnitLabel(value: unknown, fallback = "pcs"): string {
  return normalizeUnitCode(value, fallback)
}

/** Bersihkan daftar konversi; buang duplikat nama satuan dasar / faktor invalid. */
export function normalizeConversions(
  raw: unknown,
  baseUnit: string,
): InventoryUnitConversion[] {
  if (!Array.isArray(raw)) return []
  const base = baseUnit.trim().toLowerCase()
  const seen = new Set<string>()
  const out: InventoryUnitConversion[] = []
  for (const row of raw) {
    if (!row || typeof row !== "object") continue
    const unit = normalizeUnitLabel((row as InventoryUnitConversion).unit, "")
    if (!unit || unit.toLowerCase() === base) continue
    const key = unit.toLowerCase()
    if (seen.has(key)) continue
    const factorToBase = Number((row as InventoryUnitConversion).factorToBase)
    if (!Number.isFinite(factorToBase) || factorToBase <= 0) continue
    const sellPriceRaw = Number((row as InventoryUnitConversion).sellPrice)
    const sellPrice =
      Number.isFinite(sellPriceRaw) && sellPriceRaw > 0 ? sellPriceRaw : undefined
    const barcodeRaw = String((row as InventoryUnitConversion).barcode ?? "").trim()
    seen.add(key)
    out.push({
      unit,
      factorToBase,
      ...(sellPrice !== undefined ? { sellPrice } : {}),
      ...(barcodeRaw ? { barcode: barcodeRaw } : {}),
    })
  }
  return out
}

/** Faktor pengali ke satuan dasar: 1 untuk unit dasar, atau `factorToBase` konversi. */
export function factorToBase(
  item: Pick<InventoryItem, "unit" | "conversions">,
  unit: string,
): number {
  const needle = unit.trim().toLowerCase()
  if (!needle || needle === item.unit.trim().toLowerCase()) return 1
  const found = item.conversions.find((c) => c.unit.trim().toLowerCase() === needle)
  return found?.factorToBase && found.factorToBase > 0 ? found.factorToBase : 1
}

/** Qty dalam satuan jual/beli → qty satuan dasar (untuk potong stok). */
export function toBaseQuantity(
  item: Pick<InventoryItem, "unit" | "conversions">,
  quantity: number,
  unit: string,
): number {
  return Math.max(0, quantity) * factorToBase(item, unit)
}

/** Qty satuan dasar → qty dalam satuan tampilan (boleh pecahan). */
export function fromBaseQuantity(
  item: Pick<InventoryItem, "unit" | "conversions">,
  baseQuantity: number,
  unit: string,
): number {
  const factor = factorToBase(item, unit)
  return factor > 0 ? baseQuantity / factor : baseQuantity
}

function finitePrice(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** Harga jual per 1 satuan yang dipilih. */
export function priceForUnit(
  item: Pick<InventoryItem, "unit" | "sellPrice" | "conversions"> & {
    /** Alias POS katalog (`Product.price`). */
    price?: number
  },
  unit: string,
): number {
  const base = finitePrice(item.sellPrice ?? item.price)
  const needle = unit.trim().toLowerCase()
  const baseUnit = (item.unit ?? "").trim().toLowerCase()
  if (!needle || needle === baseUnit) return base
  const found = item.conversions.find((c) => c.unit.trim().toLowerCase() === needle)
  if (!found) return base
  const convPrice = finitePrice(found.sellPrice)
  if (convPrice > 0) return convPrice
  const factor = Number(found.factorToBase)
  if (!Number.isFinite(factor) || factor <= 0) return base
  return base * factor
}

/** Satuan yang boleh dijual di POS: dasar + konversi (urutan: dasar dulu). */
export function sellableUnits(
  item: Pick<InventoryItem, "unit" | "conversions">,
): string[] {
  return [item.unit, ...item.conversions.map((c) => c.unit)]
}

/** Maks qty yang bisa dijual dalam `unit` dari stok dasar tersisa. */
export function maxQtyInUnit(
  item: Pick<InventoryItem, "quantity" | "unit" | "conversions">,
  unit: string,
  reservedBase = 0,
): number {
  const available = Math.max(0, item.quantity - reservedBase)
  const factor = factorToBase(item, unit)
  if (factor <= 0) return 0
  return Math.floor(available / factor)
}

/** Label stok ringkas, mis. "320 pcs · ≈ 6 dus". */
export function formatStockWithConversions(
  item: Pick<InventoryItem, "quantity" | "unit" | "conversions">,
): string {
  const base = `${item.quantity} ${item.unit}`
  if (item.conversions.length === 0) return base
  const extras = item.conversions
    .map((c) => {
      const qty = fromBaseQuantity(item, item.quantity, c.unit)
      const shown =
        Number.isInteger(qty) || Math.abs(qty - Math.round(qty)) < 1e-9
          ? String(Math.round(qty))
          : qty.toFixed(2).replace(/\.?0+$/, "")
      return `≈ ${shown} ${c.unit}`
    })
    .join(" · ")
  return `${base} · ${extras}`
}

/** Normalize any legacy picture shape (`image` / `imageUrl` / `images`) into a clean gallery. */
export function normalizeImages(raw: {
  images?: unknown
  imageUrl?: unknown
  image?: unknown
}): string[] {
  const out: string[] = []
  const push = (value: unknown) => {
    if (typeof value !== "string") return
    const trimmed = value.trim()
    if (trimmed && !out.includes(trimmed)) out.push(trimmed)
  }
  if (Array.isArray(raw.images)) raw.images.forEach(push)
  push(raw.imageUrl)
  push(raw.image)
  return out
}

/** Primary (cover) picture for an item, or `""` when it has none. */
export function primaryImage(
  item: Pick<InventoryItem, "imageUrl" | "images">,
): string {
  return item.imageUrl || item.images?.[0] || ""
}

/** Items opted-in to a future public page (excludes archived). Clean public-ready shape. */
export function getPublicItems(items: InventoryItem[]): InventoryItem[] {
  return items.filter((item) => item.showOnPublic && item.status !== "archived")
}

/** Convenience for a future public / landing page: load + filter in one call. */
export function listPublishedItems(): InventoryItem[] {
  return getPublicItems(loadInventory())
}

export function findInventoryItemBySku(
  items: InventoryItem[],
  sku: string,
): InventoryItem | undefined {
  const needle = sku.trim().toUpperCase()
  if (!needle) return undefined
  return items.find((item) => item.sku.toUpperCase() === needle)
}

function nameTokens(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2)
}

/**
 * Resolve a product picture from Item Masters for an external catalog entry
 * (e.g. POS, whose SKUs / names differ from Item Master SKUs).
 * Match order: exact SKU → exact/contained name → best shared name-token score.
 * Returns `undefined` when no Item Master picture should override the caller's fallback.
 */
export function findItemPicture(
  match: { sku?: string; name?: string },
  items: InventoryItem[],
): string | undefined {
  const withPicture = items
    .map((item) => ({ item, picture: primaryImage(item) }))
    .filter((row) => row.picture)
  if (withPicture.length === 0) return undefined

  if (match.sku) {
    const bySku = withPicture.find(
      (row) => row.item.sku.toUpperCase() === match.sku!.trim().toUpperCase(),
    )
    if (bySku) return bySku.picture
  }

  if (match.name) {
    const needle = match.name.trim().toLowerCase()
    const byName = withPicture.find((row) => {
      const name = row.item.name.toLowerCase()
      return name === needle || name.includes(needle) || needle.includes(name)
    })
    if (byName) return byName.picture

    const needleTokens = new Set(nameTokens(match.name))
    let best: { picture: string; score: number } | undefined
    for (const row of withPicture) {
      const score = nameTokens(row.item.name).filter((token) =>
        needleTokens.has(token),
      ).length
      if (score > 0 && (!best || score > best.score)) {
        best = { picture: row.picture, score }
      }
    }
    return best?.picture
  }
  return undefined
}

/**
 * Read an uploaded picture, downscale it on a canvas (max 800px, JPEG ~0.85)
 * so data URLs do not blow up localStorage, and return the data URL.
 */
export function processImageFile(
  file: File,
  maxSize = 800,
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error("Pilih file gambar."))
      return
    }
    const objectUrl = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      try {
        const scale = Math.min(
          1,
          maxSize / Math.max(image.naturalWidth, image.naturalHeight, 1),
        )
        const width = Math.max(1, Math.round(image.naturalWidth * scale))
        const height = Math.max(1, Math.round(image.naturalHeight * scale))
        const canvas = document.createElement("canvas")
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext("2d")
        if (!ctx) throw new Error("Gagal memproses gambar.")
        ctx.fillStyle = "#ffffff"
        ctx.fillRect(0, 0, width, height)
        ctx.drawImage(image, 0, 0, width, height)
        resolve(canvas.toDataURL("image/jpeg", 0.85))
      } catch (error) {
        reject(error instanceof Error ? error : new Error("Gagal memproses gambar."))
      } finally {
        URL.revokeObjectURL(objectUrl)
      }
    }
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error("Gagal membaca file gambar."))
    }
    image.src = objectUrl
  })
}

function createId(): string {
  return `inv_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function today(): string {
  return businessDate(new Date())
}

export function createSeedInventory(): InventoryItem[]  {
  if (isSeedBlank()) return []
  type Seed = Omit<
    InventoryItem,
    | "status"
    | "imageUrl"
    | "images"
    | "showOnPublic"
    | "conversions"
    | "barcode"
    | "brand"
    | "description"
  > & {
    imageUrl?: string
    images?: string[]
    showOnPublic?: boolean
    conversions?: InventoryUnitConversion[]
    barcode?: string
    brand?: string
    description?: string
  }
  const seeded: Seed[] = [
    {
      id: "inv_bev_espresso",
      name: "Espresso beans (1kg)",
      sku: "BEV-ESP-1KG",
      category: "beverages",
      quantity: 48,
      sellPrice: 18,
      unit: "bag",
      lowStockThreshold: 12,
      updatedAt: "2026-10-18",
      imageUrl:
        "https://images.unsplash.com/photo-1447933601403-0c6688de566e?auto=format&fit=crop&w=800&q=80",
      showOnPublic: true,
    },
    {
      id: "inv_bev_oat",
      name: "Oat milk carton",
      sku: "BEV-OAT-1L",
      category: "beverages",
      quantity: 8,
      sellPrice: 4.5,
      unit: "carton",
      /** 1 dus = 12 karton; harga dus bisa di-override. */
      conversions: [{ unit: "dus", factorToBase: 12, sellPrice: 48 }],
      lowStockThreshold: 10,
      updatedAt: "2026-10-19",
      imageUrl:
        "https://images.unsplash.com/photo-1550583724-b2692b85b150?auto=format&fit=crop&w=800&q=80",
      showOnPublic: true,
    },
    {
      id: "inv_food_croissant",
      name: "Butter croissant",
      sku: "FOOD-CRS-01",
      category: "food",
      quantity: 36,
      sellPrice: 3.5,
      unit: "pcs",
      conversions: [{ unit: "pack", factorToBase: 6, sellPrice: 18 }],
      lowStockThreshold: 20,
      updatedAt: "2026-10-19",
      imageUrl:
        "https://images.unsplash.com/photo-1555507036-ab1f4038808a?auto=format&fit=crop&w=800&q=80",
      showOnPublic: true,
    },
    {
      id: "inv_food_bagel",
      name: "Sesame bagel",
      sku: "FOOD-BGL-01",
      category: "food",
      quantity: 0,
      sellPrice: 3,
      unit: "pcs",
      lowStockThreshold: 15,
      updatedAt: "2026-10-17",
    },
    {
      id: "inv_merch_mug",
      name: "Harbor Cafe mug",
      sku: "MRCH-MUG-01",
      category: "merch",
      quantity: 22,
      sellPrice: 16,
      unit: "pcs",
      lowStockThreshold: 8,
      updatedAt: "2026-10-15",
      imageUrl:
        "https://images.unsplash.com/photo-1509042239860-f550ce710b93?auto=format&fit=crop&w=800&q=80",
      showOnPublic: true,
    },
    {
      id: "inv_merch_tote",
      name: "Canvas tote bag",
      sku: "MRCH-TOTE-01",
      category: "merch",
      quantity: 5,
      sellPrice: 24,
      unit: "pcs",
      lowStockThreshold: 6,
      updatedAt: "2026-10-16",
      imageUrl:
        "https://images.unsplash.com/photo-1544816155-12df9643f363?auto=format&fit=crop&w=800&q=80",
      showOnPublic: true,
    },
    {
      id: "inv_sup_cups",
      name: "12oz paper cups",
      sku: "SUP-CUP-12",
      category: "supplies",
      /** Stok dalam pcs; 1 sleeve = 50 pcs; 1 dus = 20 sleeve = 1000 pcs. */
      quantity: 320,
      sellPrice: 0.12,
      unit: "pcs",
      conversions: [
        { unit: "sleeve", factorToBase: 50, sellPrice: 6 },
        { unit: "dus", factorToBase: 1000, sellPrice: 110 },
      ],
      lowStockThreshold: 40,
      updatedAt: "2026-10-14",
    },
    {
      id: "inv_sup_lids",
      name: "Dome lids",
      sku: "SUP-LID-12",
      category: "supplies",
      quantity: 900,
      sellPrice: 0.08,
      unit: "pcs",
      conversions: [{ unit: "sleeve", factorToBase: 50, sellPrice: 4 }],
      lowStockThreshold: 100,
      updatedAt: "2026-10-18",
    },
    {
      id: "inv_eq_grinder",
      name: "Burr grinder burrs",
      sku: "EQ-GRD-BURR",
      category: "equipment",
      quantity: 2,
      sellPrice: 85,
      unit: "set",
      lowStockThreshold: 1,
      updatedAt: "2026-10-10",
    },
    {
      id: "inv_eq_filter",
      name: "Water filter cartridge",
      sku: "EQ-WTR-FLT",
      category: "equipment",
      quantity: 1,
      sellPrice: 45,
      unit: "pcs",
      lowStockThreshold: 2,
      updatedAt: "2026-10-12",
    },
  ]

  return seeded.map((item) => {
    const images = normalizeImages(item)
    const unit = normalizeUnitLabel(item.unit)
    return {
      ...item,
      unit,
      conversions: normalizeConversions(item.conversions, unit),
      images,
      imageUrl: images[0] ?? "",
      showOnPublic: item.showOnPublic ?? false,
      status: deriveInventoryStatus(item.quantity, item.lowStockThreshold),
      barcode: item.barcode ?? "",
      brand: item.brand ?? "",
      description: item.description ?? "",
    }
  })
}

function normalizeItem(
  raw: Partial<InventoryItem> & { id: string; image?: unknown; isPublished?: unknown },
): InventoryItem | null {
  if (!raw.id || !raw.name || !raw.sku) return null
  const quantity = Number(raw.quantity) || 0
  const lowStockThreshold = Number(raw.lowStockThreshold) || 0
  const status = deriveInventoryStatus(
    quantity,
    lowStockThreshold,
    raw.status as InventoryStatus | undefined,
  )
  // Legacy items stored before pictures existed simply get an empty gallery.
  const images = normalizeImages(raw)
  const unit = normalizeUnitLabel(raw.unit)

  return {
    id: raw.id,
    name: String(raw.name),
    sku: String(raw.sku),
    category: normalizeCategory(raw.category),
    quantity,
    sellPrice: Math.max(0, Number(raw.sellPrice) || 0),
    unit,
    conversions: normalizeConversions(raw.conversions, unit),
    lowStockThreshold,
    status,
    updatedAt: String(raw.updatedAt || today()),
    images,
    imageUrl: images[0] ?? "",
    showOnPublic: Boolean(raw.showOnPublic ?? raw.isPublished ?? false),
    barcode: String(raw.barcode ?? "").trim(),
    ...extraBarcodeFields(raw),
    brand: String(raw.brand ?? "").trim(),
    description: String(raw.description ?? "").trim(),
  }
}

function extraBarcodeFields(raw: { extraBarcodes?: unknown; priceLevels?: unknown }): {
  extraBarcodes?: string[]
  priceLevels?: Record<string, number>
} {
  const extraBarcodes = Array.isArray(raw.extraBarcodes)
    ? raw.extraBarcodes.map((code) => String(code).trim()).filter(Boolean).slice(0, 20)
    : []
  const priceLevels: Record<string, number> = {}
  if (raw.priceLevels && typeof raw.priceLevels === "object") {
    for (const [key, value] of Object.entries(raw.priceLevels as Record<string, unknown>)) {
      const n = Number(value)
      if (key && Number.isFinite(n) && n > 0) priceLevels[key.slice(0, 24)] = n
    }
  }
  return {
    ...(extraBarcodes.length ? { extraBarcodes } : {}),
    ...(Object.keys(priceLevels).length ? { priceLevels } : {}),
  }
}

/**
 * Cache parse terakhir: katalog 20k+ item.
 * Token = sidik jari ids saja (bukan full meta) agar patch `stockStats` tidak
 * memicu re-parse 25k SKU.
 * Jangan mutasi item di tempat.
 */
let parsedCache: { token: string; items: InventoryItem[] } | null = null

function inventoryCacheToken(): string {
  try {
    const raw = localStorage.getItem(INVENTORY_META_KEY)
    if (!raw) return ""
    const parsed = JSON.parse(raw) as { ids?: unknown }
    const ids = parsed?.ids
    if (!Array.isArray(ids)) return raw
    const first = typeof ids[0] === "string" ? ids[0] : ""
    const last = typeof ids[ids.length - 1] === "string" ? ids[ids.length - 1] : ""
    return `${ids.length}:${first}:${last}`
  } catch {
    return ""
  }
}

/** Dipanggil setelah hydrate/tulis row di luar persistInventoryLocal. */
export function invalidateInventoryParsedCache(): void {
  parsedCache = null
}

/** Normalisasi baris mentah dari master tanpa efek samping (tanpa seed/persist) — dipakai pembaca katalog remote. */
export function normalizeInventoryRows(
  rows: Array<Partial<InventoryItem> & { id: string }>,
): InventoryItem[] {
  return rows
    .map((row) => normalizeItem(row))
    .filter((item): item is InventoryItem => Boolean(item))
}

function finalizeLoadedInventory(
  fromRows: Array<Partial<InventoryItem> & { id: string }>,
): InventoryItem[] {
  const items = fromRows
    .map((row) => normalizeItem(row))
    .filter((item): item is InventoryItem => Boolean(item))
  if (items.length === 0) {
    // Server-only: himpunan kerja memang boleh kosong — jangan tanam data contoh.
    if (isSeedBlank() || isBrowserServerOnly()) return []
    const seed = createSeedInventory()
    persistInventory(seed)
    return seed
  }
  const unitCodes = new Set<string>()
  for (const item of items) {
    unitCodes.add(item.unit)
    for (const conversion of item.conversions) unitCodes.add(conversion.unit)
  }
  ensureUnitsExist([...unitCodes])
  parsedCache = { token: inventoryCacheToken(), items }
  return items
}

export function loadInventory(): InventoryItem[] {
  try {
    const token = inventoryCacheToken()
    // Cache hit: kembalikan referensi yang sama (jangan dimutasi di tempat).
    if (parsedCache && parsedCache.token === token && token) return parsedCache.items

    const fromRows = loadInventoryRows<Partial<InventoryItem> & { id: string }>()
    if (fromRows) return finalizeLoadedInventory(fromRows)

    if (isSeedBlank()) return []
    const seed = createSeedInventory()
    persistInventory(seed)
    return seed
  } catch {
    if (isSeedBlank()) return []
    const seed = createSeedInventory()
    persistInventory(seed)
    return seed
  }
}

/**
 * Muat katalog tanpa memblok UI: cache hit sinkron-cepat; cold path berchunk.
 * Dipakai POS / form GR / halaman ops yang sebelumnya freeze di mount.
 */
export async function loadInventoryAsync(yieldEvery = 250): Promise<InventoryItem[]> {
  try {
    const token = inventoryCacheToken()
    if (parsedCache && parsedCache.token === token && token) return parsedCache.items

    const fromRows = await loadInventoryRowsAsync<Partial<InventoryItem> & { id: string }>(
      yieldEvery,
    )
    if (fromRows) {
      const items: InventoryItem[] = []
      for (let i = 0; i < fromRows.length; i += 1) {
        const item = normalizeItem(fromRows[i]!)
        if (item) items.push(item)
        if (yieldEvery > 0 && i > 0 && i % yieldEvery === 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0))
        }
      }
      if (items.length === 0) {
        if (isSeedBlank()) return []
        const seed = createSeedInventory()
        persistInventory(seed)
        return seed
      }
      const unitCodes = new Set<string>()
      for (const item of items) {
        unitCodes.add(item.unit)
        for (const conversion of item.conversions) unitCodes.add(conversion.unit)
      }
      ensureUnitsExist([...unitCodes])
      parsedCache = { token: inventoryCacheToken(), items }
      return items
    }

    if (isSeedBlank()) return []
    const seed = createSeedInventory()
    persistInventory(seed)
    return seed
  } catch {
    if (isSeedBlank()) return []
    const seed = createSeedInventory()
    persistInventory(seed)
    return seed
  }
}

/** Label ringkas untuk id terpilih (tanpa parse seluruh katalog). */
export function loadInventoryLabelsByIds(
  ids: string[],
): Map<string, { id: string; name: string; sku: string }> {
  const map = new Map<string, { id: string; name: string; sku: string }>()
  for (const row of loadInventoryRowsByIds<Partial<InventoryItem> & { id: string }>(ids)) {
    map.set(row.id, {
      id: row.id,
      name: typeof row.name === "string" ? row.name : row.id,
      sku: typeof row.sku === "string" ? row.sku : "",
    })
  }
  return map
}

export type InventoryPersistDirty = RowPersistDirty

/**
 * Persist inventory ke localStorage saja (tanpa push Nest).
 * Dipakai POS sale/void: Nest `submitSale` adalah penulis SoT qty — hindari double-deduct.
 * Fase 2b: tulis per-id (dirty) — bukan rewrite blob 8MB.
 */
export function persistInventoryLocal(
  items: InventoryItem[],
  dirty?: InventoryPersistDirty,
): boolean {
  if (!persistInventoryRows(items, dirty)) return false
  parsedCache = { token: inventoryCacheToken(), items }
  const unitCodes = new Set<string>()
  for (const item of items) {
    unitCodes.add(item.unit)
    for (const conversion of item.conversions) unitCodes.add(conversion.unit)
  }
  ensureUnitsExist([...unitCodes])
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(INVENTORY_UPDATED_EVENT))
  }
  return true
}

/** Persist inventory + sync ke Nest. Returns `false` on quota / storage errors so callers can toast. */
export function persistInventory(
  items: InventoryItem[],
  dirty?: InventoryPersistDirty,
): boolean {
  if (!persistInventoryLocal(items, dirty)) return false
  syncStorageKeyToNest(
    INVENTORY_STORAGE_KEY,
    items,
    dirty
      ? {
          upsertIds: dirty.dirtyIds,
          deletedIds: dirty.deletedIds,
        }
      : undefined,
  )
  return true
}

export function createInventoryItem(input: {
  name: string
  sku: string
  category: InventoryCategory
  quantity: number
  sellPrice?: number
  unit: string
  conversions?: InventoryUnitConversion[]
  lowStockThreshold: number
  status?: InventoryStatus
  imageUrl?: string
  images?: string[]
  showOnPublic?: boolean
  barcode?: string
  brand?: string
  description?: string
}): InventoryItem {
  const quantity = Math.max(0, Number(input.quantity) || 0)
  const lowStockThreshold = Math.max(0, Math.floor(input.lowStockThreshold))
  const images = normalizeImages({
    images: input.images,
    imageUrl: input.imageUrl,
  })
  const unit = normalizeUnitLabel(input.unit)
  return {
    id: createId(),
    name: input.name.trim(),
    sku: input.sku.trim().toUpperCase(),
    category: normalizeCategory(input.category),
    quantity,
    sellPrice: Math.max(0, input.sellPrice ?? 0),
    unit,
    conversions: normalizeConversions(input.conversions, unit),
    lowStockThreshold,
    status: deriveInventoryStatus(
      quantity,
      lowStockThreshold,
      input.status,
    ),
    updatedAt: today(),
    images,
    imageUrl: images[0] ?? "",
    showOnPublic: input.showOnPublic ?? false,
    barcode: String(input.barcode ?? "").trim(),
    brand: String(input.brand ?? "").trim(),
    description: String(input.description ?? "").trim(),
  }
}

/** Cache scan map per referensi array inventori (Wave 1 — O(1) setelah build). */
let scanIndexItems: InventoryItem[] | null = null
let scanIndexMap: Map<string, { item: InventoryItem; unit: string }> | null = null

function ensureInventoryScanIndex(
  items: InventoryItem[],
): Map<string, { item: InventoryItem; unit: string }> {
  if (scanIndexItems === items && scanIndexMap) return scanIndexMap
  // Lazy import dihindari — duplikasi ringan put agar tidak circular.
  const map = new Map<string, { item: InventoryItem; unit: string }>()
  const put = (raw: string | undefined, hit: { item: InventoryItem; unit: string }) => {
    const key = String(raw ?? "").trim().toUpperCase()
    if (!key || map.has(key)) return
    map.set(key, hit)
  }
  for (const item of items) {
    put(item.sku, { item, unit: item.unit })
    put(item.barcode, { item, unit: item.unit })
    for (const code of item.extraBarcodes ?? []) put(code, { item, unit: item.unit })
    for (const conv of item.conversions) {
      put(conv.barcode, { item, unit: conv.unit })
    }
  }
  scanIndexItems = items
  scanIndexMap = map
  return map
}

/** Cari item + satuan jual dari SKU atau barcode (dasar / konversi). */
export function findInventoryByScanCode(
  items: InventoryItem[],
  rawCode: string,
): { item: InventoryItem; unit: string } | null {
  const code = rawCode.trim().toUpperCase()
  if (!code) return null
  return ensureInventoryScanIndex(items).get(code) ?? null
}

export function adjustInventoryQuantity(
  item: InventoryItem,
  delta: number,
): InventoryItem {
  // Izinkan negatif agar jual tetap bisa saat stok 0; GR nanti menambah dari qty aktual.
  const quantity = item.quantity + delta
  return {
    ...item,
    quantity,
    status: deriveInventoryStatus(
      quantity,
      item.lowStockThreshold,
      item.status === "archived" ? "archived" : undefined,
    ),
    updatedAt: today(),
  }
}

/* ── CSV import / export ───────────────────────────────────────────── */

export const INVENTORY_CSV_HEADERS = [
  "sku",
  "name",
  "category",
  "quantity",
  "sell_price",
  "unit",
  "low_stock_threshold",
  "show_on_public",
  "status",
  "barcode",
  "brand",
  "description",
  "hpp",
  "conversion_unit",
  "conversion_factor",
  "conversion_sell_price",
  "conversion_barcode",
] as const

export type InventoryImportMode = "skip" | "update"

export type InventoryImportDraft = {
  sku: string
  name: string
  category: InventoryCategory
  /** null = kolom kosong → buat: 0; update: pertahankan qty lama (jangan timpa 0). */
  quantity: number | null
  /** null = kolom kosong → buat: 0; update: pertahankan harga lama. */
  sellPrice: number | null
  unit: string
  /** null = kolom kosong → buat: 5; update: pertahankan. */
  lowStockThreshold: number | null
  /** null = kolom tidak ada di CSV → update: pertahankan flag lama. */
  showOnPublic: boolean | null
  /** Hanya `archived` yang dipaksa; status stok lain diturunkan dari qty. */
  status?: InventoryStatus
  barcode: string | null
  brand: string | null
  description: string | null
  /** HPP/unit cost → ditulis ke valuation store saat apply (bukan field item). */
  hpp: number | null
  conversions: InventoryUnitConversion[]
  line: number
}

export type InventoryImportParseResult = {
  drafts: InventoryImportDraft[]
  errors: Array<{ line: number; message: string }>
  /** true bila header cocok format export app lama. */
  legacyFormat?: boolean
}

export type InventoryImportApplyResult = {
  items: InventoryItem[]
  created: number
  updated: number
  skipped: number
  errors: Array<{ line: number; message: string }>
  /** itemId → HPP untuk sync valuasi. */
  costsByItemId: Record<string, number>
}

function parseCsvRecords(text: string): string[][] {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n")
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let inQuotes = false
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          cell += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
      continue
    }
    if (ch === ",") {
      row.push(cell.trim())
      cell = ""
      continue
    }
    if (ch === "\n") {
      row.push(cell.trim())
      cell = ""
      if (row.some((c) => c.length > 0)) rows.push(row)
      row = []
      continue
    }
    cell += ch
  }
  row.push(cell.trim())
  if (row.some((c) => c.length > 0)) rows.push(row)
  return rows
}

function headerKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/-/g, "_")
}

function resolveCategory(raw: string): InventoryCategory {
  return normalizeCategory(raw, "supplies")
}

function parseBool(raw: string): boolean {
  const v = raw.trim().toLowerCase()
  return v === "1" || v === "true" || v === "yes" || v === "y" || v === "ya"
}

/**
 * Angka CSV: dukung 5000, 5.000 (ribu ID), 5,000 (ribu US), 12,5 / 12.5 (desimal).
 * String kosong → null (bukan 0) agar update tidak mengosongkan stok/harga.
 */
export function parseInventoryCsvNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null
  let s = raw.trim().replace(/\s/g, "")
  if (!s) return null
  const hasDot = s.includes(".")
  const hasComma = s.includes(",")
  if (hasDot && hasComma) {
    // 1.234,56 (ID/EU) vs 1,234.56 (US) — pemisah desimal = yang terakhir.
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
      s = s.replace(/\./g, "").replace(",", ".")
    } else {
      s = s.replace(/,/g, "")
    }
  } else if (hasComma && !hasDot) {
    // 5,000 (ribu) atau 12,5 (desimal)
    if (/^\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, "")
    else s = s.replace(",", ".")
  } else if (hasDot && !hasComma) {
    // 5.000 (ribu ID) atau 12.5 (desimal)
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "")
  }
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

function parseInventoryStatus(raw: string): InventoryStatus | undefined {
  const s = raw.trim().toLowerCase()
  if (!s) return undefined
  if (s === "archived" || s === "arsip") return "archived"
  if (s === "in_stock" || s === "tersedia" || s === "available") return "in_stock"
  if (s === "low_stock" || s === "menipis" || s === "low") return "low_stock"
  if (
    s === "out_of_stock" ||
    s === "habis" ||
    s === "out" ||
    s === "oos"
  ) {
    return "out_of_stock"
  }
  return undefined
}

function findInventoryHeaderIndex(records: string[][]): number {
  for (let i = 0; i < Math.min(records.length, 40); i++) {
    const keys = records[i]!.map(headerKey)
    const hasSku = keys.some((k) => k === "sku" || k === "kode" || k === "kode_sku")
    const hasName = keys.some(
      (k) =>
        k === "name" ||
        k === "nama" ||
        k === "product" ||
        k === "produk" ||
        k === "product_name",
    )
    if (hasSku && hasName) return i
  }
  return -1
}

function isLegacyErpHeader(keys: string[]): boolean {
  const set = new Set(keys)
  return (
    (set.has("product_name") || set.has("selling_price_(rp)") || set.has("hpp_per_unit_(rp)")) &&
    (set.has("uom_code") || set.has("uom_name"))
  )
}

/** ETL/DB dump from Alfarizqi with average_cost (or native catalog-alfarizqi.csv). */
export function isAlfarizqiCatalogHeader(keys: string[]): boolean {
  const set = new Set(keys.map((k) => headerKey(k)))
  const hasSku = set.has("sku") || set.has("kode") || set.has("kode_sku")
  const hasName =
    set.has("name") ||
    set.has("nama") ||
    set.has("product_name") ||
    set.has("produk")
  const hasHpp =
    set.has("hpp") ||
    set.has("average_cost") ||
    set.has("avg_cost") ||
    set.has("hpp_per_unit") ||
    set.has("hpp_per_unit_(rp)")
  return Boolean(hasSku && hasName && hasHpp)
}

function cellAt(cells: string[], i: number): string {
  return i >= 0 ? (cells[i] ?? "") : ""
}

/** Format export app lama (1 baris = 1 UOM) → draft ter-group per SKU. */
export function parseLegacyErpProductRows(
  records: string[][],
  headerIndex: number,
): InventoryImportParseResult {
  const headerRow = records[headerIndex]!.map(headerKey)
  const idx = (names: string[]) => {
    for (const name of names) {
      const i = headerRow.indexOf(name)
      if (i >= 0) return i
    }
    return -1
  }
  const col = {
    sku: idx(["sku", "kode", "kode_sku"]),
    name: idx(["product_name", "name", "nama", "produk"]),
    brand: idx(["brand", "merek"]),
    category: idx(["category", "kategori"]),
    description: idx(["description", "deskripsi"]),
    uom: idx(["uom_code", "uom", "unit", "satuan"]),
    uomName: idx(["uom_name"]),
    conversion: idx(["conversion_rate", "conversion", "faktor", "factor_to_base"]),
    barcode: idx(["barcode", "ean", "kode_barcode"]),
    hpp: idx([
      "hpp_per_unit_(rp)",
      "hpp_per_unit",
      "hpp",
      "average_cost",
      "avg_cost",
      "cost",
      "unit_cost",
    ]),
    sell: idx([
      "selling_price_(rp)",
      "selling_price",
      "sell_price",
      "harga_jual",
      "price",
    ]),
    stock: idx([
      "stock_(qty_remaining)",
      "base_quantity",
      "quantity",
      "stock",
      "qty",
      "stok",
    ]),
    status: idx(["uom_status", "status"]),
  }
  if (col.sku < 0 || col.name < 0) {
    return {
      drafts: [],
      errors: [{ line: headerIndex + 1, message: "Header legacy wajib: SKU + Product Name." }],
      legacyFormat: true,
    }
  }

  type Acc = {
    draft: InventoryImportDraft
    uomRows: Array<{
      unit: string
      factor: number
      sell: number
      barcode: string
      line: number
    }>
  }
  const bySku = new Map<string, Acc>()
  const errors: Array<{ line: number; message: string }> = []

  for (let r = headerIndex + 1; r < records.length; r++) {
    const line = r + 1
    const cells = records[r]!
    const sku = cellAt(cells, col.sku).trim().toUpperCase()
    const name = cellAt(cells, col.name).trim()
    if (!sku && !name) continue
    if (!sku) {
      errors.push({ line, message: "SKU kosong." })
      continue
    }
    if (!name) {
      errors.push({ line, message: `SKU ${sku}: nama kosong.` })
      continue
    }
    const unit = normalizeUnitLabel(
      cellAt(cells, col.uom) || cellAt(cells, col.uomName) || "pcs",
      "pcs",
    )
    const factorRaw = parseInventoryCsvNumber(cellAt(cells, col.conversion))
    const factor = factorRaw && factorRaw > 0 ? factorRaw : 1
    const sell = Math.max(0, parseInventoryCsvNumber(cellAt(cells, col.sell)) ?? 0)
    const barcode = cellAt(cells, col.barcode).trim()
    const stock = parseInventoryCsvNumber(cellAt(cells, col.stock))
    const hpp = parseInventoryCsvNumber(cellAt(cells, col.hpp))
    const statusRaw = cellAt(cells, col.status).trim().toLowerCase()
    const archived =
      statusRaw === "inactive" ||
      statusRaw === "archived" ||
      statusRaw === "arsip" ||
      statusRaw === "nonaktif"

    let acc = bySku.get(sku)
    if (!acc) {
      acc = {
        draft: {
          sku,
          name,
          category: resolveCategory(cellAt(cells, col.category)),
          quantity: stock,
          sellPrice: null,
          unit: "pcs",
          lowStockThreshold: null,
          showOnPublic: null,
          status: archived ? "archived" : undefined,
          barcode: null,
          brand: cellAt(cells, col.brand).trim() || null,
          description: cellAt(cells, col.description).trim() || null,
          hpp: hpp,
          conversions: [],
          line,
        },
        uomRows: [],
      }
      bySku.set(sku, acc)
    } else {
      if (stock != null && (acc.draft.quantity == null || stock > (acc.draft.quantity ?? 0))) {
        acc.draft.quantity = stock
      }
      if (hpp != null && (acc.draft.hpp == null || hpp > 0)) acc.draft.hpp = hpp
      if (archived) acc.draft.status = "archived"
      if (!acc.draft.brand && cellAt(cells, col.brand).trim()) {
        acc.draft.brand = cellAt(cells, col.brand).trim()
      }
      if (!acc.draft.description && cellAt(cells, col.description).trim()) {
        acc.draft.description = cellAt(cells, col.description).trim()
      }
    }
    acc.uomRows.push({ unit, factor, sell, barcode, line })
  }

  const drafts: InventoryImportDraft[] = []
  for (const acc of bySku.values()) {
    // Pilih satuan dasar: factor === 1 preferensi PCS, else factor terkecil.
    const rows = acc.uomRows
    const baseCandidates = rows.filter((r) => r.factor === 1)
    const base =
      baseCandidates.find((r) => r.unit.toLowerCase() === "pcs") ??
      baseCandidates[0] ??
      [...rows].sort((a, b) => a.factor - b.factor)[0]!
    acc.draft.unit = base.unit
    acc.draft.sellPrice = base.sell > 0 ? base.sell : null
    acc.draft.barcode = base.barcode || null
    const conversions: InventoryUnitConversion[] = []
    const seen = new Set<string>([base.unit.toLowerCase()])
    for (const row of rows) {
      const key = row.unit.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      // Factor relatif ke satuan dasar (export lama: conversion vs PCS).
      const factorToBase =
        base.factor > 0 ? row.factor / base.factor : row.factor
      if (!(factorToBase > 0) || factorToBase === 1) continue
      conversions.push({
        unit: row.unit,
        factorToBase,
        ...(row.sell > 0 ? { sellPrice: row.sell } : {}),
        ...(row.barcode ? { barcode: row.barcode } : {}),
      })
    }
    // Jika dua UOM factor 1 (data kotor): simpan sebagai konversi factor 1 dengan harga beda → factor min 1.0001 skip; merge barcode ke dasar saja.
    for (const row of rows) {
      if (row.unit.toLowerCase() === base.unit.toLowerCase()) continue
      if (row.factor === base.factor && row.sell > 0 && row.sell !== (acc.draft.sellPrice ?? 0)) {
        const key = row.unit.toLowerCase()
        if (!conversions.some((c) => c.unit.toLowerCase() === key)) {
          // Data legacy kadang PACK factor=1 dengan harga beda — perlakukan sebagai pack 1:1 hanya bila nama unit beda; factor tetap 1 ditolak normalizeConversions.
          // Gunakan factor 1 tidak valid — skip; user dapat perbaiki manual.
          errors.push({
            line: row.line,
            message: `SKU ${acc.draft.sku}: UOM ${row.unit} factor sama dengan dasar tetapi harga beda — periksa konversi di Master Item.`,
          })
        }
      }
    }
    acc.draft.conversions = normalizeConversions(conversions, acc.draft.unit)
    drafts.push(acc.draft)
  }

  return { drafts, errors, legacyFormat: true }
}

/** Parse CSV teks → draft baris siap impor (tanpa mutasi store). */
export function parseInventoryCsv(text: string): InventoryImportParseResult {
  const records = parseCsvRecords(text)
  if (records.length === 0) {
    return { drafts: [], errors: [{ line: 0, message: "File CSV kosong." }] }
  }
  const headerIndex = findInventoryHeaderIndex(records)
  if (headerIndex < 0) {
    return {
      drafts: [],
      errors: [
        {
          line: 1,
          message:
            "Header wajib: sku, name (atau nama). Unduh template untuk format yang benar.",
        },
      ],
    }
  }
  const headerRow = records[headerIndex]!.map(headerKey)
  if (isLegacyErpHeader(headerRow)) {
    return parseLegacyErpProductRows(records, headerIndex)
  }

  const idx = (names: string[]) => {
    for (const name of names) {
      const i = headerRow.indexOf(name)
      if (i >= 0) return i
    }
    return -1
  }
  const col = {
    sku: idx(["sku", "kode", "kode_sku"]),
    name: idx(["name", "nama", "product", "produk", "product_name"]),
    category: idx(["category", "kategori"]),
    quantity: idx(["quantity", "qty", "stok", "stock", "base_quantity"]),
    sellPrice: idx([
      "sell_price",
      "sellprice",
      "harga",
      "price",
      "harga_jual",
      "selling_price",
      "selling_price_(rp)",
    ]),
    unit: idx(["unit", "satuan"]),
    low: idx(["low_stock_threshold", "low_stock", "batas_stok", "threshold"]),
    pub: idx(["show_on_public", "public", "publik", "tampil_publik"]),
    status: idx(["status"]),
    barcode: idx(["barcode", "ean", "kode_barcode"]),
    brand: idx(["brand", "merek"]),
    description: idx(["description", "deskripsi"]),
    hpp: idx([
      "hpp",
      "average_cost",
      "avg_cost",
      "cost",
      "unit_cost",
      "hpp_per_unit",
      "hpp_per_unit_(rp)",
    ]),
    convUnit: idx(["conversion_unit", "alt_unit"]),
    convFactor: idx(["conversion_factor", "factor_to_base"]),
    convSell: idx(["conversion_sell_price", "alt_sell_price"]),
    convBarcode: idx(["conversion_barcode", "alt_barcode"]),
  }
  if (col.sku < 0 || col.name < 0) {
    return {
      drafts: [],
      errors: [
        {
          line: headerIndex + 1,
          message:
            "Header wajib: sku, name (atau nama). Unduh template untuk format yang benar.",
        },
      ],
    }
  }

  const drafts: InventoryImportDraft[] = []
  const errors: Array<{ line: number; message: string }> = []
  /** Satu SKU boleh banyak baris (1 konversi/baris, sama seperti ekspor). */
  const draftBySku = new Map<string, InventoryImportDraft>()

  for (let r = headerIndex + 1; r < records.length; r++) {
    const line = r + 1
    const cells = records[r]!
    const sku = (cells[col.sku] ?? "").trim().toUpperCase()
    const name = (cells[col.name] ?? "").trim()
    if (!sku && !name) continue
    if (!sku) {
      errors.push({ line, message: "SKU kosong." })
      continue
    }
    if (!name) {
      errors.push({ line, message: `SKU ${sku}: nama kosong.` })
      continue
    }

    const category = resolveCategory(
      col.category >= 0 ? (cells[col.category] ?? "") : "supplies",
    )

    const qtyRaw = col.quantity >= 0 ? parseInventoryCsvNumber(cells[col.quantity]) : null
    const priceRaw = col.sellPrice >= 0 ? parseInventoryCsvNumber(cells[col.sellPrice]) : null
    const lowRaw = col.low >= 0 ? parseInventoryCsvNumber(cells[col.low]) : null
    const hppRaw = col.hpp >= 0 ? parseInventoryCsvNumber(cells[col.hpp]) : null
    if (col.quantity >= 0 && (cells[col.quantity] ?? "").trim() && qtyRaw === null) {
      errors.push({ line, message: `SKU ${sku}: quantity tidak valid.` })
      continue
    }
    if (col.sellPrice >= 0 && (cells[col.sellPrice] ?? "").trim() && priceRaw === null) {
      errors.push({ line, message: `SKU ${sku}: sell_price tidak valid.` })
      continue
    }
    if (col.low >= 0 && (cells[col.low] ?? "").trim() && lowRaw === null) {
      errors.push({ line, message: `SKU ${sku}: low_stock_threshold tidak valid.` })
      continue
    }
    const quantity = qtyRaw === null ? null : Math.max(0, qtyRaw)
    const sellPrice = priceRaw === null ? null : Math.max(0, priceRaw)
    const unit = normalizeUnitLabel(
      col.unit >= 0 ? cells[col.unit] : "pcs",
      "pcs",
    )
    const lowStockThreshold = lowRaw === null ? null : Math.max(0, Math.floor(lowRaw))
    const showOnPublic = col.pub >= 0 ? parseBool(cells[col.pub] ?? "") : null
    const status =
      col.status >= 0 ? parseInventoryStatus(cells[col.status] ?? "") : undefined
    const barcode = col.barcode >= 0 ? (cells[col.barcode] ?? "").trim() || null : null
    const brand = col.brand >= 0 ? (cells[col.brand] ?? "").trim() || null : null
    const description =
      col.description >= 0 ? (cells[col.description] ?? "").trim() || null : null
    const hpp = hppRaw === null ? null : Math.max(0, hppRaw)

    const rowConversions: InventoryUnitConversion[] = []
    if (col.convUnit >= 0) {
      const cu = normalizeUnitLabel(cells[col.convUnit] ?? "", "")
      const cf = parseInventoryCsvNumber(cells[col.convFactor] ?? "")
      if (cu && cf && cf > 0) {
        const cs = parseInventoryCsvNumber(cells[col.convSell] ?? "")
        const cb = col.convBarcode >= 0 ? (cells[col.convBarcode] ?? "").trim() : ""
        rowConversions.push({
          unit: cu,
          factorToBase: cf,
          ...(cs && cs > 0 ? { sellPrice: cs } : {}),
          ...(cb ? { barcode: cb } : {}),
        })
      }
    }

    const prev = draftBySku.get(sku)
    if (prev) {
      prev.conversions = normalizeConversions(
        [...prev.conversions, ...rowConversions],
        prev.unit,
      )
      if (!prev.barcode && barcode) prev.barcode = barcode
      if (!prev.brand && brand) prev.brand = brand
      if (!prev.description && description) prev.description = description
      if ((prev.hpp == null || prev.hpp <= 0) && hpp != null && hpp > 0) {
        prev.hpp = hpp
      }
      if (prev.quantity == null && quantity != null) prev.quantity = quantity
      if (prev.sellPrice == null && sellPrice != null) prev.sellPrice = sellPrice
      continue
    }

    draftBySku.set(sku, {
      sku,
      name,
      category,
      quantity,
      sellPrice,
      unit,
      lowStockThreshold,
      showOnPublic,
      status,
      barcode,
      brand,
      description,
      hpp,
      conversions: normalizeConversions(rowConversions, unit),
      line,
    })
  }

  drafts.push(...draftBySku.values())
  return { drafts, errors, legacyFormat: false }
}

/**
 * Katalog CSV dari pack LUNAKERAS / ETL (`average_cost` atau `hpp`).
 * HPP masuk ke valuasi lewat applyInventoryImport.
 */
export function parseLegacyCatalogCsv(text: string): InventoryImportParseResult {
  const parsed = parseInventoryCsv(text)
  const records = parseCsvRecords(text)
  const headerIndex = findInventoryHeaderIndex(records)
  if (headerIndex < 0) return parsed
  const keys = records[headerIndex]!.map(headerKey)
  if (isAlfarizqiCatalogHeader(keys)) return parsed
  const hasHppCol = keys.some((k) =>
    [
      "hpp",
      "average_cost",
      "avg_cost",
      "cost",
      "unit_cost",
      "hpp_per_unit",
      "hpp_per_unit_(rp)",
    ].includes(k),
  )
  if (hasHppCol) return parsed
  return {
    ...parsed,
    errors: [
      ...parsed.errors,
      {
        line: headerIndex + 1,
        message:
          "Kolom HPP/average_cost tidak ada — nilai persediaan akan kosong.",
      },
    ],
  }
}

/** @deprecated Alias internal. */
export const parseAlfarizqiCatalogCsv = parseLegacyCatalogCsv

/** Terapkan draft ke daftar persediaan (skip atau update SKU yang sudah ada). */
export function applyInventoryImport(
  existing: InventoryItem[],
  drafts: InventoryImportDraft[],
  mode: InventoryImportMode,
): InventoryImportApplyResult {
  const bySku = new Map(
    existing.map((item) => [item.sku.toUpperCase(), item] as const),
  )
  let created = 0
  let updated = 0
  let skipped = 0
  const errors: Array<{ line: number; message: string }> = []
  const costsByItemId: Record<string, number> = {}

  for (const draft of drafts) {
    const prev = bySku.get(draft.sku)
    if (prev) {
      if (mode === "skip") {
        skipped += 1
        continue
      }
      const quantity = draft.quantity ?? prev.quantity
      const sellPrice = draft.sellPrice ?? prev.sellPrice
      const lowStockThreshold = draft.lowStockThreshold ?? prev.lowStockThreshold
      const unit = draft.unit || prev.unit
      const next: InventoryItem = {
        ...prev,
        name: draft.name,
        category: draft.category,
        quantity,
        sellPrice,
        unit,
        conversions:
          draft.conversions.length > 0
            ? normalizeConversions(
                [...prev.conversions, ...draft.conversions],
                unit,
              )
            : prev.conversions,
        lowStockThreshold,
        showOnPublic: draft.showOnPublic ?? prev.showOnPublic,
        barcode: draft.barcode ?? prev.barcode,
        brand: draft.brand ?? prev.brand,
        description: draft.description ?? prev.description,
        status: deriveInventoryStatus(
          quantity,
          lowStockThreshold,
          draft.status === "archived" ? "archived" : undefined,
        ),
        updatedAt: today(),
      }
      bySku.set(draft.sku, next)
      if (draft.hpp != null && draft.hpp > 0) costsByItemId[next.id] = draft.hpp
      updated += 1
      continue
    }
    const item = createInventoryItem({
      name: draft.name,
      sku: draft.sku,
      category: draft.category,
      quantity: draft.quantity ?? 0,
      sellPrice: draft.sellPrice ?? 0,
      unit: draft.unit,
      conversions: draft.conversions,
      lowStockThreshold: draft.lowStockThreshold ?? 5,
      showOnPublic: draft.showOnPublic ?? false,
      status: draft.status,
      barcode: draft.barcode ?? "",
      brand: draft.brand ?? "",
      description: draft.description ?? "",
    })
    bySku.set(draft.sku, item)
    if (draft.hpp != null && draft.hpp > 0) costsByItemId[item.id] = draft.hpp
    created += 1
  }

  return {
    items: [...bySku.values()].sort((a, b) => a.sku.localeCompare(b.sku)),
    created,
    updated,
    skipped,
    errors,
    costsByItemId,
  }
}

export function inventoryCsvTemplateText(): string {
  const header = INVENTORY_CSV_HEADERS.join(",")
  const sample = [
    "BEV-TEH-350",
    "Teh Botol 350ml",
    "beverages",
    "120",
    "5000",
    "pcs",
    "24",
    "true",
    "in_stock",
    "8991002101234",
    "Teh Botol",
    "Teh manis 350ml",
    "3500",
    "dus",
    "24",
    "110000",
    "8991002109999",
  ].join(",")
  return `${header}\n${sample}\n`
}

export function inventoryToCsvRows(
  items: InventoryItem[],
  costsById?: Record<string, number>,
): Array<Array<string | number>> {
  const rows: Array<Array<string | number>> = []
  for (const item of items) {
    const hpp = costsById?.[item.id] ?? ""
    if (item.conversions.length === 0) {
      rows.push([
        item.sku,
        item.name,
        item.category,
        item.quantity,
        item.sellPrice,
        item.unit,
        item.lowStockThreshold,
        item.showOnPublic ? "true" : "false",
        item.status,
        item.barcode,
        item.brand,
        item.description,
        hpp,
        "",
        "",
        "",
        "",
      ])
      continue
    }
    for (const conv of item.conversions) {
      rows.push([
        item.sku,
        item.name,
        item.category,
        item.quantity,
        item.sellPrice,
        item.unit,
        item.lowStockThreshold,
        item.showOnPublic ? "true" : "false",
        item.status,
        item.barcode,
        item.brand,
        item.description,
        hpp,
        conv.unit,
        conv.factorToBase,
        conv.sellPrice ?? "",
        conv.barcode ?? "",
      ])
    }
  }
  return rows
}

/* ── Laporan Persediaan (harga jual) — terpisah dari CSV impor ───────── */

/** Header manusiawi untuk laporan/cetak (bukan template impor). */
export const PERSEDIAAN_REPORT_HEADERS = [
  "Kode",
  "Nama",
  "Kategori",
  "Stok",
  "Satuan",
  "Harga Jual",
  "Nilai Stok",
  "Status",
] as const

export type PersediaanReportRow = {
  sku: string
  name: string
  category: string
  quantity: number
  unit: string
  sellPrice: number
  stockValue: number
  status: string
}

/** Satu baris per SKU (satuan dasar), nilai stok = qty × harga jual POS. */
export function buildPersediaanReportRows(
  items: InventoryItem[],
  options?: { includeArchived?: boolean },
): PersediaanReportRow[] {
  const includeArchived = options?.includeArchived === true
  return items
    .filter((item) => includeArchived || item.status !== "archived")
    .slice()
    .sort((a, b) => a.sku.localeCompare(b.sku) || a.name.localeCompare(b.name))
    .map((item) => {
      const qty = Number(item.quantity) || 0
      const price = Math.max(0, Number(item.sellPrice) || 0)
      return {
        sku: item.sku,
        name: item.name,
        category: categoryLabel(item.category),
        quantity: qty,
        unit: item.unit,
        sellPrice: price,
        stockValue: qty * price,
        status: statusLabel(item.status),
      }
    })
}

export function summarizePersediaanReport(rows: PersediaanReportRow[]): {
  skuCount: number
  totalUnits: number
  totalSellValue: number
} {
  let totalUnits = 0
  let totalSellValue = 0
  for (const row of rows) {
    totalUnits += row.quantity
    totalSellValue += row.stockValue
  }
  return { skuCount: rows.length, totalUnits, totalSellValue }
}

/** Baris CSV laporan (angka mentah; Excel/LibreOffice format lokal). */
export function persediaanReportToCsvRows(
  rows: PersediaanReportRow[],
): Array<Array<string | number>> {
  return rows.map((r) => [
    r.sku,
    r.name,
    r.category,
    r.quantity,
    r.unit,
    Number(r.sellPrice.toFixed(2)),
    Number(r.stockValue.toFixed(2)),
    r.status,
  ])
}
