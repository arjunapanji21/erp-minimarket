// Self-check E20: default kebijakan POS dalam Rupiah. Jalankan: node scripts/pos-policy-self-check.ts
import assert from "node:assert/strict"
import { DEFAULT_POS_POLICY, evaluatePosAction, presetPolicy, upgradeLegacyPolicy } from "../src/lib/pos-security-store.ts"

let n = 0
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("  ✓", name) }

ok("default = Seimbang, mode satu operator OFF, ambang Rupiah", () => {
  assert.equal(DEFAULT_POS_POLICY.preset, "balanced")
  assert.equal(DEFAULT_POS_POLICY.singleOperatorMode, false)
  assert.equal(DEFAULT_POS_POLICY.cashVarianceTolerance, 5_000)
  assert.equal(DEFAULT_POS_POLICY.rules.voidLine.freeUpTo, 20_000)
  assert.equal(DEFAULT_POS_POLICY.rules.manualDiscount.freeUpTo, 5_000)
})
ok("hapus item Rp 24.900 oleh kasir perlu PIN supervisor; Rp 3.500 cukup alasan", () => {
  assert.equal(evaluatePosAction({ action: "voidLine", actorRole: "cashier", amount: 24_900, policy: DEFAULT_POS_POLICY }).requirement, "supervisor")
  assert.equal(evaluatePosAction({ action: "voidLine", actorRole: "cashier", amount: 3_500, policy: DEFAULT_POS_POLICY }).requirement, "reason")
})
ok("kebijakan lama skala USD (25/50/10, toleransi 5) dinaikkan ke Rupiah", () => {
  const legacy = { ...presetPolicy("balanced"), cashVarianceTolerance: 5, rules: { ...presetPolicy("balanced").rules, voidLine: { mode: "supervisor" as const, freeUpTo: 25 }, clearCart: { mode: "supervisor" as const, freeUpTo: 50 }, discardHeldBill: { mode: "supervisor" as const, freeUpTo: 50 }, manualDiscount: { mode: "supervisor" as const, freeUpTo: 10 } } }
  const up = upgradeLegacyPolicy(legacy)
  assert.equal(up.cashVarianceTolerance, 5_000)
  assert.equal(up.rules?.voidLine.freeUpTo, 20_000)
})
ok("r8: refund/void default cukup alasan (approval manager = mode ketat di Kebijakan Toko)", () => {
  assert.equal(DEFAULT_POS_POLICY.rules.refundSale.mode, "reason")
  assert.equal(evaluatePosAction({ action: "refundSale", actorRole: "cashier", amount: 100_000, policy: DEFAULT_POS_POLICY }).requirement, "reason")
})
ok("r8: preset Seimbang tersimpan lama (refund PIN) dilonggarkan; idempoten", () => {
  const old = { ...presetPolicy("balanced"), rules: { ...presetPolicy("balanced").rules, refundSale: { mode: "supervisor" as const, freeUpTo: 0 } } }
  const up = upgradeLegacyPolicy(old)
  assert.equal(up.rules?.refundSale.mode, "reason")
  assert.deepEqual(upgradeLegacyPolicy(up), up)
  const strict = presetPolicy("strict")
  assert.equal(upgradeLegacyPolicy(strict).rules?.refundSale.mode, "supervisor")
})
ok("kebijakan kustom pengguna tidak diubah", () => {
  const custom = { ...presetPolicy("balanced"), preset: "custom" as const, cashVarianceTolerance: 7 }
  assert.deepEqual(upgradeLegacyPolicy(custom), custom)
})
console.log(`pos-policy self-check: ${n} lulus`)
