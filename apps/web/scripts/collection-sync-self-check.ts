// Self-check B31/B24-audit: rencana sync dari basis (tanpa GET koleksi) + log append-only.
// Jalankan: node scripts/collection-sync-self-check.ts
import assert from "node:assert/strict"
import {
  applyOpToBase,
  applyRemoteChanges,
  fieldHashes,
  mergePendingLocalRows,
  planSyncDirtyFromBase,
  planSyncFromBase,
  type BaseSnapshot,
} from "../src/lib/collection-sync-plan.ts"

let n = 0
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("  ✓", name) }
const baseOf = (rows: Array<Record<string, unknown> & { id: string }>): BaseSnapshot =>
  Object.fromEntries(rows.map((r) => [r.id, fieldHashes(r)]))

const server = [
  { id: "a", name: "Teh", price: 3000, quantity: 10, updatedAt: "2026-01-01" },
  { id: "b", name: "Kopi", price: 5000, quantity: 4, updatedAt: "2026-01-01" },
]

ok("tanpa perubahan → nol operasi (tidak ada upload ulang koleksi)", () => {
  assert.deepEqual(planSyncFromBase({ collection: "inventory", rows: server, base: baseOf(server) }), [])
})

ok("hanya field yang diubah lokal yang dikirim; qty inventory tidak pernah ditimpa", () => {
  const local = [{ ...server[0], price: 3500, quantity: 99 }, server[1]]
  const ops = planSyncFromBase({ collection: "inventory", rows: local, base: baseOf(server) })
  assert.deepEqual(ops, [{ kind: "update", id: "a", patch: { price: 3500 } }])
})

ok("baris baru → create; baris yang dihapus lokal → remove", () => {
  const local = [server[0], { id: "c", name: "Gula", price: 12000 }]
  const ops = planSyncFromBase({ collection: "inventory", rows: local, base: baseOf(server) })
  assert.deepEqual(ops.map((o) => `${o.kind}:${"id" in o ? o.id : o.row.id}`).sort(), ["create:c", "remove:b"])
})

ok("audit log append-only: entri yang dipangkas lokal TIDAK dihapus di master", () => {
  const logs = Array.from({ length: 600 }, (_, i) => ({ id: `log-${i}`, at: String(i), action: "x" }))
  const trimmed = logs.slice(0, 500)
  const ops = planSyncFromBase({ collection: "audit_logs", rows: trimmed, base: baseOf(logs), appendOnly: true })
  assert.equal(ops.length, 0)
  const withNew = [{ id: "log-new", at: "999", action: "login" }, ...trimmed]
  const ops2 = planSyncFromBase({ collection: "audit_logs", rows: withNew, base: baseOf(logs), appendOnly: true })
  assert.deepEqual(ops2.map((o) => o.kind), ["create"])
})

ok("stock_movements: transfer boleh dihapus, mutasi stok tidak", () => {
  const rows = [
    { id: "t1", _kind: "transfer", status: "draft" },
    { id: "m1", _kind: "movement", qty: 5 },
  ]
  const ops = planSyncFromBase({
    collection: "stock_movements",
    rows: [],
    base: baseOf(rows),
    appendOnly: { removableKinds: ["transfer"] },
  })
  assert.deepEqual(ops, [{ kind: "remove", id: "t1" }])
})

ok("basis diperbarui per op → sync kedua idempoten", () => {
  const base = baseOf(server)
  const local = [{ ...server[0], price: 3500 }, server[1], { id: "c", name: "Gula" }]
  for (const op of planSyncFromBase({ collection: "inventory", rows: local, base })) applyOpToBase(base, op)
  assert.deepEqual(planSyncFromBase({ collection: "inventory", rows: local, base }), [])
})

ok("hydrate mempertahankan baris lokal yang belum tersinkron, membuang yang dihapus perangkat lain", () => {
  const prevBase = baseOf(server)
  const local = [{ id: "pending-1", name: "Baru offline" }, ...server]
  // server: b sudah dihapus perangkat lain
  const merged = mergePendingLocalRows({ serverRows: [server[0]], localRows: local, base: prevBase })
  assert.deepEqual(merged.map((r) => r.id), ["pending-1", "a"])
  assert.deepEqual(mergePendingLocalRows({ serverRows: [server[0]], localRows: local, base: null }).map((r) => r.id), ["a"])
})

ok("20k item tanpa perubahan direncanakan < 400 ms", () => {
  const big = Array.from({ length: 20000 }, (_, i) => ({ id: `itm-${i}`, sku: `SKU-${i}`, name: `Item ${i}`, sellPrice: 1000 + i, quantity: i, unit: "pcs", category: "Umum" }))
  const base = baseOf(big)
  const t = performance.now()
  const ops = planSyncFromBase({ collection: "inventory", rows: big, base })
  const ms = performance.now() - t
  console.log(`    (rencana 20k item: ${ms.toFixed(0)} ms)`)
  assert.equal(ops.length, 0)
  assert.ok(ms < 400)
})

ok("perubahan master diterapkan: harga baru, qty server, edit lokal pending tetap", () => {
  const base = baseOf(server)
  const local = [{ ...server[0], name: "Teh Manis (edit lokal)" }, server[1]]
  const res = applyRemoteChanges({
    collection: "inventory",
    localRows: local,
    base,
    changes: [
      { entityId: "a", operation: "update", payload: { ...server[0], price: 3200, quantity: 7, version: 3 } },
      { entityId: "c", operation: "insert", payload: { id: "c", name: "Susu", price: 8000, quantity: 1 } },
      { entityId: "b", operation: "delete", payload: { ...server[1], deletedAt: "2026-01-02" } },
    ],
  })
  assert.deepEqual(res.rows.map((r) => r.id), ["a", "c"])
  assert.equal(res.rows[0].price, 3200)
  assert.equal(res.rows[0].quantity, 7)
  assert.equal(res.rows[0].name, "Teh Manis (edit lokal)")
  assert.equal(res.base.b, undefined)
  // Basis = versi server → edit lokal nama tetap terkirim, harga tidak dikirim balik.
  const ops = planSyncFromBase({ collection: "inventory", rows: res.rows, base: res.base })
  assert.deepEqual(ops, [{ kind: "update", id: "a", patch: { name: "Teh Manis (edit lokal)" } }])
})

ok("20k item: terapkan 50 perubahan < 300 ms", () => {
  const big = Array.from({ length: 20000 }, (_, i) => ({ id: `itm-${i}`, name: `Item ${i}`, sellPrice: 1000 + i, quantity: i }))
  const base = baseOf(big)
  const changes = Array.from({ length: 50 }, (_, i) => ({ entityId: `itm-${i * 7}`, operation: "update", payload: { ...big[i * 7], sellPrice: 1 } }))
  const t = performance.now()
  const res = applyRemoteChanges({ collection: "inventory", localRows: big, base, changes })
  const ms = performance.now() - t
  console.log(`    (terapkan 50 perubahan ke 20k item: ${ms.toFixed(0)} ms)`)
  assert.equal(res.rows.length, 20000)
  assert.equal(res.rows[7].sellPrice, 1)
  assert.ok(ms < 300)
})

ok("dirty plan: 28k base + 1 upsert → 1 op (tanpa scan penuh)", () => {
  const big = Array.from({ length: 28000 }, (_, i) => ({
    id: `itm-${i}`,
    name: `Item ${i}`,
    sellPrice: 1000 + i,
    quantity: i,
  }))
  const base = baseOf(big)
  const rowsById = new Map(big.map((r) => [r.id, r]))
  rowsById.set("itm-7", { ...big[7]!, sellPrice: 42 })
  const t = performance.now()
  const ops = planSyncDirtyFromBase({
    collection: "inventory",
    rowsById,
    base,
    upsertIds: ["itm-7"],
    deletedIds: [],
  })
  const ms = performance.now() - t
  console.log(`    (dirty plan 1/28k: ${ms.toFixed(1)} ms)`)
  assert.deepEqual(ops, [{ kind: "update", id: "itm-7", patch: { sellPrice: 42 } }])
  assert.ok(ms < 50)
})

ok("dirty plan: delete-only → 1 remove", () => {
  const rows = [
    { id: "a", name: "Teh", sellPrice: 1 },
    { id: "b", name: "Kopi", sellPrice: 2 },
  ]
  const ops = planSyncDirtyFromBase({
    collection: "inventory",
    rowsById: new Map([["a", rows[0]!]]),
    base: baseOf(rows),
    upsertIds: [],
    deletedIds: ["b"],
  })
  assert.deepEqual(ops, [{ kind: "remove", id: "b" }])
})

console.log(`collection-sync self-check: ${n} lulus`)
