// #253 A7: a negative book stock stays negative in the count session, so the adjustment
// movement (counted − book) brings the master to the counted quantity.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/stock-taking-negative-self-check.ts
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

const st = await import("../src/lib/stock-taking-store.ts")

const item = {
  id: "itm_neg_1", sku: "NEG-1", name: "Telur", unit: "pcs", quantity: -5, conversions: [],
  sellPrice: 2_000, category: "Umum", status: "active", updatedAt: "2026-11-01",
} as any

const created = st.createStockTakingSession({ sessions: [] }, {
  number: "ST-9001", date: "2026-11-20", locationId: "loc-toko", countedBy: "kasir", lines: [
    { itemId: item.id, sku: item.sku, name: item.name, unit: item.unit, systemQty: item.quantity, countedQty: 3, unitCost: 1_500 },
  ],
} as any)
assert.ok(!("error" in created), JSON.stringify(created))
ok(created.sessions[0].lines[0].systemQty === -5, "create keeps negative book stock")

// Save + reload (normalizeLine) must not clamp it either.
st.persistStockTakingStore(created)
const reloaded = st.loadStockTakingStore()
const session = reloaded.sessions.find((s) => s.number === "ST-9001")!
ok(session.lines[0].systemQty === -5, "reload keeps negative book stock")
ok(st.lineVariance(session.lines[0]) === 8, "variance = 3 − (−5) = 8")

const counting = st.startCountingSession(reloaded, session.id)
assert.ok(!("error" in counting), JSON.stringify(counting))
const done = st.completeStockTakingSession(counting, session.id, [item], { movements: [] } as any)
assert.ok(!("error" in done), JSON.stringify(done))
const mv = done.movements.movements.find((m: any) => m.itemId === item.id) as any
ok(Boolean(mv) && mv.quantity === 8, `adjustment movement +8 (got ${mv?.quantity})`)
ok(done.inventory[0].quantity === 3, "counting PC ends at counted qty 3")
ok(item.quantity + mv.quantity === done.inventory[0].quantity, "master delta and local qty agree")

console.log(`stock-taking-negative self-check: ${n} checks passed`)
