// #194: supplier payments and paid GRs settle Utang Usaha / Kas in the GL.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/ap-gl-self-check.ts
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

const bridge = await import("../src/lib/ops-gl-bridge.ts")
const gl = await import("../src/lib/gl-store.ts")

const balanceOf = (systemId: string) => {
  const rows = gl.buildAccountRows(gl.loadGlStore())
  return rows.find((r) => r.id === systemId)?.balance ?? 0
}

ok(bridge.postGrInventoryApToGl({ grNumber: "GRN-1", amount: 100_000 }).ok, "GR posts Dr Persediaan / Cr Utang")
ok(balanceOf("gla_sys_ap") === 100_000, "AP balance after GR = 100000")

ok(bridge.postApPaymentToGl({ paymentId: "pay-1", billNumber: "BILL-1", amount: 40_000, paidFromKind: "cash" }).ok, "AP payment posts")
ok(balanceOf("gla_sys_ap") === 60_000, "AP balance reduced by payment")
ok(balanceOf("gla_sys_cash") === -40_000, "cash reduced by payment")
const again = bridge.postApPaymentToGl({ paymentId: "pay-1", billNumber: "BILL-1", amount: 40_000, paidFromKind: "cash" })
ok("skipped" in again && again.skipped === true, "same payment id is idempotent")
ok(balanceOf("gla_sys_ap") === 60_000, "no double posting")

ok(bridge.postApPaymentToGl({ paymentId: "pay-2", billNumber: "BILL-1", amount: 60_000, paidFromKind: "bank" }).ok, "second payment from bank")
ok(balanceOf("gla_sys_ap") === 0 && balanceOf("gla_sys_bank") === -60_000, "AP settled, bank reduced")

ok(bridge.postGrInventoryApToGl({ grNumber: "GRN-2", amount: 50_000 }).ok, "second GR")
ok(bridge.postGrPaidToGl({ grNumber: "GRN-2", amount: 50_000, paidFromKind: "cash" }).ok, "paid GR settles at once")
ok(balanceOf("gla_sys_ap") === 0, "paid GR leaves no AP in the GL")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger stays balanced")

// #194 AR side: invoice issue recognises Piutang/Penjualan, receipts settle into Kas or Bank.
ok(bridge.postArInvoiceToGl({ invoiceId: "inv-1", number: "INV-1", amount: 200_000 }).ok, "AR invoice posts")
ok(balanceOf("gla_sys_ar") === 200_000, "Piutang = invoice amount")
const salesBefore = balanceOf("gla_sys_sales")
const bankBefore = balanceOf("gla_sys_bank")
const invAgain = bridge.postArInvoiceToGl({ invoiceId: "inv-1", number: "INV-1", amount: 200_000 })
ok("skipped" in invAgain && invAgain.skipped === true, "invoice posting is idempotent")
ok(bridge.postArReceiptToGl({ paymentId: "rc-1", invoiceNumber: "INV-1", amount: 80_000, receivedInKind: "bank" }).ok, "receipt to bank")
ok(balanceOf("gla_sys_ar") === 120_000, "Piutang reduced by receipt")
ok(bridge.postArReceiptToGl({ paymentId: "rc-2", invoiceNumber: "INV-1", amount: 120_000, receivedInKind: "cash" }).ok, "receipt to cash")
ok(balanceOf("gla_sys_ar") === 0, "Piutang fully settled")
const rcAgain = bridge.postArReceiptToGl({ paymentId: "rc-1", invoiceNumber: "INV-1", amount: 80_000, receivedInKind: "bank" })
ok("skipped" in rcAgain && rcAgain.skipped === true, "receipt posting is idempotent")
ok(balanceOf("gla_sys_bank") - bankBefore === 80_000, "bank received 80000")
ok(salesBefore === balanceOf("gla_sys_sales"), "receipts do not touch Penjualan")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger stays balanced after AR")
console.log(`ap-gl-self-check: ${n} checks passed`)
