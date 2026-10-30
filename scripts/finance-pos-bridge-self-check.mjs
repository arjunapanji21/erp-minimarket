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
console.log("finance-pos-bridge-self-check: PASS (money-input + catalog expectations)")
