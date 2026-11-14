/**
 * Field standar wajib setiap entitas bisnis (architecture.md §6.5 / ADR-004).
 * Entitas tanpa field ini tidak boleh ikut sync maupun disimpan lewat repository.
 */
export interface BaseEntity {
  /** UUID atau id stabil unik lintas perangkat. */
  id: string
  /** ISO 8601. */
  createdAt: string
  /** ISO 8601. */
  updatedAt: string
  /** Naik setiap mutasi; dipakai deteksi konflik sinkronisasi. */
  version: number
  /** Tombstone: null = hidup, ISO 8601 = terhapus (soft delete). */
  deletedAt: string | null
  /** Perangkat/master asal perubahan terakhir. */
  originDeviceId: string
}

export interface DomainError {
  code: string
  message: string
}

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; error: DomainError }

export function ok<T>(value: T): Result<T> {
  return { ok: true, value }
}

export function err<T = never>(code: string, message: string): Result<T> {
  return { ok: false, error: { code, message } }
}

export interface ListQuery {
  includeDeleted?: boolean
  search?: string
  limit?: number
  offset?: number
  /** Urutan updatedAt (default asc). `desc` + `limit` = N baris terbaru (B31). */
  order?: "asc" | "desc"
  /** Sertakan salt/hash (hanya untuk hydrate auth_accounts ber-token). */
  includeSecrets?: boolean
  /** Lewati COUNT(*) server (tanpa X-Total-Count) — dipakai hydrate berhalaman (#133). */
  skipCount?: boolean
}
