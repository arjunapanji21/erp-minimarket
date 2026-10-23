import type { BaseEntity, Repository } from "@starter/contracts"
import type { EntityInput } from "./memory-repository.ts"

export interface ContractTestEntity extends BaseEntity {
  name: string
  amount: number
}

type TestRepository = Repository<ContractTestEntity, EntityInput<ContractTestEntity>, EntityInput<ContractTestEntity>>

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Contract test gagal: ${message}`)
}

/**
 * Suite kesesuaian repository (ADR-004): dijalankan ke SEMUA adapter.
 * Adapter baru (Local/Http/Gas) dinyatakan patuh hanya bila suite ini
 * hijau melawannya. Memakai assert sederhana agar bisa berjalan di
 * Node maupun test-runner solusi mana pun.
 */
export async function runRepositoryContractTests(
  makeRepository: () => TestRepository | Promise<TestRepository>,
): Promise<void> {
  const repo = await makeRepository()

  // create + field standar
  const created = await repo.create({ name: "Alpha", amount: 10 })
  assert(created.ok, "create berhasil")
  const alpha = created.value
  assert(alpha.id.length > 0, "id terisi")
  assert(alpha.version === 1, "versi awal 1")
  assert(alpha.deletedAt === null, "belum terhapus")
  assert(alpha.createdAt.length > 0 && alpha.updatedAt.length > 0, "timestamp terisi")

  const second = await repo.create({ name: "Beta", amount: 20 })
  assert(second.ok, "create kedua berhasil")

  // list & search & getById
  const all = await repo.list()
  assert(all.length === 2, "list memuat 2 entitas")
  const searched = await repo.list({ search: "alph" })
  assert(searched.length === 1 && searched[0].id === alpha.id, "search menemukan Alpha")
  const fetched = await repo.getById(alpha.id)
  assert(fetched?.name === "Alpha", "getById benar")
  assert((await repo.getById("tidak-ada")) === null, "getById asing = null")

  // update menaikkan versi, mempertahankan createdAt
  const updated = await repo.update(alpha.id, { name: "Alpha Baru", amount: 15 })
  assert(updated.ok, "update berhasil")
  assert(updated.value.version === alpha.version + 1, "versi naik")
  assert(updated.value.createdAt === alpha.createdAt, "createdAt tetap")
  assert(updated.value.name === "Alpha Baru", "nama berubah")

  // remove = tombstone; hilang dari list default, tampil bila includeDeleted
  const removed = await repo.remove(alpha.id)
  assert(removed.ok, "remove berhasil")
  assert(removed.value.deletedAt !== null, "tombstone terisi")
  assert((await repo.list()).length === 1, "list default tanpa yang terhapus")
  assert((await repo.list({ includeDeleted: true })).length === 2, "includeDeleted memuat tombstone")

  // operasi pada entitas terhapus / asing ditolak
  const updateDeleted = await repo.update(alpha.id, { name: "X", amount: 1 })
  assert(!updateDeleted.ok, "update entitas terhapus ditolak")
  const removeMissing = await repo.remove("tidak-ada")
  assert(!removeMissing.ok, "remove entitas asing ditolak")
}
