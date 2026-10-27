/**
 * Jembatan store lokal ↔ Nest `/collections/:name` (SQLite master).
 * Hydrate: Nest → localStorage.
 * Persist: delta (skip row tak berubah) + batch berurutan agar katalog besar tidak membanjiri API.
 */
import type { BaseEntity, Result } from "@starter/contracts"
import { getKitDataClient, prepareKitDataClient } from "@/lib/kit-data-client"
import { isLanSlaveDevice, loadLanDeviceId } from "@/lib/lan-role-store"

/** Ukuran batch mutasi per koleksi (selaras maxSyncBatchSize kontrak). */
export const COLLECTION_SYNC_BATCH_SIZE = 100

function unwrapResult<T>(result: Result<T>, label: string): T {
  if (result.ok) return result.value
  throw new Error(`${label}: ${result.error.message}`)
}

export type CollectionEntity = BaseEntity & Record<string, unknown>

function deviceId(): string {
  return loadLanDeviceId() ?? "master-local"
}

function nowIso(): string {
  return new Date().toISOString()
}

/* ── Basis 3-arah (B06) ──────────────────────────────────────────────
 * Simpan sidik per-field dari data server terakhir yang dilihat perangkat ini.
 * Saat sync, hanya field yang benar-benar diubah lokal yang dikirim, dan hanya
 * baris yang dulu dikenal lalu dihapus lokal yang di-remove. Dengan begitu
 * snapshot lokal yang basi tidak menimpa perubahan perangkat lain.
 */
const BASE_META_KEYS = new Set(["id", "createdAt", "updatedAt", "version", "deletedAt", "originDeviceId"])
type FieldHashes = Record<string, string>
type BaseSnapshot = Record<string, FieldHashes>

function baseKey(name: string): string {
  return `starter.bridge.base.${name}`
}

function hashValue(value: unknown): string {
  const text = JSON.stringify(value) ?? "undefined"
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

function fieldHashes(row: Record<string, unknown>): FieldHashes {
  const out: FieldHashes = {}
  for (const [key, value] of Object.entries(row)) {
    if (!BASE_META_KEYS.has(key)) out[key] = hashValue(value)
  }
  return out
}

function loadBase(name: string): BaseSnapshot | null {
  try {
    const raw = localStorage.getItem(baseKey(name))
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" ? (parsed as BaseSnapshot) : null
  } catch {
    return null
  }
}

function saveBase(name: string, base: BaseSnapshot): void {
  try {
    localStorage.setItem(baseKey(name), JSON.stringify(base))
  } catch {
    /* kuota penuh — sync tetap jalan dengan perilaku lama */
  }
}

/** Catat data server terbaru sebagai basis merge (dipanggil setelah hydrate). */
export function rememberServerBase(name: string, rows: Array<Record<string, unknown>>): void {
  const base: BaseSnapshot = {}
  for (const row of rows) {
    if (typeof row.id === "string" && !row.deletedAt) base[row.id] = fieldHashes(row)
  }
  saveBase(name, base)
}

/** Bandingkan payload domain (abaikan metadata BaseEntity yang sering berubah di server). */
function domainFingerprint(row: Record<string, unknown>): string {
  const {
    createdAt: _c,
    updatedAt: _u,
    version: _v,
    deletedAt: _d,
    originDeviceId: _o,
    id: _id,
    ...rest
  } = row
  const keys = Object.keys(rest).sort()
  const normalized: Record<string, unknown> = {}
  for (const key of keys) normalized[key] = rest[key]
  return JSON.stringify(normalized)
}

function chunk<T>(items: T[], size: number): T[][] {
  if (size <= 0 || items.length === 0) return items.length ? [items] : []
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/**
 * Ambil semua row hidup dari koleksi Nest.
 * `null` = gagal jaringan — biarkan cache lokal (jangan tulis kosong).
 */
export async function hydrateCollection(name: string): Promise<CollectionEntity[] | null> {
  try {
    await prepareKitDataClient()
    const repo = getKitDataClient().collection<CollectionEntity>(name)
    // auth_accounts: hanya master yang membaca salt/hash (server menolak untuk slave, B11).
    const rows = await repo.list({
      includeDeleted: false,
      includeSecrets: name === "auth_accounts" && !isLanSlaveDevice(),
    })
    rememberServerBase(name, rows)
    return rows
  } catch (error) {
    console.warn(`[collection-bridge] hydrate ${name} gagal:`, error)
    return null
  }
}

/**
 * Sync snapshot lokal → Nest dengan:
 * - skip update bila fingerprint domain sama (delta)
 * - proses create/update/remove dalam batch `COLLECTION_SYNC_BATCH_SIZE`
 */
export async function syncCollectionSnapshot(
  name: string,
  rows: Array<Record<string, unknown> & { id: string }>,
): Promise<void> {
  try {
    await prepareKitDataClient()
    const repo = getKitDataClient().collection<CollectionEntity>(name)
    const existing = await repo.list({
      includeDeleted: true,
      includeSecrets: name === "auth_accounts" && !isLanSlaveDevice(),
    })
    const byId = new Map(existing.map((row) => [row.id, row]))
    const nextIds = new Set(rows.map((row) => row.id))
    const base = loadBase(name)
    const nextBase: BaseSnapshot = { ...(base ?? {}) }

    type Op =
      | { kind: "create"; row: Record<string, unknown> & { id: string } }
      | { kind: "update"; id: string; patch: Record<string, unknown> }
      | { kind: "undelete"; id: string; patch: Record<string, unknown> }
      | { kind: "remove"; id: string }

    const ops: Op[] = []

    for (const row of rows) {
      const { id, version: _version, ...rest } = row
      const prev = byId.get(id)
      // Item Master: qty SoT di Nest (POS adjust). Jangan timpa dengan snapshot lokal basi.
      const domain =
        name === "inventory" && prev && !prev.deletedAt
          ? (() => {
              const { quantity: _q, ...meta } = rest as Record<string, unknown> & {
                quantity?: unknown
              }
              return meta
            })()
          : rest
      if (prev && !prev.deletedAt) {
        const known = base?.[id]
        let patch: Record<string, unknown> = domain
        if (known) {
          // Kirim hanya field yang berubah lokal sejak data server terakhir dilihat.
          patch = {}
          for (const [key, value] of Object.entries(domain)) {
            if (BASE_META_KEYS.has(key)) continue
            if (known[key] !== hashValue(value)) patch[key] = value
          }
          if (Object.keys(patch).length === 0) continue
        }
        if (domainFingerprint({ ...prev, ...patch, id }) === domainFingerprint(prev)) continue
        ops.push({ kind: "update", id, patch })
      } else if (prev?.deletedAt) {
        // Dihapus perangkat lain: hidupkan lagi hanya bila baris ini diubah lokal.
        const known = base?.[id]
        const changedLocally =
          !known || Object.entries(domain).some(([k, v]) => !BASE_META_KEYS.has(k) && known[k] !== hashValue(v))
        if (changedLocally) ops.push({ kind: "undelete", id, patch: { ...domain, deletedAt: null } })
      } else {
        ops.push({ kind: "create", row })
      }
    }

    for (const row of existing) {
      // Hapus hanya baris yang dulu dikenal perangkat ini lalu dihapus lokal (B06).
      if (!row.deletedAt && !nextIds.has(row.id) && base && base[row.id]) {
        ops.push({ kind: "remove", id: row.id })
      }
    }

    for (const batch of chunk(ops, COLLECTION_SYNC_BATCH_SIZE)) {
      for (const op of batch) {
        if (op.kind === "create") {
          const { id, ...rest } = op.row
          nextBase[id] = fieldHashes(rest)
          unwrapResult(
            await repo.create({
              id,
              createdAt: typeof rest.createdAt === "string" ? rest.createdAt : nowIso(),
              updatedAt: typeof rest.updatedAt === "string" ? rest.updatedAt : nowIso(),
              version: typeof rest.version === "number" ? rest.version : 1,
              deletedAt: null,
              originDeviceId: deviceId(),
              ...rest,
            } as CollectionEntity),
            `create ${name}/${id}`,
          )
        } else if (op.kind === "update" || op.kind === "undelete") {
          unwrapResult(await repo.update(op.id, op.patch), `${op.kind} ${name}/${op.id}`)
          // Basis = turunan salinan lokal: field yang dikirim + basis lama untuk field lain.
          nextBase[op.id] = { ...(nextBase[op.id] ?? {}), ...fieldHashes(op.patch) }
        } else {
          unwrapResult(await repo.remove(op.id), `remove ${name}/${op.id}`)
          delete nextBase[op.id]
        }
      }
    }
    saveBase(name, nextBase)
  } catch (error) {
    console.warn(`[collection-bridge] sync ${name} gagal:`, error)
  }
}

export function scheduleCollectionSync(
  name: string,
  rows: Array<Record<string, unknown> & { id: string }>,
): void {
  void syncCollectionSnapshot(name, rows)
}

/** Tulis cache localStorage dari hasil hydrate Nest (array JSON). */
export function writeLocalCache(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* ignore */
  }
}

export function readLocalCache<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}
