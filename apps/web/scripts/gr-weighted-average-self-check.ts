// #253 A6: posting a goods receipt updates HPP with a moving weighted average; reversal unwinds it.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/gr-weighted-average-self-check.ts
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
const grs = await import("../src/lib/gr-store.ts")
const val = await import("../src/lib/valuation-store.ts")

// Pure helpers.
ok(val.movingAverageCost(100, 10_000, 10, 120_000) === 10_181.82, "100 @10.000 + 10 @12.000 → 10.181,82")
ok(val.movingAverageCost(0, 10_000, 10, 120_000) === 12_000, "no stock → incoming cost")
ok(val.movingAverageCost(-5, 10_000, 10, 120_000) === 12_000, "negative stock → incoming cost")
ok(val.movingAverageCost(50, 0, 10, 120_000) === 12_000, "unknown cost → incoming cost")
ok(val.unwindMovingAverageCost(100, 10_181.82, 10, 120_000) === 10_000, "unwind restores previous cost")
ok(val.unwindMovingAverageCost(0, 12_000, 10, 120_000) === 12_000, "unwind with nothing left keeps cost")

inv.persistInventory([{
  id: "itm_wa_1", sku: "WA-1", name: "Minyak 1L", unit: "pcs", quantity: 100, conversions: [],
  sellPrice: 15_000, category: "Umum", status: "active", updatedAt: "2026-11-01",
} as any])
const item = inv.loadInventory()[0]
val.persistValuationCostPatch({ [item.id]: 10_000 })
const costOf = () => val.unitCostFor(val.loadValuationStore(), item)

const created = grs.createGoodsReceipt({
  number: "GR-WA1", poId: "", poNumber: "", vendor: "PT Pemasok", date: "2026-11-10", purchaseTaxMode: "none",
  lines: [{ poLineId: "", description: item.name, unit: item.unit, orderedQty: 0, receivedQty: 10, itemId: item.id, sku: item.sku, unitCost: 12_000 }],
} as any)
assert.ok(!("error" in created))
const posted = grs.postGoodsReceipt({ receipts: [created] }, created.id)
assert.ok(!("error" in posted), JSON.stringify(posted))
grs.persistGrStore(posted.store)
ok(costOf() === 10_181.82, `helper HPP is the weighted average (got ${costOf()})`)
const qty = inv.loadInventory().find((i) => i.id === item.id)!.quantity
ok(Math.round(qty * costOf()) === 1_120_000, "average helper = 1.000.000 + 120.000")
// Owner policy: the GR movement carries its ACTUAL cost so the master creates a FIFO layer at
// 12.000 — the average above is a display helper only.
const mvs = (await import("../src/lib/movement-store.ts")).loadMovementStore().movements
const grIn = mvs.find((m) => m.type === "purchase_in" && m.refNumber === "GR-WA1")
ok(grIn?.unitCost === 12_000, `purchase_in carries the actual GR cost for the FIFO layer (got ${grIn?.unitCost})`)

const { reverseGoodsReceiptFully } = await import("../src/lib/gr-reversal.ts")
const reversed = reverseGoodsReceiptFully(posted.store, created.id, { by: "Tester" })
assert.ok(reversed.ok, JSON.stringify(reversed))
ok(costOf() === 10_000, `reversal restores previous HPP (got ${costOf()})`)

console.log(`gr-weighted-average self-check: ${n} checks passed`)
