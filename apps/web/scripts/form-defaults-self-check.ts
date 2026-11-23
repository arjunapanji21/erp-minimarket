// Self-check: blank create-form inputs resolve to the old pre-filled value. Jalankan: node scripts/form-defaults-self-check.ts
import assert from "node:assert/strict"
import { blankAs } from "../src/lib/form-defaults.ts"

let n = 0
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("  ✓", name) }

ok("empty string → fallback", () => assert.equal(blankAs("", "1"), "1"))
ok("whitespace → fallback", () => assert.equal(blankAs("   ", "5"), "5"))
ok("null/undefined → fallback", () => {
  assert.equal(blankAs(null, "0"), "0")
  assert.equal(blankAs(undefined, "0"), "0")
})
ok("typed value kept", () => assert.equal(blankAs("12", "1"), "12"))
ok("typed zero kept (not replaced by fallback)", () => assert.equal(blankAs("0", "1"), "0"))
ok("blank qty parses like the old default", () => {
  assert.equal(Math.max(0, Number(blankAs("", "1")) || 0), 1)
  assert.equal(Math.max(0, Number(blankAs("", "0")) || 0), 0)
})

console.log(`form-defaults self-check: ${n} ok`)
