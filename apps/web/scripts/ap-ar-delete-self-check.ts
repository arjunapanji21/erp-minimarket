// #198: AP/AR documents with history cannot be deleted. Jalankan: node --import ./scripts/register-alias.mjs scripts/ap-ar-delete-self-check.ts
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
g.window = { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {}, localStorage: g.localStorage }
g.Event = class {}

let n = 0
const ok = (cond: boolean, label: string) => {
  assert.equal(cond, true, label)
  n += 1
}

const ap = await import("../src/lib/ap-store.ts")
const ar = await import("../src/lib/ar-store.ts")

// ---- AP
const vendor = ap.createApVendor({ name: "PT Pemasok", status: "active" })
const mk = (number: string, status: "draft" | "received") =>
  ({ ...ap.createApBill({ number, vendorId: vendor.id, status, amount: 100_000, currency: "IDR", issueDate: "2026-11-01", dueDate: "2026-12-01" }) })
const draft = mk("BILL-1", "draft")
const received = mk("BILL-2", "received")
let store = { vendors: [vendor], bills: [draft, received], payments: [] as ReturnType<typeof Array<never>> } as unknown as import("../src/lib/ap-store.ts").ApStore

ok(!("error" in ap.deleteApBill(store, draft.id)), "AP: draft bill can be deleted")
ok("error" in ap.deleteApBill(store, received.id), "AP: received bill cannot be deleted")
ok("error" in ap.deleteApVendor(store, vendor.id), "AP: vendor with a received bill cannot be deleted")
const paid = ap.recordApPayment(store, { billId: received.id, amount: 40_000 })
ok(!("error" in paid), "AP: payment recorded")
store = paid as typeof store
ok("error" in ap.deleteApBill(store, received.id), "AP: bill with payments cannot be deleted")
const onlyDrafts = { ...store, bills: [draft], payments: [] }
ok(!("error" in ap.deleteApVendor(onlyDrafts, vendor.id)), "AP: vendor with only drafts can be deleted")

// ---- AR
const customer = ar.createArCustomer({ name: "Pelanggan", status: "active" })
const inv = (number: string, status: "draft" | "sent") =>
  ar.createArInvoice({ number, customerId: customer.id, status, amount: 50_000, currency: "IDR", issueDate: "2026-11-01", dueDate: "2026-12-01" })
const d2 = inv("INV-1", "draft")
const s2 = inv("INV-2", "sent")
const arStore = { customers: [customer], invoices: [d2, s2], payments: [] } as unknown as import("../src/lib/ar-store.ts").ArStore
ok(!("error" in ar.deleteArInvoice(arStore, d2.id)), "AR: draft invoice can be deleted")
ok("error" in ar.deleteArInvoice(arStore, s2.id), "AR: sent invoice cannot be deleted")
ok("error" in ar.deleteArCustomer(arStore, customer.id), "AR: customer with a sent invoice cannot be deleted")

// #198: document numbers are unique (AR globally, AP per vendor).
ok(ar.isInvoiceNumberTaken(arStore, " inv-2 "), "AR: duplicate number detected (case/space-insensitive)")
ok(!ar.isInvoiceNumberTaken(arStore, "INV-2", s2.id), "AR: own number is not a duplicate")
ok("error" in ar.updateArInvoice(arStore, d2.id, { number: "INV-2" }), "AR: update to a used number is refused")
const apStore2 = { vendors: [vendor], bills: [draft], payments: [] } as unknown as import("../src/lib/ap-store.ts").ApStore
ok(ap.isBillNumberTaken(apStore2, vendor.id, "bill-1"), "AP: duplicate number for same vendor detected")
ok(!ap.isBillNumberTaken(apStore2, "other-vendor", "BILL-1"), "AP: another vendor may reuse the number")
console.log(`ap-ar-delete-self-check: ${n} checks passed`)
