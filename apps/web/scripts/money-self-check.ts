// Self-check N02: parse/format Rupiah untuk input kasir. Jalankan: node scripts/money-self-check.ts
import assert from "node:assert/strict"
import {
  formatAmountInput,
  parseAmountInput,
  sanitizeAmountInput,
  roundToCurrencyUnit,
} from "../src/lib/money-input.ts"

const IDR = { locale: "id-ID", fractionDigits: 0 }
const USD = { locale: "en-US", fractionDigits: 2 }
let n = 0
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("  ✓", name) }

ok("IDR format 10000 → '10.000'", () => assert.equal(formatAmountInput(10000, IDR), "10.000"))
ok("IDR tombol uang cepat round-trip", () => {
  for (const v of [3885, 4000, 5000, 10000, 20000, 50000, 100000, 1250000]) {
    assert.equal(parseAmountInput(formatAmountInput(v, IDR), IDR), v)
  }
})
ok("IDR parse '10.000' = 10000 (bukan 10)", () => assert.equal(parseAmountInput("10.000", IDR), 10000))
ok("IDR parse '10,000' / 'Rp 10.000' / '10 000'", () => {
  assert.equal(parseAmountInput("10,000", IDR), 10000)
  assert.equal(parseAmountInput("Rp 10.000", IDR), 10000)
  assert.equal(parseAmountInput("10 000", IDR), 10000)
})
ok("IDR sanitize ketikan '10000' → '10.000'", () => assert.equal(sanitizeAmountInput("10000", IDR), "10.000"))
ok("IDR buang sen '3.885,50' → 3.885", () => {
  assert.equal(sanitizeAmountInput("3.885,50", IDR), "3.885")
  assert.equal(parseAmountInput("3.885,50", IDR), 3885)
})
ok("IDR kosong → NaN", () => assert.ok(Number.isNaN(parseAmountInput("", IDR))))
ok("IDR pembulatan rupiah 1369.74 → 1370", () => assert.equal(roundToCurrencyUnit(1369.74, 0), 1370))
ok("USD format/parse 1234.5", () => {
  assert.equal(formatAmountInput(1234.5, USD), "1,234.50")
  assert.equal(parseAmountInput("1,234.50", USD), 1234.5)
  assert.equal(sanitizeAmountInput("1234.567", USD), "1,234.56")
})
console.log(`money-self-check: OK (${n} skenario)`)
