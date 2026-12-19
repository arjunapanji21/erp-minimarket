/**
 * Master grup & kategori barang — satu tingkat di atas kategori SKU.
 * Hierarki: Grup 1→N Kategori 1→N SKU (`inventory.category` = kode kategori).
 *
 * Aturan:
 * - `load*` hanya membaca: baris default (grup Umum, preset kategori, contoh toko non-blank) digabung
 *   di memori dan TIDAK PERNAH disimpan atau didorong ke server dari jalur baca. Dulu cache kosong
 *   saat boot (sebelum hidrasi, impor, epoch) menyimpan default lalu mendorongnya, sehingga grup
 *   buatan pengguna dihapus di server atau nama grup sistem tertimpa default.
 * - Ubah/nonaktifkan/hapus (`upsert*`, `set*Active`, `remove*`) async: commit ke server lebih dulu
 *   (collection-direct.ts), baru cache lokal. Server menolak/tidak terjangkau → error dengan pesan
 *   jelas dan tidak ada yang tersimpan diam-diam di lokal.
 * - `ensureCategoryExists` tetap sinkron (dipanggil dari alur impor/form): lokal + antrean kirim.
 */

import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { commitCollectionRows } from "@/lib/collection-direct"

export const PRODUCT_GROUPS_KEY = "starter.product-groups"
export const PRODUCT_CATEGORIES_KEY = "starter.product-categories"
export const CATEGORY_MASTER_EVENT = "starter:category-master-updated"

export type MasterProductGroup = {
  id: string
  code: string
  name: string
  active: boolean
  system?: boolean
}

export type MasterProductCategory = {
  id: string
  code: string
  name: string
  groupId: string
  active: boolean
  system?: boolean
}

/** Preset kategori lama (string di inventory) — di-seed di bawah grup Umum. */
export const LEGACY_CATEGORY_PRESETS: { code: string; name: string }[] = [
  { code: "beverages", name: "Minuman" },
  { code: "food", name: "Makanan" },
  { code: "merch", name: "Merchandise" },
  { code: "supplies", name: "Perlengkapan" },
  { code: "equipment", name: "Peralatan" },
]

const DEFAULT_GROUP_ID = "grp-umum"
const DEFAULT_GROUP: MasterProductGroup = {
  id: DEFAULT_GROUP_ID,
  code: "umum",
  name: "Umum",
  active: true,
  system: true,
}

/** Contoh grup untuk toko non-blank (boleh dinonaktifkan/dihapus jika custom). */
const EXAMPLE_GROUPS: MasterProductGroup[] = [
  { id: "grp-pakaian", code: "pakaian", name: "Pakaian", active: true },
  { id: "grp-aksesoris", code: "aksesoris", name: "Aksesoris", active: true },
  { id: "grp-perabotan", code: "perabotan", name: "Perabotan", active: true },
]

function slugCode(raw: unknown, fallback = ""): string {
  const value = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
  return value || fallback
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

function sortGroups(rows: MasterProductGroup[]): MasterProductGroup[] {
  return [...rows].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1
    if (Boolean(a.system) !== Boolean(b.system)) return a.system ? -1 : 1
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
  })
}

function sortCategories(rows: MasterProductCategory[]): MasterProductCategory[] {
  return [...rows].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
  })
}

function normalizeGroup(raw: Partial<MasterProductGroup>): MasterProductGroup | null {
  const code = slugCode(raw.code ?? raw.name, "")
  if (!code) return null
  const id = String(raw.id ?? "").trim() || `grp-${code}`
  return {
    id,
    code,
    name: String(raw.name ?? code).trim() || code,
    active: raw.active !== false,
    ...(raw.system ? { system: true } : {}),
  }
}

function normalizeCategory(raw: Partial<MasterProductCategory>): MasterProductCategory | null {
  const code = slugCode(raw.code ?? raw.name, "")
  if (!code) return null
  const groupId = String(raw.groupId ?? "").trim()
  if (!groupId) return null
  const id = String(raw.id ?? "").trim() || `cat-${code}`
  return {
    id,
    code,
    name: String(raw.name ?? code).trim() || code,
    groupId,
    active: raw.active !== false,
    ...(raw.system ? { system: true } : {}),
  }
}

function defaultGroups(): MasterProductGroup[] {
  if (isSeedBlank()) return [{ ...DEFAULT_GROUP }]
  return [{ ...DEFAULT_GROUP }, ...EXAMPLE_GROUPS.map((g) => ({ ...g }))]
}

function defaultCategories(groups: MasterProductGroup[]): MasterProductCategory[] {
  const umum = groups.find((g) => g.id === DEFAULT_GROUP_ID) ?? groups[0]
  if (!umum) return []
  return LEGACY_CATEGORY_PRESETS.map((preset) => ({
    id: `cat-${preset.code}`,
    code: preset.code,
    name: preset.name,
    groupId: umum.id,
    active: true,
    system: true,
  }))
}

function readArray(key: string): unknown[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function mergeGroups(stored: MasterProductGroup[]): MasterProductGroup[] {
  const byId = new Map<string, MasterProductGroup>()
  for (const group of defaultGroups()) byId.set(group.id, { ...group })
  for (const group of stored) {
    const existing = byId.get(group.id)
    if (existing?.system) {
      byId.set(group.id, {
        ...existing,
        name: group.name || existing.name,
        code: group.code || existing.code,
        active: group.active,
        system: true,
      })
    } else {
      byId.set(group.id, group)
    }
  }
  // Pastikan grup sistem Umum selalu ada.
  if (![...byId.values()].some((g) => g.id === DEFAULT_GROUP_ID || g.code === "umum")) {
    byId.set(DEFAULT_GROUP_ID, { ...DEFAULT_GROUP })
  }
  return sortGroups([...byId.values()])
}

function mergeCategories(
  stored: MasterProductCategory[],
  groups: MasterProductGroup[],
): MasterProductCategory[] {
  const groupIds = new Set(groups.map((g) => g.id))
  const byCode = new Map<string, MasterProductCategory>()
  for (const cat of defaultCategories(groups)) byCode.set(cat.code, { ...cat })
  for (const cat of stored) {
    if (!groupIds.has(cat.groupId)) {
      const fallback = groups.find((g) => g.id === DEFAULT_GROUP_ID) ?? groups[0]
      if (!fallback) continue
      cat.groupId = fallback.id
    }
    const existing = byCode.get(cat.code)
    if (existing?.system) {
      byCode.set(cat.code, {
        ...existing,
        name: cat.name || existing.name,
        groupId: cat.groupId || existing.groupId,
        active: cat.active,
        system: true,
      })
    } else {
      byCode.set(cat.code, cat)
    }
  }
  return sortCategories([...byCode.values()])
}

function rawOf(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/**
 * Hasil parse di-cache per isi mentah localStorage. Fungsi ini dipanggil per item (label
 * kategori, normalisasi, indeks pencarian): tanpa cache, katalog 25k SKU memicu puluhan
 * ribu parse JSON + merge (±3 dtk di thread utama). Cache otomatis tidak berlaku bila
 * isi berubah (commit/hidrasi menulis localStorage), jadi tidak perlu invalidasi manual.
 */
let groupsCache: { raw: string | null; value: MasterProductGroup[] } | null = null
let categoriesCache: {
  raw: string | null
  groupsRaw: string | null
  value: MasterProductCategory[]
} | null = null

export function loadProductGroups(): MasterProductGroup[] {
  const raw = rawOf(PRODUCT_GROUPS_KEY)
  if (groupsCache && groupsCache.raw === raw) return groupsCache.value
  const stored = readArray(PRODUCT_GROUPS_KEY)
    .map((row) => normalizeGroup(row as Partial<MasterProductGroup>))
    .filter((row): row is MasterProductGroup => Boolean(row))
  const merged = mergeGroups(stored)
  groupsCache = { raw, value: merged }
  return merged
}

export function loadProductCategories(): MasterProductCategory[] {
  const raw = rawOf(PRODUCT_CATEGORIES_KEY)
  const groupsRaw = rawOf(PRODUCT_GROUPS_KEY)
  if (categoriesCache && categoriesCache.raw === raw && categoriesCache.groupsRaw === groupsRaw) {
    return categoriesCache.value
  }
  const groups = loadProductGroups()
  const stored = readArray(PRODUCT_CATEGORIES_KEY)
    .map((row) => normalizeCategory(row as Partial<MasterProductCategory>))
    .filter((row): row is MasterProductCategory => Boolean(row))
  const merged = mergeCategories(stored, groups)
  categoriesCache = { raw, groupsRaw, value: merged }
  return merged
}

function notifyCategoryMaster() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(CATEGORY_MASTER_EVENT))
  }
}

export function listActiveGroups(
  groups: MasterProductGroup[] = loadProductGroups(),
): MasterProductGroup[] {
  return groups.filter((g) => g.active)
}

export function listActiveCategories(
  categories: MasterProductCategory[] = loadProductCategories(),
  groupId?: string,
): MasterProductCategory[] {
  return categories.filter((c) => c.active && (!groupId || c.groupId === groupId))
}

export function findProductGroup(
  idOrCode: string,
  groups: MasterProductGroup[] = loadProductGroups(),
): MasterProductGroup | undefined {
  const needle = String(idOrCode ?? "").trim()
  if (!needle) return undefined
  return groups.find((g) => g.id === needle || g.code === slugCode(needle))
}

export function findProductCategory(
  idOrCode: string,
  categories: MasterProductCategory[] = loadProductCategories(),
): MasterProductCategory | undefined {
  const needle = String(idOrCode ?? "").trim()
  if (!needle) return undefined
  const slug = slugCode(needle)
  return categories.find((c) => c.id === needle || c.code === needle || c.code === slug)
}

export function groupLabel(
  idOrCode: string,
  groups: MasterProductGroup[] = loadProductGroups(),
): string {
  return findProductGroup(idOrCode, groups)?.name ?? (String(idOrCode).trim() || "—")
}

export function masterCategoryLabel(
  idOrCode: string,
  categories: MasterProductCategory[] = loadProductCategories(),
): string {
  const found = findProductCategory(idOrCode, categories)
  if (found) return found.name
  const legacy = LEGACY_CATEGORY_PRESETS.find((c) => c.code === idOrCode)
  return legacy?.name ?? (String(idOrCode).trim() || "—")
}

export function groupForCategory(
  categoryCode: string,
  categories: MasterProductCategory[] = loadProductCategories(),
  groups: MasterProductGroup[] = loadProductGroups(),
): MasterProductGroup | undefined {
  const cat = findProductCategory(categoryCode, categories)
  if (!cat) return undefined
  return findProductGroup(cat.groupId, groups)
}

/** Hasil commit ke server → beritahu UI (juga bila sebagian baris sudah masuk). */
async function commitAndNotify(
  collection: "product_groups" | "product_categories",
  change: { upserts?: Array<MasterProductGroup | MasterProductCategory>; deletes?: string[] },
): Promise<void> {
  try {
    await commitCollectionRows(collection, change)
  } finally {
    notifyCategoryMaster()
  }
}

function buildGroupRow(
  input: Partial<MasterProductGroup> & { name: string },
  groups: MasterProductGroup[],
): MasterProductGroup | null {
  const code = slugCode(input.code ?? input.name, "")
  if (!code) return null
  const existing =
    (input.id ? groups.find((g) => g.id === input.id) : undefined) ??
    groups.find((g) => g.code === code)
  return {
    id: existing?.id ?? input.id ?? newId("grp"),
    code: existing?.system ? existing.code : code,
    name: String(input.name).trim() || code,
    active: input.active !== false,
    ...(existing?.system || input.system ? { system: true } : {}),
  }
}

/** Tambah/ubah grup. `null` = input tidak valid; error server dilempar (tidak ada yang tersimpan). */
export async function upsertProductGroup(
  input: Partial<MasterProductGroup> & { name: string },
): Promise<MasterProductGroup | null> {
  const row = buildGroupRow(input, loadProductGroups())
  if (!row) return null
  await commitAndNotify("product_groups", { upserts: [row] })
  return row
}

export async function setProductGroupActive(id: string, active: boolean): Promise<boolean> {
  const target = loadProductGroups().find((g) => g.id === id)
  if (!target) return false
  await commitAndNotify("product_groups", { upserts: [{ ...target, active }] })
  return true
}

export async function removeProductGroup(id: string): Promise<boolean> {
  const groups = loadProductGroups()
  const target = groups.find((g) => g.id === id)
  if (!target || target.system) return false
  const categories = loadProductCategories()
  if (categories.some((c) => c.groupId === id)) return false
  await commitAndNotify("product_groups", { deletes: [id] })
  return true
}

function buildCategoryRow(
  input: Partial<MasterProductCategory> & { name: string; groupId: string },
  categories: MasterProductCategory[],
): MasterProductCategory | null {
  const code = slugCode(input.code ?? input.name, "")
  if (!code) return null
  const existing =
    (input.id ? categories.find((c) => c.id === input.id) : undefined) ??
    categories.find((c) => c.code === code)
  return {
    id: existing?.id ?? input.id ?? newId("cat"),
    code: existing?.system ? existing.code : code,
    name: String(input.name).trim() || code,
    groupId: input.groupId,
    active: input.active !== false,
    ...(existing?.system || input.system ? { system: true } : {}),
  }
}

/**
 * Tambah/ubah kategori. Kategori lain berkode sama (kode harus unik) dikirim sebagai remove
 * eksplisit agar server dan lokal tetap sama. `null` = input tidak valid.
 */
export async function upsertProductCategory(
  input: Partial<MasterProductCategory> & { name: string; groupId: string },
): Promise<MasterProductCategory | null> {
  const groups = loadProductGroups()
  if (!groups.some((g) => g.id === input.groupId)) return null
  const categories = loadProductCategories()
  const row = buildCategoryRow(input, categories)
  if (!row) return null
  const duplicates = categories.filter((c) => c.id !== row.id && c.code === row.code).map((c) => c.id)
  await commitAndNotify("product_categories", { upserts: [row], deletes: duplicates })
  return row
}

export async function setProductCategoryActive(id: string, active: boolean): Promise<boolean> {
  const target = loadProductCategories().find((c) => c.id === id)
  if (!target) return false
  await commitAndNotify("product_categories", { upserts: [{ ...target, active }] })
  return true
}

export async function removeProductCategory(id: string): Promise<boolean> {
  const target = loadProductCategories().find((c) => c.id === id)
  if (!target || target.system) return false
  await commitAndNotify("product_categories", { deletes: [id] })
  return true
}

/**
 * Pastikan teks kategori (impor / kustom) ada di master.
 * Mengembalikan kode kategori yang dipakai di inventory.category.
 *
 * Sinkron karena dipanggil dari alur impor dan form barang: simpan lokal lalu antre kirim hanya
 * untuk baris baru. Hanya baris yang benar-benar tersimpan yang ditulis (default tidak ikut).
 */
export function ensureCategoryExists(
  rawNameOrCode: string,
  groupId?: string,
): string {
  const code = slugCode(rawNameOrCode, "")
  if (!code) return "supplies"
  const existing = findProductCategory(code) ?? findProductCategory(rawNameOrCode)
  if (existing) return existing.code
  const groups = loadProductGroups()
  const gid =
    (groupId && groups.some((g) => g.id === groupId) ? groupId : null) ??
    groups.find((g) => g.id === DEFAULT_GROUP_ID)?.id ??
    groups[0]?.id
  if (!gid) return code
  const name = String(rawNameOrCode).trim() || code
  const row = buildCategoryRow({ code, name, groupId: gid, active: true }, loadProductCategories())
  if (!row) return code
  const stored = readArray(PRODUCT_CATEGORIES_KEY)
    .map((entry) => normalizeCategory(entry as Partial<MasterProductCategory>))
    .filter((entry): entry is MasterProductCategory => Boolean(entry))
  const next = sortCategories([...stored.filter((c) => c.id !== row.id && c.code !== row.code), row])
  try {
    localStorage.setItem(PRODUCT_CATEGORIES_KEY, JSON.stringify(next))
    syncStorageKeyToNest(PRODUCT_CATEGORIES_KEY, next, { upsertIds: [row.id] })
  } catch {
    return code
  }
  notifyCategoryMaster()
  return row.code
}

export function defaultGroupId(): string {
  return loadProductGroups().find((g) => g.id === DEFAULT_GROUP_ID)?.id ?? DEFAULT_GROUP_ID
}

/** Opsi select kategori, dikelompokkan per grup aktif. */
export function categorySelectOptions(): {
  groupId: string
  groupName: string
  categories: { value: string; label: string }[]
}[] {
  const groups = listActiveGroups()
  const categories = listActiveCategories()
  return groups
    .map((group) => ({
      groupId: group.id,
      groupName: group.name,
      categories: categories
        .filter((c) => c.groupId === group.id)
        .map((c) => ({ value: c.code, label: c.name })),
    }))
    .filter((g) => g.categories.length > 0)
}
