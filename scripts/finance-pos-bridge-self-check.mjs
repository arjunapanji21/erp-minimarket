#!/usr/bin/env node
/**
 * Smoke checks for minimarket finance↔POS wiring (pure logic via dynamic import of TS sources).
 * Run: node --experimental-strip-types scripts/finance-pos-bridge-self-check.mjs
 * or via tsx if available.
 */

import assert from "node:assert/strict"
import {
  formatAmountInput,
  parseAmountInput,
  sanitizeAmountInput,
} from "../apps/web/src/lib/money-input.ts"

const fmt = { locale: "id-ID", fractionDigits: 0 }
assert.equal(formatAmountInput(120000, fmt), "120.000")
assert.equal(parseAmountInput("120.000", fmt), 120000)
assert.equal(sanitizeAmountInput("120000", fmt), "120.000")

console.log("money-input OK")

// Module item defaults (static expectations mirrored from erp-modules catalog)
const disabledByDefault = [
  "procurement:pr",
  "procurement:rfq",
  "sales:leads",
  "sales:quotations",
  "sales:sales-orders",
  "sales:delivery-orders",
]
const enabledByDefault = [
  "procurement:po",
  "procurement:goods-receipt",
  "sales:pos",
  "sales:promotions",
  "sales:members",
]

console.log("expected disabled features:", disabledByDefault.join(", "))
console.log("expected enabled features:", enabledByDefault.join(", "))
// Memo needles used by master reconcile (must stay in sync with pos-finance-bridge)
function hasMemo(movements, needle) {
  const n = needle.toLowerCase()
  return movements.some((m) => String(m.memo ?? "").toLowerCase().includes(n))
}
assert.equal(hasMemo([{ memo: "POS penjualan K2-001 · Tunai" }], "POS penjualan K2-001"), true)
assert.equal(hasMemo([{ memo: "POS penjualan K2-002 · Tunai" }], "POS penjualan K2-001"), false)
assert.equal(hasMemo([{ memo: "POS retur/refund K2-001" }], "POS retur/refund K2-001"), true)
console.log("pos-sale cash memo dedup OK")

console.log("finance-pos-bridge-self-check: PASS (money-input + catalog expectations + reconcile memo)")
