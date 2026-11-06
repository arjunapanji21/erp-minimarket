/**
 * Selisih unggahan owner. Master adalah sumber kebenaran.
 * Ledger (nota, mutasi, shift) hanya menambah/mengubah — baris lama yang
 * sudah lepas dari cache lokal tidak dihapus di cloud.
 */

export const OWNER_CLOUD_COLLECTIONS = [
  "items",
  "parties",
  "finance",
  "procurement",
  "sales",
  "movements",
  "shifts",
] as const

export type OwnerCloudCollection = (typeof OWNER_CLOUD_COLLECTIONS)[number]

export const OWNER_CLOUD_CHUNK = 80

const MONTHLY = new Set<OwnerCloudCollection>(["sales", "movements", "shifts"])

export function ownerCloudIsMonthly(collection: OwnerCloudCollection): boolean {
  return MONTHLY.has(collection)
}

/** Hapus di cloud hanya untuk daftar yang lokalnya lengkap. */
export function ownerCloudAllowsDelete(collection: OwnerCloudCollection): boolean {
  return !MONTHLY.has(collection)
}

export function ownerCloudMonthOk(month: string | undefined | null): month is string {
  return Boolean(month && /^\d{4}-\d{2}$/.test(month))
}

export type OwnerCloudRow = { id: string; rev: string } & Record<string, unknown>

/** Sidik stabil dari isi baris (id ikut, rev tidak). */
export function ownerCloudRev(fields: Record<string, unknown>): string {
  const keys = Object.keys(fields)
    .filter((key) => key !== "rev")
    .sort()
  const payload = JSON.stringify(keys.map((key) => fields[key]))
  let hash = 5381
  for (let i = 0; i < payload.length; i++) {
    hash = Math.imul(hash, 33) ^ payload.charCodeAt(i)
  }
  return (hash >>> 0).toString(16)
}

export function withOwnerCloudRev<T extends Record<string, unknown> & { id: string }>(
  fields: T,
): T & { rev: string } {
  const rev = ownerCloudRev(fields)
  return { ...fields, rev }
}

export function diffOwnerCloudRows<T extends { id: string; rev: string }>(
  local: T[],
  remoteRevs: Record<string, string>,
  allowDelete: boolean,
): { upserts: T[]; deleteIds: string[] } {
  const upserts: T[] = []
  const seen = new Set<string>()
  for (const row of local) {
    if (!row.id) continue
    seen.add(row.id)
    if (remoteRevs[row.id] !== row.rev) upserts.push(row)
  }
  const deleteIds: string[] = []
  if (allowDelete) {
    for (const id of Object.keys(remoteRevs)) {
      if (!seen.has(id)) deleteIds.push(id)
    }
  }
  return { upserts, deleteIds }
}

export function chunkOwnerCloudRows<T>(rows: T[], size = OWNER_CLOUD_CHUNK): T[][] {
  const out: T[][] = []
  const step = Math.max(1, size)
  for (let i = 0; i < rows.length; i += step) out.push(rows.slice(i, i + step))
  return out
}
