// #226: journal follow-ups — AR/AP amount corrections, manual AP bills, COGS return cache, Kas & Bank mirror.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/journal-followups-self-check.ts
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
const ap = await import("../src/lib/ap-store.ts")
const cbp = await import("../src/lib/cash-bank-posting.ts")
const cb = await import("../src/lib/cash-bank-store.ts")
const pay = await import("../src/lib/payroll-store.ts")
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0

// --- AR invoice: amount edits post correction journals ---
const inv = { id: "inv1", number: "INV-1", amount: 100_000, status: "sent", issueDate: "2026-11-01" }
ok(glb.syncArInvoiceToGl(inv).ok, "issue invoice")
ok(bal("gla_sys_ar") === 100_000 && bal("gla_sys_sales") === 100_000, "Piutang / Penjualan 100.000")
const again = glb.syncArInvoiceToGl(inv)
ok(again.ok && again.delta === 0, "re-sync with same amount is a no-op")
glb.syncArInvoiceToGl({ ...inv, amount: 150_000 })
ok(bal("gla_sys_ar") === 150_000 && bal("gla_sys_sales") === 150_000, "raised to 150.000 via correction")
glb.syncArInvoiceToGl({ ...inv, amount: 80_000 })
ok(bal("gla_sys_ar") === 80_000, "lowered to 80.000 via correction")
glb.syncArInvoiceToGl({ ...inv, amount: 150_000 })
ok(bal("gla_sys_ar") === 150_000, "back to a previous amount still corrects (sequenced tags)")
glb.syncArInvoiceToGl({ ...inv, status: "draft" })
ok(bal("gla_sys_ar") === 0 && bal("gla_sys_sales") === 0, "back to draft reverses the recognition")
// An invoice journaled by the old #194 function is picked up as the base.
glb.postArInvoiceToGl({ invoiceId: "inv2", number: "INV-2", amount: 50_000 })
glb.syncArInvoiceToGl({ id: "inv2", number: "INV-2", amount: 70_000, status: "sent" })
ok(bal("gla_sys_ar") === 70_000, "legacy base journal + correction = 70.000")

// --- Manual AP bill: Utang recognised; GR bills untouched and locked ---
const bill = { id: "bill1", number: "B-1", amount: 200_000, status: "received", issueDate: "2026-11-02", memo: "Listrik" }
ok(glb.syncApBillToGl(bill).ok && bal("gla_sys_ap") === 200_000 && bal("gla_sys_other_expense") === 200_000, "manual bill: Dr Beban Lain-lain / Cr Utang")
glb.postApPaymentToGl({ paymentId: "p1", billNumber: "B-1", amount: 200_000, paidFromKind: "cash" })
ok(bal("gla_sys_ap") === 0, "payment settles Utang to zero (no negative AP)")
const grBill = { id: "bill2", number: "BILL-GR", amount: 999, status: "received", memo: "Dari GRN GR-1 · invoice unpaid" }
const before = bal("gla_sys_ap")
glb.syncApBillToGl(grBill)
ok(bal("gla_sys_ap") === before, "GR-linked bill is journaled by the GR, not here")
let store: any = { vendors: [], bills: [{ ...ap.createApBill({ vendorId: "v", amount: 100_000, currency: "IDR", status: "received", memo: "Dari GRN GR-9 · invoice unpaid" }), id: "b9" }], payments: [] }
const locked = ap.updateApBill(store, "b9", { amount: 120_000 })
ok("error" in locked && /retur/.test(locked.error), "GR bill amount is locked")
ok(!("error" in ap.updateApBill(store, "b9", { memo: "Dari GRN GR-9 · catatan" })), "other fields still editable")

// --- COGS return reversals: GL tags are authoritative ---
glb.postPosCogsReversalToGl({ saleNo: "S-9", amount: 1, cumulativeCents: 100 })
glb.postPosCogsReversalToGl({ saleNo: "S-9", amount: 1.5, cumulativeCents: 250 })
ok(glb.postedCogsReturnCents("S-9") === 250, "highest cumulative return read from GL")
ok(glb.postedCogsReturnCents("S-99") === 0, "unknown sale → 0")

// --- Kas & Bank mirror ---
const r1 = cbp.postCashBankMovement({ kind: "cash", direction: "out", amount: 50_000, ref: "AP-PAY p1", memo: "Bayar" })
ok(r1.ok && !("skipped" in r1 && r1.skipped), "cash movement posted (drawer account created when missing)")
const r2 = cbp.postCashBankMovement({ kind: "cash", direction: "out", amount: 50_000, ref: "AP-PAY p1", memo: "Bayar" })
ok(r2.ok && r2.skipped === "already posted", "idempotent per ref")
ok(cb.loadCashBankStore().movements.filter((m) => m.memo.includes("[AP-PAY p1]")).length === 1, "one movement")
const r3 = cbp.postCashBankMovement({ kind: "bank", direction: "in", amount: 10_000, ref: "AR-RCPT x", memo: "Terima" })
ok(!r3.ok, "bank movement without a bank account is reported")

// --- Payroll pay source setting ---
ok(pay.normalizePayrollSettings(undefined).paidFromKind === "cash", "salaries paid from Kas by default")
ok(pay.normalizePayrollSettings({ paidFromKind: "bank" } as any).paidFromKind === "bank", "Bank can be chosen")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced")
console.log(`journal-followups self-check: ${n} checks passed`)
