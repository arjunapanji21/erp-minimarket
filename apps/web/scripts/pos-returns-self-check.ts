// Self-check B24: retur per baris (cermin aturan master). Jalankan: node scripts/pos-returns-self-check.ts
import assert from "node:assert/strict"
import { countsAsGrossSale, isFullyReturned, memberReturnEffect, saleReturnEvents, planSaleReturn, remainingReturnable, type ReturnableSale } from "../src/lib/pos-returns.ts"

let n = 0
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("  ✓", name) }
const sale: ReturnableSale = {
  id: "s1",
  status: "completed",
  subtotal: 24000,
  total: 21600,
  lines: [
    { sku: "A", name: "A", quantity: 4, unitPrice: 3500, stockDeducted: 4 },
    { sku: "B", name: "B", quantity: 2, unitPrice: 5000, unit: "dus", baseQuantity: 80, stockDeducted: 80 },
  ],
}

ok("retur 1 dari 4: uang 3.150 (diskon 10% proporsional), stok +1", () => {
  const p = planSaleReturn(sale, { 0: 1 })
  assert.ok(p.ok)
  assert.equal(p.amount, 3150)
  assert.equal(p.lines[0].baseQuantity, 1)
  assert.equal(p.fully, false)
  assert.deepEqual(p.returnedQuantities, [1, 0])
})
ok("tidak bisa retur melebihi qty terjual dikurangi yang sudah diretur", () => {
  const after = { ...sale, returnedQuantities: [1, 0], returnedAmount: 3150 }
  assert.equal(remainingReturnable(after, 0), 3)
  const p = planSaleReturn(after, { 0: 4 })
  assert.equal(p.ok, false)
})
ok("satuan dus: retur 1 dus mengembalikan 40 pcs ke stok", () => {
  const p = planSaleReturn(sale, { 1: 1 })
  assert.ok(p.ok)
  assert.equal(p.lines[0].baseQuantity, 40)
  assert.equal(p.amount, 4500)
})
ok("stok kurang saat jual (dipotong 2 dari 4): retur penuh hanya mengembalikan 2", () => {
  const short = { ...sale, lines: [{ ...sale.lines[0], stockDeducted: 2 }, sale.lines[1]] }
  const a = planSaleReturn(short, { 0: 1 })
  const b = planSaleReturn({ ...short, returnedQuantities: [1, 0] }, { 0: 3 })
  assert.ok(a.ok && b.ok)
  assert.equal(a.lines[0].baseQuantity + b.lines[0].baseQuantity, 2)
})
ok("retur sisa menutup total persis (tanpa selisih pembulatan) & menandai penuh", () => {
  const after = { ...sale, returnedQuantities: [1, 0], returnedAmount: 3150 }
  const p = planSaleReturn(after, { 0: 3, 1: 2 })
  assert.ok(p.ok)
  assert.equal(p.amount, 18450)
  assert.equal(p.fully, true)
  assert.equal(p.returnedAmount, 21600)
  assert.ok(isFullyReturned({ ...after, returnedQuantities: p.returnedQuantities }))
})
ok("pembulatan rupiah: 3 × Rp 3.333 dengan diskon → tidak pernah melebihi total", () => {
  const odd: ReturnableSale = { id: "o", status: "completed", subtotal: 9999, total: 9000, lines: [{ sku: "X", name: "X", quantity: 3, unitPrice: 3333 }] }
  let returned: number[] = [0]
  let amount = 0
  for (let i = 0; i < 3; i++) {
    const p = planSaleReturn({ ...odd, returnedQuantities: returned, returnedAmount: amount }, { 0: 1 })
    assert.ok(p.ok)
    returned = p.returnedQuantities
    amount = p.returnedAmount
  }
  assert.equal(amount, 9000)
})
ok("nota void/refund tidak bisa diretur", () => {
  assert.equal(planSaleReturn({ ...sale, status: "voided" }, { 0: 1 }).ok, false)
})
ok("retur sebagian member: poin diperoleh dibalik proporsional, kumulatif tanpa selisih", () => {
  const base = { total: 21600, pointsEarned: 21, pointsRedeemed: 5 }
  const a = memberReturnEffect({ ...base, returnedBefore: 0, amount: 3150, fully: false })
  assert.deepEqual(a, { total: 3150, pointsEarned: 3, pointsRedeemed: 0, countVisit: false })
  const b = memberReturnEffect({ ...base, returnedBefore: 3150, amount: 3150, fully: false })
  assert.equal(b.pointsEarned, 3) // floor(21×6300/21600)=6 → 6−3
  const c = memberReturnEffect({ ...base, returnedBefore: 6300, amount: 15300, fully: true })
  assert.deepEqual(c, { total: 15300, pointsEarned: 15, pointsRedeemed: 5, countVisit: true })
  assert.equal(a.pointsEarned + b.pointsEarned + c.pointsEarned, 21)
})

ok("retur kecil: poin tidak dibalik melebihi yang wajar (dibulatkan ke bawah)", () => {
  const r = memberReturnEffect({ total: 100000, pointsEarned: 10, amount: 5000, fully: false })
  assert.equal(r.pointsEarned, 0)
})

ok("laporan: retur tercatat di tanggal retur, nota asal tetap utuh", () => {
  const sale = {
    id: "s1", status: "completed", completedAt: "2026-12-01T03:00:00.000Z", total: 24000, returnMode: "lines",
    returnedQuantities: [1, 0], returnedAmount: 3500,
    returnEvents: [{ id: "RET-1", at: "2026-12-03T04:00:00.000Z", amount: 3500, lines: [{ lineIndex: 0, quantity: 1, amount: 3500, cost: 2000 }] }],
    lines: [{ quantity: 4, lineTotal: 14000, unitCost: 2000 }, { quantity: 2, lineTotal: 10000 }],
  }
  assert.equal(countsAsGrossSale(sale), true)
  const events = saleReturnEvents(sale)
  assert.equal(events.length, 1)
  assert.equal(events[0].at, "2026-12-03T04:00:00.000Z")
  assert.equal(events[0].amount, 3500)
})
ok("laporan: retur lama tanpa event memakai sisa returnedAmount (tanggal ledger refund)", () => {
  const legacy = {
    id: "s2", status: "completed", completedAt: "2026-12-01T03:00:00.000Z", updatedAt: "2026-12-02T05:00:00.000Z", total: 24000,
    returnMode: "lines", returnedQuantities: [2, 0], returnedAmount: 7000,
    lines: [{ quantity: 4, lineTotal: 14000, unitCost: 2000 }, { quantity: 2, lineTotal: 10000 }],
  }
  const [ev] = saleReturnEvents(legacy)
  assert.equal(ev.at, "2026-12-02T05:00:00.000Z")
  assert.equal(ev.amount, 7000)
  assert.deepEqual(ev.lines, [{ lineIndex: 0, quantity: 2, amount: 7000, cost: 4000 }])
})
ok("laporan: refund penuh = satu retur di tanggal refund; void tidak dihitung sama sekali", () => {
  const refunded = {
    id: "s3", status: "refunded", completedAt: "2026-12-01T03:00:00.000Z", statusUpdatedAt: "2026-12-04T01:00:00.000Z", total: 15000,
    lines: [{ quantity: 1, lineTotal: 10000, unitCost: 6000 }, { quantity: 1, lineTotal: 5000 }],
  }
  assert.equal(countsAsGrossSale(refunded), true)
  const [ev] = saleReturnEvents(refunded)
  assert.equal(ev.at, "2026-12-04T01:00:00.000Z")
  assert.equal(ev.amount, 15000)
  assert.equal(ev.lines.reduce((s, l) => s + (l.cost ?? 0), 0), 6000)
  const voided = { ...refunded, status: "voided" }
  assert.equal(countsAsGrossSale(voided), false)
  assert.deepEqual(saleReturnEvents(voided), [])
})

console.log(`pos-returns self-check: ${n} lulus`)
