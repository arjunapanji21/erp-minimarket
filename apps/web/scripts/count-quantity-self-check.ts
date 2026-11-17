// #192: opname keeps fractional counted quantities. Jalankan: node scripts/count-quantity-self-check.ts
import assert from "node:assert/strict"
import { countedToQuantity } from "../src/lib/count-quantity.ts"

assert.equal(countedToQuantity(2.5), 2.5)
assert.equal(countedToQuantity(7), 7)
assert.equal(countedToQuantity(0.1 + 0.2), 0.3)
assert.equal(countedToQuantity(1.23456), 1.235)
assert.equal(countedToQuantity(-3), 0)
assert.equal(countedToQuantity(Number.NaN), 0)
console.log("count-quantity-self-check: 6 checks passed")
