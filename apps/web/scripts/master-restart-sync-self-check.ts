// Self-check: grup & kategori yang diubah di PC master tidak kembali ke data lama setelah PC
// dimatikan lalu dinyalakan (hydrate penuh dari Nest yang belum menerima perubahan itu).
// Jalankan: node --import ./scripts/register-alias.mjs scripts/master-restart-sync-self-check.ts
import assert from "node:assert/strict"
import {
  applyOpToBase,
  fieldHashes,
  mergeHydrateRows,
  mergePendingLocalRows,
  planSyncFromBase,
  type BaseSnapshot,
  type SyncRow,
} from "../src/lib/collection-sync-plan.ts"
import {
  blockSnapshotPush,
  onSnapshotGate,
  openSnapshotPush,
  resetSnapshotPushGateForTests,
  snapshotsMayDefer,
  snapshotsMayPush,
  type SnapshotGateEvent,
} from "../src/lib/snapshot-push-gate.ts"
import { localApiProbeDelayMs, probeUntilOnline } from "../src/lib/lan-status.ts"

let n = 0
const ok = async (name: string, fn: () => void | Promise<void>) => {
  await fn()
  n++
  console.log("  ✓", name)
}
const baseOf = (rows: SyncRow[]): BaseSnapshot => Object.fromEntries(rows.map((r) => [r.id, fieldHashes(r)]))
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

// Data awal toko (sudah ada di Nest master dan di cache lokal).
const seedGroups: SyncRow[] = [
  { id: "grp-umum", code: "umum", name: "Umum", active: true, system: true },
  { id: "grp-pakaian", code: "pakaian", name: "Pakaian", active: true },
  { id: "grp-aksesoris", code: "aksesoris", name: "Aksesoris", active: true },
]
const seedCategories: SyncRow[] = [
  { id: "cat-food", code: "food", name: "Makanan", groupId: "grp-umum", active: true, system: true },
  { id: "cat-merch", code: "merch", name: "Merchandise", groupId: "grp-umum", active: true, system: true },
]

/** Owner di PC master: ganti nama, nonaktifkan, hapus contoh, tambah baru. */
function ownerEdits(groups: SyncRow[], categories: SyncRow[]) {
  const g = groups
    .filter((row) => row.id !== "grp-aksesoris")
    .map((row) => (row.id === "grp-pakaian" ? { ...row, name: "Sembako" } : row))
  g.push({ id: "grp-x1", code: "minuman", name: "Minuman", active: true })
  const c = categories.map((row) =>
    row.id === "cat-merch" ? { ...row, active: false } : row.id === "cat-food" ? { ...row, groupId: "grp-x1" } : row,
  )
  c.push({ id: "cat-x2", code: "beras", name: "Beras", groupId: "grp-pakaian", active: true })
  return { groups: g, categories: c }
}

await ok("bukti bug lama: hydrate penuh mengembalikan edit & hapus master ke versi Nest", () => {
  const edited = ownerEdits(clone(seedGroups), clone(seedCategories))
  const merged = mergePendingLocalRows({ serverRows: seedGroups, localRows: edited.groups, base: baseOf(seedGroups) })
  assert.equal(merged.find((r) => r.id === "grp-pakaian")?.name, "Pakaian")
  assert.ok(merged.some((r) => r.id === "grp-aksesoris"))
})

await ok("restart master: perubahan grup & kategori yang belum sampai Nest tetap ada", () => {
  // Disk lokal (client-store.db) = hasil edit owner; Nest + basis = data lama (kirim tidak sempat jalan).
  const disk = ownerEdits(clone(seedGroups), clone(seedCategories))
  const nest = { groups: clone(seedGroups), categories: clone(seedCategories) }
  const base = { groups: baseOf(nest.groups), categories: baseOf(nest.categories) }

  // Boot berikutnya: hydrate penuh dari Nest.
  const g = mergeHydrateRows({ collection: "product_groups", serverRows: nest.groups, localRows: disk.groups, base: base.groups })
  const c = mergeHydrateRows({ collection: "product_categories", serverRows: nest.categories, localRows: disk.categories, base: base.categories })
  const byId = (rows: SyncRow[]) => new Map(rows.map((r) => [r.id, r]))
  const groups = byId(g.rows)
  const cats = byId(c.rows)
  assert.equal(groups.get("grp-pakaian")?.name, "Sembako")
  assert.equal(groups.has("grp-aksesoris"), false, "grup yang dihapus tidak hidup lagi")
  assert.equal(groups.get("grp-x1")?.name, "Minuman")
  assert.equal(cats.get("cat-merch")?.active, false)
  assert.equal(cats.get("cat-food")?.groupId, "grp-x1")
  assert.equal(cats.get("cat-x2")?.name, "Beras")
  assert.ok(g.pending > 0 && c.pending > 0, "hydrate menjadwalkan kirim ulang")

  // Basis baru = versi Nest → sync berikutnya mengirim tepat perubahan owner.
  const nextBase = { groups: baseOf(nest.groups), categories: baseOf(nest.categories) }
  const opsG = planSyncFromBase({ collection: "product_groups", rows: g.rows, base: nextBase.groups })
  assert.deepEqual(
    opsG.map((op) => `${op.kind}:${op.kind === "create" ? op.row.id : op.id}`).sort(),
    ["create:grp-x1", "remove:grp-aksesoris", "update:grp-pakaian"],
  )
  const opsC = planSyncFromBase({ collection: "product_categories", rows: c.rows, base: nextBase.categories })
  assert.equal(opsC.length, 3)

  // Nest menerima; restart sekali lagi → tetap sama, tanpa operasi tersisa.
  for (const op of opsG) applyOpToBase(nextBase.groups, op)
  const nestAfter = g.rows.map((r) => ({ ...r, updatedAt: "2026-12-14" }))
  const again = mergeHydrateRows({ collection: "product_groups", serverRows: nestAfter, localRows: g.rows, base: nextBase.groups })
  assert.equal(again.pending, 0)
  assert.deepEqual(planSyncFromBase({ collection: "product_groups", rows: again.rows, base: baseOf(nestAfter) }), [])
})

await ok("perubahan dari PC lain tetap masuk (field yang tidak diedit master ikut Nest)", () => {
  const local = clone(seedGroups).map((r) => (r.id === "grp-pakaian" ? { ...r, name: "Sembako" } : r))
  const server = clone(seedGroups).map((r) => (r.id === "grp-pakaian" ? { ...r, active: false } : r.id === "grp-aksesoris" ? { ...r, name: "Aksesori HP" } : r))
  const res = mergeHydrateRows({ collection: "product_groups", serverRows: server, localRows: local, base: baseOf(seedGroups) })
  const row = res.rows.find((r) => r.id === "grp-pakaian")
  assert.equal(row?.name, "Sembako")
  assert.equal(row?.active, false)
  assert.equal(res.rows.find((r) => r.id === "grp-aksesoris")?.name, "Aksesori HP")
})

await ok("hapus lokal kalah bila baris diubah di tempat lain; cache kosong tidak dianggap hapus semua", () => {
  const server = clone(seedGroups).map((r) => (r.id === "grp-aksesoris" ? { ...r, name: "Aksesori HP" } : r))
  const local = clone(seedGroups).filter((r) => r.id !== "grp-aksesoris")
  const res = mergeHydrateRows({ collection: "product_groups", serverRows: server, localRows: local, base: baseOf(seedGroups) })
  assert.ok(res.rows.some((r) => r.id === "grp-aksesoris"))
  const empty = mergeHydrateRows({ collection: "product_groups", serverRows: seedGroups, localRows: [], base: baseOf(seedGroups) })
  assert.equal(empty.rows.length, seedGroups.length)
  assert.equal(empty.pending, 0)
})

await ok("log append-only: baris yang dipangkas lokal tidak disembunyikan", () => {
  const logs: SyncRow[] = Array.from({ length: 5 }, (_, i) => ({ id: `log-${i}`, action: "x" }))
  const res = mergeHydrateRows({ collection: "audit_logs", serverRows: logs, localRows: logs.slice(0, 2), base: baseOf(logs), appendOnly: true })
  assert.equal(res.rows.length, 5)
})

await ok("gerbang kirim: perubahan saat boot ditahan lalu dikirim saat epoch tercek", () => {
  resetSnapshotPushGateForTests()
  const events: SnapshotGateEvent[] = []
  onSnapshotGate((e) => events.push(e))
  assert.equal(snapshotsMayPush(), false)
  assert.equal(snapshotsMayDefer(), true)
  openSnapshotPush()
  assert.equal(snapshotsMayPush(), true)
  openSnapshotPush()
  assert.deepEqual(events, ["release"], "dilepas sekali saja")
})

await ok("gerbang kirim: pemulihan/impor membuang yang ditahan (snapshot lama tidak dikirim)", () => {
  resetSnapshotPushGateForTests()
  const events: SnapshotGateEvent[] = []
  onSnapshotGate((e) => events.push(e))
  blockSnapshotPush()
  assert.equal(snapshotsMayDefer(), false)
  openSnapshotPush()
  assert.deepEqual(events, ["discard"])
})

await ok("master: API lokal lambat menyala saat cold boot → probe diulang sampai menjawab", async () => {
  let calls = 0
  const waits: number[] = []
  const online = await probeUntilOnline({
    probe: async () => ++calls >= 4,
    sleep: async (ms) => {
      waits.push(ms)
    },
    isOnline: () => false,
    maxAttempts: 10,
  })
  assert.equal(online, true)
  assert.equal(calls, 4)
  assert.deepEqual(waits, [2000, 2000, 2000, 2000])
  assert.equal(localApiProbeDelayMs(40), 15_000)
})

console.log(`master-restart-sync self-check: ${n} lulus`)
