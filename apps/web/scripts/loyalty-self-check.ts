import assert from "node:assert/strict"
import {
  DEFAULT_LOYALTY_CONFIG,
  LOYALTY_TEMPLATE,
  loyaltyPointsEarned,
  loyaltyRedeemValue,
  loyaltyTierForSpend,
  normalizeLoyaltyConfig,
} from "../src/lib/loyalty-rules.ts"

let pass = 0
const C = { ...LOYALTY_TEMPLATE, configured: true }
// r8: default belum diatur — tanpa poin.
assert.equal(DEFAULT_LOYALTY_CONFIG.configured, false); pass++
assert.equal(normalizeLoyaltyConfig(null).configured, false); pass++
assert.equal(loyaltyPointsEarned(1_000_000, "platinum", DEFAULT_LOYALTY_CONFIG), 0, "belum diatur → 0 poin"); pass++
assert.equal(loyaltyRedeemValue(500, DEFAULT_LOYALTY_CONFIG), 0, "belum diatur → tukar poin Rp 0"); pass++
assert.equal(loyaltyTierForSpend(25_000_000, DEFAULT_LOYALTY_CONFIG), "bronze"); pass++
// Migrasi idempoten: seed lama tanpa penanda → belum diatur; nilai buatan pengguna → aktif.
const legacySeed = JSON.parse(JSON.stringify(LOYALTY_TEMPLATE))
const migrated = normalizeLoyaltyConfig(legacySeed)
assert.equal(migrated.configured, false); pass++
assert.deepEqual(normalizeLoyaltyConfig(migrated), migrated, "idempoten"); pass++
assert.equal(normalizeLoyaltyConfig({ ...legacySeed, spendPerPoint: 5_000 }).configured, true, "nilai diubah pengguna tetap aktif"); pass++
assert.equal(normalizeLoyaltyConfig({ ...legacySeed, configured: true }).configured, true, "seed yang disimpan sengaja oleh owner tetap aktif"); pass++
assert.equal(loyaltyTierForSpend(150_000, C), "bronze", "1 transaksi Rp 150rb tetap Bronze (E07)"); pass++
assert.equal(loyaltyTierForSpend(1_000_000, C), "silver"); pass++
assert.equal(loyaltyTierForSpend(25_000_000, C), "platinum"); pass++
assert.equal(loyaltyPointsEarned(157_500, "bronze", C), 15, "Rp 10.000 = 1 poin"); pass++
assert.equal(loyaltyPointsEarned(100_000, "platinum", C), 20); pass++
assert.equal(loyaltyRedeemValue(50, C), 5_000, "1 poin = Rp 100"); pass++
const bad = normalizeLoyaltyConfig({ spendPerPoint: -1, pointValue: "x", tiers: [{ value: "bronze", minLifetimeSpend: 999 }] })
assert.equal(bad.spendPerPoint, 10_000); assert.equal(bad.pointValue, 100); assert.equal(bad.tiers[0].minLifetimeSpend, 0); pass++
console.log(`loyalty self-check: ${pass} lulus`)
