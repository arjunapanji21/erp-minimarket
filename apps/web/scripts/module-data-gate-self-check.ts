// Self-check keluhan D: gerbang data modul di browser (HP via tunnel) — koleksi per halaman, alasan gagal
// yang spesifik, 403/akses tidak menggagalkan gerbang, cooldown hanya untuk jaringan.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/module-data-gate-self-check.ts
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const mem = new Map<string, string>()
class StorageShim {
  getItem(k: string) { return mem.get(k) ?? null }
  setItem(k: string, v: string) { mem.set(k, String(v)) }
  removeItem(k: string) { mem.delete(k) }
  clear() { mem.clear() }
  key(i: number) { return [...mem.keys()][i] ?? null }
  get length() { return mem.size }
}
const g = globalThis as Record<string, any>
g.Storage = StorageShim
g.localStorage = new StorageShim()
g.sessionStorage = new StorageShim()
// Browser lewat tunnel: https publik + penanda server-only dari master.
const listeners = new Map<string, Array<(e: unknown) => void>>()
g.window = {
  dispatchEvent: (e: { type?: string }) => {
    for (const fn of listeners.get(e?.type ?? "") ?? []) fn(e)
    return true
  },
  addEventListener: (type: string, fn: (e: unknown) => void) => {
    listeners.set(type, [...(listeners.get(type) ?? []), fn])
  },
  removeEventListener: () => {},
  localStorage: g.localStorage,
  location: { hostname: "toko.lnkrs.cloud", protocol: "https:", search: "", origin: "https://toko.lnkrs.cloud" },
  __KIT_API_BASE_URL__: "https://toko.lnkrs.cloud/api",
}
g.document = {
  head: { appendChild() {} },
  createElement: () => ({ appendChild() {}, setAttribute() {} }),
  createTextNode: () => ({}),
  getElementsByTagName: () => [{ appendChild() {} }],
  querySelector: () => ({ getAttribute: () => "server-only" }),
  addEventListener() {},
  removeEventListener() {},
}
g.Event = class {
  type: string
  constructor(type: string) {
    this.type = type
  }
}
g.CustomEvent = g.Event

type Rule = { status?: number; throws?: boolean; rows?: unknown[]; search?: unknown[] }
const rules = new Map<string, Rule>()
const calls: string[] = []
g.fetch = async (input: unknown) => {
  const url = String(input)
  calls.push(url)
  const name = /\/collections\/([a-z_]+)/.exec(url)?.[1] ?? ""
  const rule = rules.get(name) ?? {}
  if (rule.throws) throw new TypeError("Failed to fetch")
  const status = rule.status ?? 200
  if (status !== 200) return new Response("{}", { status })
  const rows = url.includes("search=") ? (rule.search ?? []) : (rule.rows ?? [])
  return new Response(JSON.stringify(rows), { status: 200, headers: { "content-type": "application/json" } })
}
const callsFor = (name: string) => calls.filter((u) => u.includes(`/collections/${name}`)).length

let n = 0
const ok = async (name: string, fn: () => void | Promise<void>) => {
  await fn()
  n++
  console.log("  ✓", name)
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const read = (rel: string) => readFileSync(join(root, rel), "utf8")

const failure = await import("../src/lib/hydrate-failure.ts")
const policy = await import("../src/lib/module-data-gate-policy.ts")
const modules = await import("../src/lib/erp-modules.ts")
const auth = await import("../src/lib/auth.ts")
const lanSession = await import("../src/lib/lan-user-session.ts")
const bc = await import("../src/lib/business-collections.ts")

// ── Murni ───────────────────────────────────────────────────────────────────

await ok("peta halaman: koleksi wajib per halaman keuangan, halaman lain jatuh ke modul", () => {
  assert.deepEqual(modules.getRequiredCollectionsForPath("/finance/gl"), ["gl"])
  assert.deepEqual(modules.getRequiredCollectionsForPath("/finance/fixed-assets"), ["fixed_assets"])
  const cashBank = modules.getRequiredCollectionsForPath("/finance/cash-bank") ?? []
  assert.ok(cashBank.includes("cash_bank") && cashBank.includes("gl"), "kas & bank memposting jurnal → butuh gl")
  for (const noisy of ["ap", "ar", "fixed_assets"]) assert.ok(!cashBank.includes(noisy), `kas & bank tidak menunggu ${noisy}`)
  const ap = modules.getRequiredCollectionsForPath("/finance/ap") ?? []
  assert.ok(ap.includes("ap") && ap.includes("vendors"))
  assert.deepEqual(modules.getRequiredCollectionsForPath("/finance/cash-bank/"), cashBank, "garis miring akhir diabaikan")
  assert.deepEqual(modules.getRequiredCollectionsForPath("/finance/gl/detail"), ["gl"], "sub-rute memakai koleksi induk")
  assert.equal(modules.getRequiredCollectionsForPath("/inventory/stock"), null, "belum dipetakan → perilaku modul lama")
})

await ok("kunci gerbang: per halaman vs per modul bolak-balik", () => {
  const perPage = policy.buildGateKey({ required: ["cash_bank", "gl"], moduleIds: ["finance"], extra: [] })
  assert.deepEqual(policy.parseGateKey(perPage), { moduleIds: [], collections: ["cash_bank", "gl"] })
  const perModule = policy.buildGateKey({ required: null, moduleIds: ["procurement", "inventory"], extra: ["cash_bank"] })
  assert.deepEqual(policy.parseGateKey(perModule), { moduleIds: ["procurement", "inventory"], collections: ["cash_bank"] })
})

await ok("batas waktu: browser 60 dtk, katalog penuh 90 dtk, desktop tetap 5 dtk; progres tampil setelah 5 dtk", () => {
  assert.equal(policy.gateTimeoutMs({ browser: true, fullCatalog: false }), 60_000)
  assert.equal(policy.gateTimeoutMs({ browser: true, fullCatalog: true }), 90_000)
  assert.equal(policy.gateTimeoutMs({ browser: false, fullCatalog: false }), 5000)
  assert.equal(policy.GATE_PROGRESS_AFTER_MS, 5000)
  assert.ok(policy.GATE_PROGRESS_AFTER_MS < policy.gateTimeoutMs({ browser: true, fullCatalog: false }))
  assert.equal(policy.progressText("/finance/cash-bank", { done: 2, total: 3 }), "Memuat Kas & Bank… 2/3")
})

await ok("klasifikasi error: HTTP 401/403/429/5xx, jaringan, timeout, penyimpanan", () => {
  const c = failure.classifyHydrateError
  assert.equal(c(new Error("List gagal: HTTP 401")), "http-401")
  assert.equal(c(new Error("List gagal: HTTP 403")), "http-403")
  assert.equal(c(new Error("List gagal: HTTP 429")), "http-429")
  assert.equal(c(new Error("List gagal: HTTP 503")), "http-5xx")
  assert.equal(c(new TypeError("Failed to fetch")), "network")
  assert.equal(c(Object.assign(new Error("x"), { name: "AbortError" })), "timeout")
  assert.equal(c(Object.assign(new Error("x"), { name: "QuotaExceededError" })), "storage-full")
})

await ok("alasan terparah menang (sesi/peran/penyimpanan di atas jaringan)", () => {
  assert.equal(failure.mostSevereReason(["network", "http-403", "timeout"]), "http-403")
  assert.equal(failure.mostSevereReason(["network", "http-401", "http-403"]), "http-401")
  assert.equal(failure.mostSevereReason(["timeout", "network"]), "timeout")
})

await ok("cooldown hanya untuk kegagalan jalur; 401/403/storage tanpa cooldown", () => {
  for (const r of ["network", "timeout", "http-5xx", "http-429", "incomplete"] as const) assert.equal(failure.usesRetryCooldown(r), true, r)
  for (const r of ["http-401", "http-403", "storage-full"] as const) assert.equal(failure.usesRetryCooldown(r), false, r)
})

await ok("pesan spesifik per alasan; tidak ada lagi kalimat statis 'Master tidak terjangkau'", () => {
  assert.match(failure.hydrateFailureCopy("http-401").text, /Sesi habis, silakan login ulang/)
  assert.equal(failure.hydrateFailureCopy("http-401").needsLogin, true)
  assert.match(failure.hydrateFailureCopy("http-403").text, /Peran Anda tidak boleh membuka halaman ini/)
  assert.match(failure.hydrateFailureCopy("http-429").text, /Terlalu banyak permintaan, tunggu sebentar/)
  assert.match(failure.hydrateFailureCopy("network").title, /Master tidak terhubung/)
  assert.match(failure.hydrateFailureCopy("timeout").text, /langsung dari PC master — periksa PC master\/jaringan/)
  assert.match(failure.hydrateFailureCopy("storage-full").text, /Penyimpanan browser penuh/)
  for (const f of ["src/components/module-data-gate.tsx", "src/lib/hydrate-failure.ts", "src/lib/module-data-gate-policy.ts"]) {
    assert.doesNotMatch(read(f), /Master tidak terjangkau/, f)
  }
})

await ok("gerbang: kunci per halaman, progres, keterangan akses, 401 → login (kabel sumber)", () => {
  const gate = read("src/components/module-data-gate.tsx")
  assert.match(gate, /getRequiredCollectionsForPath/)
  assert.match(gate, /pendingNamedHydration\(\s*collections/)
  assert.match(gate, /GATE_PROGRESS_AFTER_MS/)
  assert.match(gate, /gateTimeoutMs/)
  assert.match(gate, /accessNoteText/)
  assert.match(gate, /appNavigate\(navigate, "\/login"/)
  // Klien jarak jauh tidak punya jalan pintas ke salinan lama: tidak ada "Lanjut dengan cache", mode ketat dinyalakan.
  assert.doesNotMatch(gate, /Lanjut dengan cache/)
  assert.match(gate, /\{ strict: isLanSlaveDevice\(\) \}/)
  assert.match(gate, /MasterOfflineState/)
  assert.match(gate, /LAN_RECONNECTED_EVENT/)
  // Timeout tidak lagi memakai konstanta 5 dtk tunggal untuk browser.
  assert.doesNotMatch(gate, /GATE_TIMEOUT_MS\s*=\s*5000/)
})

// ── Terpadu: business-collections dengan master tiruan ──────────────────────

auth.setSession({ email: "owner@toko.id", name: "Owner", role: "owner" })
lanSession.saveLanUserSession({ token: "tok", email: "owner@toko.id", role: "owner" })
bc.setBusinessHydrationEnabled(true)
const settle = async (names: string[], onProgress?: (d: number, t: number) => void) => {
  try {
    await bc.pendingNamedHydration(names, onProgress)
    return null
  } catch (error) {
    return error as InstanceType<typeof failure.HydrateGateError>
  }
}

await ok("koleksi halaman sukses: progres 1/2 → 2/2, tanpa memuat koleksi lain", async () => {
  bc.resetHydrationSession()
  calls.length = 0
  const seen: string[] = []
  const err = await settle(["cash_bank", "fixed_assets"], (d, t) => seen.push(`${d}/${t}`))
  assert.equal(err, null)
  assert.deepEqual(seen, ["1/2", "2/2"])
  assert.equal(callsFor("gl"), 0)
  assert.equal(callsFor("ap"), 0)
})

await ok("403 dari master → gerbang gagal dengan alasan http-403, TANPA cooldown (coba lagi langsung meminta ulang)", async () => {
  bc.resetHydrationSession()
  rules.set("gl", { status: 403 })
  calls.length = 0
  const err = await settle(["cash_bank", "gl"])
  assert.ok(err instanceof failure.HydrateGateError)
  assert.equal(err.reason, "http-403")
  assert.deepEqual(err.collections, ["gl"])
  const before = callsFor("gl")
  const again = await settle(["gl"])
  assert.equal(again?.reason, "http-403")
  assert.ok(callsFor("gl") > before, "tanpa cooldown: permintaan ke master diulang")
  rules.delete("gl")
})

await ok("401 mengalahkan alasan lain; 429 dan 5xx terklasifikasi", async () => {
  bc.resetHydrationSession()
  rules.set("ap", { status: 401 })
  rules.set("ar", { status: 503 })
  const err = await settle(["ap", "ar"])
  assert.equal(err?.reason, "http-401")
  bc.resetHydrationSession()
  rules.set("ap", { status: 429 })
  assert.equal((await settle(["ap"]))?.reason, "http-429")
  bc.resetHydrationSession()
  rules.delete("ap")
  assert.equal((await settle(["ar"]))?.reason, "http-5xx")
  rules.delete("ar")
})

await ok("jaringan putus → 'network'; cooldown 60 dtk menahan permintaan ulang, 'Coba lagi' (reset) menembus", async () => {
  bc.resetHydrationSession()
  rules.set("vendors", { throws: true })
  const err = await settle(["vendors"])
  assert.equal(err?.reason, "network")
  const before = callsFor("vendors")
  const cooled = await settle(["vendors"])
  assert.equal(cooled?.reason, "network", "alasan tetap terbawa saat cooldown")
  assert.equal(callsFor("vendors"), before, "cooldown: tidak ada permintaan baru")
  bc.resetHydrationSession(["vendors"])
  rules.delete("vendors")
  assert.equal(await settle(["vendors"]), null, "setelah Coba lagi dan jaringan pulih → sukses")
})

await ok("dilewati karena hak akses BUKAN gagal: gerbang lolos + keterangan akses; dinilai ulang kunjungan berikutnya", async () => {
  bc.resetHydrationSession()
  // Sesi UI owner tetapi sesi manager di master belum ada (mis. kedaluwarsa) → master tidak membuka back-office.
  mem.delete(lanSession.LAN_USER_SESSION_KEY)
  calls.length = 0
  const err = await settle(["cash_bank", "gl"])
  assert.equal(err, null, "tidak menggagalkan gerbang")
  assert.equal(callsFor("cash_bank"), 0, "tidak meminta ke master")
  assert.deepEqual(bc.getAccessSkippedCollections(["cash_bank", "gl", "fixed_assets"]).sort(), ["cash_bank", "gl"])
  assert.match(policy.accessNoteText(["cash_bank", "gl"]) ?? "", /Kas & Bank, Buku Besar/)
  // Login ulang sebagai manager → kunjungan berikutnya memuat sungguhan.
  lanSession.saveLanUserSession({ token: "tok", email: "owner@toko.id", role: "owner" })
  rules.set("cash_bank", { rows: [{ id: "cb1", name: "Kas Toko" }] })
  assert.equal(await settle(["cash_bank"]), null)
  assert.ok(callsFor("cash_bank") > 0)
  assert.deepEqual(bc.getAccessSkippedCollections(["cash_bank"]), [])
  rules.delete("cash_bank")
})

await ok("GL di browser: jendela 3.000 jurnal terbaru + seluruh akun; laporan keuangan memuat penuh", async () => {
  bc.resetHydrationSession()
  rules.set("gl", {
    rows: [{ id: "j1", _kind: "journal", memo: "Penjualan" }],
    search: [{ id: "a1", _kind: "account", code: "1000", name: "Kas" }, { id: "j9", _kind: "journal", memo: "account fix" }],
  })
  calls.length = 0
  assert.equal(await settle(["gl"]), null)
  const glCalls = calls.filter((u) => u.includes("/collections/gl"))
  assert.ok(glCalls.some((u) => u.includes("limit=3000") && u.includes("order=desc")), "jendela jurnal terbaru")
  assert.ok(glCalls.some((u) => u.includes("search=account")), "akun diambil terpisah agar tidak terpotong jendela")
  const cached = JSON.parse(mem.get("starter.finance.gl") ?? "{}") as { accounts?: { id: string }[]; journals?: { id: string }[] }
  assert.deepEqual(cached.accounts?.map((a) => a.id), ["a1"])
  assert.ok(cached.journals?.some((j) => j.id === "j1"))
  // Laporan keuangan: unduh penuh (tanpa batas jendela).
  bc.setFullGlHydrateAllowed(true)
  calls.length = 0
  assert.equal(await settle(["gl"]), null)
  assert.ok(!calls.some((u) => u.includes("limit=3000")), "penuh: tanpa jendela")
  bc.setFullGlHydrateAllowed(false)
  rules.delete("gl")
})

await ok("master/desktop tidak berubah untuk gl: batas hanya berlaku di klien browser (kabel sumber)", () => {
  const src = read("src/lib/business-collections.ts")
  assert.match(src, /collection === "gl" && isBrowserServerOnly\(\) && !fullGlHydrateAllowed/)
  assert.doesNotMatch(src, /collection: "gl",[\s\S]{0,400}hydrateLimit:\s*BROWSER_GL_HYDRATE_LIMIT/)
})

await ok("mode ketat: salinan lama TIDAK menyelamatkan gerbang; mode biasa tetap (master PC)", async () => {
  bc.resetHydrationSession()
  rules.set("fixed_assets", { rows: [{ id: "fa1", _kind: "asset", name: "Mesin" }] })
  assert.equal(await bc.pendingNamedHydration(["fixed_assets"], undefined, { strict: true }), undefined)
  assert.equal(bc.hasHydrationBase("fixed_assets"), true, "salinan lokal ada setelah unduhan sukses")
  // Master putus: dengan salinan lokal, mode biasa lolos, mode ketat gagal.
  bc.resetHydrationSession()
  rules.set("fixed_assets", { throws: true })
  assert.equal(await settle(["fixed_assets"]), null, "mode biasa: jatuh ke salinan lokal")
  bc.resetHydrationSession()
  let strictError: unknown = null
  try {
    await bc.pendingNamedHydration(["fixed_assets"], undefined, { strict: true })
  } catch (error) {
    strictError = error
  }
  assert.ok(strictError instanceof failure.HydrateGateError, "mode ketat: gagal walau salinan lokal ada")
  assert.equal((strictError as InstanceType<typeof failure.HydrateGateError>).reason, "network")
  // Cooldown tidak lagi dilunakkan oleh salinan lokal.
  let cooled: unknown = null
  try {
    await bc.pendingNamedHydration(["fixed_assets"], undefined, { strict: true })
  } catch (error) {
    cooled = error
  }
  assert.ok(cooled instanceof failure.HydrateGateError, "cooldown + salinan lokal tetap gagal pada mode ketat")
  rules.delete("fixed_assets")
  bc.resetHydrationSession()
})

await ok("mode ketat: halaman dibuka lagi mengambil ulang HANYA bila master berubah", async () => {
  bc.resetHydrationSession()
  rules.set("fixed_assets", { rows: [{ id: "fa1", _kind: "asset", name: "Mesin" }] })
  calls.length = 0
  await bc.pendingNamedHydration(["fixed_assets"], undefined, { strict: true })
  const first = callsFor("fixed_assets")
  assert.ok(first > 0)
  await bc.pendingNamedHydration(["fixed_assets"], undefined, { strict: true })
  assert.equal(callsFor("fixed_assets"), first, "kursor master sama: dipakai ulang")
  g.window.dispatchEvent(new g.Event("starter:master-changed"))
  await bc.pendingNamedHydration(["fixed_assets"], undefined, { strict: true })
  assert.ok(callsFor("fixed_assets") > first, "master berubah: ambil ulang")
  rules.delete("fixed_assets")
})

console.log(`module-data-gate self-check: ${n} OK`)
process.exit(0)
