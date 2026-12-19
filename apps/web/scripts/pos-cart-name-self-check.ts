import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

// Static guard: cart/return names must wrap (never truncate), and the manual lock stays removed.
const src = readFileSync(new URL("../src/pages/pos-page.tsx", import.meta.url), "utf8")
let pass = 0

function elementAround(marker: string): string {
  const at = src.indexOf(marker)
  assert.ok(at > 0, `marker not found: ${marker}`)
  const start = src.lastIndexOf("<p", at)
  const end = src.indexOf("</p>", at)
  return src.slice(start, end)
}

for (const marker of ['data-testid="cart-line-name"', "data-testid={`return-line-name-${idx}`}"]) {
  const el = elementAround(marker)
  assert.ok(!/\btruncate\b/.test(el), `${marker}: name must not use truncate`); pass++
  assert.ok(/break-words/.test(el), `${marker}: name must wrap`); pass++
  assert.ok(/title=\{/.test(el), `${marker}: name needs a title fallback`); pass++
}

// Badges live in their own row, not inside the name element.
assert.ok(!/Promo|Stok kurang/.test(elementAround('data-testid="cart-line-name"'))); pass++

// Manual lock is gone; foreign-shift blocking is derived from data.
for (const gone of ["setLocked", "lockPin", "unlockShift", "LockIcon", "Shift Terkunci", "Buka Kunci"]) {
  assert.ok(!src.includes(gone), `${gone} must be removed`); pass++
}
assert.ok(/const blockedByForeignShift = Boolean\(foreignShift\) && !shift/.test(src)); pass++
assert.ok(src.includes("Register ini masih dipakai shift kasir lain.")); pass++
// verifyPosPin is still needed by force-close and approvals.
assert.ok(/verifyPosPin\(/.test(src)); pass++

console.log(`pos-cart-name-self-check: ${pass} checks passed`)
