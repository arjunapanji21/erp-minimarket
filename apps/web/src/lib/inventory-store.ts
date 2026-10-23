import { ensureUnitsExist, normalizeUnitCode } from "@/lib/unit-master-store"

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
  { label: "Beverages", value: "beverages" },
  { label: "Food", value: "food" },
  { label: "Merch", value: "merch" },
  { label: "Supplies", value: "supplies" },
  { label: "Equipment", value: "equipment" },
]

export const INVENTORY_STATUSES: {
  label: string
  value: InventoryStatus
}[] = [
  { label: "In stock", value: "in_stock" },
  { label: "Low stock", value: "low_stock" },
  { label: "Out of stock", value: "out_of_stock" },
  { label: "Archived", value: "archived" },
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

/** Harga jual per 1 satuan yang dipilih. */
export function priceForUnit(
  item: Pick<InventoryItem, "unit" | "sellPrice" | "conversions">,
  unit: string,
): number {
  const needle = unit.trim().toLowerCase()
  if (!needle || needle === item.unit.trim().toLowerCase()) {
    return Math.max(0, item.sellPrice)
  }
  const found = item.conversions.find((c) => c.unit.trim().toLowerCase() === needle)
  if (!found) return Math.max(0, item.sellPrice)
  if (found.sellPrice != null && found.sellPrice > 0) return found.sellPrice
  return Math.max(0, item.sellPrice) * found.factorToBase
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
      reject(new Error("Please choose an image file."))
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
        if (!ctx) throw new Error("Could not process image.")
        ctx.fillStyle = "#ffffff"
        ctx.fillRect(0, 0, width, height)
        ctx.drawImage(image, 0, 0, width, height)
        resolve(canvas.toDataURL("image/jpeg", 0.85))
      } catch (error) {
        reject(error instanceof Error ? error : new Error("Could not process image."))
      } finally {
        URL.revokeObjectURL(objectUrl)
      }
    }
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error("Could not read image file."))
    }
    image.src = objectUrl
  })
}

function createId(): string {
  return `inv_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

export function createSeedInventory(): InventoryItem[] {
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

export function loadInventory(): InventoryItem[] {
  try {
    const raw = localStorage.getItem(INVENTORY_STORAGE_KEY)
    if (!raw) {
      const seed = createSeedInventory()
      persistInventory(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) {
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
    return items
  } catch {
    const seed = createSeedInventory()
    persistInventory(seed)
    return seed
  }
}

/** Persist inventory. Returns `false` on quota / storage errors so callers can toast. */
export function persistInventory(items: InventoryItem[]): boolean {
  try {
    localStorage.setItem(INVENTORY_STORAGE_KEY, JSON.stringify(items))
  } catch {
    return false
  }
  // Sinkronkan satuan item ke master agar combobox & laporan konsisten.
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
  const quantity = Math.max(0, item.quantity + delta)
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
