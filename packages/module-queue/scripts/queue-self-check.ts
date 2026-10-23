/**
 * Pembuktian Fase I: alur antrean lengkap di atas ErpClient (MemoryAdapter),
 * tanpa satu pun perubahan pada paket platform.
 *   node scripts/queue-self-check.ts
 */
import { createErpClient } from "@starter/client-sdk"
import type { Result } from "@starter/contracts"
import { QueueService } from "../src/queue-service.ts"
import type { QueueCounter, QueueTicket } from "../src/types.ts"

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(`queue-self-check gagal: ${message}`)
}
function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`queue-self-check gagal: ${result.error.message}`)
  return result.value
}

const client = createErpClient({ backend: "memory", deviceId: "queue-proof" })
const service = new QueueService(
  client.collection<QueueTicket>("queue-tickets"),
  client.collection<QueueCounter>("queue-counters"),
)

const counter = unwrap(
  await service.registerCounter({ code: "L1", name: "Loket 1", serviceCodes: ["A", "B"], active: true }),
)

const t1 = unwrap(await service.issueTicket("A"))
const t2 = unwrap(await service.issueTicket("A"))
const t3 = unwrap(await service.issueTicket("B"))
assert(t1.label === "A-001" && t2.label === "A-002", "nomor urut per layanan")
assert(t3.label === "B-001", "layanan lain mulai dari 001")

const called = unwrap(await service.callNext(counter.id))
assert(called.id === t1.id, "tiket tertua dipanggil pertama")
assert(called.status === "serving" && called.counterId === counter.id, "status serving di loket")

const invalidComplete = await service.complete(t2.id)
assert(!invalidComplete.ok, "tiket waiting tidak bisa langsung selesai")

const done = unwrap(await service.complete(t1.id))
assert(done.status === "done" && done.doneAt !== null, "tiket selesai")

const skipped = unwrap(await service.skip(t3.id))
assert(skipped.status === "skipped", "tiket bisa dilewati")

const board = await service.board()
assert(board.waiting.length === 1 && board.waiting[0]?.id === t2.id, "papan: satu menunggu")
assert(board.doneCount === 1 && board.skippedCount === 1, "papan: hitungan selesai/lewati benar")

const called2 = unwrap(await service.callNext(counter.id))
assert(called2.id === t2.id, "panggilan berikutnya mengambil A-002")
const empty = await service.callNext(counter.id)
assert(!empty.ok && empty.error.code === "queue-empty", "antrean kosong dilaporkan, bukan crash")

console.log("queue-self-check: OK (modul non-ERP antrean berjalan penuh di atas platform)")
