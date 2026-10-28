// Self-check E08/E12: aturan kas laci. Jalankan: node scripts/pos-cash-self-check.ts
import assert from "node:assert/strict"
import { adoptedShiftTotals, DEFAULT_CASH_LIMITS, drawerBreakdown, evaluateCashMovement, normalizeCashLimits, refundIsCash, rupiahText } from "../src/lib/pos-cash-rules.ts"
import { remapOutboxShiftId } from "../src/lib/pos-shift-recovery.ts"

let n = 0
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("  ✓", name) }

ok("ekspektasi = modal + tunai − retur tunai + masuk − keluar (E12)", () => {
  const b = drawerBreakdown(
    { id: "s", openingCash: 100_000, cashSalesTotal: 50_000, cashRefundTotal: 42_226 },
    [
      { shiftId: "s", kind: "cash-in", amount: 20_000 },
      { shiftId: "s", kind: "cash-out", amount: 5_000 },
      { shiftId: "lain", kind: "cash-out", amount: 999 },
    ],
  )
  assert.equal(b.expected, 100_000 + 50_000 - 42_226 + 20_000 - 5_000)
  assert.equal(b.cashRefunds, 42_226)
})
ok("shift lama tanpa cashRefundTotal tetap dihitung (0)", () => {
  assert.equal(drawerBreakdown({ id: "s", openingCash: 10, cashSalesTotal: 5 }).expected, 15)
})
ok("retur nota kartu: tunai hanya bila dipilih tunai", () => {
  assert.equal(refundIsCash("cash"), true)
  assert.equal(refundIsCash("card"), false)
  assert.equal(refundIsCash("card", "original"), false)
  assert.equal(refundIsCash("qris", "cash"), true)
})
ok("kas keluar Rp 50 jt ditolak (batas wajar, E08)", () => {
  const r = evaluateCashMovement({ kind: "cash-out", amount: 50_000_000, drawerCash: 60_000_000 })
  assert.equal(r.ok, false)
})
ok("kas keluar melebihi isi laci ditolak", () => {
  assert.equal(evaluateCashMovement({ kind: "cash-out", amount: 150_000, drawerCash: 100_000 }).ok, false)
})
ok("kas keluar di atas ambang wajib PIN, di bawah tidak", () => {
  const big = evaluateCashMovement({ kind: "cash-out", amount: 600_000, drawerCash: 2_000_000 })
  const small = evaluateCashMovement({ kind: "cash-out", amount: 400_000, drawerCash: 2_000_000 })
  assert.deepEqual(big, { ok: true, needsApproval: true })
  assert.deepEqual(small, { ok: true, needsApproval: false })
})
ok("ambang bisa dikonfigurasi; nilai rusak → default", () => {
  const limits = normalizeCashLimits({ cashOutApprovalThreshold: 100_000, cashMovementMax: "x" })
  assert.equal(limits.cashOutApprovalThreshold, 100_000)
  assert.equal(limits.cashMovementMax, DEFAULT_CASH_LIMITS.cashMovementMax)
  assert.deepEqual(evaluateCashMovement({ kind: "cash-out", amount: 150_000, drawerCash: 1e6, limits }), { ok: true, needsApproval: true })
})
ok("nominal 0/negatif ditolak", () => {
  assert.equal(evaluateCashMovement({ kind: "cash-in", amount: 0, drawerCash: 0 }).ok, false)
  assert.equal(evaluateCashMovement({ kind: "cash-out", amount: -5, drawerCash: 100 }).ok, false)
})
ok("shift yatim (storage direset) → item outbox dipetakan ke shift master", () => {
  const items: Parameters<typeof remapOutboxShiftId>[0] = [
    { kind: "sale", sale: { shiftId: "lokal" } },
    { kind: "cash-movement", movement: { shiftId: "lokal" } },
    { kind: "sale-return", payload: { refundShiftId: "lokal" } },
    { kind: "shift-close", shiftId: "lokal" },
    { kind: "sale", sale: { shiftId: "lain" } },
  ]
  assert.equal(remapOutboxShiftId(items, "lokal", "SHF-M"), 4)
  assert.deepEqual(items.map((i) => JSON.stringify(i).includes("SHF-M")), [true, true, true, true, false])
})
ok("lanjutkan shift master: kas masuk/keluar tidak dihitung dobel", () => {
  const t = adoptedShiftTotals(
    { cashSales: 300_000, cashRefunds: 10_000, cashIn: 50_000, cashOut: 25_000, transactionCount: 7 },
    [{ shiftId: "SHF-M", kind: "cash-out", amount: 25_000 }],
    "SHF-M",
  )
  assert.deepEqual(t, { cashSalesTotal: 300_000, cashRefundTotal: 10_000, priorCashIn: 50_000, priorCashOut: 0, transactionCount: 7 })
  const b = drawerBreakdown({ id: "SHF-M", openingCash: 100_000, ...t }, [{ shiftId: "SHF-M", kind: "cash-out", amount: 25_000 }])
  assert.equal(b.expected, 100_000 + 300_000 - 10_000 + 50_000 - 25_000)
})
ok("pesan batas kas berformat Rupiah", () => {
  assert.equal(rupiahText(10_000_000), "Rp 10.000.000")
  const big = evaluateCashMovement({ kind: "cash-out", amount: 50_000_000, drawerCash: 300_000 })
  assert.ok(!big.ok && /\(Rp 10\.000\.000\)/.test(big.error ?? ""))
  const over = evaluateCashMovement({ kind: "cash-out", amount: 400_000, drawerCash: 361_534 })
  assert.ok(!over.ok && /\(Rp 361\.534\)/.test(over.error ?? ""))
})
console.log(`pos-cash self-check: ${n} lulus`)
