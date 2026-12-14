// Self-check: one refused row must not keep the other rows (new items from a GR) off the master.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/collection-batch-send-self-check.ts
import assert from "node:assert/strict"
import { sendOpsInBatches, type BatchSendDeps } from "../src/lib/collection-batch-send.ts"

type Op = { id: string; kind: "create" | "update" | "remove" }

let n = 0
const ok = async (name: string, fn: () => Promise<void>) => { await fn(); n++; console.log("  ✓", name) }

const forbidden = (msg: string) => Object.assign(new Error(`batch inventory: ${msg} (403)`), { status: 403 })

/** Fake master: refuses the whole request if it holds a refused op (like the batch ACL). */
function master(opts: { wholeBatchRefuse?: (op: Op) => boolean; rowRefuse?: (op: Op) => string | null; offline?: boolean }) {
  const accepted: string[] = []
  let requests = 0
  const deps: BatchSendDeps<Op> = {
    send: async (batch) => {
      requests++
      if (opts.offline) throw new Error("fetch failed")
      if (opts.wholeBatchRefuse && batch.some(opts.wholeBatchRefuse)) {
        throw forbidden("Data inventory hanya bisa dihapus dari PC master")
      }
      return {
        results: batch.map((op) => {
          const err = opts.rowRefuse?.(op) ?? null
          return err ? { ok: false, error: err } : { ok: true }
        }),
      }
    },
    sendSequential: async () => assert.fail("no sequential fallback expected"),
    onAccepted: (op) => void accepted.push(op.id),
    idOf: (op) => op.id,
    isCreate: (op) => op.kind === "create",
    isTooLarge: () => false,
    isForbidden: (e) => /\b403\b/.test(String((e as Error)?.message)),
    isLoginWide: (m) => /Pembelian \(PO\/GR\)|wajib login/i.test(m),
  }
  return { deps, accepted, requests: () => requests }
}

await ok("baris yang ditolak per-baris tidak menahan baris lain atau batch berikutnya", async () => {
  const m = master({ rowRefuse: (op) => (op.id === "old-deleted" ? "Baris inventory/old-deleted sudah dihapus" : null) })
  const failures = await sendOpsInBatches(
    [[{ id: "old-deleted", kind: "update" }, { id: "new-a", kind: "create" }], [{ id: "new-b", kind: "create" }]],
    m.deps,
  )
  assert.deepEqual(m.accepted, ["new-a", "new-b"])
  assert.deepEqual(failures, [{ id: "old-deleted", error: "Baris inventory/old-deleted sudah dihapus" }])
})

await ok("batch ditolak utuh (403) dipecah sampai baris penyebabnya terisolasi", async () => {
  const ops: Op[] = [
    { id: "new-1", kind: "create" },
    { id: "price-1", kind: "update" },
    { id: "gone", kind: "remove" },
    { id: "new-2", kind: "create" },
  ]
  const m = master({ wholeBatchRefuse: (op) => op.kind === "remove" })
  const failures = await sendOpsInBatches([ops], m.deps)
  assert.deepEqual(m.accepted.sort(), ["new-1", "new-2", "price-1"])
  assert.deepEqual(failures.map((f) => f.id), ["gone"])
  assert.match(failures[0]!.error, /dihapus dari PC master/)
})

await ok("batch tanpa item baru yang ditolak utuh tidak dipecah (hemat request)", async () => {
  const m = master({ wholeBatchRefuse: () => true })
  const failures = await sendOpsInBatches([[{ id: "u1", kind: "update" }, { id: "u2", kind: "update" }]], m.deps)
  assert.equal(m.requests(), 1)
  assert.deepEqual(failures.map((f) => f.id), ["u1", "u2"])
})

await ok("penolakan untuk seluruh login (GR tanpa manager) tidak dipecah", async () => {
  const deps = master({}).deps
  let requests = 0
  const failures = await sendOpsInBatches([[{ id: "gr1", kind: "create" }, { id: "gr2", kind: "create" }]], {
    ...deps,
    send: async () => {
      requests++
      throw forbidden("Pembelian (PO/GR) dari PC kasir hanya bisa diposting oleh login Admin, Pemilik, atau Manager")
    },
  })
  assert.equal(requests, 1)
  assert.equal(failures.length, 2)
})

await ok("master tidak terjangkau: error dilempar (tidak ada yang dianggap terkirim)", async () => {
  const m = master({ offline: true })
  await assert.rejects(sendOpsInBatches([[{ id: "a", kind: "create" }], [{ id: "b", kind: "create" }]], m.deps), /fetch failed/)
  assert.deepEqual(m.accepted, [])
  assert.equal(m.requests(), 1, "stops at the first network error")
})

console.log(`collection-batch-send self-check: ${n} lulus`)
