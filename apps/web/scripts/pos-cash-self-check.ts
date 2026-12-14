// Self-check E08/E12: aturan kas laci. Jalankan: node scripts/pos-cash-self-check.ts
import assert from "node:assert/strict"
import { adoptedShiftTotals, DEFAULT_CASH_LIMITS, DEFAULT_STORE_POLICY, drawerBreakdown, evaluateCashMovement, normalizeCashLimits, normalizeStorePolicy, refundIsCash, rupiahText, saleActionBlockedReason, varianceNeedsApproval } from "../src/lib/pos-cash-rules.ts"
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
ok("tukar barang: lewat laci seperti tunai (nota pengganti tunai menerima nilainya)", () => {
  assert.equal(refundIsCash("cash", "exchange"), true)
  assert.equal(refundIsCash("qris", "exchange"), true)
})
const STRICT = normalizeStorePolicy({ cashOutApprovalThreshold: 500_000, cashMovementMax: 10_000_000, blockCashOutOverDrawer: true, cashVarianceTolerance: 5_000, voidStrictOrigin: true, requireApprovalVoidRefund: true })
ok("default longgar: semua ambang kosong, stok minus boleh (r8)", () => {
  assert.deepEqual(normalizeStorePolicy(null), DEFAULT_STORE_POLICY)
  assert.equal(DEFAULT_CASH_LIMITS.cashOutApprovalThreshold, null)
  assert.equal(DEFAULT_STORE_POLICY.cashVarianceTolerance, null)
  assert.equal(DEFAULT_STORE_POLICY.allowNegativeStock, true)
})
ok("longgar: kas keluar besar tanpa PIN; melebihi laci hanya peringatan", () => {
  assert.deepEqual(evaluateCashMovement({ kind: "cash-out", amount: 600_000, drawerCash: 2_000_000 }), { ok: true, needsApproval: false })
  const over = evaluateCashMovement({ kind: "cash-out", amount: 150_000, drawerCash: 100_000 })
  assert.ok(over.ok && !over.needsApproval && /Rp 100\.000/.test(over.warning ?? ""))
  assert.equal(evaluateCashMovement({ kind: "cash-in", amount: 50_000_000, drawerCash: 0 }).ok, true)
})
ok("nominal mustahil (> Rp 1 miliar) selalu ditolak", () => {
  assert.equal(evaluateCashMovement({ kind: "cash-in", amount: 2_000_000_000, drawerCash: 0 }).ok, false)
})
ok("ketat: kas keluar Rp 50 jt ditolak (batas), melebihi laci ditolak", () => {
  assert.equal(evaluateCashMovement({ kind: "cash-out", amount: 50_000_000, drawerCash: 60_000_000, limits: STRICT }).ok, false)
  assert.equal(evaluateCashMovement({ kind: "cash-out", amount: 150_000, drawerCash: 100_000, limits: STRICT }).ok, false)
})
ok("ketat: kas keluar di atas ambang wajib PIN, di bawah tidak", () => {
  assert.deepEqual(evaluateCashMovement({ kind: "cash-out", amount: 600_000, drawerCash: 2_000_000, limits: STRICT }), { ok: true, needsApproval: true })
  assert.deepEqual(evaluateCashMovement({ kind: "cash-out", amount: 400_000, drawerCash: 2_000_000, limits: STRICT }), { ok: true, needsApproval: false })
})
ok("nilai rusak/negatif → unset (longgar), bukan angka acak", () => {
  const limits = normalizeCashLimits({ cashOutApprovalThreshold: 100_000, cashMovementMax: "x", cashVarianceTolerance: -1 })
  assert.equal(limits.cashOutApprovalThreshold, 100_000)
  assert.equal(limits.cashMovementMax, null)
  assert.equal(limits.cashVarianceTolerance, null)
  assert.deepEqual(evaluateCashMovement({ kind: "cash-out", amount: 150_000, drawerCash: 1e6, limits }), { ok: true, needsApproval: true })
})
ok("selisih kas: tanpa toleransi tidak perlu PIN; dengan toleransi di atasnya perlu", () => {
  assert.equal(varianceNeedsApproval(-1_000_000, DEFAULT_STORE_POLICY), false)
  assert.equal(varianceNeedsApproval(-6_000, STRICT), true)
  assert.equal(varianceNeedsApproval(5_000, STRICT), false)
  assert.equal(varianceNeedsApproval(null, STRICT), false)
})
ok("void/retur register lain: ditolak saat shift asal berjalan, boleh setelah tutup", () => {
  const base = { saleRegister: "REG-1", currentRegister: "REG-2", policy: DEFAULT_STORE_POLICY }
  assert.match(saleActionBlockedReason({ ...base, action: "void", originShiftOpen: true }) ?? "", /register asal \(REG-1\)/)
  assert.match(saleActionBlockedReason({ ...base, action: "return", originShiftOpen: true }) ?? "", /register asal/)
  assert.equal(saleActionBlockedReason({ ...base, action: "void", originShiftOpen: false }), null)
  assert.equal(saleActionBlockedReason({ ...base, currentRegister: "REG-1", action: "void", originShiftOpen: true }), null)
  assert.match(saleActionBlockedReason({ ...base, policy: STRICT, action: "void", originShiftOpen: false }) ?? "", /Mode ketat/)
  assert.equal(saleActionBlockedReason({ ...base, policy: STRICT, action: "refund", originShiftOpen: false }), null)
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
  const big = evaluateCashMovement({ kind: "cash-out", amount: 50_000_000, drawerCash: 300_000, limits: STRICT })
  assert.ok(!big.ok && /\(Rp 10\.000\.000\)/.test(big.error ?? ""))
  const over = evaluateCashMovement({ kind: "cash-out", amount: 400_000, drawerCash: 361_534, limits: STRICT })
  assert.ok(!over.ok && /\(Rp 361\.534\)/.test(over.error ?? ""))
})
console.log(`pos-cash self-check: ${n} lulus`)
