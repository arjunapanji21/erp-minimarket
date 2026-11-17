// #191: automatic journals get deterministic numbers (no cross-device JE-n clashes).
// Jalankan: node --import ./scripts/register-alias.mjs scripts/je-number-self-check.ts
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
const numbers = () => gl.loadGlStore().journals.map((j) => j.number)

ok(bridge.autoJournalNumber("[POS-SALE S-12] Penjualan POS") === "JE-POS-SALE-S-12", "number derived from tag")
ok(bridge.autoJournalNumber("Jurnal manual") === null, "no tag → sequential numbering")

ok(bridge.postPosSaleToGl({ saleNo: "S-1", amount: 1000, paymentKind: "cash" }).ok, "sale 1")
ok(bridge.postPosSaleToGl({ saleNo: "S-2", amount: 2000, paymentKind: "cash" }).ok, "sale 2")
ok(numbers().includes("JE-POS-SALE-S-1") && numbers().includes("JE-POS-SALE-S-2"), "auto journals use tag numbers")
ok(new Set(numbers()).size === numbers().length, "numbers are unique")

// Determinism: another device computes the very same number for the same sale (no JE-n clash).
ok(bridge.autoJournalNumber("[POS-SALE S-1] Penjualan POS") === "JE-POS-SALE-S-1", "same sale → same number on any device")
ok(bridge.autoJournalNumber("[POS-SALE S-1] Penjualan POS") !== bridge.autoJournalNumber("[POS-SALE S-2] Penjualan POS"), "different sales → different numbers")

// Manual journal numbering still sequential and ignores tag numbers.
ok(gl.nextJournalNumber(gl.loadGlStore().journals) === "JE-1001", "manual numbering unaffected")
console.log(`je-number-self-check: ${n} checks passed`)
