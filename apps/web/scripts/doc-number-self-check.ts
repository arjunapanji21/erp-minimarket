// #229: GR/PO/RFQ numbers — device-tagged on non-master PCs, never reused after deletion, journal guard.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/doc-number-self-check.ts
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

const dn = await import("../src/lib/doc-number.ts")
const grs = await import("../src/lib/gr-store.ts")
const po = await import("../src/lib/po-store.ts")
const rfq = await import("../src/lib/rfq-store.ts")

// Master: familiar numbers above the floor.
ok(grs.nextGrNumber([]) === "GR-4001", "first GR on master")
ok(po.nextPoNumber([{ number: "PO-3007" } as any]) === "PO-3008", "PO continues the list")
ok(rfq.nextRfqNumber([]) === "RFQ-2001", "first RFQ")

// Non-master device: register-coded numbers that cannot collide with another device.
ok(dn.nextDocNumber("GR", ["GR-4010", "GR-K2-4003"], 4000, "K2") === "GR-K2-4004", "K2 continues its own sequence")
ok(dn.nextDocNumber("GR", ["GR-4010", "GR-K2-4003"], 4000, "K3") === "GR-K3-4001", "K3 starts its own sequence")
ok(dn.nextDocNumber("GR", ["GR-K2-4003"], 4000, "") === "GR-4001", "master ignores tagged numbers")

// Deleting the newest document must not hand its number out again.
grs.persistGrStore({ receipts: [{ id: "a", number: "GR-4001", lines: [], status: "draft" } as any, { id: "b", number: "GR-4002", lines: [], status: "draft" } as any] })
grs.persistGrStore({ receipts: [{ id: "a", number: "GR-4001", lines: [], status: "draft" } as any] })
ok(grs.nextGrNumber(grs.loadGrStore().receipts) === "GR-4003", "GR-4002 is not reused after deletion")
po.persistPoStore({ orders: [{ id: "p", number: "PO-3050" } as any] } as any)
ok(po.nextPoNumber([]) === "PO-3051", "PO high-water survives an empty list")

// A typed number that already has journals is refused at posting.
const created = grs.createGoodsReceipt({
  number: "GR-9999", poId: "", poNumber: "", vendor: "V", date: "2026-11-10",
  lines: [{ poLineId: "", description: "X", unit: "pcs", orderedQty: 0, receivedQty: 1 }],
} as any)
assert.ok(!("error" in created))
const refused = grs.postGoodsReceipt({ receipts: [created] }, created.id, { numberHasJournal: (num) => num === "GR-9999" })
ok("error" in refused && /sudah dipakai/.test(refused.error), "number with existing journals cannot be posted")
console.log(`doc-number self-check: ${n} checks passed`)
