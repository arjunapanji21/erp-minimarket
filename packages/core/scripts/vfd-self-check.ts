/**
 * Uji asap encoder VFD: node scripts/vfd-self-check.ts
 * (Tanpa perangkat fisik.)
 */
import assert from "node:assert/strict"
import {
  buildVfdBytes,
  centerVfdLine,
  fitVfdLine,
  formatRupiah,
  rightAlignVfdLine,
  sanitizeVfdText,
  VFD_COLUMNS,
} from "../src/index.ts"

// formatRupiah
assert.equal(formatRupiah(15000), "Rp 15.000")
assert.equal(formatRupiah(0), "Rp 0")
assert.equal(formatRupiah(1234567), "Rp 1.234.567")
assert.equal(formatRupiah(999), "Rp 999")
assert.equal(formatRupiah(-2500), "-Rp 2.500")
assert.equal(formatRupiah(1999.6), "Rp 2.000")

// panjang tepat 20
assert.equal(VFD_COLUMNS, 20)
assert.equal(fitVfdLine("Pendek").length, 20)
assert.equal(fitVfdLine("Nama barang yang sangat panjang sekali").length, 20)
assert.equal(centerVfdLine("SELAMAT DATANG").length, 20)
assert.equal(centerVfdLine("SELAMAT DATANG"), "   SELAMAT DATANG   ")
assert.equal(rightAlignVfdLine("Rp 15.000"), "           Rp 15.000")
assert.equal(rightAlignVfdLine("Rp 15.000").length, 20)

// ASCII aman
assert.equal(sanitizeVfdText("Café ₨ 日本"), "Cafe ? ??")
assert.ok([...buildVfdBytes("Kopi \u2603 Ünï", "x")].every((b) => b <= 0x7e))

const asciiOf = (bytes: Uint8Array) => String.fromCharCode(...bytes)

// plain: ESC @, CLR, baris 1, CR LF, baris 2
const plain = buildVfdBytes("TOTAL", "Rp 15.000")
assert.deepEqual([...plain.slice(0, 3)], [0x1b, 0x40, 0x0c], "init lalu clear")
assert.equal(asciiOf(plain.slice(3, 23)), fitVfdLine("TOTAL"))
assert.deepEqual([...plain.slice(23, 25)], [0x0d, 0x0a], "CR LF antar baris")
assert.equal(asciiOf(plain.slice(25)), fitVfdLine("Rp 15.000"))
assert.equal(plain.length, 3 + 20 + 2 + 20)
assert.deepEqual([...buildVfdBytes("a", "b", "plain")], [...buildVfdBytes("a", "b")], "plain = default")

// epson-esc-q: ESC @, CLR, ESC Q A baris1 CR, ESC Q B baris2 CR
const epson = buildVfdBytes("TES VFD", "Layar siap", "epson-esc-q")
assert.deepEqual([...epson.slice(0, 3)], [0x1b, 0x40, 0x0c])
assert.deepEqual([...epson.slice(3, 6)], [0x1b, 0x51, 0x41])
assert.equal(asciiOf(epson.slice(6, 26)), fitVfdLine("TES VFD"))
assert.equal(epson[26], 0x0d)
assert.deepEqual([...epson.slice(27, 30)], [0x1b, 0x51, 0x42])
assert.equal(asciiOf(epson.slice(30, 50)), fitVfdLine("Layar siap"))
assert.equal(epson[50], 0x0d)
assert.equal(epson.length, 51)

console.log("vfd-self-check: OK (20 kolom, init/clear, plain, epson-esc-q, formatRupiah)")
