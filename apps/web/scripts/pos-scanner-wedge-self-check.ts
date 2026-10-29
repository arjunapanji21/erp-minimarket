import assert from "node:assert/strict"
import { createWedgeBuffer } from "../src/lib/pos-scanner-wedge.ts"

let pass = 0
const w = createWedgeBuffer()
let t = 1000
let out: string | null = null
for (const ch of "8992761136012") out = w.feed(ch, (t += 15))
out = w.feed("Enter", (t += 15))
assert.equal(out, "8992761136012"); pass++

// Ketikan manusia lambat → bukan scan.
for (const ch of "1234") out = w.feed(ch, (t += 300))
assert.equal(w.feed("Enter", (t += 300)), null); pass++

// Terlalu pendek.
for (const ch of "12") w.feed(ch, (t += 10))
assert.equal(w.feed("Enter", (t += 10)), null); pass++

// Tombol non-karakter memutus burst.
for (const ch of "ABCD") w.feed(ch, (t += 10))
w.feed("Tab", (t += 10))
for (const ch of "EF") w.feed(ch, (t += 10))
assert.equal(w.feed("Enter", (t += 10)), null); pass++

// Shift (huruf kapital dari scanner) tidak memutus burst.
for (const ch of ["Shift", "A", "B", "Shift", "C", "1", "2"]) w.feed(ch, (t += 8))
assert.equal(w.feed("Enter", (t += 8)), "ABC12"); pass++

console.log(`pos-scanner-wedge self-check: ${pass} lulus`)
