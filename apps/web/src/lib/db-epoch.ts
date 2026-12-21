/**
 * Epoch database master. Naik setiap pemulihan atau impor aplikasi lama berhasil.
 * Cache dengan epoch lebih tua harus dibuang supaya tidak menimpa hasil restore/impor.
 * Nota belum terkirim (outbox) tidak ikut terhapus.
 *
 * Impor SQL (legacy) hanya menyentuh katalog/arsip — jangan buang auth/setup
 * seperti pemulihan file .db penuh.
 */

export const DB_EPOCH_STORAGE_KEY = "starter.sync.db-epoch"

/**
 * Koleksi yang ditulis impor aplikasi lama. Cache + bridge base-nya dibuang
 * setelah impor; identitas toko (auth, company, outlets, …) tetap.
 */
export const LEGACY_IMPORT_COLLECTIONS = [
  "inventory",
  "vendors",
  "customers",
  "members",
  "valuations",
  "unit_master",
  "product_groups",
  "product_categories",
] as const

/** Prefiks/kunci tambahan yang aman dibuang setelah impor legacy. */
export const LEGACY_IMPORT_EXTRA_KEYS = [
  "starter.sync.live-cursor",
  "starter.sync.cashier-cursor",
  "starter.sync.live-full-at",
  "starter.sync.store-chunk",
  "starter.sync.store-chunk-cursor",
] as const

/** Kunci perangkat / antrean nota — bukan snapshot master. */
export const EPOCH_KEEP_KEYS = [
  "starter.pos.master-outbox",
  "starter.pos.master-outbox-dead",
  "starter.pos.sale-sequence",
  "starter.pos.register-code",
  "starter.pos.shift-v2",
  "starter.pos.held-bills",
  "starter.pos.pin-credentials",
  "starter.pos.outbox-close-exceptions",
  "starter.pos.shift-conflict",
  // Hitungan stok opname belum terkirim: id event idempoten, dikirim ulang aman (sesi hilang → ditolak dengan pesan).
  "starter.stock-taking.count-queue",
  "starter.auth.session",
  "starter.lan.master-host",
  "starter.lan.device-token",
  "starter.lan.device-id",
  "starter.lan.browser-id",
  "starter.lan.pairing-code",
  "starter.lan.server-role",
  "starter.lan.user-session",
  "starter.branding",
  "starter.theme-color",
  "starter.setup.completed",
  "starter.trial.startedAt",
  "starter.print.settings",
  DB_EPOCH_STORAGE_KEY,
] as const

const KEEP = new Set<string>(EPOCH_KEEP_KEYS)

const SYNC_CURSOR_KEYS = new Set([
  "starter.sync.live-cursor",
  "starter.sync.cashier-cursor",
  "starter.sync.live-full-at",
  "starter.sync.store-chunk",
  "starter.sync.store-chunk-cursor",
])

/** Snapshot master yang harus dibuang walau bukan binding koleksi. */
const EXTRA_SNAPSHOT_KEYS = new Set([
  "starter.pos.sales",
  "starter.pos.cash-movements",
  "starter.pos.shift-history",
  // Pending-row ledger (collection-sync-ledger.ts): ids from before a restore must not be re-sent
  // (a pending delete would remove the row from the restored database).
  "starter.bridge.pending-ledger",
])

/**
 * Epoch lokal kosong = belum pernah mencatat.
 * Master masih 1 (belum pernah dipulihkan sejak fitur ini) → jangan buang cache.
 * Master > 1, atau epoch lokal lebih kecil → buang snapshot.
 */
export function shouldDropForEpoch(local: number | null, master: number): boolean {
  if (!Number.isFinite(master) || master < 1) return false
  if (local == null || !Number.isFinite(local)) return master > 1
  return local < master
}

export function isStaleMasterSnapshotKey(key: string, collectionKeys: ReadonlySet<string>): boolean {
  if (KEEP.has(key)) return false
  // Jurnal antrean kirim POS (satu kunci per item) milik perangkat ini — bukan snapshot master.
  if (key.startsWith("starter.pos.outbox.")) return false
  if (key.startsWith("starter.bridge.base.")) return true
  if (SYNC_CURSOR_KEYS.has(key)) return true
  if (EXTRA_SNAPSHOT_KEYS.has(key)) return true
  return collectionKeys.has(key)
}

export function keysToDropForEpoch(keys: readonly string[], collectionKeys: ReadonlySet<string>): string[] {
  return keys.filter((key) => isStaleMasterSnapshotKey(key, collectionKeys))
}

/** Hanya cache hasil impor legacy — tidak menyentuh auth/setup/company. */
export function keysToDropForLegacyImport(
  keys: readonly string[],
  collectionStorageKeys: ReadonlyMap<string, string>,
): string[] {
  const drop = new Set<string>(LEGACY_IMPORT_EXTRA_KEYS)
  for (const collection of LEGACY_IMPORT_COLLECTIONS) {
    const storageKey = collectionStorageKeys.get(collection)
    if (storageKey) {
      drop.add(storageKey)
      drop.add(`starter.bridge.base.${collection}`)
    }
  }
  return keys.filter((key) => drop.has(key))
}

export function formatRestoreFailure(out: {
  error?: string | null
  manifest?: { mismatches?: string[] } | null
}): string {
  const bits = [out.error?.trim(), ...(out.manifest?.mismatches ?? []).slice(0, 6)].filter(
    (part): part is string => Boolean(part),
  )
  return bits.join(" — ") || "Pemulihan gagal — data tidak diganti"
}

export function isStaleEpochMessage(message: string): boolean {
  return /stale-epoch|epoch database basi/i.test(message)
}
