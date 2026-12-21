/**
 * Sinkron bundle pengaturan: ETag/304, hydrate hanya koleksi berubah, retry bila gagal.
 * Jalankan: node scripts/settings-bundle-self-check.ts
 */
import assert from "node:assert/strict"
import { refreshSettingsBundle } from "../src/lib/settings-bundle-sync.ts"

let n = 0
const ok = async (name: string, fn: () => Promise<void>) => {
  await fn()
  n += 1
  console.log("  ✓", name)
}

function harness(initial: string | null = null) {
  let stored = initial
  const hydrated: string[] = []
  const seenInm: Array<string | null> = []
  let response: { status: number; body: { etag?: string; etags?: Record<string, string> } | null } = { status: 200, body: null }
  let failOn = new Set<string>()
  return {
    hydrated,
    seenInm,
    stored: () => stored,
    set(next: typeof response) {
      response = next
    },
    fail(names: string[]) {
      failOn = new Set(names)
    },
    deps: {
      fetchBundle: async (inm: string | null) => {
        seenInm.push(inm)
        return response
      },
      hydrate: async (name: string) => {
        if (failOn.has(name)) return false
        hydrated.push(name)
        return true
      },
      load: () => stored,
      save: (v: string) => {
        stored = v
      },
    },
  }
}

await ok("pertama kali: semua koleksi di-hydrate, etag disimpan", async () => {
  const h = harness()
  h.set({ status: 200, body: { etag: '"A"', etags: { tax_settings: "t1", theme_settings: "h1" } } })
  const updated = await refreshSettingsBundle(h.deps)
  assert.deepEqual(updated.sort(), ["tax_settings", "theme_settings"])
  assert.equal(h.seenInm[0], null)
  assert.equal(JSON.parse(h.stored()!).overall, '"A"')
})

await ok("304: tidak ada hydrate, If-None-Match dikirim", async () => {
  const h = harness()
  h.set({ status: 200, body: { etag: '"A"', etags: { tax_settings: "t1" } } })
  await refreshSettingsBundle(h.deps)
  h.hydrated.length = 0
  h.set({ status: 304, body: null })
  const updated = await refreshSettingsBundle(h.deps)
  assert.deepEqual(updated, [])
  assert.equal(h.hydrated.length, 0)
  assert.equal(h.seenInm[1], '"A"')
})

await ok("hanya koleksi yang etag-nya berubah di-hydrate", async () => {
  const h = harness()
  h.set({ status: 200, body: { etag: '"A"', etags: { tax_settings: "t1", theme_settings: "h1" } } })
  await refreshSettingsBundle(h.deps)
  h.hydrated.length = 0
  h.set({ status: 200, body: { etag: '"B"', etags: { tax_settings: "t2", theme_settings: "h1" } } })
  const updated = await refreshSettingsBundle(h.deps)
  assert.deepEqual(updated, ["tax_settings"])
  assert.deepEqual(h.hydrated, ["tax_settings"])
})

await ok("hydrate gagal: etag keseluruhan tidak disimpan → dicoba ulang", async () => {
  const h = harness()
  h.set({ status: 200, body: { etag: '"A"', etags: { tax_settings: "t1", theme_settings: "h1" } } })
  h.fail(["theme_settings"])
  const updated = await refreshSettingsBundle(h.deps)
  assert.deepEqual(updated, ["tax_settings"])
  assert.equal(JSON.parse(h.stored()!).overall, "")
  h.fail([])
  h.hydrated.length = 0
  const retry = await refreshSettingsBundle(h.deps)
  assert.deepEqual(retry, ["theme_settings"])
  assert.equal(JSON.parse(h.stored()!).overall, '"A"')
})

await ok("master tidak terjangkau / status error: diam, tidak menghapus cache", async () => {
  const h = harness('{"overall":"\\"A\\"","collections":{"tax_settings":"t1"}}')
  h.deps.fetchBundle = async () => {
    throw new Error("offline")
  }
  assert.deepEqual(await refreshSettingsBundle(h.deps), [])
  h.deps.fetchBundle = async () => ({ status: 500, body: null })
  assert.deepEqual(await refreshSettingsBundle(h.deps), [])
  assert.equal(JSON.parse(h.stored()!).collections.tax_settings, "t1")
})

await ok("penyimpanan rusak diperlakukan kosong", async () => {
  const h = harness("{bukan json")
  h.set({ status: 200, body: { etag: '"A"', etags: { tax_settings: "t1" } } })
  assert.deepEqual(await refreshSettingsBundle(h.deps), ["tax_settings"])
})

/** Server yang menghormati If-None-Match, seperti SettingsBundleController. */
function conditionalServer(h: ReturnType<typeof harness>, etag: string, etags: Record<string, string>) {
  h.deps.fetchBundle = async (inm: string | null) => {
    h.seenInm.push(inm)
    return inm === etag ? { status: 304, body: null } : { status: 200, body: { etag, etags } }
  }
}

await ok("siklus berhenti: koleksi master-kosong dianggap tuntas → siklus berikutnya 304 tanpa unduhan", async () => {
  const h = harness()
  conditionalServer(h, '"A"', { tax_settings: "t1", currency_settings: "empty", outlets: "empty" })
  // hydrate "tuntas" (tertulis atau master memang kosong) = true
  for (let cycle = 0; cycle < 10; cycle++) await refreshSettingsBundle(h.deps)
  assert.equal(h.hydrated.length, 3, "hanya putaran pertama yang mengunduh")
  assert.equal(h.seenInm.filter((v) => v === '"A"').length, 9, "9 siklus berikutnya cukup 304")
})

await ok("bukti penyebab lama: hydrate dianggap gagal untuk koleksi kosong → bundle + koleksi diunduh ulang tiap siklus", async () => {
  const h = harness()
  conditionalServer(h, '"A"', { tax_settings: "t1", outlets: "empty" })
  h.fail(["outlets"]) // perilaku lama: outcome "skipped" (master kosong) dihitung gagal
  let downloads = 0
  const orig = h.deps.hydrate
  h.deps.hydrate = async (name: string) => {
    downloads += 1
    return orig(name)
  }
  for (let cycle = 0; cycle < 10; cycle++) await refreshSettingsBundle(h.deps)
  assert.ok(downloads >= 10, `outlets diunduh ulang tiap siklus (${downloads})`)
  assert.equal(h.seenInm.filter((v) => v === '"A"').length, 0, "etag keseluruhan tak pernah tersimpan → tak pernah 304")
})

console.log(`settings-bundle self-check: ${n} lulus`)
