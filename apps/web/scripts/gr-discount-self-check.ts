// GR line + final discount: totals, pro-rata allocation of the final discount (exact cents),
// discounted FIFO unit cost on purchase_in, AP amount, PPN on the discounted base, validation.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/gr-discount-self-check.ts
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
const near = (a: number, b: number) => Math.abs(a - b) < 0.005
const sum = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100

const d = await import("../src/lib/gr-discount.ts")
const pt = await import("../src/lib/gr-purchase-tax.ts")

// --- amount: percent vs nominal ---
ok(d.grDiscountAmount(100_000, "percent", 10) === 10_000, "10% of 100.000")
ok(d.grDiscountAmount(100_000, "fixed", 7_500) === 7_500, "Rp 7.500 off the line")
ok(d.grDiscountAmount(100_000, "fixed", 150_000) === 100_000, "nominal capped at the line value")
ok(d.grDiscountAmount(100_000, "percent", 150) === 100_000, "percent capped at 100")
ok(d.grDiscountAmount(100_000, "percent", -5) === 0, "negative → no discount")

// --- pro-rata allocation sums exactly ---
const three = d.allocateProRata(100, [500, 500, 500])
ok(sum(three) === 100 && three.join() === "33.34,33.33,33.33", `100 over 3 equal lines (got ${three.join()})`)
const odd = d.allocateProRata(10_000, [33_333.33, 66_666.67, 0])
ok(sum(odd) === 10_000 && odd[2] === 0, `zero-weight line gets nothing (got ${odd.join()})`)
const tiny = d.allocateProRata(0.05, [0.01, 0.01, 1])
ok(sum(tiny) === 0.05 && tiny.every((x, i) => x <= [0.01, 0.01, 1][i]!), "share never exceeds its line")

// --- totals ---
const doc = {
  lines: [
    { receivedQty: 10, unitCost: 10_000, discountKind: "percent" as const, discountValue: 10 }, // 100.000 − 10.000 = 90.000
    { receivedQty: 3, unitCost: 7_000, discountKind: "fixed" as const, discountValue: 1_000 }, // 21.000 − 1.000 = 20.000
    { receivedQty: 7, unitCost: 1_000 }, // 7.000
  ],
  discountKind: "fixed" as const,
  discountValue: 1_000,
}
const t = d.computeGrDiscountTotals(doc)
ok(t.subtotal === 128_000, "subtotal = Σ qty × cost")
ok(t.lineDiscountTotal === 11_000, "line discounts 10.000 + 1.000")
ok(t.afterLineDiscount === 117_000, "after line discounts")
ok(t.globalDiscount === 1_000 && t.netTotal === 116_000, "final discount Rp 1.000 → 116.000")
ok(sum(t.lines.map((l) => l.globalShare)) === 1_000, "final discount shares sum exactly")
ok(sum(t.lines.map((l) => l.net)) === t.netTotal, "line nets sum to the net total")
// 1.000 × 90/117 = 769,23… ; × 20/117 = 170,94… ; × 7/117 = 59,83…
ok(t.lines.map((l) => l.globalShare).join() === "769.23,170.94,59.83", `pro-rata by value after line discount (got ${t.lines.map((l) => l.globalShare).join()})`)
ok(near(t.lines[0]!.netUnitCost! * 10, 89_230.77), "net unit cost × qty = line net")
const pct = d.computeGrDiscountTotals({ ...doc, discountKind: "percent", discountValue: 5 })
ok(pct.globalDiscount === 5_850 && pct.netTotal === 111_150, "final 5% of 117.000")

// Untouched documents keep the exact unit cost (old records).
const plain = [{ receivedQty: 3, unitCost: 3_333.33 }]
ok(d.grNetCostLines({ lines: plain }) === plain, "no discount → lines returned as-is")

// PPN on the discounted base.
const exclude = pt.computeGrPurchaseTaxTotals({ lines: d.grNetCostLines(doc), mode: "exclude", ratePercent: 11 })
ok(exclude.dpp === 116_000 && exclude.taxAmount === 12_760 && exclude.total === 128_760, "exclude: PPN 11% of 116.000")

// --- validation ---
ok(d.validateGrDiscounts(doc) === null, "valid document")
ok(d.validateGrDiscounts({ lines: [{ description: "A", receivedQty: 1, unitCost: 100, discountKind: "percent", discountValue: -1 }] }) !== null, "negative line discount rejected")
ok(d.validateGrDiscounts({ lines: [{ description: "A", receivedQty: 1, unitCost: 100, discountKind: "percent", discountValue: 101 }] }) !== null, "line % above 100 rejected")
ok(d.validateGrDiscounts({ lines: [{ description: "A", receivedQty: 1, unitCost: 100, discountKind: "fixed", discountValue: 101 }] }) !== null, "line Rp above line value rejected")
ok(d.validateGrDiscounts({ ...doc, discountKind: "fixed", discountValue: 117_001 }) !== null, "final Rp above subtotal rejected")
ok(d.validateGrDiscounts({ ...doc, discountKind: "percent", discountValue: 100.5 }) !== null, "final % above 100 rejected")

// --- store: create/post → discounted purchase_in cost; AP amount ---
const inv = await import("../src/lib/inventory-store.ts")
const grs = await import("../src/lib/gr-store.ts")
const br = await import("../src/lib/gr-ap-bridge.ts")
const gl = await import("../src/lib/gl-store.ts")
inv.persistInventory([
  { id: "itm_a", sku: "A", name: "Gula 1kg", unit: "pcs", quantity: 0, conversions: [{ unit: "dus", factorToBase: 10 }], sellPrice: 15_000, category: "Umum", status: "active", updatedAt: "2026-11-01" },
  { id: "itm_b", sku: "B", name: "Kopi", unit: "pcs", quantity: 0, conversions: [], sellPrice: 9_000, category: "Umum", status: "active", updatedAt: "2026-11-01" },
] as any)

const bad = grs.createGoodsReceipt({
  number: "GR-D0", poId: "", poNumber: "", vendor: "PT Pemasok", date: "2026-11-10",
  lines: [{ poLineId: "", description: "Gula 1kg", unit: "pcs", orderedQty: 0, receivedQty: 1, itemId: "itm_a", unitCost: 1_000, discountKind: "fixed", discountValue: 2_000 }],
})
ok("error" in bad, "store rejects a line discount above the line value")

const created = grs.createGoodsReceipt({
  number: "GR-D1", poId: "", poNumber: "", vendor: "PT Pemasok", date: "2026-11-10", invoiceStatus: "unpaid", purchaseTaxMode: "none",
  discountKind: "fixed", discountValue: 1_000,
  lines: [
    // 2 dus × 100.000 = 200.000, −10% = 180.000
    { poLineId: "", description: "Gula 1kg", unit: "dus", orderedQty: 0, receivedQty: 2, itemId: "itm_a", sku: "A", unitCost: 100_000, discountKind: "percent", discountValue: 10 },
    // 20 × 1.000 = 20.000, −Rp 0
    { poLineId: "", description: "Kopi", unit: "pcs", orderedQty: 0, receivedQty: 20, itemId: "itm_b", sku: "B", unitCost: 1_000 },
  ],
})
assert.ok(!("error" in created), JSON.stringify(created))
ok(created.discountValue === 1_000 && created.lines[0]!.discountValue === 10, "discounts persisted on document and line")
const posted = grs.postGoodsReceipt({ receipts: [created] }, created.id)
assert.ok(!("error" in posted), JSON.stringify(posted))
grs.persistGrStore(posted.store)
const mvs = (await import("../src/lib/movement-store.ts")).loadMovementStore().movements
const inA = mvs.find((m) => m.type === "purchase_in" && m.itemId === "itm_a")!
const inB = mvs.find((m) => m.type === "purchase_in" && m.itemId === "itm_b")!
// Final 1.000 over 180.000 / 20.000 → 900 / 100. A: (180.000 − 900) / 20 pcs = 8.955; B: (20.000 − 100) / 20 = 995.
ok(near(inA.unitCost!, 8_955), `FIFO unit cost A net of both discounts per base unit (got ${inA.unitCost})`)
ok(near(inB.unitCost!, 995), `FIFO unit cost B carries its share of the final discount (got ${inB.unitCost})`)
ok(near(inA.unitCost! * inA.quantity + inB.unitCost! * inB.quantity, 199_000), "layer value = discounted total")

const receipt = posted.store.receipts[0]!
ok(br.resolveGrInvoiceAmount(receipt) === 199_000, "AP amount = discounted total")
const ap = br.postGrToAccountsPayable(receipt)
ok(ap.ok === true && "amount" in ap && ap.amount === 199_000, "AP bill at the discounted total")
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0
ok(bal("gla_sys_inventory") === 199_000 && bal("gla_sys_ap") === 199_000, "Dr Persediaan / Cr Utang at the discounted total")
ok(grs.grReturnValue(receipt, [{ lineId: receipt.lines[1]!.id, qty: 10 }], 199_000) === 9_950, "purchase return valued at the discounted cost")

console.log(`gr-discount self-check: ${n} checks passed`)
