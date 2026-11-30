// #253 B4 edge case: a POS void / return whose units filled another sale's negative stock posts the
// master's correction once as `[FIFO-MINUS <saleNo> <key>]`. Also pins the estimated-cost (B5)
// return rule: the COGS reversal uses the sale's unitCost (drawn FIFO + estimate, pro rata).
// Jalankan: node --import ./scripts/register-alias.mjs scripts/pos-fifo-correction-self-check.ts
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

const fin = await import("../src/lib/pos-finance-bridge.ts")
const gl = await import("../src/lib/gl-store.ts")
const sync = await import("../src/lib/pos-master-sync.ts")
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0
const journals = (needle: string) => gl.loadGlStore().journals.filter((j) => (j.memo ?? "").includes(needle))

// Master row → client record keeps the corrections and review reasons.
const coerced = sync.coercePosSale({
  id: "s1", saleNo: "S-1", status: "voided", completedAt: "2026-11-20T10:00:00.000Z", total: 40, lines: [],
  fifoCorrections: [{ key: "voided", amount: -8, date: "2026-11-21" }, { key: 5 }],
  reviewReasons: ["stok-kurang:item-a"],
})
ok(coerced?.fifoCorrections?.length === 1 && coerced.fifoCorrections[0].amount === -8, "coerce keeps valid corrections only")
ok(coerced?.reviewReasons?.[0] === "stok-kurang:item-a", "coerce keeps review reasons")

const sale: any = {
  id: "s1", saleNo: "S-1", registerCode: "R1", shiftId: null, cashierUsername: "k", cashierName: "K",
  completedAt: "2026-11-20T10:00:00.000Z", itemCount: 2, subtotal: 40, discount: 0, tax: 0, total: 40,
  paymentMethod: "cash", tendered: 40, change: 0, paymentReference: null, status: "completed",
  lines: [{ productId: "a", name: "A", sku: "A", quantity: 2, unitPrice: 20, lineTotal: 40, unitCost: 10 }],
}
ok(fin.reconcilePosSaleToLedger(sale).ok, "sale reconciled")
ok(bal("gla_sys_cogs") === 20, "sale COGS 2×10")

// Void: the 2 units filled another sale's negative stock booked at 14 → correction −8.
const voided = { ...sale, status: "voided", statusUpdatedAt: "2026-11-21T09:00:00.000Z", fifoCorrections: [{ key: "voided", amount: -8, date: "2026-11-21" }] }
ok(fin.reconcilePosSaleToLedger(voided).ok, "void reconciled")
ok(bal("gla_sys_cogs") === -8, `COGS = 20 − 20 (void) − 8 (correction), got ${bal("gla_sys_cogs")}`)
const corr = journals("[FIFO-MINUS S-1 voided]")
ok(corr.length === 1 && corr[0].date === "2026-11-21", "one correction journal dated the void day")
ok((corr[0].memo ?? "").includes("void/retur"), "memo names the void/return source")
fin.reconcilePosSaleToLedger(voided)
ok(journals("[FIFO-MINUS S-1 voided]").length === 1 && bal("gla_sys_cogs") === -8, "re-reconcile does not post twice")

// Positive correction (+) → Dr HPP / Cr Persediaan; zero corrections are skipped.
const inv0 = bal("gla_sys_inventory")
const other = { ...sale, id: "s2", saleNo: "S-2", status: "voided", fifoCorrections: [{ key: "ret-r1", amount: 6 }, { key: "ret-r2", amount: 0 }] }
fin.reconcilePosSaleToLedger(other)
ok(journals("[FIFO-MINUS S-2 ret-r1]").length === 1 && journals("[FIFO-MINUS S-2 ret-r2]").length === 0, "zero correction posts nothing")
ok(inv0 - bal("gla_sys_inventory") === 6 - 0, "inventory side moves with the positive correction")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced")

// B5 rule: line 3 sold, 1 drawn at 9 + 2 estimated at 9 → unitCost 9; a full return reverses 27.
const est: any = {
  ...sale, id: "s3", saleNo: "S-3", total: 60, subtotal: 60,
  lines: [{ productId: "z", name: "Z", sku: "Z", quantity: 3, unitPrice: 20, lineTotal: 60, unitCost: 9, stockDeducted: 1, costSource: "fifo+last-known", costEstimatedBaseQty: 2, costEstimatedValue: 18 }],
}
const cogs0 = bal("gla_sys_cogs")
fin.reconcilePosSaleToLedger(est)
ok(bal("gla_sys_cogs") - cogs0 === 27, "estimated line books 27 (9 drawn + 18 estimate)")
fin.reconcilePosSaleToLedger({ ...est, returnMode: "lines", returnedQuantities: [3], returnedAmount: 60, status: "refunded" })
ok(bal("gla_sys_cogs") === cogs0, "full return reverses drawn + estimate (27)")

console.log(`pos-fifo-correction self-check: ${n} checks passed`)
