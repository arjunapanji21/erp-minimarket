// Self-check E06: perubahan qty back office → baris penyesuaian (delta). Jalankan: node scripts/stock-adjustment-self-check.ts
import assert from "node:assert/strict"
import { movementQtySign, quantityAdjustmentLines, type QtyItem } from "../src/lib/stock-adjustment.ts"

let n = 0
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("  ✓", name) }
const item = (id: string, quantity: number): QtyItem => ({ id, sku: id.toUpperCase(), name: id, unit: "pcs", quantity })

ok("tambah 5 → delta +5", () => {
  assert.deepEqual(quantityAdjustmentLines([item("a", 0)], [item("a", 5)]), [
    { itemId: "a", sku: "A", name: "a", unit: "pcs", quantity: 5 },
  ])
})
ok("kurangi → delta negatif; tak berubah → tidak ada baris", () => {
  const lines = quantityAdjustmentLines([item("a", 10), item("b", 3)], [item("a", 7), item("b", 3)])
  assert.equal(lines.length, 1)
  assert.equal(lines[0].quantity, -3)
})
ok("item baru (qty ikut dibuat) & item terhapus tidak jadi penyesuaian", () => {
  assert.deepEqual(quantityAdjustmentLines([item("a", 1)], [item("b", 9)]), [])
})
ok("tanda qty riwayat: keluar (penjualan/produksi/retur beli/transfer) bertanda −", () => {
  for (const t of ["sales_out", "production_out", "purchase_out", "transfer_out"]) assert.equal(movementQtySign(t, 3), "−", t)
  for (const t of ["purchase_in", "sales_return_in", "transfer_in", "production_in", "opening_balance"]) assert.equal(movementQtySign(t, 3), "+", t)
  assert.equal(movementQtySign("adjustment", -2), "−")
  assert.equal(movementQtySign("adjustment", 2), "+")
})
console.log(`stock-adjustment-self-check: ${n} OK`)
