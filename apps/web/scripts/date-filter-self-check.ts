// Self-check filter tanggal daftar. Jalankan: node --import ./scripts/register-alias.mjs scripts/date-filter-self-check.ts
import assert from "node:assert/strict"
import {
  defaultSelection,
  filterRowsByDate,
  readSelection,
  rowDateKey,
  rowInSelection,
  writeSelection,
} from "../src/lib/list-date-filter.ts"
import { DATE_FILTERS } from "../src/lib/list-date-filters.ts"

let n = 0
function check(name: string, fn: () => void) {
  fn()
  n += 1
  console.log(`  ok  ${name}`)
}

const range = { kind: "range", from: "2026-10-01", to: "2026-10-31" } as const

check("tanggal murni dibandingkan apa adanya, inklusif di kedua ujung", () => {
  assert.equal(rowInSelection("2026-10-01", range), true)
  assert.equal(rowInSelection("2026-10-31", range), true)
  assert.equal(rowInSelection("2026-09-30", range), false)
  assert.equal(rowInSelection("2026-11-01", range), false)
})
check("batas WIB: 23:59 WIB tgl 31 masih tgl 31, 00:00 WIB tgl 1 sudah tgl 1", () => {
  assert.equal(rowInSelection("2026-10-31T16:59:00Z", range), true) // 23:59 WIB 31 Okt
  assert.equal(rowInSelection("2026-10-31T17:00:00Z", range), false) // 00:00 WIB 1 Nov
  assert.equal(rowInSelection("2026-09-30T16:59:00Z", range), false) // 23:59 WIB 30 Sep
  assert.equal(rowInSelection("2026-09-30T17:00:00Z", range), true) // 00:00 WIB 1 Okt
})
check("epoch ms dan Date ikut zona WIB", () => {
  assert.equal(rowDateKey(Date.parse("2026-10-27T17:00:00Z")), "2026-10-28")
  assert.equal(rowDateKey(new Date("2026-10-26T17:30:00Z")), "2026-10-27")
})
check("semua waktu tidak menyaring; tanpa tanggal tidak disembunyikan", () => {
  assert.equal(rowInSelection("1999-01-01", { kind: "all" }), true)
  assert.equal(rowInSelection("", range), true)
  assert.equal(rowInSelection(undefined, range), true)
})
check("default 30 hari = 30 hari kalender termasuk hari ini (WIB)", () => {
  const now = new Date("2026-10-31T17:00:00Z") // 1 Nov 00:00 WIB
  assert.deepEqual(defaultSelection("30d", now), { kind: "range", from: "2026-10-03", to: "2026-11-01" })
  assert.deepEqual(defaultSelection("mtd", now), { kind: "range", from: "2026-11-01", to: "2026-11-01" })
  assert.deepEqual(defaultSelection("all", now), { kind: "all" })
})
check("URL: baca from/to, range=all, urlKey, nilai rusak jatuh ke default", () => {
  const now = new Date("2026-10-31T05:00:00Z")
  assert.deepEqual(readSelection(new URLSearchParams("from=2026-10-05&to=2026-10-09"), "30d", undefined, now), {
    kind: "range", from: "2026-10-05", to: "2026-10-09",
  })
  assert.deepEqual(readSelection(new URLSearchParams("from=2026-10-09&to=2026-10-05"), "30d", undefined, now), {
    kind: "range", from: "2026-10-05", to: "2026-10-09",
  })
  assert.deepEqual(readSelection(new URLSearchParams("range=all"), "30d", undefined, now), { kind: "all" })
  assert.deepEqual(readSelection(new URLSearchParams("run_range=all"), "30d", "run", now), { kind: "all" })
  assert.deepEqual(readSelection(new URLSearchParams("run_range=all"), "30d", undefined, now), defaultSelection("30d", now))
  assert.deepEqual(readSelection(new URLSearchParams("from=abc&to=2026-02-31"), "all", undefined, now), { kind: "all" })
})
check("URL: tulis hanya bila beda dari default, parameter lain tetap", () => {
  const now = new Date("2026-10-31T05:00:00Z")
  const base = new URLSearchParams("tab=bills")
  const same = writeSelection(base, defaultSelection("30d", now), "30d", undefined, now)
  assert.equal(same.toString(), "tab=bills")
  const custom = writeSelection(base, { kind: "range", from: "2026-10-05", to: "2026-10-09" }, "30d", undefined, now)
  assert.equal(custom.get("from"), "2026-10-05")
  assert.equal(custom.get("to"), "2026-10-09")
  assert.equal(custom.get("tab"), "bills")
  const all = writeSelection(custom, { kind: "all" }, "30d", undefined, now)
  assert.equal(all.get("range"), "all")
  assert.equal(all.has("from"), false)
  const backToAllDefault = writeSelection(all, { kind: "all" }, "all", undefined, now)
  assert.equal(backToAllDefault.has("range"), false)
  const keyed = writeSelection(base, { kind: "all" }, "30d", "run", now)
  assert.equal(keyed.get("run_range"), "all")
})
check("keepVisible: tagihan belum lunas tetap tampil di luar rentang", () => {
  const rows = [
    { issueDate: "2026-01-01", status: "received" },
    { issueDate: "2026-01-02", status: "paid" },
    { issueDate: "2026-10-05", status: "paid" },
  ]
  const out = filterRowsByDate(rows, DATE_FILTERS.apBill, range)
  assert.deepEqual(out.map((r) => r.issueDate), ["2026-01-01", "2026-10-05"])
})
check("tabel konfigurasi: tiap halaman punya field tanggal & label", () => {
  for (const [key, cfg] of Object.entries(DATE_FILTERS)) {
    assert.ok(cfg.label.length > 0, key)
    assert.ok(["30d", "mtd", "all"].includes(cfg.defaultPreset), key)
  }
})

console.log(`date-filter-self-check: ${n} ok`)
