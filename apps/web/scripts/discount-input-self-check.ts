// Diskon input: persen (%) atau nominal (Rp) dikonversi ke nominal yang di-clamp.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/discount-input-self-check.ts
import assert from "node:assert/strict"

const { parseDiscountInput, clampDiscountValue, discountAmountFor } = await import("../src/lib/discount-input.ts")

// parse
assert.equal(parseDiscountInput(""), 0, "empty = 0")
assert.equal(parseDiscountInput("  "), 0, "blank = 0")
assert.equal(parseDiscountInput("12.5"), 12.5)
assert.equal(parseDiscountInput("-1"), null, "negative invalid")
assert.equal(parseDiscountInput("abc"), null, "NaN invalid")

// percent mode
assert.equal(discountAmountFor(200000, "percent", 10), 20000, "10% of 200000")
assert.equal(discountAmountFor(200000, "percent", 100), 200000, "100% = base")
assert.equal(discountAmountFor(200000, "percent", 150), 200000, "percent over 100 clamped to base")
assert.equal(discountAmountFor(333, "percent", 10), 33.3, "rounded to cents")
assert.equal(discountAmountFor(200000, "percent", -5), 0, "negative percent = 0")

// fixed mode
assert.equal(discountAmountFor(200000, "fixed", 15000), 15000, "nominal as-is")
assert.equal(discountAmountFor(200000, "fixed", 250000), 200000, "nominal over base clamped to base")
assert.equal(discountAmountFor(200000, "fixed", -1), 0, "negative nominal = 0")

// degenerate base / values
assert.equal(discountAmountFor(0, "percent", 10), 0, "empty cart")
assert.equal(discountAmountFor(0, "fixed", 5000), 0, "empty cart nominal")
assert.equal(discountAmountFor(-10, "fixed", 5000), 0, "negative base")
assert.equal(discountAmountFor(1000, "fixed", Number.NaN), 0, "NaN value")

// clamp
assert.equal(clampDiscountValue(1000, "percent", 120), 100)
assert.equal(clampDiscountValue(1000, "fixed", 1200), 1000)
assert.equal(clampDiscountValue(1000, "fixed", 400), 400)
console.log("discount-input-self-check OK")
