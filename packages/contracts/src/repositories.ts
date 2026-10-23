import type { BaseEntity, ListQuery, Result } from "./base.ts"

/**
 * Repository generik (ADR-004). Semua implementasi adapter (Memory hari ini;
 * Local/Http/Gas berikutnya) wajib mematuhi kontrak ini dan lulus contract
 * tests yang sama (lihat @starter/client-sdk).
 *
 * Kontrak ini sengaja generik: DTO domain milik solusi (ERP/antrean/dsb.)
 * didefinisikan di lapisan solusi masing-masing, bukan di package ini.
 */
export interface Repository<T extends BaseEntity, CreateInput, UpdateInput> {
  list(query?: ListQuery): Promise<T[]>
  getById(id: string): Promise<T | null>
  create(input: CreateInput): Promise<Result<T>>
  update(id: string, input: UpdateInput): Promise<Result<T>>
  /** Soft delete: mengisi deletedAt (tombstone), bukan menghapus fisik. */
  remove(id: string): Promise<Result<T>>
}
