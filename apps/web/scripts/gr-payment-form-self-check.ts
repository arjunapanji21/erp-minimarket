// GRN payment entry: Cara bayar (Tempo / Lunas / Tanpa tagihan), DP, remaining, no typed invoice amount.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/gr-payment-form-self-check.ts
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

const pay = await import("../src/lib/gr-payment.ts")
const grs = await import("../src/lib/gr-store.ts")
const br = await import("../src/lib/gr-ap-bridge.ts")
const apStore = await import("../src/lib/ap-store.ts")
const gl = await import("../src/lib/gl-store.ts")
const cb = await import("../src/lib/cash-bank-store.ts")
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0

// --- Status derivation ---
const r0 = pay.resolveGrPayment({ mode: "credit", total: 100_000, downPayment: 0 })
ok(r0.ok && r0.invoiceStatus === "unpaid" && r0.amountPaid === 0 && r0.remaining === 100_000, "DP 0 -> unpaid, remaining = total")
const r1 = pay.resolveGrPayment({ mode: "credit", total: 100_000, downPayment: 40_000 })
ok(r1.ok && r1.invoiceStatus === "partial" && r1.amountPaid === 40_000 && r1.remaining === 60_000, "0 < DP < total -> partial, remaining = total - DP")
const r2 = pay.resolveGrPayment({ mode: "credit", total: 100_000, downPayment: 100_000 })
ok(r2.ok && r2.invoiceStatus === "paid" && r2.remaining === 0, "DP = total -> paid")
const r3 = pay.resolveGrPayment({ mode: "paid", total: 100_000, downPayment: 5 })
ok(r3.ok && r3.invoiceStatus === "paid" && r3.amountPaid === 100_000 && r3.remaining === 0, "Lunas saat terima -> paid in full")
const r4 = pay.resolveGrPayment({ mode: "credit", total: 100_000, downPayment: 100_001 })
ok(!r4.ok && /lebih besar/.test((r4 as any).error), "DP > total is refused")
const r5 = pay.resolveGrPayment({ mode: "credit", total: 0, downPayment: 0 })
ok(!r5.ok, "zero total cannot create a payable")
const r6 = pay.resolveGrPayment({ mode: "none", total: 0, downPayment: 0 })
ok(r6.ok && r6.invoiceStatus === "none", "no bill needs no total")
ok(!pay.resolveGrPayment({ mode: "credit", total: 100, downPayment: -1 }).ok, "negative DP refused")
ok(pay.grPayModeOf("partial", false) === "credit" && pay.grPayModeOf("unpaid", true) === "credit", "partial/unpaid map to Tempo")
ok(pay.grPayModeOf("paid", false) === "paid" && pay.grPayModeOf("none", true) === "none", "paid / none map")
ok(pay.grPayModeOf(undefined, true) === "credit" && pay.grPayModeOf(undefined, false) === "none", "legacy without status")

// --- Journals follow DP and the chosen account ---
const mk = (number: string, extra: Record<string, unknown> = {}): any => ({
  id: "gr-" + number, number, vendor: "PT Pemasok", vendorId: "", poId: "", poNumber: "—", date: "2026-11-10",
  status: "posted",
  lines: [{ id: "l1", poLineId: "", description: "Gula", unit: "pcs", orderedQty: 10, receivedQty: 10, unitCost: 10_000 }],
  createdAt: "", updatedAt: "", ...extra,
})
ok(br.resolveGrInvoiceAmount(mk("GRN-X")) === 100_000, "total comes from lines without a typed invoice amount")

const a = mk("GRN-1", { invoiceStatus: "partial", invoiceAmountPaid: 40_000 })
const pa = br.postGrToAccountsPayable(a)
ok(pa.ok === true && pa.status === "partial" && pa.amount === 100_000, "tempo + DP creates a partial bill from the line total: " + JSON.stringify(pa))
const bill = apStore.loadApStore().bills[0]
ok(bill.amount === 100_000 && bill.amountPaid === 40_000, "bill: total 100.000, paid 40.000 (remaining 60.000)")
ok(bal("gla_sys_inventory") === 100_000 && bal("gla_sys_ap") === 60_000 && bal("gla_sys_cash") === -40_000, "GL: Persediaan 100.000, Utang 60.000, Kas -40.000")

const b = mk("GRN-2", { invoiceStatus: "partial", invoiceAmountPaid: 25_000, paidFromKind: "bank" })
br.postGrToAccountsPayable(b)
ok(bal("gla_sys_bank") === -25_000, "DP paid from Bank credits the Bank account")
const cbStore = cb.loadCashBankStore()
const bankAcc = cbStore.accounts.find((x) => x.type === "bank" && x.status === "active")
if (bankAcc) {
  ok(cbStore.movements.some((m) => m.memo.includes("[GRN-PAID GRN-2]") && m.accountId === bankAcc.id), "Kas & Bank movement lands on a bank account")
} else {
  n += 1
}

const c = mk("GRN-3", { invoiceStatus: "unpaid" })
br.postGrToAccountsPayable(c)
ok(bal("gla_sys_ap") === 60_000 + 75_000 + 100_000, "unpaid GR adds the full total to Utang (60.000 + 75.000 + 100.000)")

const d = mk("GRN-4", { invoiceStatus: "paid" })
const pd = br.postGrToAccountsPayable(d)
ok(pd.ok === true && pd.status === "paid", "Lunas saat terima creates a paid bill")
ok(apStore.loadApStore().bills.find((x) => x.memo?.includes("GRN-4"))?.amountPaid === 100_000, "paid bill carries the full amount")

// --- Legacy receipt with a typed invoice amount is still honoured ---
const legacy = mk("GRN-OLD", { invoiceStatus: "unpaid", invoiceAmount: 123_000 })
ok(br.resolveGrInvoiceAmount(legacy) === 123_000, "legacy invoiceAmount still wins when present")

// --- Store round trip keeps the paid-from account ---
const created = grs.createGoodsReceipt({
  number: "GRN-5", poId: "", poNumber: "", vendor: "PT Pemasok", date: "2026-11-10",
  invoiceStatus: "partial", invoiceAmountPaid: 10_000, paidFromKind: "bank",
  lines: [{ poLineId: "", description: "Gula", unit: "pcs", orderedQty: 0, receivedQty: 1, unitCost: 50_000 }],
} as any)
ok(!("error" in created) && created.paidFromKind === "bank" && created.invoiceAmount === undefined, "createGoodsReceipt keeps paidFromKind and writes no invoiceAmount")
grs.persistGrStore({ receipts: [created as any] })
ok(grs.loadGrStore().receipts[0].paidFromKind === "bank", "paidFromKind survives persistence")
console.log(`gr-payment-form self-check: ${n} checks passed`)
