/**
 * Kebijakan sync slave: layar POS hanya butuh harga, stok, promo, dan member.
 * Riwayat nota lokal dibatasi; selisih di atas batas itu bukan data yang hilang.
 */

/** Sama dengan batas unduh nota di pos-master-sync (jangan impor file itu dari sini). */
export const SALES_LOCAL_CAP = 5000

/**
 * Koleksi yang boleh ditarik saat kasir di layar POS.
 * Penerimaan barang, PO, kartu stok, dan keuangan sengaja tidak ada:
 * satu dokumen GR bisa puluhan MB dan menjatuhkan WebView di tengah transaksi.
 */
export const CASHIER_LIVE_COLLECTIONS = [
  "inventory",
  "promos",
  "members",
  "voucher_programs",
  "pos_security_policy",
  "unit_master",
  "product_groups",
  "product_categories",
  "loyalty_config",
  /** #58 — konfigurasi toko yang harus seragam di setiap PC kasir */
  "company_profile",
  "tax_settings",
  "currency_settings",
  "pos_payment_accounts",
] as const

const CASHIER_LIVE = new Set<string>(CASHIER_LIVE_COLLECTIONS)

export function isCashierLiveCollection(collection: string): boolean {
  return CASHIER_LIVE.has(collection)
}

/**
 * Koleksi yang wajib selaras Nest↔cache lokal.
 * Bila lokal ≪ Nest, hydrate segera — jangan andalkan cursor inkremental saja
 * (impor SQL / restore sering menulis Nest tanpa mengisi cache UI).
 */
/**
 * Catch-up agresif Nest↔cache (impor/restore).
 * Phase 3: tanpa valuations (berat; diisi saat modul inventory dibuka).
 */
export const CRITICAL_CATCHUP_COLLECTIONS = [
  "inventory",
  "vendors",
  "customers",
  "members",
  "goods_receipts",
  "unit_master",
  "product_groups",
  "product_categories",
  "promos",
] as const

export type CriticalCatchupCollection = (typeof CRITICAL_CATCHUP_COLLECTIONS)[number]

export function isCriticalCatchupCollection(collection: string): boolean {
  return (CRITICAL_CATCHUP_COLLECTIONS as readonly string[]).includes(collection)
}

/**
 * `true` bila lokal jauh di bawah target.
 * `cap` = batas cache lokal yang memang tidak menyimpan seluruh riwayat master.
 */
export function isCountGap(local: number, remote: number | null, cap?: number): boolean {
  if (remote == null || !(remote > 0)) return false
  const target = cap != null && cap > 0 ? Math.min(remote, cap) : remote
  if (!(target > 0)) return false
  return local < Math.floor(target * 0.9)
}

/**
 * Hasil unduhan hydrate vs X-Total-Count Nest.
 * `true` bila Nest punya data tapi unduhan kosong/jauh di bawah 90% —
 * jangan anggap sukses (menulis [] mengunci UI kosong).
 */
export function isIncompleteHydrateFetch(fetched: number, remoteTotal: number | null): boolean {
  return isCountGap(fetched, remoteTotal)
}

const STORE_SYNC_ROLES = new Set([
  "owner",
  "superadmin",
  "super-admin",
  "admin",
  "administrator",
  "manager",
  "manajer",
  "pemilik",
])

/**
 * Kasir hanya menarik data jual. Owner/admin/manager menarik seluruh toko,
 * tetapi pemanggil wajib memotong per batch — bukan satu unduhan sekaligus.
 */
export function syncScopeForRole(role: string | null | undefined): "cashier" | "store" {
  const key = role?.trim().toLowerCase().replace(/\s+/g, "-") ?? ""
  return STORE_SYNC_ROLES.has(key) ? "store" : "cashier"
}

/** @deprecated pakai syncScopeForRole. Dipertahankan untuk tes lama. */
export function slaveAutoSyncKind(onPos: boolean): "cashier" | "store" {
  return onPos ? "cashier" : "store"
}
