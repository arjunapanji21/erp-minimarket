/**
 * Pembersihan salinan lama klien jarak jauh: hanya koleksi back-office tanpa baris tertunda,
 * dan nota/kas/shift hanya dipangkas bila master sudah mengonfirmasi dan bukan shift terbuka.
 * Jalankan: node scripts/remote-cache-purge-self-check.ts
 */
import assert from "node:assert/strict"
import { REMOTE_PURGE_COLLECTIONS, planCollectionPurge, planWorkingSetPrune } from "../src/lib/remote-cache-purge.ts"

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log(`  ok  ${name}`)
}

const keys = new Map<string, string>([
  ["vendors", "starter.procurement.vendors"],
  ["cash_bank", "starter.finance.cash-banks"],
  ["gl", "starter.finance.gl"],
  ["inventory", "starter.inventory"],
  ["members", "starter.pos.members"],
  ["audit_logs", "starter.settings.audit-logs"],
])

ok("hanya koleksi back-office yang dibersihkan; paket kasir, audit, dan akun tidak disentuh", () => {
  const plan = planCollectionPurge({ storageKeys: keys, pendingCollections: new Set(), queuedCollections: new Set() })
  assert.deepEqual(plan.purged.sort(), ["cash_bank", "gl", "vendors"])
  assert.ok(plan.removeKeys.includes("starter.finance.cash-banks"))
  assert.ok(plan.removeKeys.includes("starter.bridge.base.cash_bank"), "basis sync ikut dibersihkan")
  for (const kept of ["inventory", "members", "audit_logs"]) {
    assert.ok(!REMOTE_PURGE_COLLECTIONS.includes(kept as never), kept)
    assert.ok(!plan.removeKeys.some((k) => k.includes(kept === "inventory" ? "starter.inventory" : kept)), kept)
  }
})

ok("stock_taking (riwayat stok opname) tidak ikut dibersihkan", () => {
  assert.ok(!REMOTE_PURGE_COLLECTIONS.includes("stock_taking" as never))
  const withTaking = new Map(keys).set("stock_taking", "starter.inventory.stock-taking")
  const plan = planCollectionPurge({ storageKeys: withTaking, pendingCollections: new Set(), queuedCollections: new Set() })
  assert.ok(!plan.purged.includes("stock_taking"))
  assert.ok(!plan.removeKeys.includes("starter.inventory.stock-taking"))
  assert.ok(!plan.removeKeys.includes("starter.bridge.base.stock_taking"))
})

ok("koleksi dengan baris belum terkonfirmasi (ledger) atau sedang mengantre ditunda", () => {
  const plan = planCollectionPurge({
    storageKeys: keys,
    pendingCollections: new Set(["cash_bank"]),
    queuedCollections: new Set(["gl"]),
  })
  assert.deepEqual(plan.purged, ["vendors"])
  assert.deepEqual(plan.deferred.sort(), ["cash_bank", "gl"])
  assert.ok(!plan.removeKeys.includes("starter.finance.cash-banks"))
})

type Sale = { id: string; shiftId: string }
const sales: Sale[] = [
  { id: "a", shiftId: "OLD" }, // terkonfirmasi, shift lama → boleh dibuang
  { id: "b", shiftId: "OLD" }, // belum terkonfirmasi → tetap
  { id: "c", shiftId: "OPEN" }, // shift terbuka → tetap walau terkonfirmasi
  { id: "d", shiftId: "OLD" }, // terkonfirmasi tapi masih di antrean/dead → tetap
]
const confirmed = new Set(["a", "c", "d"])

ok("working set: shift terbuka + belum terkonfirmasi + masih di antrean dipertahankan", () => {
  const out = planWorkingSetPrune({
    rows: sales,
    idOf: (s) => s.id,
    shiftOf: (s) => s.shiftId,
    openShiftId: "OPEN",
    confirmed: (id) => confirmed.has(id),
    pending: new Set(["d"]),
  })
  assert.deepEqual(out.keep.map((s) => s.id), ["b", "c", "d"])
  assert.equal(out.dropped, 1)
})

ok("tanpa shift terbuka: hanya yang terkonfirmasi & tidak tertunda yang dibuang; tak ada konfirmasi = tak ada yang dibuang", () => {
  const some = planWorkingSetPrune({ rows: sales, idOf: (s) => s.id, shiftOf: (s) => s.shiftId, openShiftId: null, confirmed: (id) => confirmed.has(id), pending: new Set() })
  assert.deepEqual(some.keep.map((s) => s.id), ["b"])
  const none = planWorkingSetPrune({ rows: sales, idOf: (s) => s.id, shiftOf: (s) => s.shiftId, openShiftId: null, confirmed: () => false, pending: new Set() })
  assert.equal(none.dropped, 0)
  assert.equal(none.keep.length, sales.length)
})

console.log(`remote-cache-purge self-check: ${n} lulus`)
process.exit(0)
