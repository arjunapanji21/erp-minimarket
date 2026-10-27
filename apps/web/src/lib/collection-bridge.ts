/**
 * Jembatan store lokal ↔ Nest `/collections/:name` (SQLite master).
 * Hydrate: Nest → localStorage.
 * Persist: delta (skip row tak berubah) + batch berurutan agar katalog besar tidak membanjiri API.
 */
import type { BaseEntity, Result } from "@starter/contracts"
import { getKitDataClient, prepareKitDataClient } from "@/lib/kit-data-client"
import { loadLanDeviceId } from "@/lib/lan-role-store"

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
    // auth_accounts: butuh salt/hash untuk login slave (opt-in includeSecrets).
    return await repo.list({
      includeDeleted: false,
      includeSecrets: name === "auth_accounts",
    })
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
      includeSecrets: name === "auth_accounts",
    })
    const byId = new Map(existing.map((row) => [row.id, row]))
    const nextIds = new Set(rows.map((row) => row.id))

    type Op =
      | { kind: "create"; row: Record<string, unknown> & { id: string } }
      | { kind: "update"; id: string; patch: Record<string, unknown> }
      | { kind: "undelete"; id: string; patch: Record<string, unknown> }
      | { kind: "remove"; id: string }

    const ops: Op[] = []

    for (const row of rows) {
      const { id, ...rest } = row
      const prev = byId.get(id)
      // Item Master: qty SoT di Nest (POS adjust). Jangan timpa dengan snapshot lokal basi.
      const patch =
        name === "inventory" && prev && !prev.deletedAt
          ? (() => {
              const { quantity: _q, ...meta } = rest as Record<string, unknown> & {
                quantity?: unknown
              }
              return meta
            })()
          : rest
      if (prev && !prev.deletedAt) {
        if (domainFingerprint({ ...prev, ...patch, id }) === domainFingerprint(prev)) continue
        ops.push({ kind: "update", id, patch })
      } else if (prev?.deletedAt) {
        ops.push({ kind: "undelete", id, patch: { ...patch, deletedAt: null } })
      } else {
        ops.push({ kind: "create", row })
      }
    }

    for (const row of existing) {
      if (!row.deletedAt && !nextIds.has(row.id)) {
        ops.push({ kind: "remove", id: row.id })
      }
    }

    for (const batch of chunk(ops, COLLECTION_SYNC_BATCH_SIZE)) {
      for (const op of batch) {
        if (op.kind === "create") {
          const { id, ...rest } = op.row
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
        } else {
          unwrapResult(await repo.remove(op.id), `remove ${name}/${op.id}`)
        }
      }
    }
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
