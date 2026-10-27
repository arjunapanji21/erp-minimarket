// Self-check B24: retur per baris (cermin aturan master). Jalankan: node scripts/pos-returns-self-check.ts
import assert from "node:assert/strict"
import { isFullyReturned, planSaleReturn, remainingReturnable, type ReturnableSale } from "../src/lib/pos-returns.ts"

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
console.log(`pos-returns self-check: ${n} lulus`)
