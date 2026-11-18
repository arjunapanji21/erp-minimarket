// #193: POS sales post HPP (Dr COGS / Cr Inventory) and returns reverse it.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/pos-cogs-gl-self-check.ts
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
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0

const sale: any = {
  id: "s1", saleNo: "S-1", registerCode: "R1", shiftId: null, cashierUsername: "k", cashierName: "K",
  completedAt: new Date().toISOString(), itemCount: 5, subtotal: 100_000, discount: 0, tax: 0, total: 100_000,
  paymentMethod: "cash", tendered: 100_000, change: 0, paymentReference: null, status: "completed",
  lines: [
    { productId: "a", name: "A", sku: "A", quantity: 2, unitPrice: 20_000, lineTotal: 40_000, unitCost: 12_000 },
    { productId: "b", name: "B", sku: "B", quantity: 3, unitPrice: 20_000, lineTotal: 60_000, unitCost: 10_000 },
  ],
}
const r1 = fin.reconcilePosSaleToLedger(sale)
ok(r1.ok, "reconcile ok: " + JSON.stringify(r1))
ok(bal("gla_sys_cogs") === 54_000, "COGS = 2*12000 + 3*10000 = 54000, got " + bal("gla_sys_cogs"))
ok(bal("gla_sys_inventory") === -54_000, "inventory credited")
fin.reconcilePosSaleToLedger(sale)
ok(bal("gla_sys_cogs") === 54_000, "re-reconcile does not double post")

const partial = { ...sale, returnedQuantities: [1, 0], returnedAmount: 20_000 }
fin.reconcilePosSaleToLedger(partial)
ok(bal("gla_sys_cogs") === 42_000, "partial return reverses 12000, got " + bal("gla_sys_cogs"))
fin.reconcilePosSaleToLedger(partial)
ok(bal("gla_sys_cogs") === 42_000, "same partial return is idempotent")
const more = { ...sale, returnedQuantities: [1, 3], returnedAmount: 80_000 }
fin.reconcilePosSaleToLedger(more)
ok(bal("gla_sys_cogs") === 12_000, "second partial reverses only the delta, got " + bal("gla_sys_cogs"))
const voided = { ...sale, status: "voided", returnedQuantities: [1, 3] }
fin.reconcilePosSaleToLedger(voided)
ok(bal("gla_sys_cogs") === 0, "void reverses all remaining cost, got " + bal("gla_sys_cogs"))
ok(bal("gla_sys_inventory") === 0, "inventory restored")

const noCost = { ...sale, saleNo: "S-2", lines: [{ ...sale.lines[0], unitCost: undefined }] }
fin.reconcilePosSaleToLedger(noCost)
ok(bal("gla_sys_cogs") === 0, "lines without unitCost post nothing")
console.log(`pos-cogs-gl self-check: ${n} checks passed`)
