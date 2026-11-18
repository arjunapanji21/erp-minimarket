// Audit: a delivered sales order books HPP / Persediaan at cost, once.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/sales-order-cogs-self-check.ts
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

const inv = await import("../src/lib/inventory-store.ts")
const val = await import("../src/lib/valuation-store.ts")
const so = await import("../src/lib/sales-order-store.ts")
const gl = await import("../src/lib/gl-store.ts")
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0

inv.persistInventory([{ id: "itm1", sku: "BRS-5", name: "Beras 5kg", unit: "pcs", quantity: 20, conversions: [], sellPrice: 80_000, category: "Umum", status: "active", updatedAt: "2026-11-01" } as any])
val.persistValuationCostPatch({ itm1: 65_000 })
const order = so.createSalesOrder({
  number: "SO-1", date: "2026-11-10", deliveryDate: "2026-11-12", customerName: "Warung Bu Sri", company: "",
  paymentStatus: "unpaid", currency: "IDR", discountPercent: 0, taxPercent: 0,
  lines: [{ itemId: "itm1", sku: "BRS-5", description: "Beras 5kg", quantity: 3, unit: "pcs", unitPrice: 80_000, discountPercent: 0 }],
})
assert.ok(!("error" in order))
let store: any = { orders: [order] }
store = so.confirmSalesOrder(store, order.id)
assert.ok(!("error" in store))
store = so.markDelivered(store, order.id)
assert.ok(!("error" in store))
ok(inv.loadInventory()[0].quantity === 17, "stock −3")
ok(bal("gla_sys_cogs") === 195_000 && bal("gla_sys_inventory") === -195_000, "Dr HPP / Cr Persediaan 3 × 65.000")
const again = so.updateFulfillment(store, order.id, {}, "paid")
assert.ok(!("error" in again))
ok(bal("gla_sys_cogs") === 195_000, "no second COGS journal")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced")
console.log(`sales-order-cogs self-check: ${n} checks passed`)
