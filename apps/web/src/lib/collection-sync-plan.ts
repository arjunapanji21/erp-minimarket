/**
 * Rencana sync lokal → master tanpa mengunduh koleksi server (B31/B24 audit).
 * Murni (tanpa I/O) agar bisa diuji di Node: lihat scripts/collection-sync-self-check.ts.
 *
 * Basis 3-arah: `base[id]` = sidik per-field dari data server terakhir yang
 * dilihat perangkat ini. Dari situ kita tahu baris mana yang baru (create),
 * field mana yang diubah lokal (update), dan baris mana yang dihapus lokal
 * (remove) — tanpa GET seluruh koleksi pada setiap perubahan.
 */

export const BASE_META_KEYS = new Set(["id", "createdAt", "updatedAt", "version", "deletedAt", "originDeviceId"])
export type FieldHashes = Record<string, string>
export type BaseSnapshot = Record<string, FieldHashes>
export type SyncRow = Record<string, unknown> & { id: string }

/**
 * Kebijakan hapus untuk koleksi log (append-only):
 * - `true`: tidak pernah mengirim remove (log lokal dipangkas ≠ dihapus).
 * - `{ removableKinds }`: hanya baris dengan `_kind` tertentu yang boleh dihapus
 *   (mis. stock_movements: transfer draft boleh dihapus, mutasi stok tidak).
 */
export type AppendOnlyPolicy = boolean | { removableKinds: string[] }

export type SyncOp =
  | { kind: "create"; row: SyncRow }
  | { kind: "update"; id: string; patch: Record<string, unknown> }
  | { kind: "remove"; id: string }

export function hashValue(value: unknown): string {
  const text = JSON.stringify(value) ?? "undefined"
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

export function fieldHashes(row: Record<string, unknown>): FieldHashes {
  const out: FieldHashes = {}
  for (const [key, value] of Object.entries(row)) {
    if (!BASE_META_KEYS.has(key)) out[key] = hashValue(value)
  }
  return out
}

/** Boleh mengirim remove untuk baris yang dikenal ini? */
export function mayRemove(known: FieldHashes, policy: AppendOnlyPolicy | undefined): boolean {
  if (!policy) return true
  if (policy === true) return false
  return policy.removableKinds.some((kind) => known._kind === hashValue(kind))
}

/** Field yang tidak pernah dikirim sebagai update (SoT di server). */
export function serverOwnedFields(collection: string): string[] {
  // Item Master: qty hanya berubah lewat POS adjust / GR di server.
  return collection === "inventory" ? ["quantity"] : []
}

/**
 * Hitung operasi dari snapshot lokal vs basis. Tidak butuh daftar server.
 * Baris lokal yang belum ada di basis → create (server meng-upsert by id).
 */
export function planSyncFromBase(input: {
  collection: string
  rows: SyncRow[]
  base: BaseSnapshot
  appendOnly?: AppendOnlyPolicy
}): SyncOp[] {
  const { collection, rows, base, appendOnly } = input
  const skip = new Set(serverOwnedFields(collection))
  const ops: SyncOp[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id || seen.has(row.id)) continue
    seen.add(row.id)
    const known = base[row.id]
    if (!known) {
      ops.push({ kind: "create", row })
      continue
    }
    const patch: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(row)) {
      if (BASE_META_KEYS.has(key) || skip.has(key)) continue
      if (known[key] !== hashValue(value)) patch[key] = value
    }
    if (Object.keys(patch).length > 0) ops.push({ kind: "update", id: row.id, patch })
  }
  for (const [id, known] of Object.entries(base)) {
    if (!seen.has(id) && mayRemove(known, appendOnly)) ops.push({ kind: "remove", id })
  }
  return ops
}

/**
 * Rencana sync hanya untuk id kotor (create/update) + deletedIds (remove).
 * Dipakai saat edit 1 SKU di katalog 10k–30k agar tidak hash seluruh basis.
 */
export function planSyncDirtyFromBase(input: {
  collection: string
  rowsById: Map<string, SyncRow>
  base: BaseSnapshot
  upsertIds: string[]
  deletedIds: string[]
  appendOnly?: AppendOnlyPolicy
}): SyncOp[] {
  const { collection, rowsById, base, upsertIds, deletedIds, appendOnly } = input
  const skip = new Set(serverOwnedFields(collection))
  const ops: SyncOp[] = []
  const seenUpsert = new Set<string>()
  for (const id of upsertIds) {
    if (!id || seenUpsert.has(id)) continue
    seenUpsert.add(id)
    const row = rowsById.get(id)
    if (!row) continue
    const known = base[id]
    if (!known) {
      ops.push({ kind: "create", row })
      continue
    }
    const patch: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(row)) {
      if (BASE_META_KEYS.has(key) || skip.has(key)) continue
      if (known[key] !== hashValue(value)) patch[key] = value
    }
    if (Object.keys(patch).length > 0) ops.push({ kind: "update", id, patch })
  }
  const seenDelete = new Set<string>()
  for (const id of deletedIds) {
    if (!id || seenDelete.has(id) || seenUpsert.has(id)) continue
    seenDelete.add(id)
    const known = base[id]
    if (known && mayRemove(known, appendOnly)) ops.push({ kind: "remove", id })
  }
  return ops
}

/**
 * Sama seperti planSyncFromBase, tetapi yield tiap chunk agar UI tidak freeze
 * saat merencanakan sync katalog ribuan SKU.
 */
export async function planSyncFromBaseAsync(
  input: {
    collection: string
    rows: SyncRow[]
    base: BaseSnapshot
    appendOnly?: AppendOnlyPolicy
  },
  opts?: {
    chunkSize?: number
    onProgress?: (done: number, total: number) => void
    yieldFn?: () => Promise<void>
  },
): Promise<SyncOp[]> {
  const chunkSize = Math.max(20, opts?.chunkSize ?? 100)
  const yieldFn =
    opts?.yieldFn ??
    (() => new Promise<void>((r) => (typeof setTimeout === "function" ? setTimeout(r, 0) : r())))
  const { collection, rows, base, appendOnly } = input
  const skip = new Set(serverOwnedFields(collection))
  const ops: SyncOp[] = []
  const seen = new Set<string>()
  const total = rows.length
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (!row || typeof row.id !== "string" || !row.id || seen.has(row.id)) continue
    seen.add(row.id)
    const known = base[row.id]
    if (!known) {
      ops.push({ kind: "create", row })
    } else {
      const patch: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(row)) {
        if (BASE_META_KEYS.has(key) || skip.has(key)) continue
        if (known[key] !== hashValue(value)) patch[key] = value
      }
      if (Object.keys(patch).length > 0) ops.push({ kind: "update", id: row.id, patch })
    }
    if ((i + 1) % chunkSize === 0) {
      opts?.onProgress?.(i + 1, total)
      await yieldFn()
    }
  }
  opts?.onProgress?.(total, total)
  for (const [id, known] of Object.entries(base)) {
    if (!seen.has(id) && mayRemove(known, appendOnly)) ops.push({ kind: "remove", id })
  }
  return ops
}

/** Basis baru setelah op sukses (field yang dikirim menggantikan sidik lama). */
export function applyOpToBase(base: BaseSnapshot, op: SyncOp): void {
  if (op.kind === "create") {
    base[op.row.id] = fieldHashes(op.row)
  } else if (op.kind === "update") {
    base[op.id] = { ...(base[op.id] ?? {}), ...fieldHashes(op.patch) }
  } else {
    delete base[op.id]
  }
}

/**
 * Gabung hasil hydrate dengan baris lokal yang belum pernah tersinkron
 * (tidak ada di server maupun di basis lama) agar tidak hilang tertimpa.
 * Tanpa basis lama (perangkat baru) → pakai data server saja (perilaku lama).
 */
export function mergePendingLocalRows<T extends Record<string, unknown>>(input: {
  serverRows: T[]
  localRows: T[]
  base: BaseSnapshot | null
}): T[] {
  if (!input.base) return input.serverRows
  const base = input.base
  const serverIds = new Set(input.serverRows.map((r) => String(r.id)))
  const pending = input.localRows.filter((r) => {
    const id = typeof r?.id === "string" ? r.id : ""
    return id !== "" && !serverIds.has(id) && !base[id]
  })
  return pending.length ? [...pending, ...input.serverRows] : input.serverRows
}

function sameAsBase(row: Record<string, unknown>, known: FieldHashes): boolean {
  const hashes = fieldHashes(row)
  const keys = Object.keys(hashes)
  if (keys.length !== Object.keys(known).length) return false
  return keys.every((key) => known[key] === hashes[key])
}

export type HydrateMergeResult<T> = {
  rows: T[]
  /** Rows where this device's unsent change was kept (new, edited, or deleted locally). */
  pending: number
}

/**
 * Hydrate merge that keeps every change this device has not sent yet (3-way, per field).
 *
 * `mergePendingLocalRows` only keeps rows the server has never seen: an edit or delete of an
 * existing row that did not reach the server (app closed, PC turned off, API not up yet) was
 * replaced by the old server copy on the next full hydrate. Here, per row known in `base`:
 * - fields changed locally (local ≠ base) keep the local value, other fields follow the server;
 * - a row deleted locally stays deleted while the server copy is unchanged since `base`
 *   (changed elsewhere since → the server copy comes back); not for append-only logs, whose
 *   local copy is trimmed on purpose, nor when the local copy is empty (lost cache);
 * - rows new on this device (not on the server, not in `base`) are kept, as before.
 * The next sync (planned against the new base = server) sends exactly these changes.
 */
export function mergeHydrateRows<T extends Record<string, unknown>>(input: {
  collection: string
  serverRows: T[]
  localRows: T[]
  base: BaseSnapshot | null
  appendOnly?: AppendOnlyPolicy
}): HydrateMergeResult<T> {
  if (!input.base) return { rows: input.serverRows, pending: 0 }
  const base = input.base
  const serverOwned = new Set(serverOwnedFields(input.collection))
  const localById = new Map<string, T>()
  for (const row of input.localRows) {
    const id = typeof row?.id === "string" ? row.id : ""
    if (id && !localById.has(id)) localById.set(id, row)
  }
  // Empty local copy = cache lost (epoch drop, failed write), not "everything deleted".
  const keepDeletes = !input.appendOnly && localById.size > 0
  const serverIds = new Set<string>()
  const merged: T[] = []
  let pending = 0
  for (const server of input.serverRows) {
    const id = typeof server?.id === "string" ? server.id : ""
    if (id) serverIds.add(id)
    const known = id ? base[id] : undefined
    if (!known) {
      merged.push(server)
      continue
    }
    const local = localById.get(id)
    if (!local) {
      if (keepDeletes && sameAsBase(server, known)) {
        pending++
        continue
      }
      merged.push(server)
      continue
    }
    let next: Record<string, unknown> | null = null
    for (const [key, value] of Object.entries(local)) {
      if (BASE_META_KEYS.has(key) || serverOwned.has(key)) continue
      const changed = known[key] === undefined ? !(key in server) : known[key] !== hashValue(value)
      if (!changed) continue
      next ??= { ...server }
      next[key] = value
    }
    if (next) pending++
    merged.push((next as T | null) ?? server)
  }
  const added = input.localRows.filter((row) => {
    const id = typeof row?.id === "string" ? row.id : ""
    return id !== "" && !serverIds.has(id) && !base[id]
  })
  return {
    rows: added.length ? [...added, ...merged] : merged,
    pending: pending + added.length,
  }
}

export type RemoteChange = {
  entityId: string
  operation: string
  payload: Record<string, unknown> | null
}

/**
 * Terapkan perubahan dari master (sync/pull) ke baris lokal + basis, tanpa
 * mengunduh ulang koleksi. Field yang sedang diubah lokal (berbeda dari basis
 * dan belum terkirim) dipertahankan; field milik server (qty inventory) selalu
 * mengikuti server. Basis diperbarui ke versi server agar sync berikutnya
 * tidak mengirim balik nilai lama.
 */
export function applyRemoteChanges(input: {
  collection: string
  localRows: SyncRow[]
  base: BaseSnapshot
  changes: RemoteChange[]
}): { rows: SyncRow[]; base: BaseSnapshot; changed: number } {
  const serverOwned = new Set(serverOwnedFields(input.collection))
  const base: BaseSnapshot = { ...input.base }
  const order: string[] = []
  const byId = new Map<string, SyncRow>()
  for (const row of input.localRows) {
    if (!row || typeof row.id !== "string" || byId.has(row.id)) continue
    byId.set(row.id, row)
    order.push(row.id)
  }
  let changed = 0
  for (const change of input.changes) {
    const id = change.entityId
    if (!id) continue
    const payload = change.payload
    if (change.operation === "delete" || !payload || payload.deletedAt) {
      if (byId.delete(id)) changed++
      delete base[id]
      continue
    }
    const server = { ...payload, id } as SyncRow
    const known = input.base[id]
    const local = byId.get(id)
    let next: SyncRow = server
    if (local && known) {
      next = { ...server }
      for (const [key, value] of Object.entries(local)) {
        if (BASE_META_KEYS.has(key) || serverOwned.has(key)) continue
        const pending = known[key] === undefined ? !(key in server) : known[key] !== hashValue(value)
        if (pending) next[key] = value
      }
    }
    if (!local) order.push(id)
    byId.set(id, next)
    base[id] = fieldHashes(server)
    changed++
  }
  const rows: SyncRow[] = []
  for (const id of order) {
    const row = byId.get(id)
    if (row) rows.push(row)
  }
  return { rows, base, changed }
}
