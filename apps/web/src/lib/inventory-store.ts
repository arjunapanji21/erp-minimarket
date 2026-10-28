import { ensureUnitsExist, normalizeUnitCode } from "@/lib/unit-master-store"
import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { businessDate } from "@/lib/business-day"


export const INVENTORY_STORAGE_KEY = "starter.inventory"
/** Dispatched (same-tab) whenever inventory is persisted, so POS / public views can refresh. */
export const INVENTORY_UPDATED_EVENT = "starter:inventory-updated"

export type InventoryCategory =
  | "beverages"
  | "food"
  | "merch"
  | "supplies"
  | "equipment"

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
}

export const INVENTORY_CATEGORIES: {
  label: string
  value: InventoryCategory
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

export function categoryLabel(category: InventoryCategory): string {
  return (
    INVENTORY_CATEGORIES.find((item) => item.value === category)?.label ??
    category
  )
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
    seen.add(key)
    out.push({
      unit,
      factorToBase,
      ...(sellPrice !== undefined ? { sellPrice } : {}),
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
    "status" | "imageUrl" | "images" | "showOnPublic" | "conversions"
  > & {
    imageUrl?: string
    images?: string[]
    showOnPublic?: boolean
    conversions?: InventoryUnitConversion[]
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
    }
  })
}

function normalizeItem(
  raw: Partial<InventoryItem> & { id: string; image?: unknown; isPublished?: unknown },
): InventoryItem | null {
  if (!raw.id || !raw.name || !raw.sku) return null
  const quantity = Number(raw.quantity) || 0
  const lowStockThreshold = Number(raw.lowStockThreshold) || 0
  const category = (raw.category ?? "supplies") as InventoryCategory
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
    category: INVENTORY_CATEGORIES.some((c) => c.value === category)
      ? category
      : "supplies",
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
  }
}

/**
 * Cache parse terakhir: katalog 20k item ≈ 8 MB JSON; dashboard/POS memanggil
 * loadInventory berkali-kali per render. Selama string tersimpan sama, pakai
 * hasil normalisasi yang sama (array baru, objek item tidak boleh dimutasi).
 */
let parsedCache: { raw: string; items: InventoryItem[] } | null = null

export function loadInventory(): InventoryItem[] {
  try {
    const raw = localStorage.getItem(INVENTORY_STORAGE_KEY)
    if (raw && parsedCache && parsedCache.raw === raw) return [...parsedCache.items]
    if (!raw) {
      if (isSeedBlank()) return []
      const seed = createSeedInventory()
      persistInventory(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) {
      if (isSeedBlank()) return []
      const seed = createSeedInventory()
      persistInventory(seed)
      return seed
    }
    const items = parsed
      .map((row) =>
        normalizeItem(row as Partial<InventoryItem> & { id: string }),
      )
      .filter((item): item is InventoryItem => Boolean(item))
    if (items.length === 0) {
      if (isSeedBlank()) return []
      const seed = createSeedInventory()
      persistInventory(seed)
      return seed
    }
    // Daftarkan satuan legacy ke master tanpa menimpa label yang sudah disetel.
    const unitCodes = new Set<string>()
    for (const item of items) {
      unitCodes.add(item.unit)
      for (const conversion of item.conversions) unitCodes.add(conversion.unit)
    }
    ensureUnitsExist([...unitCodes])
    parsedCache = { raw, items }
    return [...items]
  } catch {
    if (isSeedBlank()) return []
    const seed = createSeedInventory()
    persistInventory(seed)
    return seed
  }
}

/**
 * Persist inventory ke localStorage saja (tanpa push Nest).
 * Dipakai POS sale/void: Nest `submitSale` adalah penulis SoT qty — hindari double-deduct.
 */
export function persistInventoryLocal(items: InventoryItem[]): boolean {
  try {
    localStorage.setItem(INVENTORY_STORAGE_KEY, JSON.stringify(items))
  } catch {
    return false
  }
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
export function persistInventory(items: InventoryItem[]): boolean {
  if (!persistInventoryLocal(items)) return false
  syncStorageKeyToNest(INVENTORY_STORAGE_KEY, items)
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
}): InventoryItem {
  const quantity = Math.max(0, Math.floor(input.quantity))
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
    category: input.category,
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
  }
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
] as const

export type InventoryImportMode = "skip" | "update"

export type InventoryImportDraft = {
  sku: string
  name: string
  category: InventoryCategory
  quantity: number
  sellPrice: number
  unit: string
  lowStockThreshold: number
  showOnPublic: boolean
  status?: InventoryStatus
  line: number
}

export type InventoryImportParseResult = {
  drafts: InventoryImportDraft[]
  errors: Array<{ line: number; message: string }>
}

export type InventoryImportApplyResult = {
  items: InventoryItem[]
  created: number
  updated: number
  skipped: number
  errors: Array<{ line: number; message: string }>
}

const CATEGORY_ALIASES: Record<string, InventoryCategory> = {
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

function resolveCategory(raw: string): InventoryCategory | null {
  const key = raw.trim().toLowerCase()
  if (!key) return "supplies"
  if (CATEGORY_ALIASES[key]) return CATEGORY_ALIASES[key]!
  const byLabel = INVENTORY_CATEGORIES.find(
    (c) => c.label.toLowerCase() === key || c.value === key,
  )
  return byLabel?.value ?? null
}

function parseBool(raw: string): boolean {
  const v = raw.trim().toLowerCase()
  return v === "1" || v === "true" || v === "yes" || v === "y" || v === "ya"
}

function findInventoryHeaderIndex(records: string[][]): number {
  for (let i = 0; i < Math.min(records.length, 40); i++) {
    const keys = records[i]!.map(headerKey)
    const hasSku = keys.some((k) => k === "sku" || k === "kode" || k === "kode_sku")
    const hasName = keys.some(
      (k) => k === "name" || k === "nama" || k === "product" || k === "produk",
    )
    if (hasSku && hasName) return i
  }
  return -1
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
  const idx = (names: string[]) => {
    for (const name of names) {
      const i = headerRow.indexOf(name)
      if (i >= 0) return i
    }
    return -1
  }
  const col = {
    sku: idx(["sku", "kode", "kode_sku"]),
    name: idx(["name", "nama", "product", "produk"]),
    category: idx(["category", "kategori"]),
    quantity: idx(["quantity", "qty", "stok", "stock"]),
    sellPrice: idx(["sell_price", "sellprice", "harga", "price", "harga_jual"]),
    unit: idx(["unit", "satuan"]),
    low: idx(["low_stock_threshold", "low_stock", "batas_stok", "threshold"]),
    pub: idx(["show_on_public", "public", "publik", "tampil_publik"]),
    status: idx(["status"]),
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
  const seenSku = new Set<string>()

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
    if (seenSku.has(sku)) {
      errors.push({ line, message: `SKU ${sku} duplikat di file.` })
      continue
    }
    seenSku.add(sku)

    const categoryRaw = col.category >= 0 ? (cells[col.category] ?? "") : "supplies"
    const category = resolveCategory(categoryRaw)
    if (!category) {
      errors.push({
        line,
        message: `SKU ${sku}: kategori tidak dikenal “${categoryRaw}”.`,
      })
      continue
    }

    const quantity = Math.max(
      0,
      Math.floor(Number(col.quantity >= 0 ? cells[col.quantity] : 0) || 0),
    )
    const sellPrice = Math.max(
      0,
      Number(col.sellPrice >= 0 ? cells[col.sellPrice] : 0) || 0,
    )
    const unit = normalizeUnitLabel(
      col.unit >= 0 ? cells[col.unit] : "pcs",
      "pcs",
    )
    const lowStockThreshold = Math.max(
      0,
      Math.floor(Number(col.low >= 0 ? cells[col.low] : 5) || 0),
    )
    const showOnPublic = col.pub >= 0 ? parseBool(cells[col.pub] ?? "") : false
    let status: InventoryStatus | undefined
    if (col.status >= 0) {
      const s = (cells[col.status] ?? "").trim().toLowerCase()
      if (s === "archived" || s === "arsip") status = "archived"
    }

    drafts.push({
      sku,
      name,
      category,
      quantity,
      sellPrice,
      unit,
      lowStockThreshold,
      showOnPublic,
      status,
      line,
    })
  }

  return { drafts, errors }
}

/** Terapkan draft ke daftar inventaris (skip atau update SKU yang sudah ada). */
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

  for (const draft of drafts) {
    const prev = bySku.get(draft.sku)
    if (prev) {
      if (mode === "skip") {
        skipped += 1
        continue
      }
      const next: InventoryItem = {
        ...prev,
        name: draft.name,
        category: draft.category,
        quantity: draft.quantity,
        sellPrice: draft.sellPrice,
        unit: draft.unit,
        lowStockThreshold: draft.lowStockThreshold,
        showOnPublic: draft.showOnPublic,
        status: deriveInventoryStatus(
          draft.quantity,
          draft.lowStockThreshold,
          draft.status === "archived" ? "archived" : undefined,
        ),
        updatedAt: today(),
      }
      bySku.set(draft.sku, next)
      updated += 1
      continue
    }
    const item = createInventoryItem({
      name: draft.name,
      sku: draft.sku,
      category: draft.category,
      quantity: draft.quantity,
      sellPrice: draft.sellPrice,
      unit: draft.unit,
      lowStockThreshold: draft.lowStockThreshold,
      showOnPublic: draft.showOnPublic,
      status: draft.status,
    })
    bySku.set(draft.sku, item)
    created += 1
  }

  return {
    items: [...bySku.values()].sort((a, b) => a.sku.localeCompare(b.sku)),
    created,
    updated,
    skipped,
    errors,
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
  ].join(",")
  return `${header}\n${sample}\n`
}

export function inventoryToCsvRows(
  items: InventoryItem[],
): Array<Array<string | number>> {
  return items.map((item) => [
    item.sku,
    item.name,
    item.category,
    item.quantity,
    item.sellPrice,
    item.unit,
    item.lowStockThreshold,
    item.showOnPublic ? "true" : "false",
    item.status,
  ])
}
