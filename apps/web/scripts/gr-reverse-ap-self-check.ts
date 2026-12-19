// #217: reversing a posted GR also removes its unpaid AP bill and reverses the GL journal.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/gr-reverse-ap-self-check.ts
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

const mk = (number: string): any => ({
  id: "gr-" + number, number, vendor: "PT Pemasok", vendorId: "", poId: "", poNumber: "—", date: "2026-11-10",
  status: "posted", invoiceStatus: "unpaid", invoiceAmount: 300_000, lines: [], createdAt: "", updatedAt: "",
})

const a = mk("GRN-1")
const r = br.postGrToAccountsPayable(a)
ok(r.ok === true, "GR creates a bill: " + JSON.stringify(r))
ok(bal("gla_sys_inventory") === 300_000 && bal("gla_sys_ap") === 300_000, "GL: Dr Persediaan / Cr Utang")
ok(apStore.loadApStore().bills.length === 1, "one bill")
ok(br.canReverseGrAccountsPayable(a).ok, "unpaid GR can be reversed")
const rev = br.reverseGrAccountsPayable(a)
ok(rev.ok && rev.billsVoided === 1, "reverse voids the bill")
ok(apStore.loadApStore().bills.length === 1 && apStore.loadApStore().bills[0].status === "void", "bill is kept, status void (not deleted)")
ok(apStore.billOutstanding(apStore.loadApStore().bills[0]) === 0, "voided bill is no longer a payable")
ok(bal("gla_sys_inventory") === 0 && bal("gla_sys_ap") === 0, "GL reversed to zero")
const rev2 = br.reverseGrAccountsPayable(a)
ok(rev2.ok && rev2.billsVoided === 0 && rev2.done.length === 0, "second reverse is a no-op")
ok(bal("gla_sys_ap") === 0, "no double reversal")

// The Persediaan/Utang journal is reversed even when the bill can no longer be found (old bug: early return).
const lost = mk("GRN-LOST")
br.postGrToAccountsPayable(lost)
apStore.persistApStore({ ...apStore.loadApStore(), bills: apStore.loadApStore().bills.filter((x) => !(x.memo ?? "").includes("GRN-LOST")) })
ok(bal("gla_sys_ap") === 300_000, "journal stands while its bill is missing")
ok(br.reverseGrAccountsPayable(lost).ok === true && bal("gla_sys_ap") === 0 && bal("gla_sys_inventory") === 0, "journal reversed without a bill")

// A DP paid AT receipt does not block reversal (it is reversed too); a later AP payment does.
const b = { ...mk("GRN-2"), invoiceStatus: "partial", invoiceAmountPaid: 100_000 }
ok(br.postGrToAccountsPayable(b).ok === true, "partially paid GR creates bill")
ok(br.canReverseGrAccountsPayable(b).ok === true, "DP at receipt can be reversed")
const billB = apStore.loadApStore().bills.find((x) => (x.memo ?? "").includes("GRN-2"))!
const paidLater = apStore.recordApPayment(apStore.loadApStore(), { billId: billB.id, amount: 50_000 })
ok(!("error" in paidLater), "later AP payment recorded")
apStore.persistApStore(paidLater as any)
ok(br.canReverseGrAccountsPayable(b).ok === false, "an AP payment after receipt blocks reversal")
const before = JSON.stringify(apStore.loadApStore().bills)
ok(br.reverseGrAccountsPayable(b).ok === false && JSON.stringify(apStore.loadApStore().bills) === before, "refusal leaves the bill intact")

// #229: a posted/draft receipt number cannot be reused by another live receipt.
const grs = await import("../src/lib/gr-store.ts")
const dupStore = { receipts: [
  { ...mk("GR-4001"), id: "x1", status: "posted" },
  { ...mk("GR-4001"), id: "x2", status: "draft", lines: [{ poLineId: "", description: "d", unit: "pcs", orderedQty: 0, receivedQty: 1 }] },
  { ...mk("GR-4002"), id: "x3", status: "cancelled" },
] } as any
ok(grs.isGrNumberTaken(dupStore, " gr-4001 ", "x2"), "duplicate GR number detected against the posted one")
ok(!grs.isGrNumberTaken({ receipts: [dupStore.receipts[0]] } as any, "GR-4001", "x1"), "own number is not a duplicate")
ok(!grs.isGrNumberTaken(dupStore, "GR-4002"), "cancelled receipts do not hold a number")
const dupPost = grs.postGoodsReceipt(dupStore, "x2")
ok("error" in dupPost && /sudah dipakai/.test(dupPost.error), "posting a duplicate number is refused")
console.log(`gr-reverse-ap self-check: ${n} checks passed`)
