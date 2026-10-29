import assert from "node:assert/strict"
import { buildZReport } from "../src/lib/pos-z-report.ts"

const rp = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`
let pass = 0
const input0: Parameters<typeof buildZReport>[0] = {
  shift: { id: "SH-1", registerCode: "K2", cashierName: "Budi", openedAt: "2026-10-28T01:00:00Z", openingCash: 200_000 },
  sales: [
    { shiftId: "SH-1", status: "completed", paymentMethod: "cash", total: 50_000 },
    { shiftId: "SH-1", status: "completed", paymentMethod: "cash", total: 42_226, returnedAmount: 42_226 },
    { shiftId: "SH-1", status: "completed", paymentMethod: "qr", total: 30_000 },
    { shiftId: "SH-1", status: "voided", paymentMethod: "cash", total: 10_000 },
    { shiftId: "SH-1", status: "refunded", paymentMethod: "card", total: 25_000 },
    { shiftId: "SH-2", status: "completed", paymentMethod: "cash", total: 999_999 },
  ],
  cashRefunds: 42_226,
  cashIn: 20_000,
  cashOut: 5_000,
  expectedCash: 265_000,
  countedCash: 264_000,
  variance: -1_000,
  closedAt: "2026-10-28T10:00:00Z",
  closedBy: "budi",
  approver: null,
  formatMoney: rp,
}
const job = buildZReport(input0)
const get = (label: string) => job.metaLines.find((m) => m.label === label)?.value
assert.equal(get("Tunai (2)"), rp(92_226)); pass++
assert.equal(get("QRIS (1)"), rp(30_000)); pass++
assert.equal(get("Void (1)"), rp(10_000)); pass++
assert.equal(get("Refund (1)"), rp(25_000)); pass++
assert.equal(get("Modal awal"), rp(200_000)); pass++
assert.equal(get("Selisih"), rp(-1_000)); pass++
assert.ok(get("Ditutup")); pass++
assert.equal(job.lines.length, 0, "tidak ada baris '@ Rp 0'"); pass++
assert.ok(!job.footerLines.some((f) => /terima kasih/i.test(f)), "tanpa footer struk pelanggan"); pass++
assert.ok(job.metaLines.every((m) => !/^\d{4,}$/.test(m.value)), "tidak ada angka mentah tanpa format"); pass++
assert.equal(job.totalLabel, "PENJUALAN BERSIH"); pass++
assert.equal(job.total, 92_226 + 30_000 - 42_226, "total = penjualan bersih"); pass++
assert.equal(job.metaLines.filter((m) => /Ekspektasi kas/.test(m.label)).length, 1); pass++
assert.equal(get("Retur/refund tunai"), `-${rp(42_226)}`); pass++
const zero = buildZReport({ ...input0, cashRefunds: 0, cashOut: 0 })
assert.ok(zero.metaLines.every((m) => !/^-Rp\s?0$/.test(m.value.replace(/\u00a0/g, " "))), "tanpa '-Rp 0'"); pass++
console.log(`pos-z-report self-check: ${pass} lulus`)
