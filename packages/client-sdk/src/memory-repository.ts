import {
  err,
  ok,
  type BaseEntity,
  type ListQuery,
  type Repository,
  type Result,
} from "@starter/contracts"
import { composeEntity, softDeleteEntity, touchEntity } from "@starter/core"

export type EntityInput<T extends BaseEntity> = Omit<T, keyof BaseEntity>

export interface MemoryRepositoryOptions<T extends BaseEntity> {
  deviceId: string
  seed?: T[]
  /** Aturan bisnis lintas-record; kembalikan pesan error atau null. */
  validate?: (existing: T[], input: EntityInput<T>, excludeId?: string) => string | null
  /** Dipanggil setiap mutasi lokal (bukan untuk applyExternal) — bahan outbox sync. */
  onChange?: (change: {
    operation: "insert" | "update" | "delete"
    entity: T
  }) => void
}

/**
 * MemoryAdapter: implementasi Repository generik di memori.
 * Pengganti pola dummy localStorage untuk dev/demo/test, dan acuan
 * perilaku yang harus ditiru adapter Local/Http/Gas.
 */
export class MemoryRepository<T extends BaseEntity>
  implements Repository<T, EntityInput<T>, EntityInput<T>>
{
  private rows = new Map<string, T>()
  private readonly deviceId: string
  private readonly validate?: MemoryRepositoryOptions<T>["validate"]
  private onChange?: MemoryRepositoryOptions<T>["onChange"]

  constructor(options: MemoryRepositoryOptions<T>) {
    this.deviceId = options.deviceId
    this.validate = options.validate
    this.onChange = options.onChange
    for (const row of options.seed ?? []) this.rows.set(row.id, { ...row })
  }

  /** Terapkan snapshot dari perangkat lain (sync pull) tanpa memicu outbox. */
  applyExternal(entity: T): void {
    this.rows.set(entity.id, { ...entity })
  }

  /** Pasang/penimpaan handler perubahan lokal (dipakai SyncEngine). */
  setOnChange(handler: MemoryRepositoryOptions<T>["onChange"]): void {
    this.onChange = handler
  }

  async list(query?: ListQuery): Promise<T[]> {
    let rows = [...this.rows.values()]
    if (!query?.includeDeleted) rows = rows.filter((row) => row.deletedAt === null)
    if (query?.search) {
      const q = query.search.toLowerCase()
      rows = rows.filter((row) =>
        Object.values(row).some(
          (value) => typeof value === "string" && value.toLowerCase().includes(q),
        ),
      )
    }
    if (query?.order === "desc") rows.reverse()
    const offset = query?.offset ?? 0
    if (offset > 0) rows = rows.slice(offset)
    if (typeof query?.limit === "number") rows = rows.slice(0, query.limit)
    return rows.map((row) => ({ ...row }))
  }

  async getById(id: string): Promise<T | null> {
    const row = this.rows.get(id)
    return row ? { ...row } : null
  }

  async create(input: EntityInput<T>): Promise<Result<T>> {
    const message = this.validate?.([...this.rows.values()], input)
    if (message) return err("validation", message)
    const entity = composeEntity<T>(input, this.deviceId)
    this.rows.set(entity.id, entity)
    this.onChange?.({ operation: "insert", entity: { ...entity } })
    return ok({ ...entity })
  }

  async update(id: string, input: EntityInput<T>): Promise<Result<T>> {
    const existing = this.rows.get(id)
    if (!existing || existing.deletedAt !== null) return err("not-found", "Entity not found")
    const message = this.validate?.([...this.rows.values()], input, id)
    if (message) return err("validation", message)
    const next = touchEntity({ ...existing, ...input, id: existing.id }, this.deviceId)
    // Field standar tidak boleh tertimpa input.
    next.createdAt = existing.createdAt
    next.deletedAt = existing.deletedAt
    this.rows.set(id, next)
    this.onChange?.({ operation: "update", entity: { ...next } })
    return ok({ ...next })
  }

  async remove(id: string): Promise<Result<T>> {
    const existing = this.rows.get(id)
    if (!existing || existing.deletedAt !== null) return err("not-found", "Entity not found")
    const next = softDeleteEntity(existing, this.deviceId)
    this.rows.set(id, next)
    this.onChange?.({ operation: "delete", entity: { ...next } })
    return ok({ ...next })
  }
}
