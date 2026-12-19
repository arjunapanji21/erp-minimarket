// Full reversal of a posted GRN: counter-journals (Persediaan/Utang, tanpa tagihan, DP), Kas & Bank,
// bill void (not deleted), stock with reversalOf, resumable/idempotent, never deletable, old-data repair.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/gr-reversal-self-check.ts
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
const apStore = await import("../src/lib/ap-store.ts")
const gl = await import("../src/lib/gl-store.ts")
const cb = await import("../src/lib/cash-bank-store.ts")
const mv = await import("../src/lib/movement-store.ts")
const tax = await import("../src/lib/tax-settings.ts")
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0
const journalCount = (needle: string) => gl.loadGlStore().journals.filter((j) => (j.memo ?? "").includes(needle)).length

inv.persistInventory([{
  id: "itm_rev_1", sku: "REV-1", name: "Gula 1kg", unit: "pcs", quantity: 5, conversions: [],
  sellPrice: 15_000, category: "Umum", status: "active", updatedAt: "2026-11-01",
} as any])
const item = inv.loadInventory()[0]
const qtyOf = () => inv.loadInventory().find((i) => i.id === item.id)!.quantity
const startQty = qtyOf()

function postGr(number: string, extra: Record<string, unknown> = {}) {
  const created = grs.createGoodsReceipt({
    number, poId: "", poNumber: "", vendor: "PT Pemasok", date: "2026-11-10",
    lines: [{ poLineId: "", description: item.name, unit: item.unit, orderedQty: 0, receivedQty: 10, itemId: item.id, sku: item.sku, unitCost: 10_000 }],
    ...extra,
  } as any)
  assert.ok(!("error" in created), JSON.stringify(created))
  const store = { receipts: [created, ...grs.loadGrStore().receipts] }
  const posted = grs.postGoodsReceipt(store, created.id)
  assert.ok(!("error" in posted), JSON.stringify(posted))
  grs.persistGrStore(posted.store)
  const receipt = posted.store.receipts.find((r) => r.id === created.id)!
  const ap = br.postGrToAccountsPayable(receipt)
  return { receipt, ap }
}
const reverse = (id: string, reason = "salah input") => {
  const out = rv.reverseGoodsReceiptFully(grs.loadGrStore(), id, { reason, by: "Budi" })
  if (out.ok) grs.persistGrStore(out.store)
  return out
}

// --- 1. Tempo, unpaid: Persediaan & Utang return to zero, bill kept as void ---
const a = postGr("GRN-R1", { invoiceStatus: "unpaid" })
ok(a.ap.ok === true && qtyOf() === startQty + 10, "posted: stock +10")
ok(bal("gla_sys_inventory") === 100_000 && bal("gla_sys_ap") === 100_000, "GL before: Persediaan 100.000, Utang 100.000")
const r1 = reverse(a.receipt.id)
ok(r1.ok === true, "reversal ok: " + JSON.stringify(r1))
ok(bal("gla_sys_inventory") === 0 && bal("gla_sys_ap") === 0, "GL after: Persediaan and Utang back to 0")
ok(journalCount("[GRN-AP-REV GRN-R1]") === 1 && journalCount("[GRN-AP GRN-R1]") === 1, "original journal kept + one counter journal")
ok(qtyOf() === startQty, "stock back to start")
const bills1 = apStore.loadApStore().bills.filter((b) => (b.memo ?? "").includes("GRN-R1"))
ok(bills1.length === 1 && bills1[0].status === "void" && Boolean(bills1[0].voidedAt) && /dibalik/.test(bills1[0].voidNote ?? ""), "bill is void with note, not deleted")
const doc1 = grs.loadGrStore().receipts.find((r) => r.id === a.receipt.id)!
ok(doc1.status === "reversed" && doc1.reversedBy === "Budi" && doc1.reversalReason === "salah input" && Boolean(doc1.reversedAt), "status reversed + who/why/when")
const movs = mv.loadMovementStore().movements.filter((m) => m.transferId === a.receipt.id)
const mIn = movs.find((m) => m.type === "purchase_in")!
const mOut = movs.find((m) => m.type === "purchase_out")!
ok(mOut.reversalOf === mIn.id && /Pembalik GRN-R1/.test(mOut.notes ?? ""), "counter movement marked reversalOf + 'Pembalik GRN-R1'")
const again = reverse(a.receipt.id)
ok(!again.ok, "a reversed receipt cannot be reversed again")
ok(bal("gla_sys_ap") === 0 && qtyOf() === startQty, "no double effect")

// --- 2. Not deletable ---
ok(grs.canDeleteGr("reversed") === false, "reversed: delete not offered")
const del = grs.deleteGoodsReceipt(grs.loadGrStore(), a.receipt.id)
ok("error" in del, "deleteGoodsReceipt refuses a reversed receipt")
ok(grs.canDeleteGr("draft") && grs.canDeleteGr("cancelled") && !grs.canDeleteGr("cancelled", { hasPostings: true }) && !grs.canDeleteGr("posted"), "only draft / cancelled draft are deletable")

// --- 3. No bill (cash): Kas mirrored back, also in Kas & Bank ---
const cashBefore = bal("gla_sys_cash")
const b = postGr("GRN-R2", { invoiceStatus: "none", noBillTreatment: "cash" })
ok(bal("gla_sys_cash") === cashBefore - 100_000 && bal("gla_sys_inventory") === 100_000, "no-bill cash: Dr Persediaan / Cr Kas")
ok(reverse(b.receipt.id).ok === true, "no-bill reversal ok")
ok(bal("gla_sys_cash") === cashBefore && bal("gla_sys_inventory") === 0, "Kas and Persediaan restored")
const cbm = cb.loadCashBankStore().movements
ok(cbm.some((m) => m.memo.includes("[GRN-NB GRN-R2]")) && cbm.some((m) => m.memo.includes("[GRN-NB-REV GRN-R2]") && m.type === "deposit" && m.amount === 100_000), "Kas & Bank: payment and its counter movement")

// --- 4. DP paid at receipt (old rule blocked this) ---
// DP "from bank" while no bank account exists: the Kas & Bank row was never posted, so no phantom counter row either.
const noAcc = postGr("GRN-R3A", { invoiceStatus: "partial", invoiceAmountPaid: 5_000, paidFromKind: "bank" })
ok(!cb.loadCashBankStore().movements.some((m) => m.memo.includes("GRN-R3A")), "no bank account: no Kas & Bank row for the DP")
ok(reverse(noAcc.receipt.id).ok === true && !cb.loadCashBankStore().movements.some((m) => m.memo.includes("GRN-R3A")), "reversal posts no phantom Kas & Bank row")
ok(bal("gla_sys_bank") === 0 && bal("gla_sys_ap") === 0, "GL still reversed (Bank and Utang 0)")
const bankAccount = cb.createCashBankAccount({ name: "BCA", type: "bank", currency: "IDR", balance: 1_000_000 })
cb.persistCashBankStore({ ...cb.loadCashBankStore(), accounts: [bankAccount, ...cb.loadCashBankStore().accounts] })
const c = postGr("GRN-R3", { invoiceStatus: "partial", invoiceAmountPaid: 40_000, paidFromKind: "bank" })
ok(bal("gla_sys_ap") === 100_000 - 40_000 && bal("gla_sys_bank") === -40_000, "DP: Utang 60.000, Bank -40.000")
ok(rv.checkGrReversible(grs.loadGrStore().receipts.find((r) => r.id === c.receipt.id)).ok === true, "DP at receipt does not block reversal")
ok(reverse(c.receipt.id).ok === true, "DP receipt reversed")
ok(bal("gla_sys_ap") === 0 && bal("gla_sys_bank") === 0 && bal("gla_sys_inventory") === 0, "Utang, Bank and Persediaan all back to 0")
ok(journalCount("[GRN-PAID-REV GRN-R3]") === 1 && journalCount("[GRN-AP-REV GRN-R3]") === 1, "DP counter journal + AP counter journal")
ok(cb.loadCashBankStore().movements.some((m) => m.memo.includes("[GRN-PAID GRN-R3]") && m.accountId === bankAccount.id), "DP was paid from the bank account")
const bankRev = cb.loadCashBankStore().movements.find((m) => m.memo.includes("[GRN-PAID-REV GRN-R3]"))
ok(Boolean(bankRev) && bankRev!.type === "deposit" && bankRev!.amount === 40_000, "money back in Kas & Bank (40.000)")

// --- 5. Later AP payment and returns still block ---
const d = postGr("GRN-R4", { invoiceStatus: "unpaid" })
const billD = apStore.loadApStore().bills.find((x) => (x.memo ?? "").includes("GRN-R4"))!
apStore.persistApStore(apStore.recordApPayment(apStore.loadApStore(), { billId: billD.id, amount: 30_000 }) as any)
const blocked = reverse(d.receipt.id)
ok(!blocked.ok && /Utang Usaha/.test(blocked.error) && grs.loadGrStore().receipts.find((r) => r.id === d.receipt.id)!.status === "posted", "payment after receipt blocks; nothing changed")
ok(bal("gla_sys_ap") === 100_000 && qtyOf() === startQty + 10, "refusal posted no journal and moved no stock")

// --- 6. Interrupted run continues (idempotent) ---
const e = postGr("GRN-R5", { invoiceStatus: "partial", invoiceAmountPaid: 25_000 })
const eDoc = grs.loadGrStore().receipts.find((r) => r.id === e.receipt.id)!
const moneyOnly = br.reverseGrAccountsPayable(eDoc, { reason: "simulasi" })
ok(moneyOnly.ok === true, "step 1 (money) done, then 'crash' before stock/status")
ok(grs.loadGrStore().receipts.find((r) => r.id === e.receipt.id)!.status === "posted" && qtyOf() === startQty + 20, "still posted, stock not yet reversed")
const apBefore = bal("gla_sys_ap")
const resumed = reverse(e.receipt.id)
ok(resumed.ok === true, "second run completes")
ok(bal("gla_sys_ap") === apBefore && journalCount("[GRN-AP-REV GRN-R5]") === 1 && journalCount("[GRN-PAID-REV GRN-R5]") === 1, "money steps not posted twice")
ok(qtyOf() === startQty + 10, "stock reversed exactly once (GRN-R4 still holds +10)")
const stockAgain = grs.reverseGrStockAndCost(eDoc)
ok(stockAgain.ok && stockAgain.alreadyDone && qtyOf() === startQty + 10, "stock step alone is idempotent")

// --- 7. PKP: PPN Masukan mirrored ---
localStorage.setItem(tax.TAX_SETTINGS_KEY, JSON.stringify({ ...tax.DEFAULT_TAX_SETTINGS, pkp: true }))
const vatBefore = bal("gla_sys_vat_in")
const f = postGr("GRN-R6", { invoiceStatus: "unpaid", purchaseTaxMode: "exclude", purchaseTaxPercent: 11 })
ok(bal("gla_sys_vat_in") === vatBefore + 11_000, "PKP receipt books PPN Masukan 11.000")
ok(reverse(f.receipt.id).ok === true && bal("gla_sys_vat_in") === vatBefore, "PPN Masukan reversed")
localStorage.setItem(tax.TAX_SETTINGS_KEY, JSON.stringify({ ...tax.DEFAULT_TAX_SETTINGS, pkp: false }))

// --- 8. Old data: cancelled GRN with journal but no counter journal ---
const h = postGr("GRN-OLD", { invoiceStatus: "partial", invoiceAmountPaid: 10_000 })
// Old flow: stock reversed by hand + status cancelled, journals left standing.
inv.persistInventory(inv.loadInventory().map((i) => (i.id === item.id ? { ...i, quantity: i.quantity - 10 } : i)))
grs.persistGrStore({ receipts: grs.loadGrStore().receipts.map((r) => (r.id === h.receipt.id ? { ...r, status: "cancelled" as const } : r)) })
const qtyAfterOld = qtyOf()
const missing = rv.listGrsMissingReversal()
ok(missing.length === 1 && missing[0].number === "GRN-OLD", "repair finds the old cancelled receipt")
const apWithOld = bal("gla_sys_ap")
const fixed = rv.repairCancelledGrReversals()
ok(fixed.repaired.join() === "GRN-OLD" && fixed.failed.length === 0, "repair posted the counter journals")
ok(bal("gla_sys_ap") === apWithOld - 90_000, "Utang of the old receipt (90.000 after DP) reversed")
ok(qtyOf() === qtyAfterOld, "repair does not touch stock")
ok(rv.listGrsMissingReversal().length === 0 && rv.repairCancelledGrReversals().repaired.length === 0, "repair is idempotent")
ok(grs.loadGrStore().receipts.find((r) => r.id === h.receipt.id)!.status === "reversed", "old receipt now 'reversed' (undeletable)")

// --- 9. Whole ledger stays balanced; reversed receipts hold Persediaan/Utang at zero ---
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced")
console.log(`gr-reversal self-check: ${n} checks passed`)
