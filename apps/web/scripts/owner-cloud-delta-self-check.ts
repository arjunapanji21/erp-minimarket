/**
 * Selisih cloud owner: baris sama tidak dikirim, ubahan dikirim,
 * ledger tidak menghapus riwayat yang sudah lepas dari cache lokal.
 * Jalankan: node scripts/owner-cloud-delta-self-check.ts
 */
import assert from "node:assert/strict"
import {
  chunkOwnerCloudRows,
  diffOwnerCloudRows,
  ownerCloudAllowsDelete,
  ownerCloudMonthOk,
  ownerCloudRev,
  withOwnerCloudRev,
} from "../src/lib/owner-cloud-delta.ts"

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log("  ✓", name)
}

ok("rev stabil dan berubah bila isi berubah", () => {
  const a = ownerCloudRev({ id: "1", name: "Gula", quantity: 2 })
  const b = ownerCloudRev({ quantity: 2, name: "Gula", id: "1" })
  const c = ownerCloudRev({ id: "1", name: "Gula", quantity: 3 })
  assert.equal(a, b)
  assert.notEqual(a, c)
})

ok("baris yang rev-nya sama tidak diunggah", () => {
  const row = withOwnerCloudRev({ id: "sku-1", name: "Gula", quantity: 4 })
  const diff = diffOwnerCloudRows([row], { "sku-1": row.rev }, true)
  assert.equal(diff.upserts.length, 0)
  assert.deepEqual(diff.deleteIds, [])
})

ok("kuantitas berubah ikut terkirim", () => {
  const before = withOwnerCloudRev({ id: "sku-1", quantity: 4 })
  const after = withOwnerCloudRev({ id: "sku-1", quantity: 1 })
  const diff = diffOwnerCloudRows([after], { "sku-1": before.rev }, true)
  assert.equal(diff.upserts.length, 1)
  assert.equal(diff.upserts[0]?.quantity, 1)
})

ok("SKU yang hilang di master dihapus di cloud", () => {
  const diff = diffOwnerCloudRows([], { "sku-lama": "abc" }, true)
  assert.deepEqual(diff.deleteIds, ["sku-lama"])
})

ok("nota lama tidak dihapus hanya karena lepas dari cache", () => {
  assert.equal(ownerCloudAllowsDelete("sales"), false)
  const diff = diffOwnerCloudRows([], { "sale-lama": "abc" }, false)
  assert.deepEqual(diff.deleteIds, [])
})

ok("bulan dan potongan", () => {
  assert.equal(ownerCloudMonthOk("2026-11"), true)
  assert.equal(ownerCloudMonthOk("2026-11-06"), false)
  assert.equal(chunkOwnerCloudRows([1, 2, 3, 4], 3).length, 2)
})

console.log(`owner-cloud-delta: ${n} ok`)
