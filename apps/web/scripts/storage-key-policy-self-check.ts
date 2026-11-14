/**
 * Setiap kunci `starter.*` harus diklasifikasikan: binding sinkron (master = SoT),
 * LOCAL_DEVICE, atau UNREVIEWED_BASELINE. Kunci baru yang tidak terdaftar → gagal.
 */
import assert from "node:assert/strict"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { LOCAL_DEVICE_KEYS, UNREVIEWED_BASELINE } from "../src/lib/storage-key-policy.ts"

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "src")
const files: string[] = []
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p)
    else if (/\.(ts|tsx)$/.test(name)) files.push(p)
  }
}
walk(root)

const used = new Set<string>()
for (const f of files) {
  for (const m of readFileSync(f, "utf8").matchAll(/["'`](starter\.[a-zA-Z0-9._:-]+)["'`]/g)) {
    if (!m[1].includes(":")) used.add(m[1]) // "starter:evt" = event, bukan kunci penyimpanan
  }
}

const bc = readFileSync(join(root, "lib/business-collections.ts"), "utf8")
const synced = new Set<string>([
  ...[...bc.matchAll(/storageKey: "(starter[^"]+)"/g)].map((m) => m[1]),
  ...[...bc.matchAll(/arrayBinding\("[a-z_]+", "(starter[^"]+)"/g)].map((m) => m[1]),
])
const local = new Set(LOCAL_DEVICE_KEYS)
const baseline = new Set(UNREVIEWED_BASELINE)

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log("  ✓", name)
}

ok("setiap kunci starter.* terklasifikasi", () => {
  const missing = [...used].filter((k) => !synced.has(k) && !local.has(k) && !baseline.has(k)).sort()
  assert.deepEqual(missing, [], `kunci belum diklasifikasikan di lib/storage-key-policy.ts: ${missing.join(", ")}`)
})
ok("satu kunci tidak ada di dua kelas", () => {
  const both = [...synced].filter((k) => local.has(k) || baseline.has(k))
  assert.deepEqual(both, [], `kunci ganda: ${both.join(", ")}`)
})
ok("tema & branding toko sinkron dari master", () => {
  for (const k of ["starter.store-theme", "starter.branding"]) assert.ok(synced.has(k), k)
})
ok("daftar baseline tidak berisi kunci yang sudah tidak dipakai", () => {
  const stale = [...baseline].filter((k) => !used.has(k))
  assert.deepEqual(stale, [], `hapus dari baseline: ${stale.join(", ")}`)
})

console.log(`storage-key-policy self-check: ${n} lulus`)
