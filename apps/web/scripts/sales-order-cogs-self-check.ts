// Audit: a delivered sales order books HPP / Persediaan at FIFO cost from the master, once.
// The moving-average helper (65.000) must not be used (#253 owner policy).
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
const fifo = await import("../src/lib/fifo-cost-client.ts")
// Fake master: the FIFO layers hold 2 @ 58.000 then 10 @ 62.000 → 3 units out = 178.000.
let masterUp = false
const seen: string[] = []
fifo.setFifoApplier(async (movements) => {
  if (!masterUp) throw new Error("Failed to fetch")
  return movements.map((m) => {
    seen.push(m.id)
    return { id: m.id, status: "applied", value: m.type === "sales_out" && m.quantity === 3 ? -178_000 : 0 }
  })
})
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
await fifo.flushFifoJournals()
ok(bal("gla_sys_cogs") === 0 && fifo.pendingFifoJournalCount() === 1, "master offline: nothing booked at an estimated cost, journal stays queued")
masterUp = true
await fifo.flushFifoJournals()
ok(bal("gla_sys_cogs") === 178_000 && bal("gla_sys_inventory") === -178_000, `Dr HPP / Cr Persediaan at FIFO 178.000, not average 195.000 (got ${bal("gla_sys_cogs")})`)
ok(fifo.pendingFifoJournalCount() === 0, "queue drained")
const again = so.updateFulfillment(store, order.id, {}, "paid")
assert.ok(!("error" in again))
await fifo.flushFifoJournals()
ok(bal("gla_sys_cogs") === 178_000, "no second COGS journal")
// A replayed entry (e.g. crash after posting) is idempotent through the GL tag.
fifo.queueFifoJournal({ kind: "so-cogs", id: "replay", orderId: order.id, orderNumber: "SO-1", date: "2026-11-12", movements: [{ id: seen[0], type: "sales_out", quantity: 3 } as any] })
await fifo.flushFifoJournals()
ok(bal("gla_sys_cogs") === 178_000, "replayed FIFO journal is not posted twice")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced")
console.log(`sales-order-cogs self-check: ${n} checks passed`)
