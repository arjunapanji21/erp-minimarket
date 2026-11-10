/**
 * Pure quick-add helpers (#65) — no browser storage / path-alias imports (self-check safe).
 */
import type { InventoryItem, InventoryUnitConversion } from "./inventory-store"
import type { PoLine } from "./po-store"

export const INVENTORY_ITEM_MASTER_PERMISSION = "inventory:item-master"

export type InventoryCodeSurface =
  | "sku"
  | "barcode"
  | "extraBarcode"
  | "conversionBarcode"

export type InventoryCodeConflict = {
  code: string
  surface: InventoryCodeSurface
  item: InventoryItem
}

export type InventoryCodeUniquenessInput = {
  sku: string
  barcode?: string
  extraBarcodes?: string[]
  conversions?: Array<{ barcode?: string }>
}

export type QuickAddPrefill = {
  name: string
  sku: string
  barcode: string
}

export type QuickAddFormInput = {
  name: string
  unit: string
  sellPrice: number
  buyPrice: number
  category: string
  sku?: string
  barcode?: string
}

export type QuickAddResult =
  | { ok: true; item: InventoryItem }
  | {
      ok: false
      error: string
      conflict?: InventoryCodeConflict
    }

type CodeCandidate = {
  code: string
  surface: InventoryCodeSurface
}

/** Heuristic: no spaces + barcode-like / SKU-like token → treat as code. */
export function looksLikeProductCode(raw: string): boolean {
  const q = String(raw ?? "").trim()
  if (!q) return false
  if (/\s/.test(q)) return false
  if (/^\d{6,}$/.test(q)) return true
  if (/^[A-Za-z0-9._\-/]+$/.test(q) && q.length >= 2 && q.length <= 48) {
    return true
  }
  return false
}

/** Prefill dialog fields from a failed search / scan. */
export function buildQuickAddPrefill(
  query: string,
  mode: "sku" | "name" | "auto" = "auto",
): QuickAddPrefill {
  const trimmed = String(query ?? "").trim()
  if (!trimmed) return { name: "", sku: "", barcode: "" }
  const asCode =
    mode === "sku" || (mode === "auto" && looksLikeProductCode(trimmed))
  if (asCode) {
    const upper = trimmed.toUpperCase()
    return {
      name: "",
      sku: upper,
      barcode: trimmed,
    }
  }
  return { name: trimmed, sku: "", barcode: "" }
}

function normalizeCode(raw: string | undefined | null): string {
  return String(raw ?? "")
    .trim()
    .toUpperCase()
}

/** Semua permukaan kode yang harus unik antar item. */
export function collectItemCodeCandidates(
  input: InventoryCodeUniquenessInput,
): CodeCandidate[] {
  const out: CodeCandidate[] = []
  const seen = new Set<string>()
  const push = (raw: string | undefined, surface: InventoryCodeSurface) => {
    const code = normalizeCode(raw)
    if (!code || seen.has(code)) return
    seen.add(code)
    out.push({ code, surface })
  }
  push(input.sku, "sku")
  push(input.barcode, "barcode")
  for (const extra of input.extraBarcodes ?? []) {
    push(extra, "extraBarcode")
  }
  for (const conv of input.conversions ?? []) {
    push(conv.barcode, "conversionBarcode")
  }
  return out
}

/** Bangun map kode → item (SKU, barcode dasar, extra, konversi). First-wins. */
export function buildInventoryCodeOwnerMap(
  items: InventoryItem[],
): Map<string, InventoryItem> {
  const map = new Map<string, InventoryItem>()
  for (const item of items) {
    for (const { code } of collectItemCodeCandidates(item)) {
      if (!map.has(code)) map.set(code, item)
    }
  }
  return map
}

export function findInventoryCodeConflict(
  items: InventoryItem[],
  input: InventoryCodeUniquenessInput,
  excludeItemId?: string | null,
): InventoryCodeConflict | null {
  const owners = buildInventoryCodeOwnerMap(items)
  for (const { code, surface } of collectItemCodeCandidates(input)) {
    const owner = owners.get(code)
    if (!owner) continue
    if (excludeItemId && owner.id === excludeItemId) continue
    return { code, surface, item: owner }
  }
  return null
}

export function inventoryCodeConflictMessage(
  conflict: InventoryCodeConflict,
): string {
  const label = `${conflict.item.name} (${conflict.item.sku})`
  if (conflict.surface === "sku") {
    return `SKU “${conflict.code}” sudah dipakai item lain: ${label}. Gunakan item yang sudah ada?`
  }
  return `Barcode “${conflict.code}” sudah dipakai item lain: ${label}. Gunakan item yang sudah ada?`
}

export function validateInventoryCodesUnique(
  items: InventoryItem[],
  input: InventoryCodeUniquenessInput,
  excludeItemId?: string | null,
):
  | { ok: true }
  | { ok: false; conflict?: InventoryCodeConflict; message: string } {
  const sku = normalizeCode(input.sku)
  if (!sku) {
    return { ok: false, message: "SKU wajib diisi" }
  }
  const conflict = findInventoryCodeConflict(
    items,
    { ...input, sku },
    excludeItemId,
  )
  if (!conflict) return { ok: true }
  return {
    ok: false,
    conflict,
    message: inventoryCodeConflictMessage(conflict),
  }
}

function pad4(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(4, "0").slice(-4)
}

function dateStamp(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  return `${y}${m}${d}`
}

/** Client-agnostic SKU: ITM-YYYYMMDD-XXXX (next unused). */
export function generateUniqueSku(
  items: InventoryItem[],
  opts?: { date?: Date; random?: () => number },
): string {
  const date = opts?.date ?? new Date()
  const stamp = dateStamp(date)
  const owners = buildInventoryCodeOwnerMap(items)
  const rand = opts?.random ?? Math.random
  for (let attempt = 0; attempt < 500; attempt++) {
    const suffix =
      attempt < 100
        ? pad4(attempt + 1)
        : pad4(Math.floor(rand() * 10_000))
    const sku = `ITM-${stamp}-${suffix}`
    if (!owners.has(sku)) return sku
  }
  return `ITM-${stamp}-${Date.now().toString(36).toUpperCase().slice(-4)}`
}

/** Jika barcode kosong, default ke SKU (tetap divalidasi unik). */
export function resolveQuickAddCodes(
  items: InventoryItem[],
  input: { sku?: string; barcode?: string },
  opts?: { date?: Date; random?: () => number },
): { sku: string; barcode: string } {
  const skuRaw = normalizeCode(input.sku)
  const sku = skuRaw || generateUniqueSku(items, opts)
  const barcodeRaw = String(input.barcode ?? "").trim()
  const barcode = barcodeRaw || sku
  return { sku, barcode }
}

export function unauthorizedQuickAddMessage(): string {
  return "Anda tidak punya izin membuat Master Item. Minta admin yang berwenang."
}

/** Bangun PoLine terhubung master (itemId + sku wajib). */
export function buildPoLineFromInventoryItem(
  item: InventoryItem,
  overrides?: Partial<
    Pick<PoLine, "id" | "quantity" | "unit" | "unitPrice" | "description">
  >,
): PoLine {
  const quantity = Math.max(0, Number(overrides?.quantity) || 0)
  const unitPrice = Math.max(0, Number(overrides?.unitPrice) || 0)
  return {
    id: overrides?.id || `pol_${Math.random().toString(36).slice(2, 10)}`,
    description: (overrides?.description ?? item.name).trim() || item.name,
    quantity: quantity > 0 ? quantity : 1,
    unit: (overrides?.unit ?? item.unit).trim() || item.unit || "pcs",
    unitPrice,
    itemId: item.id,
    sku: item.sku,
  }
}

export type QuickAddCreateItemInput = {
  name: string
  sku: string
  category: string
  quantity: number
  sellPrice?: number
  unit: string
  conversions?: InventoryUnitConversion[]
  lowStockThreshold: number
  barcode?: string
}

export type QuickAddPersistDeps = {
  loadItems: () => InventoryItem[]
  persistItems: (
    items: InventoryItem[],
    dirty: { dirtyIds: string[] },
  ) => boolean
  persistValuation: (costsByItemId: Record<string, number>) => boolean
  audit: (input: {
    action: "create"
    module: string
    entity: string
    details: string
  }) => void
  ensureCategory: (raw: string) => string
  createItem: (input: QuickAddCreateItemInput) => InventoryItem
  hasCreatePermission: () => boolean
}

/**
 * Simpan item baru ke master SKU (qty 0), set HPP dari harga beli, audit create.
 * Dependensi diinjeksikan agar bisa diuji tanpa browser storage.
 */
export function persistQuickAddInventoryItem(
  input: QuickAddFormInput,
  deps: QuickAddPersistDeps,
): QuickAddResult {
  if (!deps.hasCreatePermission()) {
    return { ok: false, error: unauthorizedQuickAddMessage() }
  }

  const name = String(input.name ?? "").trim()
  const unit = String(input.unit ?? "").trim()
  const categoryRaw = String(input.category ?? "").trim()
  const sellPrice = Math.max(0, Number(input.sellPrice) || 0)
  const buyPrice = Math.max(0, Number(input.buyPrice) || 0)

  if (!name) return { ok: false, error: "Nama barang wajib diisi" }
  if (!unit) return { ok: false, error: "Satuan wajib diisi" }
  if (!categoryRaw) return { ok: false, error: "Kategori wajib diisi" }
  if (!(sellPrice > 0)) return { ok: false, error: "Harga jual wajib diisi" }
  if (!(buyPrice > 0)) return { ok: false, error: "Harga beli wajib diisi" }

  const items = deps.loadItems()
  const { sku, barcode } = resolveQuickAddCodes(items, {
    sku: input.sku,
    barcode: input.barcode,
  })

  const uniqueness = validateInventoryCodesUnique(items, { sku, barcode })
  if (!uniqueness.ok) {
    return {
      ok: false,
      error: uniqueness.message,
      conflict: uniqueness.conflict,
    }
  }

  const category = deps.ensureCategory(categoryRaw)
  const item = deps.createItem({
    name,
    sku,
    category,
    quantity: 0,
    sellPrice,
    unit,
    conversions: [],
    lowStockThreshold: 0,
    barcode,
  })

  if (!deps.persistItems([item, ...items], { dirtyIds: [item.id] })) {
    return {
      ok: false,
      error: "Gagal menyimpan item ke master. Coba lagi.",
    }
  }

  deps.persistValuation({ [item.id]: buyPrice })
  deps.audit({
    action: "create",
    module: "Inventory & Warehouse",
    entity: `Item Master ${item.sku}`,
    details: `Created item “${item.name}”.`,
  })

  return { ok: true, item: { ...item, quantity: 0 } }
}
