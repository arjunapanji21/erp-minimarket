// Self-check: laporan penjualan lokal — retur di tanggal retur, tukar barang = satu transaksi.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/sales-report-returns-self-check.ts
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

const { buildSalesTransactions, summarizeSalesReport, buildSalesByPayment } = await import("../src/lib/sales-report.ts")

let n = 0
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("  ✓", name) }
const day = (d: number) => ({ from: new Date(Date.UTC(2026, 11, d)), to: new Date(Date.UTC(2026, 11, d, 23, 59, 59)) })
const base = {
  registerCode: "K1", shiftId: "sh", cashierUsername: "kasir", cashierName: "Kasir", itemCount: 2, subtotal: 15000, discount: 0, tax: 0,
  paymentMethod: "cash", tendered: 15000, change: 0, paymentReference: null, status: "completed" as const,
}
const line = (q: number, price: number) => ({ productId: `p${price}`, name: `B${price}`, sku: `S${price}`, quantity: q, unitPrice: price, lineTotal: q * price })
const original = {
  ...base, id: "s-old", saleNo: "S-OLD", completedAt: "2026-12-01T03:00:00.000Z", total: 15000, lines: [line(1, 10000), line(1, 5000)],
  returnMode: "lines" as const, returnedQuantities: [1, 0], returnedAmount: 10000,
  returnEvents: [{ id: "RET-X", at: "2026-12-03T03:00:00.000Z", amount: 10000, lines: [{ lineIndex: 0, quantity: 1, amount: 10000 }] }],
}
const replacement = {
  ...base, id: "s-new", saleNo: "S-NEW", completedAt: "2026-12-03T03:05:00.000Z", total: 12000, itemCount: 1, subtotal: 12000,
  lines: [line(1, 12000)], exchangeReturnId: "RET-X", exchangeFromSaleNo: "S-OLD", exchangeCredit: 10000,
}
const plainReturn = {
  ...base, id: "s-ret", saleNo: "S-RET", completedAt: "2026-12-01T04:00:00.000Z", total: 15000, lines: [line(1, 10000), line(1, 5000)],
  returnMode: "lines" as const, returnedQuantities: [0, 1], returnedAmount: 5000,
  returnEvents: [{ id: "RET-Y", at: "2026-12-03T05:00:00.000Z", amount: 5000, lines: [{ lineIndex: 1, quantity: 1, amount: 5000 }] }],
}
const sales = [original, replacement, plainReturn] as never

ok("hari jual: nota asal utuh (tidak ditulis ulang oleh retur belakangan)", () => {
  const s = summarizeSalesReport(buildSalesTransactions({ period: day(1), source: "pos", sales }))
  assert.equal(s.total, 30000)
  assert.equal(s.txnCount, 2)
})
ok("hari retur: retur biasa = baris minus; tukar barang = satu transaksi selisih", () => {
  const rows = buildSalesTransactions({ period: day(3), source: "pos", sales })
  assert.equal(rows.length, 2)
  const exchange = rows.find((r) => r.id === "pos:s-new")!
  assert.equal(exchange.total, 2000)
  assert.equal(exchange.paymentMethod, "tukar barang")
  assert.match(exchange.number, /tukar S-OLD/)
  const ret = rows.find((r) => r.id.startsWith("ret:"))!
  assert.equal(ret.total, -5000)
  const s = summarizeSalesReport(rows)
  assert.equal(s.total, -3000)
  assert.equal(s.txnCount, 1)
  assert.deepEqual(buildSalesByPayment(rows).map((r) => [r.paymentMethod, r.total, r.txnCount]).sort(), [["cash", -5000, 0], ["tukar barang", 2000, 1]])
})

console.log(`sales-report-returns self-check: ${n} lulus`)
