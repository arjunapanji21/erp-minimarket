// "Ubah GRN": revision = full reversal of the old revision + repost of the new content, one document.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/gr-revise-self-check.ts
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
const rv = await import("../src/lib/gr-reversal.ts")
const rs = await import("../src/lib/gr-revise.ts")
const apStore = await import("../src/lib/ap-store.ts")
const gl = await import("../src/lib/gl-store.ts")
const cb = await import("../src/lib/cash-bank-store.ts")
const mv = await import("../src/lib/movement-store.ts")
const tax = await import("../src/lib/tax-settings.ts")
const audit = await import("../src/lib/audit-store.ts")
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0
const journalCount = (needle: string) => gl.loadGlStore().journals.filter((j) => (j.memo ?? "").includes(needle)).length

const mkItem = (id: string, sku: string) => ({
  id, sku, name: `Barang ${sku}`, unit: "pcs", quantity: 5, conversions: [], sellPrice: 15_000,
  category: "Umum", status: "active", updatedAt: "2026-11-01",
}) as any
inv.persistInventory([mkItem("itm_a", "A-1"), mkItem("itm_b", "B-1"), mkItem("itm_c", "C-1"), mkItem("itm_d", "D-1")])
const qtyOf = (id: string) => inv.loadInventory().find((i) => i.id === id)!.quantity
const snap = (itemId: string) => ({
  inv: bal("gla_sys_inventory"), ap: bal("gla_sys_ap"), cash: bal("gla_sys_cash"), bank: bal("gla_sys_bank"), vat: bal("gla_sys_vat_in"), qty: qtyOf(itemId),
})
const delta = (a: ReturnType<typeof snap>, b: ReturnType<typeof snap>) => ({
  inv: b.inv - a.inv, ap: b.ap - a.ap, cash: b.cash - a.cash, bank: b.bank - a.bank, vat: b.vat - a.vat, qty: b.qty - a.qty,
})

type Spec = { qty?: number; cost?: number; invoiceStatus?: string; dp?: number; paidFromKind?: string; tax?: "none" | "exclude"; disc?: number; vendor?: string }
function editInput(receipt: any, spec: Spec = {}): any {
  const line = receipt.lines[0]
  return {
    number: receipt.number, poId: "", poNumber: "", vendor: spec.vendor ?? receipt.vendor, vendorId: undefined, date: receipt.date,
    invoiceStatus: spec.invoiceStatus ?? receipt.invoiceStatus ?? "unpaid",
    invoiceAmountPaid: spec.dp ?? receipt.invoiceAmountPaid, paidFromKind: spec.paidFromKind ?? receipt.paidFromKind,
    purchaseTaxMode: spec.tax ?? receipt.purchaseTaxMode ?? "none", purchaseTaxPercent: 11,
    lines: [{
      id: line.id, poLineId: line.poLineId, description: line.description, unit: line.unit,
      orderedQty: spec.qty ?? line.receivedQty, receivedQty: spec.qty ?? line.receivedQty, itemId: line.itemId, sku: line.sku,
      unitCost: spec.cost ?? line.unitCost,
      ...(spec.disc !== undefined ? { discountKind: "percent", discountValue: spec.disc } : { discountKind: line.discountKind, discountValue: line.discountValue }),
    }],
  }
}
function postDirect(number: string, itemId: string, spec: Spec & { qty: number; cost: number }) {
  const it = inv.loadInventory().find((i) => i.id === itemId)!
  const created = grs.createGoodsReceipt({
    number, poId: "", poNumber: "", vendor: "PT Pemasok", date: "2026-11-10",
    invoiceStatus: spec.invoiceStatus ?? "unpaid", invoiceAmountPaid: spec.dp, paidFromKind: spec.paidFromKind,
    purchaseTaxMode: spec.tax ?? "none", purchaseTaxPercent: 11,
    lines: [{ poLineId: "", description: it.name, unit: it.unit, orderedQty: 0, receivedQty: spec.qty, itemId: it.id, sku: it.sku, unitCost: spec.cost,
      ...(spec.disc !== undefined ? { discountKind: "percent", discountValue: spec.disc } : {}) }],
  } as any)
  assert.ok(!("error" in created), JSON.stringify(created))
  const posted = grs.postGoodsReceipt({ receipts: [created, ...grs.loadGrStore().receipts] }, created.id)
  assert.ok(!("error" in posted), JSON.stringify(posted))
  grs.persistGrStore(posted.store)
  const receipt = posted.store.receipts.find((r) => r.id === created.id)!
  const ap = br.postGrToAccountsPayable(receipt)
  assert.ok(ap.ok || "skipped" in ap, JSON.stringify(ap))
  return receipt
}
function revise(receipt: any, spec: Spec, reason = "salah input") {
  const out = rs.reviseGoodsReceipt(grs.loadGrStore(), receipt.id, editInput(receipt, spec), { reason, by: "Budi" })
  if (out.ok) grs.persistGrStore(out.store)
  return out
}

// --- 1. Quantity: revised GRN ends up exactly like a GRN entered correctly in the first place ---
const base1 = snap("itm_a")
const r1 = postDirect("GRN-V1", "itm_a", { qty: 10, cost: 10_000 })
const rev1 = revise(r1, { qty: 12 })
ok(rev1.ok === true, "revision ok: " + JSON.stringify(rev1))
const afterRevised = snap("itm_a")
const base2 = snap("itm_b")
postDirect("GRN-V1C", "itm_b", { qty: 12, cost: 10_000 })
const afterDirect = snap("itm_b")
const dRev = delta(base1, afterRevised)
const dDir = delta(base2, afterDirect)
ok(JSON.stringify(dRev) === JSON.stringify(dDir) && dRev.inv === 120_000 && dRev.ap === 120_000 && dRev.qty === 12, `qty 10→12 ends like a correct GRN: ${JSON.stringify(dRev)}`)
const doc = grs.loadGrStore().receipts.find((r) => r.id === r1.id)!
ok(doc.revision === 2 && doc.number === "GRN-V1" && doc.id === r1.id && doc.status === "posted", "one document: same id/number, revision 2, still posted")
ok(doc.revisions?.length === 1 && doc.revisions[0].revision === 1 && doc.revisions[0].total === 100_000 && doc.revisions[0].lines[0].qty === 10 && doc.revisions[0].reason === "salah input" && doc.revisions[0].revisedBy === "Budi", "history keeps the old revision (lines, total, who, why)")
ok(journalCount("[GRN-AP GRN-V1]") === 1 && journalCount("[GRN-AP-REV GRN-V1]") === 1 && journalCount("[GRN-AP GRN-V1#r2]") === 1, "journals: original + counter + revision-2 posting")
const billsV1 = apStore.loadApStore().bills.filter((b) => (b.memo ?? "").includes("GRN-V1 "))
ok(billsV1.length === 2 && billsV1.filter((b) => b.status === "void").length === 1 && billsV1.find((b) => b.status !== "void")!.amount === 120_000, "old bill void (kept), new live bill 120.000")
ok(/revisi 2/.test(billsV1.find((b) => b.status !== "void")!.memo ?? ""), "new bill memo names revision 2")
const ins = mv.loadMovementStore().movements.filter((m) => m.transferId === r1.id && m.type === "purchase_in")
ok(ins.length === 2 && ins.filter((m) => m.grRevision === 2).length === 1, "stock-in of revision 2 marked grRevision 2")
const entries = audit.loadEntries().filter((e) => e.action === "gr-revise")
ok(entries.length === 1 && /qty 10→12/.test(entries[0].details) && /salah input/.test(entries[0].details), "audit log gr-revise with per-line difference")

// --- 2. Cancelling a revised receipt returns everything to zero ---
const toZero = rv.reverseGoodsReceiptFully(grs.loadGrStore(), r1.id, { by: "Budi", reason: "batal" })
ok(toZero.ok === true, "revised receipt can still be reversed")
if (toZero.ok) grs.persistGrStore(toZero.store)
ok(qtyOf("itm_a") === base1.qty && bal("gla_sys_inventory") === afterDirect.inv - dDir.inv && journalCount("[GRN-AP-REV GRN-V1#r2]") === 1, "reversing revision 2: stock back, own counter journal")
ok(bal("gla_sys_ap") === base1.ap + dDir.ap && bal("gla_sys_inventory") === base1.inv + dDir.inv, "only the control GRN is left in Persediaan/Utang")

// --- 3. Unit price and discount + PPN (PKP) ---
localStorage.setItem(tax.TAX_SETTINGS_KEY, JSON.stringify({ ...tax.DEFAULT_TAX_SETTINGS, pkp: true }))
const bC = snap("itm_c")
const r3 = postDirect("GRN-V3", "itm_c", { qty: 10, cost: 10_000 })
ok(revise(r3, { cost: 11_000, disc: 10, tax: "exclude" }).ok === true, "price + discount + PPN revision ok")
const dRev3 = delta(bC, snap("itm_c"))
const bD = snap("itm_d")
postDirect("GRN-V3C", "itm_d", { qty: 10, cost: 11_000, disc: 10, tax: "exclude" })
const dDir3 = delta(bD, snap("itm_d"))
ok(JSON.stringify(dRev3) === JSON.stringify(dDir3) && dRev3.vat > 0, `price/discount/PPN end like a correct GRN: ${JSON.stringify(dRev3)}`)
localStorage.setItem(tax.TAX_SETTINGS_KEY, JSON.stringify({ ...tax.DEFAULT_TAX_SETTINGS, pkp: false }))

// --- 4. Vendor: free while nothing is paid, locked after a DP ---
const r4 = postDirect("GRN-V4", "itm_a", { qty: 2, cost: 5_000 })
ok(revise(r4, { vendor: "CV Baru" }).ok === true, "vendor change allowed while unpaid")
const billV4 = apStore.loadApStore().bills.find((b) => (b.memo ?? "").includes("GRN-V4 ") && b.status !== "void")!
ok(apStore.loadApStore().vendors.find((v) => v.id === billV4.vendorId)?.name === "CV Baru", "new bill sits under the new vendor")
const r4b = postDirect("GRN-V4B", "itm_a", { qty: 2, cost: 5_000, invoiceStatus: "partial", dp: 3_000 })
const blockedVendor = revise(r4b, { vendor: "CV Lain" })
ok(!blockedVendor.ok && /Vendor/.test(blockedVendor.error), "vendor change refused once a DP was paid")

// --- 5. DP revised: Kas moves by the net DP change only ---
const bk = snap("itm_a")
const r5 = postDirect("GRN-V5", "itm_a", { qty: 10, cost: 10_000, invoiceStatus: "partial", dp: 40_000 })
ok(bal("gla_sys_cash") === bk.cash - 40_000, "DP 40.000 paid from Kas")
ok(revise(r5, { dp: 60_000 }).ok === true, "DP 40.000 → 60.000")
ok(bal("gla_sys_cash") === bk.cash - 60_000 && bal("gla_sys_ap") === bk.ap + 40_000, "Kas −60.000 net, Utang +40.000 (100.000 − 60.000)")
const dpRows = cb.loadCashBankStore().movements.filter((m) => m.memo.includes("GRN-V5"))
ok(dpRows.some((m) => m.memo.includes("[GRN-PAID-REV GRN-V5]")) && dpRows.some((m) => m.memo.includes("[GRN-PAID GRN-V5#r2]") && m.amount === 60_000), "Kas & Bank: old DP counter row + new DP row")
// invalid DP above the new total
const tooMuch = revise(grs.loadGrStore().receipts.find((r) => r.id === r5.id)!, { qty: 1, dp: 60_000 })
ok(!tooMuch.ok && /lebih besar/.test(tooMuch.error), "DP above the new total refused (nothing posted)")

// --- 6. Guards ---
const r6 = postDirect("GRN-V6", "itm_a", { qty: 5, cost: 1_000 })
ok(!revise(r6, { qty: 6 }, "  ").ok, "reason is required")
ok(!rs.reviseGoodsReceipt(grs.loadGrStore(), r6.id, { ...editInput(r6, {}), number: "GRN-OTHER" }, { reason: "x" }).ok, "number cannot change")
const billV6 = apStore.loadApStore().bills.find((b) => (b.memo ?? "").includes("GRN-V6 "))!
apStore.persistApStore(apStore.recordApPayment(apStore.loadApStore(), { billId: billV6.id, amount: 1_000 }) as any)
const paidLater = revise(r6, { qty: 6 })
ok(!paidLater.ok && /Utang Usaha/.test(paidLater.error), "payment after receipt blocks revision")
ok(grs.loadGrStore().receipts.find((r) => r.id === r6.id)!.revision === undefined, "blocked revision changed nothing")
const r7 = postDirect("GRN-V7", "itm_b", { qty: 5, cost: 1_000 })
const withReturn = { ...grs.loadGrStore().receipts.find((r) => r.id === r7.id)!, returns: [{ id: "x", number: "RB-1", date: "2026-11-11", reason: "r", lines: [], amount: 0, createdAt: "" }] }
grs.persistGrStore({ receipts: grs.loadGrStore().receipts.map((r) => (r.id === r7.id ? withReturn : r)) })
ok(!revise(r7, { qty: 4 }).ok, "receipt with a purchase return cannot be revised")
const draftOnly = grs.createGoodsReceipt({ number: "GRN-DRAFT", poId: "", poNumber: "", vendor: "PT", date: "2026-11-10", lines: [{ poLineId: "", description: "x", unit: "pcs", orderedQty: 1, receivedQty: 1, itemId: "itm_a", sku: "A-1", unitCost: 1 }] } as any) as any
grs.persistGrStore({ receipts: [draftOnly, ...grs.loadGrStore().receipts] })
ok(!rs.reviseGoodsReceipt(grs.loadGrStore(), draftOnly.id, editInput(draftOnly), { reason: "x" }).ok, "a draft is edited normally, not revised")

// --- 7. Interrupted revision continues; changed content in between is refused ---
const r8 = postDirect("GRN-V8", "itm_d", { qty: 4, cost: 2_000 })
const old8 = grs.loadGrStore().receipts.find((r) => r.id === r8.id)!
const q0 = qtyOf("itm_d")
br.reverseGrAccountsPayable(old8)
grs.reverseGrStockAndCost(old8)
const half = { ...old8, revision: 2, lines: old8.lines.map((l) => ({ ...l, receivedQty: 6, orderedQty: 6 })) } as any
const stockedHalf = grs.stockInRevisedReceipt(grs.loadGrStore(), half)
ok(stockedHalf.ok === true && qtyOf("itm_d") === q0 - 4 + 6, "simulated crash: old reversed, new stock already in")
const conflicting = revise(r8, { qty: 7 })
ok(!conflicting.ok && /isi barang yang berbeda/.test(conflicting.error) && qtyOf("itm_d") === q0 - 4 + 6, "different content after a crash is refused, stock untouched")
const resumed = revise(r8, { qty: 6 })
ok(resumed.ok === true && qtyOf("itm_d") === q0 - 4 + 6, "same content continues without adding stock twice")
ok(journalCount("[GRN-AP GRN-V8#r2]") === 1 && journalCount("[GRN-AP-REV GRN-V8]") === 1, "journals not doubled")
const live8 = apStore.loadApStore().bills.filter((b) => (b.memo ?? "").includes("GRN-V8 ") && b.status !== "void")
ok(live8.length === 1 && live8[0].amount === 12_000, "exactly one live bill (6 × 2.000)")

ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced")
console.log(`gr-revise self-check: ${n} checks passed`)
