/**
 * Jembatan store lokal ↔ Nest `/collections/:name` (SQLite master).
 * Hydrate: Nest → localStorage.
 * Persist: delta (skip row tak berubah) + batch berurutan agar katalog besar tidak membanjiri API.
 */
import type { BaseEntity, Result } from "@starter/contracts"
import { getKitDataClient, prepareKitDataClient } from "@/lib/kit-data-client"
import { isLanSlaveDevice, loadLanDeviceId } from "@/lib/lan-role-store"
import {
  applyOpToBase,
  BASE_META_KEYS,
  fieldHashes,
  hashValue,
  planSyncFromBase,
  type AppendOnlyPolicy,
  type BaseSnapshot,
  type SyncOp,
  type SyncRow,
} from "@/lib/collection-sync-plan"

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
 * Logika murni ada di collection-sync-plan.ts (diuji di Node).
 */
function baseKey(name: string): string {
  return `starter.bridge.base.${name}`
}

export function loadBase(name: string): BaseSnapshot | null {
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

/** Simpan basis hasil perubahan inkremental dari master (live refresh). */
export function saveServerBase(name: string, base: BaseSnapshot): void {
  saveBase(name, base)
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
export async function hydrateCollection(
  name: string,
  opts: { limit?: number } = {},
): Promise<CollectionEntity[] | null> {
  try {
    await prepareKitDataClient()
    const repo = getKitDataClient().collection<CollectionEntity>(name)
    // auth_accounts: hanya master yang membaca salt/hash (server menolak untuk slave, B11).
    // Koleksi log besar: hanya N baris terbaru (sisanya via "muat lebih banyak").
    const rows = await repo.list({
      includeDeleted: false,
      includeSecrets: name === "auth_accounts" && !isLanSlaveDevice(),
      ...(opts.limit ? { limit: opts.limit, order: "desc" as const } : {}),
    })
    rememberServerBase(name, rows)
    return rows
  } catch (error) {
    console.warn(`[collection-bridge] hydrate ${name} gagal:`, error)
    return null
  }
}

type SyncOptions = { appendOnly?: AppendOnlyPolicy }

function repoFor(name: string) {
  return getKitDataClient().collection<CollectionEntity>(name)
}
type CollectionRepo = ReturnType<typeof repoFor>

function toBatchPayload(op: SyncOp):
  | { kind: "create"; body: CollectionEntity }
  | { kind: "update"; id: string; body: Record<string, unknown> }
  | { kind: "remove"; id: string } {
  if (op.kind === "create") {
    const { id, ...rest } = op.row
    return {
      kind: "create",
      body: {
        id,
        createdAt: typeof rest.createdAt === "string" ? rest.createdAt : nowIso(),
        updatedAt: typeof rest.updatedAt === "string" ? rest.updatedAt : nowIso(),
        version: typeof rest.version === "number" ? rest.version : 1,
        deletedAt: null,
        originDeviceId: deviceId(),
        ...rest,
      } as CollectionEntity,
    }
  }
  if (op.kind === "update") return { kind: "update", id: op.id, body: op.patch }
  return { kind: "remove", id: op.id }
}

async function executeOpsSequential(
  name: string,
  repo: CollectionRepo,
  ops: SyncOp[],
  base: BaseSnapshot,
): Promise<void> {
  for (const op of ops) {
    if (op.kind === "create") {
      const payload = toBatchPayload(op)
      if (payload.kind !== "create") continue
      unwrapResult(await repo.create(payload.body), `create ${name}/${payload.body.id}`)
    } else if (op.kind === "update") {
      let result = await repo.update(op.id, op.patch)
      if (!result.ok && result.error.code === "not-found") {
        const current = await repo.getById(op.id)
        result = current
          ? await repo.update(op.id, { ...op.patch, deletedAt: null })
          : await repo.create({ id: op.id, ...op.patch, originDeviceId: deviceId() } as CollectionEntity)
      }
      unwrapResult(result, `update ${name}/${op.id}`)
    } else {
      const result = await repo.remove(op.id)
      if (!result.ok && result.error.code !== "not-found") unwrapResult(result, `remove ${name}/${op.id}`)
    }
    applyOpToBase(base, op)
  }
}

async function executeOps(
  name: string,
  repo: CollectionRepo,
  ops: SyncOp[],
  base: BaseSnapshot,
): Promise<void> {
  const applyBatch =
    "applyBatch" in repo && typeof (repo as { applyBatch?: unknown }).applyBatch === "function"
      ? (
          repo as CollectionRepo & {
            applyBatch: (
              batchOps: ReturnType<typeof toBatchPayload>[],
            ) => Promise<Result<{ results: Array<{ ok: boolean; error?: string }> }> | null>
          }
        ).applyBatch.bind(repo)
      : null

  for (const batch of chunk(ops, COLLECTION_SYNC_BATCH_SIZE)) {
    if (applyBatch) {
      const payload = batch.map(toBatchPayload)
      const batchResult = await applyBatch(payload)
      if (batchResult === null) {
        // Server lama tanpa endpoint batch → fallback.
        await executeOpsSequential(name, repo, batch, base)
        continue
      }
      const outcome = unwrapResult(batchResult, `batch ${name}`)
      const failed = outcome.results.find((row) => !row.ok)
      if (failed) {
        throw new Error(`batch ${name}: ${failed.error ?? "op gagal"}`)
      }
      for (const op of batch) applyOpToBase(base, op)
      continue
    }
    await executeOpsSequential(name, repo, batch, base)
  }
}

/** Jalur lama (belum ada basis): bandingkan dengan daftar server sekali. */
async function planAgainstServer(
  name: string,
  repo: CollectionRepo,
  rows: SyncRow[],
  base: BaseSnapshot | null,
): Promise<{ ops: SyncOp[]; base: BaseSnapshot }> {
  const existing = await repo.list({
    includeDeleted: true,
    includeSecrets: name === "auth_accounts" && !isLanSlaveDevice(),
  })
  const byId = new Map(existing.map((row) => [row.id, row]))
  const ops: SyncOp[] = []
  // Basis awal = keadaan server sekarang (agar sync berikutnya cukup dari basis).
  const serverBase: BaseSnapshot = {}
  for (const row of existing) if (!row.deletedAt) serverBase[row.id] = fieldHashes(row)
  for (const row of rows) {
    const { id, version: _version, ...rest } = row
    const prev = byId.get(id)
    const domain =
      name === "inventory" && prev && !prev.deletedAt
        ? (() => {
            const { quantity: _q, ...meta } = rest as Record<string, unknown> & { quantity?: unknown }
            return meta
          })()
        : rest
    if (prev && !prev.deletedAt) {
      const known = base?.[id]
      let patch: Record<string, unknown> = domain
      if (known) {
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
      const known = base?.[id]
      const changedLocally =
        !known || Object.entries(domain).some(([k, v]) => !BASE_META_KEYS.has(k) && known[k] !== hashValue(v))
      if (changedLocally) ops.push({ kind: "update", id, patch: { ...domain, deletedAt: null } })
    } else {
      ops.push({ kind: "create", row })
    }
  }
  // Tanpa basis, perangkat ini tidak tahu baris mana yang ia hapus → tidak ada remove.
  return { ops, base: { ...serverBase, ...(base ?? {}) } }
}

/**
 * Sync snapshot lokal → Nest:
 * - ada basis: rencana dihitung lokal (tanpa GET seluruh koleksi) — B31
 * - append-only (log): baris yang dipangkas lokal TIDAK dihapus di master
 * - batch `COLLECTION_SYNC_BATCH_SIZE`, diserialkan per koleksi
 */
export async function syncCollectionSnapshot(
  name: string,
  rows: SyncRow[],
  options: SyncOptions = {},
): Promise<boolean> {
  try {
    await prepareKitDataClient()
    const repo = getKitDataClient().collection<CollectionEntity>(name)
    const base = loadBase(name)
    const planned = base
      ? { ops: planSyncFromBase({ collection: name, rows, base, appendOnly: options.appendOnly }), base }
      : await planAgainstServer(name, repo, rows, base)
    const ops = planned.ops
    if (ops.length === 0 && base) return true
    const nextBase: BaseSnapshot = { ...planned.base }
    try {
      await executeOps(name, repo, ops, nextBase)
    } finally {
      // Simpan kemajuan parsial juga agar op sukses tidak diulang.
      saveBase(name, nextBase)
    }
    return true
  } catch (error) {
    console.warn(`[collection-bridge] sync ${name} gagal:`, error)
    return false
  }
}

/* Antrian per koleksi: satu sync berjalan, perubahan berikutnya digabung (snapshot terbaru menang).
 * Gagal (master offline) → coba lagi otomatis dengan snapshot TERBARU, bukan snapshot lama. */
const SYNC_RETRY_MS = 15_000
const syncRunning = new Map<string, Promise<void>>()
const syncPending = new Map<string, { rows: SyncRow[]; options: SyncOptions }>()
const syncLatest = new Map<string, { rows: SyncRow[]; options: SyncOptions }>()
const syncRetry = new Map<string, ReturnType<typeof setTimeout>>()

export function scheduleCollectionSync(name: string, rows: SyncRow[], options: SyncOptions = {}): Promise<void> {
  syncPending.set(name, { rows, options })
  syncLatest.set(name, { rows, options })
  const timer = syncRetry.get(name)
  if (timer) {
    clearTimeout(timer)
    syncRetry.delete(name)
  }
  const running = syncRunning.get(name)
  if (running) return running
  const run = (async () => {
    let failed = false
    try {
      for (let next = syncPending.get(name); next; next = syncPending.get(name)) {
        syncPending.delete(name)
        failed = !(await syncCollectionSnapshot(name, next.rows, next.options))
      }
    } finally {
      syncRunning.delete(name)
    }
    if (failed && !syncRetry.has(name)) {
      syncRetry.set(
        name,
        setTimeout(() => {
          syncRetry.delete(name)
          const latest = syncLatest.get(name)
          if (latest) void scheduleCollectionSync(name, latest.rows, latest.options)
        }, SYNC_RETRY_MS),
      )
    }
  })()
  syncRunning.set(name, run)
  return run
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
