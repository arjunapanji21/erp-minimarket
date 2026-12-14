// Pencarian riwayat nota POS berdasarkan nomor struk.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/pos-sales-search-self-check.ts
import assert from "node:assert/strict"

const { filterSalesByReceiptQuery, saleMatchesReceiptQuery } = await import("../src/lib/pos-sales-search.ts")

const sales = [
  { saleNo: "INV-K1-0001", exchangeFromSaleNo: null },
  { saleNo: "INV-K1-0002", exchangeFromSaleNo: "INV-K1-0001" },
  { saleNo: "inv-k2-0105" },
]

assert.equal(filterSalesByReceiptQuery(sales, "").length, 3, "empty query keeps all")
assert.equal(filterSalesByReceiptQuery(sales, "   ").length, 3, "blank query keeps all")
assert.deepEqual(filterSalesByReceiptQuery(sales, "k2").map((s) => s.saleNo), ["inv-k2-0105"], "case-insensitive partial")
assert.deepEqual(filterSalesByReceiptQuery(sales, "INV-K2-0105").map((s) => s.saleNo), ["inv-k2-0105"], "upper vs lower")
assert.deepEqual(
  filterSalesByReceiptQuery(sales, "k1-0001").map((s) => s.saleNo),
  ["INV-K1-0001", "INV-K1-0002"],
  "matches exchange origin receipt, keeps order",
)
assert.equal(saleMatchesReceiptQuery(sales[0], "zzz"), false, "no match")
console.log("pos-sales-search-self-check OK")
