// Epoch restore: cache master yang lebih tua dibuang, outbox nota tidak.
import assert from "node:assert/strict"
import {
  formatRestoreFailure,
  isStaleEpochMessage,
  keysToDropForEpoch,
  shouldDropForEpoch,
} from "../src/lib/db-epoch.ts"

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log("  ✓", name)
}

const collections = new Set(["starter.inventory", "starter.procurement.gr", "starter.finance.gl"])

ok("master epoch 1 dan klien belum punya epoch → jangan buang cache", () => {
  assert.equal(shouldDropForEpoch(null, 1), false)
})

ok("setelah restore/impor (epoch naik) cache lama dibuang", () => {
  assert.equal(shouldDropForEpoch(1, 2), true)
  assert.equal(shouldDropForEpoch(null, 2), true)
  assert.equal(shouldDropForEpoch(2, 2), false)
})

ok("snapshot master dibuang, outbox nota tetap", () => {
  const drop = keysToDropForEpoch(
    [
      "starter.inventory",
      "starter.bridge.base.inventory",
      "starter.sync.live-cursor",
      "starter.pos.sales",
      "starter.pos.master-outbox",
      "starter.pos.master-outbox-dead",
      "starter.pos.sale-sequence",
      "starter.lan.device-token",
      "starter.auth.session",
    ],
    collections,
  )
  assert.deepEqual(drop.sort(), ["starter.bridge.base.inventory", "starter.inventory", "starter.pos.sales", "starter.sync.live-cursor"].sort())
})

ok("toast gagal memakai ok/error, bukan pesan sukses", () => {
  assert.match(formatRestoreFailure({ ok: false, error: "file terkunci" } as { error: string }), /file terkunci/)
  assert.match(formatRestoreFailure({ error: "beda", manifest: { mismatches: ["inventory: backup 2 vs database 9"] } }), /inventory/)
  assert.equal(isStaleEpochMessage("stale-epoch: Epoch database basi"), true)
})

console.log(`db-epoch: ${n} ok`)
