// Audit: stock counts and manual adjustments move Persediaan in the GL (Selisih Persediaan).
// Jalankan: node --import ./scripts/register-alias.mjs scripts/stock-adjustment-gl-self-check.ts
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
const gl = await import("../src/lib/gl-store.ts")
const sa = await import("../src/lib/stock-adjustment.ts")
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0

const cost = (line: { itemId: string }) => ({ a: 10_000, b: 2_500, c: 0 } as Record<string, number>)[line.itemId] ?? 0
ok(sa.adjustmentValue([{ itemId: "a", sku: "A", quantity: -3 }, { itemId: "b", sku: "B", quantity: 2 }], cost) === -25_000, "net value at cost: −30.000 + 5.000")
ok(sa.adjustmentValue([{ itemId: "c", sku: "C", quantity: 5 }], cost) === 0, "item without cost has no value")

// Shrinkage found in a stock count.
ok(glb.postInventoryAdjustmentToGl({ ref: "ST s1", valueDelta: -25_000, memo: "Stok opname ST-1" }).ok, "shrinkage posts")
ok(bal("gla_sys_inventory") === -25_000 && bal("gla_sys_inventory_variance") === 25_000, "Dr Selisih Persediaan / Cr Persediaan")
const again = glb.postInventoryAdjustmentToGl({ ref: "ST s1", valueDelta: -25_000, memo: "x" })
ok(again.ok && "skipped" in again, "idempotent per reference")
// Stock found.
glb.postInventoryAdjustmentToGl({ ref: "ADJ a 1", valueDelta: 10_000, memo: "Penyesuaian +1" })
ok(bal("gla_sys_inventory") === -15_000 && bal("gla_sys_inventory_variance") === 15_000, "gain: Dr Persediaan / Cr Selisih Persediaan")
const zero = glb.postInventoryAdjustmentToGl({ ref: "ADJ z", valueDelta: 0, memo: "0" })
ok(zero.ok && "skipped" in zero, "zero value: no journal")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced")
console.log(`stock-adjustment-gl self-check: ${n} checks passed`)
