// #253 A8: POS drawer cash-in/out and refunds are booked on the event date, not the reconcile day.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/pos-event-date-self-check.ts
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

const posb = await import("../src/lib/pos-finance-bridge.ts")
const cb = await import("../src/lib/cash-bank-store.ts")
const gl = await import("../src/lib/gl-store.ts")

const cashMovement = (needle: string) => cb.loadCashBankStore().movements.find((m) => m.memo.includes(needle))
const journal = (needle: string) => gl.loadGlStore().journals.find((j) => (j.memo ?? "").includes(needle))

// Drawer cash-in/out from a slave that was offline (event 1 Nov, reconciled later).
const cin = posb.reconcilePosCashMovementToLedger({ id: "mv-a8-in", shiftId: "sh-1", kind: "cash-in", amount: 50_000, reason: "Modal", at: "2026-11-01T09:00:00+07:00" })
ok(cin.ok && cin.posted === true, "cash-in posted")
ok(cashMovement("mv-a8-in")?.date === "2026-11-01", `Kas & Bank cash-in dated event day (got ${cashMovement("mv-a8-in")?.date})`)
ok(journal("POS-CASH-IN mv-a8-in")?.date === "2026-11-01", "GL cash-in dated event day")
const cout = posb.reconcilePosCashMovementToLedger({ id: "mv-a8-out", shiftId: "sh-1", kind: "cash-out", amount: 20_000, reason: "Bensin", at: "2026-11-01T15:00:00+07:00" })
ok(cout.ok && cout.posted === true, "cash-out posted")
ok(cashMovement("mv-a8-out")?.date === "2026-11-01", "Kas & Bank cash-out dated event day")
ok(journal("POS-CASH-OUT mv-a8-out")?.date === "2026-11-01", "GL cash-out dated event day")

// Refund hydrated from the master: sold 2 Nov, refunded 3 Nov, reconciled today.
const sale: any = {
  id: "sale-a8", saleNo: "A8-0001", registerCode: "R1", shiftId: null, cashierUsername: "k", cashierName: "K",
  completedAt: "2026-11-02T10:00:00+07:00", lines: [], itemCount: 1, subtotal: 30_000, discount: 0, tax: 0,
  total: 30_000, paymentMethod: "cash", tendered: 30_000, change: 0, paymentReference: null,
  status: "refunded", statusUpdatedAt: "2026-11-03T11:00:00+07:00", updatedAt: "2026-11-03T11:00:00+07:00",
}
const ref = posb.reconcilePosSaleToLedger(sale)
ok(ref.ok === true, "refund reconciled: " + JSON.stringify(ref))
ok(cashMovement("POS retur/refund A8-0001")?.date === "2026-11-03", `refund dated refund day (got ${cashMovement("POS retur/refund A8-0001")?.date})`)
ok(journal("POS-REFUND A8-0001")?.date === "2026-11-03", "GL refund dated refund day")
ok(cashMovement("POS penjualan A8-0001")?.date === "2026-11-02", "sale still dated sale day")
// #253: the POS-SALE GL journal uses the sale date too, consistent with Kas & Bank.
ok(journal("[POS-SALE A8-0001]")?.date === "2026-11-02", `GL sale dated sale day (got ${journal("[POS-SALE A8-0001]")?.date})`)

// Without an event time the movement falls back to today (existing behaviour).
const today = posb.reconcilePosCashMovementToLedger({ id: "mv-a8-now", shiftId: "sh-1", kind: "cash-in", amount: 1_000, reason: "x" })
ok(today.ok && Boolean(cashMovement("mv-a8-now")?.date), "no event time → still recorded")

console.log(`pos-event-date self-check: ${n} checks passed`)
