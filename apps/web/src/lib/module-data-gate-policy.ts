/**
 * Kebijakan murni untuk `ModuleDataGate`: batas waktu, kunci halaman, dan teks keterangan.
 * Dipisah dari komponen agar bisa diuji tanpa React/DOM.
 */

/** Klien desktop/slave punya cache lokal: gagal cepat, pengguna boleh lanjut dengan cache. */
export const GATE_TIMEOUT_MS = 5000
/** Klien browser tidak punya cache bisnis (via tunnel upload toko bisa lambat): beri waktu 60 dtk. */
export const BROWSER_GATE_TIMEOUT_MS = 60_000
/** Unduhan katalog penuh (puluhan ribu SKU, server-only) butuh waktu lebih lama dari modul biasa. */
export const FULL_CATALOG_GATE_TIMEOUT_MS = 90_000
/** Setelah ini tanpa selesai, tampilkan progres (bukan gagal). */
export const GATE_PROGRESS_AFTER_MS = 5000

export function gateTimeoutMs(opts: { browser: boolean; fullCatalog: boolean }): number {
  if (!opts.browser) return GATE_TIMEOUT_MS
  return opts.fullCatalog ? FULL_CATALOG_GATE_TIMEOUT_MS : BROWSER_GATE_TIMEOUT_MS
}

/** Kunci gerbang per halaman: `=a+b` (koleksi eksplisit) atau `modul1,modul2|extra1+extra2` (perilaku lama per modul). */
export const PAGE_COLLECTIONS_KEY_PREFIX = "="

export type ParsedGateKey = {
  /** Modul yang seluruh koleksinya dimuat (kunci lama); kosong untuk kunci per halaman. */
  moduleIds: string[]
  /** Koleksi eksplisit (kunci per halaman) atau ekstra (kunci lama). */
  collections: string[]
}

export function buildGateKey(input: {
  required: readonly string[] | null
  moduleIds: readonly string[]
  extra: readonly string[]
}): string {
  if (input.required) return `${PAGE_COLLECTIONS_KEY_PREFIX}${input.required.join("+")}`
  const modules = input.moduleIds.join(",")
  const extra = input.extra.join("+")
  return extra ? `${modules}|${extra}` : modules
}

export function parseGateKey(key: string): ParsedGateKey {
  if (key.startsWith(PAGE_COLLECTIONS_KEY_PREFIX)) {
    return { moduleIds: [], collections: key.slice(1).split("+").filter(Boolean) }
  }
  const [modulePart = "", extraPart = ""] = key.split("|")
  return {
    moduleIds: modulePart.split(",").filter(Boolean),
    collections: extraPart.split("+").filter(Boolean),
  }
}

const COLLECTION_LABELS: Record<string, string> = {
  cash_bank: "Kas & Bank",
  gl: "Buku Besar",
  ap: "Hutang",
  ar: "Piutang",
  fixed_assets: "Aset Tetap",
  vendors: "Pemasok",
  customers: "Pelanggan",
  goods_receipts: "Penerimaan Barang",
  purchase_orders: "Purchase Order",
}

export function collectionLabel(collection: string): string {
  return COLLECTION_LABELS[collection] ?? collection
}

const PAGE_LABELS: Record<string, string> = {
  "/finance/cash-bank": "Kas & Bank",
  "/finance/ar": "Piutang",
  "/finance/ap": "Hutang",
  "/finance/gl": "Buku Besar",
  "/finance/fixed-assets": "Aset Tetap",
  "/finance/statements": "Laporan Keuangan",
}

/** Nama halaman untuk teks progres ("Memuat Kas & Bank… 2/3"). */
export function pageDataLabel(pathname: string): string {
  const bare = pathname.split("?")[0].replace(/\/+$/, "")
  return PAGE_LABELS[bare] ?? "data halaman"
}

export function progressText(pathname: string, progress: { done: number; total: number } | null): string {
  const label = pageDataLabel(pathname)
  if (!progress || progress.total <= 0) return `Memuat ${label}…`
  return `Memuat ${label}… ${Math.min(progress.done, progress.total)}/${progress.total}`
}

/** Keterangan di atas halaman bila sebagian data tidak dimuat karena peran tidak punya akses. */
export function accessNoteText(skipped: readonly string[]): string | null {
  if (skipped.length === 0) return null
  return `Sebagian data (${skipped.map(collectionLabel).join(", ")}) tidak ditampilkan karena akun/sesi ini belum punya akses ke data tersebut. Bila Anda pemilik atau manager, login ulang.`
}
