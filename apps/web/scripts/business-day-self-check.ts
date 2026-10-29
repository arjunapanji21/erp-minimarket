// Self-check B23: batas hari bisnis Asia/Jakarta. Jalankan: node scripts/business-day-self-check.ts
import assert from "node:assert/strict"
import { businessDate, businessDateCompact } from "../src/lib/business-day.ts"

let n = 0
function check(name: string, fn: () => void) {
  fn()
  n += 1
  console.log(`  ok  ${name}`)
}

check("00:30 WIB tgl 27 = 26 17:30 UTC → tetap tanggal 27", () => {
  assert.equal(businessDate(new Date("2026-10-26T17:30:00Z")), "2026-10-27")
})
check("06:59 WIB → tanggal yang sama", () => {
  assert.equal(businessDate(new Date("2026-10-26T23:59:00Z")), "2026-10-27")
})
check("23:59 WIB tgl 27 → tanggal 27", () => {
  assert.equal(businessDate(new Date("2026-10-27T16:59:00Z")), "2026-10-27")
})
check("00:00 WIB tgl 28 → tanggal 28 (reset urutan struk)", () => {
  assert.equal(businessDate(new Date("2026-10-27T17:00:00Z")), "2026-10-28")
})
check("format ringkas untuk nomor struk", () => {
  assert.equal(businessDateCompact(new Date("2026-10-26T17:30:00Z")), "20261027")
})
check("string tanggal (input form) tidak bergeser", () => {
  assert.equal(businessDate("2026-10-27"), "2026-10-27")
})
check("nilai tidak valid → string kosong", () => {
  assert.equal(businessDate("bukan tanggal"), "")
})
console.log(`business-day: ${n} skenario lulus`)
