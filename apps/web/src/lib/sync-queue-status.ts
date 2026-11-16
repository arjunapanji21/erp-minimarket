/**
 * #119: koleksi yang perubahannya belum sampai ke master (antrean ulang di collection-bridge).
 * Hanya status untuk UI; antrean sebenarnya tetap di `scheduleCollectionSync`.
 */
const failing = new Map<string, number>()
const listeners = new Set<() => void>()
let snapshot: readonly string[] = []

function publish(): void {
  snapshot = [...failing.keys()].sort()
  for (const l of listeners) l()
}

/** `since` = waktu pertama gagal (dipertahankan selama masih gagal). */
export function markSyncFailing(collection: string, now: number = Date.now()): void {
  if (failing.has(collection)) return
  failing.set(collection, now)
  publish()
}

export function markSyncHealthy(collection: string): void {
  if (failing.delete(collection)) publish()
}

/** Identitas array stabil antar perubahan (aman untuk useSyncExternalStore). */
export function getFailingCollections(): readonly string[] {
  return snapshot
}

export function failingSince(collection: string): number | null {
  return failing.get(collection) ?? null
}

export function subscribeSyncQueue(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function resetSyncQueueStatusForTests(): void {
  failing.clear()
  publish()
}
