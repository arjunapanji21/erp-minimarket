// Self-check: durable "not yet at the master" ledger for cashier-PC collection writes.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/collection-sync-ledger-self-check.ts
import assert from "node:assert/strict"
import {
  LEDGER_MAX_IDS,
  LEDGER_STUCK_AFTER_MS,
  ledgerAdd,
  ledgerConfirm,
  ledgerDrop,
  ledgerFail,
  ledgerHint,
  ledgerSettleFull,
  stuckLedgerEntries,
  type Ledger,
} from "../src/lib/collection-sync-ledger.ts"

let n = 0
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("  ✓", name) }

ok("item baru dari GR tercatat sampai master mengonfirmasi", () => {
  let l: Ledger = {}
  l = ledgerAdd(l, "inventory", { upsertIds: ["new-item", "old-item"] }, 1000)
  assert.deepEqual(l.inventory?.upsertIds, ["new-item", "old-item"])
  assert.equal(l.inventory?.since, 1000)
  l = ledgerAdd(l, "inventory", { upsertIds: ["new-item"] }, 5000)
  assert.equal(l.inventory?.since, 1000, "since = first pending time")
  assert.equal(l.inventory?.upsertIds.length, 2, "idempotent")
  l = ledgerConfirm(l, "inventory", ["old-item"])
  assert.deepEqual(l.inventory?.upsertIds, ["new-item"])
  l = ledgerConfirm(l, "inventory", ["new-item"])
  assert.equal(l.inventory, undefined, "entry gone once everything is confirmed")
})

ok("baris yang ditolak master tetap ada dengan alasannya; yang lain lolos", () => {
  let l: Ledger = ledgerAdd({}, "inventory", { upsertIds: ["a", "b", "c"] }, 0)
  l = ledgerConfirm(l, "inventory", ["a", "c"])
  l = ledgerFail(l, "inventory", "Baris inventory/b sudah dihapus", 10, [{ id: "b", error: "Baris inventory/b sudah dihapus" }])
  assert.deepEqual(l.inventory?.upsertIds, ["b"])
  assert.equal(l.inventory?.rowErrors?.b, "Baris inventory/b sudah dihapus")
  assert.equal(l.inventory?.lastAttemptAt, 10)
  l = ledgerConfirm(l, "inventory", ["b"])
  assert.equal(l.inventory, undefined)
})

ok("gagal jaringan tidak menghapus apa pun", () => {
  let l: Ledger = ledgerAdd({}, "goods_receipts", { upsertIds: ["gr1"] }, 0)
  l = ledgerFail(l, "goods_receipts", "fetch failed", 50)
  assert.deepEqual(l.goods_receipts?.upsertIds, ["gr1"])
  assert.equal(l.goods_receipts?.lastError, "fetch failed")
  assert.deepEqual(ledgerFail({}, "x", "e", 1), {}, "no entry = nothing to fail")
})

ok("upsert setelah delete (dan sebaliknya) — jenis terakhir menang", () => {
  let l: Ledger = ledgerAdd({}, "members", { deletedIds: ["m1"] }, 0)
  l = ledgerAdd(l, "members", { upsertIds: ["m1"] }, 1)
  assert.deepEqual(l.members?.upsertIds, ["m1"])
  assert.deepEqual(l.members?.deletedIds, [])
  assert.deepEqual(ledgerHint(l.members!), { upsertIds: ["m1"], deletedIds: [] })
})

ok("rencana penuh yang sukses: hanya baris ditahan/ditolak yang tersisa", () => {
  let l: Ledger = ledgerAdd({}, "inventory", { upsertIds: ["a", "b", "held"] }, 0)
  l = ledgerSettleFull(l, "inventory", ["held"])
  assert.deepEqual(l.inventory?.upsertIds, ["held"])
  l = ledgerSettleFull(l, "inventory", [])
  assert.equal(l.inventory, undefined)
})

ok("terlalu banyak id: tandai overflow → kirim ulang memakai rencana penuh", () => {
  const many = Array.from({ length: LEDGER_MAX_IDS + 5 }, (_, i) => `id-${i}`)
  let l: Ledger = ledgerAdd({}, "inventory", { upsertIds: many }, 0)
  assert.equal(l.inventory?.overflow, true)
  assert.ok((l.inventory?.upsertIds.length ?? 0) <= LEDGER_MAX_IDS)
  assert.equal(ledgerHint(l.inventory!), null)
  l = ledgerConfirm(l, "inventory", l.inventory!.upsertIds)
  assert.ok(l.inventory, "overflow entry kept until a full plan settles it")
  l = ledgerSettleFull(l, "inventory", [])
  assert.equal(l.inventory, undefined)
})

ok("daftar macet: hanya yang lebih lama dari ambang, baris ditolak lebih dulu", () => {
  let l: Ledger = ledgerAdd({}, "inventory", { upsertIds: ["a", "b", "c", "d"] }, 0)
  l = ledgerFail(l, "inventory", "x", 1, [{ id: "d", error: "ditolak" }])
  l = ledgerAdd(l, "members", { upsertIds: ["m"] }, LEDGER_STUCK_AFTER_MS)
  const stuck = stuckLedgerEntries(l, LEDGER_STUCK_AFTER_MS + 1)
  assert.deepEqual(stuck.map((s) => s.collection), ["inventory"], "members is too recent")
  assert.equal(stuck[0]!.count, 4)
  assert.deepEqual(stuck[0]!.sampleIds, ["d", "a", "b"])
})

ok("drop (database master dipulihkan) menghapus koleksi", () => {
  const l = ledgerAdd({}, "inventory", { upsertIds: ["a"] }, 0)
  assert.deepEqual(ledgerDrop(l, "inventory"), {})
  assert.equal(ledgerDrop(l, "none"), l)
})

console.log(`collection-sync-ledger self-check: ${n} lulus`)
