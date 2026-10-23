import type { BaseEntity } from "@starter/contracts"

/**
 * Helper entitas generik (architecture.md §6.5): pabrik field standar,
 * penanda mutasi (versi + updatedAt), dan tombstone soft-delete.
 * Dipakai adapter & logika domain agar tidak ada yang membuat field
 * standar secara manual dan tidak konsisten.
 */

export function nowIso(): string {
  return new Date().toISOString()
}

export function newEntityId(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (cryptoObj?.randomUUID) return cryptoObj.randomUUID()
  return `ent_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
}

export function createBaseFields(originDeviceId: string, id?: string): BaseEntity {
  const now = nowIso()
  return {
    id: id ?? newEntityId(),
    createdAt: now,
    updatedAt: now,
    version: 1,
    deletedAt: null,
    originDeviceId,
  }
}

/** Terapkan penanda mutasi pada salinan entitas (tidak memutasi asli). */
export function touchEntity<T extends BaseEntity>(entity: T, originDeviceId: string): T {
  return {
    ...entity,
    updatedAt: nowIso(),
    version: entity.version + 1,
    originDeviceId,
  }
}

/** Soft delete: isi tombstone + naikkan versi. */
export function softDeleteEntity<T extends BaseEntity>(entity: T, originDeviceId: string): T {
  return {
    ...touchEntity(entity, originDeviceId),
    deletedAt: nowIso(),
  }
}

export function isDeleted(entity: BaseEntity): boolean {
  return entity.deletedAt !== null
}

/** Gabungkan input domain dengan field standar menjadi entitas baru. */
export function composeEntity<T extends BaseEntity>(
  input: Omit<T, keyof BaseEntity>,
  originDeviceId: string,
  id?: string,
): T {
  return { ...input, ...createBaseFields(originDeviceId, id) } as T
}
