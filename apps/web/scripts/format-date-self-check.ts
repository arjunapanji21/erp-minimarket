// R9-06: format tanggal tampilan Indonesia. Jalankan: node scripts/format-date-self-check.ts
import assert from "node:assert/strict"
import { formatTanggal, formatWaktuRelatif } from "../src/lib/format-date.ts"

let pass = 0
const eq = (a: string, b: string) => { assert.equal(a, b); pass++ }
eq(formatTanggal("2026-10-29"), "29 Okt 2026")
eq(formatTanggal("2026-05-01"), "1 Mei 2026")
eq(formatTanggal("2026-10-28T17:05:00.000Z"), "29 Okt 2026 00.05 WIB") // lewat tengah malam WIB
eq(formatTanggal("2026-10-28T07:30:00+07:00"), "28 Okt 2026 07.30 WIB")
eq(formatTanggal(""), "—")
eq(formatTanggal(undefined), "—")
eq(formatTanggal("bukan tanggal"), "bukan tanggal")
eq(formatTanggal("2026-13-01"), "2026-13-01")
const now = new Date("2026-10-29T00:00:00.000Z")
eq(formatWaktuRelatif("2026-10-28T23:59:40.000Z", now), "baru saja")
eq(formatWaktuRelatif("2026-10-28T23:55:00.000Z", now), "5 mnt lalu")
eq(formatWaktuRelatif("2026-10-28T22:00:00.000Z", now), "2 jam lalu")
eq(formatWaktuRelatif("2026-10-26T00:00:00.000Z", now), "3 hr lalu")
eq(formatWaktuRelatif("2026-08-01T00:00:00.000Z", now), "1 Agu 2026")
console.log(`format-date self-check: ${pass} lulus`)
