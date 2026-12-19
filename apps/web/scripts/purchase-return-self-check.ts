// #224: purchase return — stock out, bill reduced (nota debet), cash refund for the paid part, GL.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/purchase-return-self-check.ts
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

const inv = await import("../src/lib/inventory-store.ts")
const grs = await import("../src/lib/gr-store.ts")
const br = await import("../src/lib/gr-ap-bridge.ts")
const apStore = await import("../src/lib/ap-store.ts")
const tax = await import("../src/lib/tax-settings.ts")
const gl = await import("../src/lib/gl-store.ts")
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0

inv.persistInventory([{
  id: "itm_test_1", sku: "TST-1", name: "Gula 1kg", unit: "pcs", quantity: 5, conversions: [],
  sellPrice: 15_000, category: "Umum", status: "active", updatedAt: "2026-11-01",
} as any])
const item = inv.loadInventory()[0]
assert.ok(item, "seed inventory available")
const qtyOf = () => inv.loadInventory().find((i) => i.id === item.id)!.quantity
const startQty = qtyOf()

function postGr(number: string, extra: Record<string, unknown>) {
  const created = grs.createGoodsReceipt({
    number, poId: "", poNumber: "", vendor: "PT Pemasok", date: "2026-11-10",
    lines: [{ poLineId: "", description: item.name, unit: item.unit, orderedQty: 0, receivedQty: 10, itemId: item.id, sku: item.sku, unitCost: 10_000 }],
    ...extra,
  } as any)
  assert.ok(!("error" in created))
  const store = { receipts: [created, ...grs.loadGrStore().receipts] }
  const posted = grs.postGoodsReceipt(store, created.id)
  assert.ok(!("error" in posted), JSON.stringify(posted))
  grs.persistGrStore(posted.store)
  const receipt = posted.store.receipts.find((r) => r.id === created.id)!
  const ap = br.postGrToAccountsPayable(receipt)
  return { receipt, ap }
}

function doReturn(receipt: any, qty: number) {
  const res = grs.createPurchaseReturn(grs.loadGrStore(), receipt.id, {
    reason: "Rusak", lines: [{ lineId: receipt.lines[0].id, qty }], billAmount: br.resolveGrInvoiceAmount(receipt),
  })
  if ("error" in res) return res
  grs.persistGrStore(res.store)
  return { ...res, money: br.postPurchaseReturnToAp(res.receipt, res.ret) }
}

// --- Unpaid bill: return reduces the bill (nota debet) ---
const a = postGr("GR-R1", { invoiceStatus: "unpaid" })
ok(a.ap.ok === true && qtyOf() === startQty + 10, "GR posted, stock +10")
const r1 = doReturn(a.receipt, 3) as any
ok(!("error" in r1), "return created: " + JSON.stringify(r1.error))
ok(qtyOf() === startQty + 7, "stock −3 after return")
ok(r1.ret.amount === 30_000 && r1.ret.number === "RB-GR-R1-1", "return value and number")
ok(r1.money.ok && r1.money.apReduced === 30_000 && r1.money.cashRefund === 0, "deducted from the open bill")
const bill = apStore.loadApStore().bills.find((b) => (b.memo ?? "").startsWith("Dari GRN GR-R1 "))!
ok(bill.amount === 70_000, "bill reduced to 70.000")
ok(bal("gla_sys_inventory") === 70_000 && bal("gla_sys_ap") === 70_000, "GL: Dr Utang / Cr Persediaan 30.000")
ok("error" in grs.createPurchaseReturn(grs.loadGrStore(), a.receipt.id, { reason: "x", lines: [{ lineId: a.receipt.lines[0].id, qty: 8 }], billAmount: 100_000 }), "cannot return more than remaining (7)")
ok("error" in grs.createPurchaseReturn(grs.loadGrStore(), a.receipt.id, { reason: " ", lines: [{ lineId: a.receipt.lines[0].id, qty: 1 }], billAmount: 100_000 }), "reason required")
const reloaded = grs.loadGrStore().receipts.find((r) => r.id === a.receipt.id)!
ok(reloaded.returns?.length === 1 && grs.returnableQty(reloaded, reloaded.lines[0].id) === 7, "return persisted on the GR")
const { reverseGoodsReceiptFully } = await import("../src/lib/gr-reversal.ts")
const wholesale = reverseGoodsReceiptFully(grs.loadGrStore(), a.receipt.id, { by: "Tester" })
ok(!wholesale.ok && /retur pembelian/.test(wholesale.error), "GR with a return cannot be reversed wholesale")

// --- Paid bill: supplier refunds cash ---
const before = { inv: bal("gla_sys_inventory"), cash: bal("gla_sys_cash") }
const b = postGr("GR-R2", { invoiceStatus: "paid" })
const r2 = doReturn(b.receipt, 4) as any
ok(r2.money.ok && r2.money.apReduced === 0 && r2.money.cashRefund === 40_000, "paid bill: cash refund")
ok(bal("gla_sys_cash") === before.cash - 100_000 + 40_000, "Kas: −100.000 paid, +40.000 refunded")
ok(bal("gla_sys_inventory") === before.inv + 60_000, "Persediaan net +60.000")
const cbStore = (await import("../src/lib/cash-bank-store.ts")).loadCashBankStore()
ok(cbStore.movements.some((m) => m.memo.includes(`[GR-RET ${r2.ret.number}]`) && m.type === "deposit" && m.amount === 40_000), "#226: refund mirrored in Kas & Bank")
ok(cbStore.movements.some((m) => m.memo.includes("[GRN-PAID GR-R2]") && m.amount === 100_000), "#226: paid GR mirrored in Kas & Bank")

// --- PKP: PPN Masukan share is reversed ---
localStorage.setItem(tax.TAX_SETTINGS_KEY, JSON.stringify({ ...tax.DEFAULT_TAX_SETTINGS, pkp: true }))
const vatBefore = bal("gla_sys_vat_in")
const c = postGr("GR-R3", { invoiceStatus: "unpaid", purchaseTaxMode: "exclude", purchaseTaxPercent: 11 })
ok(bal("gla_sys_vat_in") === vatBefore + 11_000, "PKP GR: PPN Masukan 11.000")
const r3 = doReturn(c.receipt, 5) as any
ok(r3.ret.amount === 55_500 && r3.money.apReduced === 55_500, "return value includes PPN")
ok(bal("gla_sys_vat_in") === vatBefore + 5_500, "half of the PPN Masukan reversed")
localStorage.setItem(tax.TAX_SETTINGS_KEY, JSON.stringify({ ...tax.DEFAULT_TAX_SETTINGS, pkp: false }))

// --- No-bill bonus goods: reverses other income; consignment: no journal ---
const incomeBefore = bal("gla_sys_other_income")
const d = postGr("GR-R4", { invoiceStatus: "none", noBillTreatment: "bonus" })
const r4 = doReturn(d.receipt, 10) as any
ok(r4.money.ok && bal("gla_sys_other_income") === incomeBefore, "bonus return reverses Pendapatan Lain-lain")
const glCount = gl.loadGlStore().journals.length
const e = postGr("GR-R5", { invoiceStatus: "none", noBillTreatment: "consignment" })
const r5 = doReturn(e.receipt, 2) as any
ok(r5.money.ok && gl.loadGlStore().journals.length === glCount, "consignment: no journal")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced")
console.log(`purchase-return self-check: ${n} checks passed`)
