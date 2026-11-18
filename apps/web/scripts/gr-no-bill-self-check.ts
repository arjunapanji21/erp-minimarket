// #223: GR without an AP bill still books Persediaan (cash / bonus), consignment has no journal.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/gr-no-bill-self-check.ts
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

const br = await import("../src/lib/gr-ap-bridge.ts")
const apStore = await import("../src/lib/ap-store.ts")
const gl = await import("../src/lib/gl-store.ts")
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0

const mk = (number: string, extra: Record<string, unknown> = {}): any => ({
  id: "gr-" + number, number, vendor: "Pasar", vendorId: "", poId: "", poNumber: "—", date: "2026-11-10",
  status: "posted", invoiceStatus: "none",
  lines: [{ poLineId: "", description: "Telur", unit: "pcs", orderedQty: 0, receivedQty: 10, unitCost: 25_000 }],
  createdAt: "", updatedAt: "", ...extra,
})

// Default (legacy / unspecified) = paid in cash.
const cash = br.postGrToAccountsPayable(mk("GRN-C1"))
ok("skipped" in cash && cash.skipped === true && /Kas/.test(cash.reason), "no bill, reason mentions the cash journal: " + JSON.stringify(cash))
ok(apStore.loadApStore().bills.length === 0, "no AP bill created")
ok(bal("gla_sys_inventory") === 250_000 && bal("gla_sys_cash") === -250_000, "Dr Persediaan / Cr Kas 250.000")
ok(br.postGrToAccountsPayable(mk("GRN-C1")).ok === false && bal("gla_sys_inventory") === 250_000, "idempotent per GR")

const bonus = br.postGrToAccountsPayable(mk("GRN-B1", { noBillTreatment: "bonus", invoiceAmount: 40_000 }))
ok("skipped" in bonus && /Pendapatan/.test(bonus.reason), "bonus reason")
ok(bal("gla_sys_inventory") === 290_000 && bal("gla_sys_other_income") === 40_000, "Dr Persediaan / Cr Pendapatan Lain-lain")

br.postGrToAccountsPayable(mk("GRN-K1", { noBillTreatment: "consignment" }))
ok(bal("gla_sys_inventory") === 290_000, "consignment: no journal")

const zero = br.postGrToAccountsPayable(mk("GRN-Z1", { lines: [{ poLineId: "", description: "x", unit: "pcs", orderedQty: 0, receivedQty: 1 }] }))
ok("skipped" in zero && bal("gla_sys_inventory") === 290_000, "zero value: no journal")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced")

// Reversal undoes the no-bill journal once.
ok(br.reverseGrAccountsPayable(mk("GRN-C1")).ok === true, "reverse cash GR")
ok(bal("gla_sys_inventory") === 40_000 && bal("gla_sys_cash") === 0, "cash journal reversed")
ok(br.reverseGrAccountsPayable(mk("GRN-C1")).ok === true && bal("gla_sys_cash") === 0, "second reversal is a no-op")
ok(br.reverseGrAccountsPayable(mk("GRN-K1", { noBillTreatment: "consignment" })).ok === true, "reversing consignment is a no-op")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced after reversal")
console.log(`gr-no-bill self-check: ${n} checks passed`)
