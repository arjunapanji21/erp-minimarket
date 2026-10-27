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
