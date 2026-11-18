// Audit: several partial returns of one POS sale each reverse Penjualan / Kas (cumulative tags).
// Jalankan: node --import ./scripts/register-alias.mjs scripts/pos-partial-refund-self-check.ts
import assert from "node:assert/strict"

const mem = new Map<string, string>()
class StorageShim {
  getItem(k: string) { return mem.get(k) ?? null }
  setItem(k: string, v: string) { mem.set(k, String(v)) }
  removeItem(k: string) { mem.delete(k) }
  clear() { mem.clear() }
  key(i: number) { return [...mem.keys()][i] ?? null }
  get length() { return mem.size }
}
const g = globalThis as Record<string, unknown>
g.Storage = StorageShim
g.localStorage = new StorageShim()
g.sessionStorage = new StorageShim()
g.window = { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {}, localStorage: g.localStorage, location: { hostname: "localhost", search: "" } }
g.Event = class {}
g.CustomEvent = class {}

let n = 0
const ok = (cond: boolean, label: string) => {
  assert.equal(cond, true, label)
  n += 1
}

const glb = await import("../src/lib/ops-gl-bridge.ts")
const posb = await import("../src/lib/pos-finance-bridge.ts")
const cb = await import("../src/lib/cash-bank-store.ts")
const gl = await import("../src/lib/gl-store.ts")
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0

glb.postPosSaleToGl({ saleNo: "S-1", amount: 100_000, paymentKind: "cash" })
ok(glb.postPosRefundToGl({ saleNo: "S-1", amount: 30_000, paymentKind: "cash", cumulativeAmount: 30_000 }).ok, "first partial return")
ok(bal("gla_sys_sales") === 70_000, "Penjualan 70.000 after first return")
const second = glb.postPosRefundToGl({ saleNo: "S-1", amount: 20_000, paymentKind: "cash", cumulativeAmount: 50_000 })
ok(second.ok && !("skipped" in second), "second partial return is journaled (was skipped before)")
ok(bal("gla_sys_sales") === 50_000 && bal("gla_sys_cash") === 50_000, "Penjualan and Kas 50.000 after both returns")
const again = glb.postPosRefundToGl({ saleNo: "S-1", amount: 20_000, paymentKind: "cash", cumulativeAmount: 50_000 })
ok(again.ok && "skipped" in again && bal("gla_sys_sales") === 50_000, "replaying the same cumulative is a no-op")
ok(glb.postedPosRefundAmount("S-1") === 50_000, "posted refund total")

// A sale refunded once with the legacy per-sale tag, then returned further.
glb.postPosSaleToGl({ saleNo: "S-2", amount: 80_000, paymentKind: "cash" })
glb.postPosRefundToGl({ saleNo: "S-2", amount: 10_000, paymentKind: "cash" })
glb.postPosRefundToGl({ saleNo: "S-2", amount: 80_000, paymentKind: "cash", cumulativeAmount: 80_000 })
ok(glb.postedPosRefundAmount("S-2") === 80_000, "legacy 10.000 + cumulative delta 70.000 = full refund")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced")

// Kas & Bank: recorded refund withdrawals are summed per sale.
const acct = posb.ensurePosDrawerAccount()
let store = cb.loadCashBankStore()
for (const amount of [30_000, 20_000]) {
  const next = cb.recordWithdrawal(store, { accountId: acct.id, amount, memo: "POS retur/refund S-9", allowOverdraft: true })
  assert.ok(!("error" in next))
  store = next
}
cb.persistCashBankStore(store)
ok(posb.posRefundCashRecorded("S-9") === 50_000, "both partial refunds counted")
ok(posb.posRefundCashRecorded("S-99") === 0, "other sale not counted")
console.log(`pos-partial-refund self-check: ${n} checks passed`)
