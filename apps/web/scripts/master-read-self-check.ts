/** Baca langsung dari master (tanpa cache): klasifikasi galat + teks. Jalankan: node scripts/master-read-self-check.ts */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { MasterReadError, classifyMasterError, classifyMasterStatus, masterErrorCopy } from "../src/lib/master-read.ts"

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log(`  ok  ${name}`)
}

ok("status HTTP → jenis galat", () => {
  assert.equal(classifyMasterStatus(0), "offline")
  assert.equal(classifyMasterStatus(502), "offline")
  assert.equal(classifyMasterStatus(503), "offline")
  assert.equal(classifyMasterStatus(504), "offline")
  assert.equal(classifyMasterStatus(401), "login")
  assert.equal(classifyMasterStatus(403), "denied")
  assert.equal(classifyMasterStatus(500), "error")
  assert.equal(classifyMasterStatus(404), "error")
})

ok("MasterReadError & galat fetch/timeout diklasifikasi", () => {
  assert.equal(classifyMasterError(new MasterReadError(0)), "offline")
  assert.equal(classifyMasterError(new MasterReadError(401)), "login")
  assert.equal(classifyMasterError(new MasterReadError(403)), "denied")
  assert.equal(classifyMasterError(new TypeError("Failed to fetch")), "offline")
  assert.equal(classifyMasterError(Object.assign(new Error("x"), { name: "AbortError" })), "offline")
  assert.equal(classifyMasterError(new Error("List gagal: HTTP 403")), "denied")
  assert.equal(classifyMasterError(new Error("boom")), "error")
})

ok("teks: offline = 'Master tidak terhubung' + keterangan PC master", () => {
  const copy = masterErrorCopy("offline")
  assert.equal(copy.title, "Master tidak terhubung")
  assert.match(copy.text, /langsung dari PC master — periksa PC master\/jaringan/)
  assert.match(masterErrorCopy("login").text, /login ulang/)
  assert.match(masterErrorCopy("denied").title, /Akses ditolak/)
})

ok("tidak ada jalur cache: modul master-read tidak mengimpor penyimpanan", () => {
  const src = readFileSync(new URL("../src/lib/master-read.ts", import.meta.url), "utf8")
  assert.doesNotMatch(src, /localStorage|CacheStore|fromCache/)
})

console.log(`master-read self-check: ${n} OK`)
process.exit(0)
