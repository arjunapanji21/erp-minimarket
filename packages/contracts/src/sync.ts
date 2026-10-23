/**
 * Protokol sync generik (architecture.md §9 / ADR-006).
 * Push = perubahan outbox lokal; Pull = perubahan sejak cursor.
 */
export type SyncOperation = "insert" | "update" | "delete"

export interface SyncChange {
  /** Id unik perubahan (idempoten — duplikat harus ditolak/dilewati). */
  changeId: string
  entity: string
  entityId: string
  operation: SyncOperation
  /** Snapshot entitas (termasuk field standar) untuk insert/update. */
  payload: unknown
  /** Versi entitas setelah perubahan ini. */
  version: number
  originDeviceId: string
  /** ISO 8601 waktu perubahan di perangkat asal. */
  changedAt: string
}

export interface SyncPushRequest {
  deviceId: string
  changes: SyncChange[]
}

export interface SyncPushResponse {
  acceptedChangeIds: string[]
  rejected: { changeId: string; reason: string }[]
  /** Cursor server terbaru setelah push diterima. */
  cursor: string
}

export interface SyncPullRequest {
  deviceId: string
  /** Cursor terakhir yang diketahui klien; kosong = dari awal. */
  sinceCursor?: string
  entities?: string[]
}

export interface SyncPullResponse {
  changes: SyncChange[]
  /** Cursor untuk pull berikutnya. */
  nextCursor: string
  hasMore: boolean
}
