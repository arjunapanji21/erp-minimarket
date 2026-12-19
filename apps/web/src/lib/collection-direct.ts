/**
 * Direct write to the master: the change is committed to the server first, and only then written to
 * this PC's cache. The outbox (collection-bridge `scheduleCollectionSync`) is a retry queue for
 * offline-first data; master data edited by an owner (groups, categories, …) must not sit there:
 * if the server refuses or is unreachable the user sees the reason and nothing is saved locally.
 *
 * Self-check: `scripts/category-master-self-check.ts`.
 */
import { getKitDataClient, prepareKitDataClient } from "@/lib/kit-data-client"
import {
  adoptCommittedRows,
  COLLECTION_SYNC_BATCH_SIZE,
  readLocalCache,
  writeLocalCache,
  type CollectionEntity,
} from "@/lib/collection-bridge"
import { ledgerConfirm, updateCollectionSyncLedger } from "@/lib/collection-sync-ledger"
import { loadLanDeviceId } from "@/lib/lan-role-store"

export type CommitRow = Record<string, unknown> & { id: string }

export type CollectionCommit = {
  /** Full domain rows (create-or-update by id; the server merges onto an existing row). */
  upserts?: readonly CommitRow[]
  /** Ids to remove (soft delete on the server). */
  deletes?: readonly string[]
}

export type CommitFailure = { id: string; error: string }

/** Thrown when the server refused or could not be reached. Rows listed in `committed` did go through. */
export class CollectionCommitError extends Error {
  readonly committed: string[]
  readonly failures: CommitFailure[]
  constructor(message: string, committed: string[], failures: CommitFailure[]) {
    super(message)
    this.name = "CollectionCommitError"
    this.committed = committed
    this.failures = failures
  }
}

type BatchOp =
  | { kind: "create"; body: CollectionEntity }
  | { kind: "remove"; id: string }

type SingleResult = { ok: boolean; error?: { code?: string; message: string } }

type BatchRepo = {
  applyBatch?: (
    ops: BatchOp[],
  ) => Promise<{
    ok: boolean
    value?: { results: Array<{ ok: boolean; error?: string }> }
    error?: { message: string }
  } | null>
  create: (body: CollectionEntity) => Promise<SingleResult>
  remove: (id: string) => Promise<SingleResult>
}

function messageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error ?? "")
  // fetch() rejects with a bare TypeError ("Failed to fetch" / "Load failed") when the master is unreachable.
  if (error instanceof TypeError || /failed to fetch|load failed|networkerror/i.test(text)) {
    return "Master tidak terjangkau — perubahan belum disimpan. Periksa PC master dan koneksi, lalu coba lagi."
  }
  return text || "Perubahan ditolak master"
}

function toOps(upserts: readonly CommitRow[], deletes: readonly string[]): { op: BatchOp; id: string }[] {
  const origin = loadLanDeviceId() ?? "master-local"
  const now = new Date().toISOString()
  const ops: { op: BatchOp; id: string }[] = []
  for (const row of upserts) {
    const { id, ...rest } = row
    ops.push({
      id,
      op: {
        kind: "create",
        body: {
          createdAt: now,
          updatedAt: now,
          version: 1,
          deletedAt: null,
          originDeviceId: origin,
          ...rest,
          id,
        } as CollectionEntity,
      },
    })
  }
  for (const id of deletes) ops.push({ id, op: { kind: "remove", id } })
  return ops
}

/** Send every op; returns per-id outcomes. A whole-request failure (network, 403, epoch) throws. */
async function sendOps(
  collection: string,
  ops: { op: BatchOp; id: string }[],
): Promise<{ committed: string[]; failures: CommitFailure[] }> {
  await prepareKitDataClient()
  const repo = getKitDataClient().collection<CollectionEntity>(collection) as unknown as BatchRepo
  const committed: string[] = []
  const failures: CommitFailure[] = []
  for (let i = 0; i < ops.length; i += COLLECTION_SYNC_BATCH_SIZE) {
    const chunk = ops.slice(i, i + COLLECTION_SYNC_BATCH_SIZE)
    const response = repo.applyBatch ? await repo.applyBatch(chunk.map((entry) => entry.op)) : null
    if (response === null) {
      // Master without the batch endpoint: one request per row.
      for (const entry of chunk) {
        const result =
          entry.op.kind === "create" ? await repo.create(entry.op.body) : await repo.remove(entry.op.id)
        const alreadyGone = entry.op.kind === "remove" && result.error?.code === "not-found"
        if (result.ok || alreadyGone) committed.push(entry.id)
        else failures.push({ id: entry.id, error: result.error?.message ?? "op gagal" })
      }
      continue
    }
    if (!response.ok || !response.value) {
      throw new Error(response.error?.message ?? "Permintaan ke master gagal")
    }
    const results = response.value.results
    chunk.forEach((entry, index) => {
      const item = results[index]
      // A missing result counts as accepted (same rule as the outbox, for old masters).
      if (!item || item.ok) committed.push(entry.id)
      else failures.push({ id: entry.id, error: item.error ?? "op gagal" })
    })
  }
  return { committed, failures }
}

/** Write the committed rows into the local cache of the collection (array-shaped bindings only). */
async function writeCommittedToCache(
  collection: string,
  upserts: readonly CommitRow[],
  deletes: readonly string[],
): Promise<void> {
  const { ALL_COLLECTION_BINDINGS } = await import("@/lib/business-collections")
  const binding = ALL_COLLECTION_BINDINGS.find((b) => b.collection === collection)
  if (!binding || binding.shape !== "array" || binding.toRows || binding.fromRows) return
  const cached = readLocalCache<unknown>(binding.storageKey, [])
  const rows: CommitRow[] = Array.isArray(cached)
    ? (cached.filter((r) => r && typeof r === "object" && typeof (r as { id?: unknown }).id === "string") as CommitRow[])
    : []
  const removed = new Set(deletes)
  const byId = new Map(upserts.map((row) => [row.id, row] as const))
  const next: CommitRow[] = []
  for (const row of rows) {
    if (removed.has(row.id)) continue
    const replacement = byId.get(row.id)
    if (replacement) {
      next.push({ ...replacement })
      byId.delete(row.id)
    } else next.push(row)
  }
  for (const row of byId.values()) next.push({ ...row })
  if (!writeLocalCache(binding.storageKey, next)) {
    // The server has the change; the next hydrate rewrites this cache.
    console.warn(`[collection-direct] cache lokal ${collection} tidak tertulis (kuota?)`)
  }
}

/**
 * Commit rows to the master. Resolves when every row was accepted. Otherwise throws
 * `CollectionCommitError` with the server's message — rows that were accepted before the failure are
 * still reflected locally, the refused ones are not saved anywhere.
 */
export async function commitCollectionRows(collection: string, change: CollectionCommit): Promise<void> {
  const upsertMap = new Map<string, CommitRow>()
  for (const row of change.upserts ?? []) if (row?.id) upsertMap.set(row.id, row)
  const upserts = [...upsertMap.values()]
  const deletes = [...new Set((change.deletes ?? []).filter((id) => id && !upsertMap.has(id)))]
  if (upserts.length === 0 && deletes.length === 0) return

  let outcome: { committed: string[]; failures: CommitFailure[] }
  try {
    outcome = await sendOps(collection, toOps(upserts, deletes))
  } catch (error) {
    throw new CollectionCommitError(messageOf(error), [], [])
  }

  const ok = new Set(outcome.committed)
  const doneUpserts = upserts.filter((row) => ok.has(row.id))
  const doneDeletes = deletes.filter((id) => ok.has(id))
  if (doneUpserts.length > 0 || doneDeletes.length > 0) {
    await writeCommittedToCache(collection, doneUpserts, doneDeletes)
    adoptCommittedRows(collection, { upserts: doneUpserts, deletes: doneDeletes })
    updateCollectionSyncLedger((ledger) => ledgerConfirm(ledger, collection, [...ok]))
  }
  if (outcome.failures.length > 0) {
    const first = outcome.failures[0]!
    const more = outcome.failures.length > 1 ? ` (+${outcome.failures.length - 1} perubahan lain)` : ""
    throw new CollectionCommitError(`${first.error}${more}`, [...ok], outcome.failures)
  }
}
