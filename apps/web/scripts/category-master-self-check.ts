/**
 * Self-check: grup & kategori barang tidak kembali ke default / tidak terhapus karena jalur baca,
 * dan perubahan di-commit ke server dulu (commitCollectionRows).
 * Jalankan: node --import ./scripts/register-alias.mjs scripts/category-master-self-check.ts
 */
import assert from "node:assert/strict"

type Call = { method: string; url: string; body: unknown }

// ── Lingkungan palsu: localStorage, window, fetch ──────────────────────────────────────────────
const store = new Map<string, string>()
const writes: string[] = []
class FakeStorage {
  getItem(k: string) {
    return store.has(k) ? store.get(k)! : null
  }
  setItem(k: string, v: string) {
    writes.push(k)
    store.set(k, String(v))
  }
  removeItem(k: string) {
    store.delete(k)
  }
  clear() {
    store.clear()
  }
  key(i: number) {
    return [...store.keys()][i] ?? null
  }
  get length() {
    return store.size
  }
}
Object.assign(globalThis, { Storage: FakeStorage })
const fakeStorage = new FakeStorage()
const windowStub = Object.assign(new EventTarget(), {
  __KIT_API_BASE_URL__: "http://127.0.0.1:8787",
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
  localStorage: fakeStorage,
})
Object.assign(globalThis, { localStorage: fakeStorage, window: windowStub })

const calls: Call[] = []
/** Per-test: balasan untuk POST /collections/:name/batch. */
let batchReply: (ops: Array<{ kind: string; id?: string; body?: Record<string, unknown> }>) => Response | Promise<Response> = (ops) =>
  json({ results: ops.map((op) => ({ ok: true, kind: op.kind, id: op.id ?? (op.body?.id as string) })) })

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input)
  const method = (init?.method ?? "GET").toUpperCase()
  const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined
  calls.push({ method, url, body })
  if (url.endsWith("/devices/me")) return json({ role: "master" })
  if (method === "POST" && /\/collections\/[^/]+\/batch$/.test(url)) {
    return batchReply((body as { ops: Array<{ kind: string; id?: string; body?: Record<string, unknown> }> }).ops)
  }
  // Daftar koleksi di master (rencana tanpa basis): kosong.
  if (method === "GET" && /\/collections\/[^/?]+\?/.test(url)) return json([])
  return json({})
}) as typeof fetch

store.set("starter.lan.device-token", "test-token")
store.set("starter.lan.device-id", "dev-master")
store.set("starter.lan.server-role", "master")

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const reset = () => {
  store.clear()
  store.set("starter.lan.device-token", "test-token")
  store.set("starter.lan.device-id", "dev-master")
  store.set("starter.lan.server-role", "master")
  calls.length = 0
  writes.length = 0
}
const batchCalls = (collection: string) =>
  calls.filter((c) => c.method === "POST" && c.url.endsWith(`/collections/${collection}/batch`))
const mutatingCalls = () => calls.filter((c) => c.method !== "GET" && !c.url.endsWith("/devices/me"))

const cat = await import("../src/lib/category-master-store.ts")
const direct = await import("../src/lib/collection-direct.ts")
const bridge = await import("../src/lib/collection-bridge.ts")
const ledger = await import("../src/lib/collection-sync-ledger.ts")
const plan = await import("../src/lib/collection-sync-plan.ts")
const gate = await import("../src/lib/snapshot-push-gate.ts")
// Epoch master sudah dicek: dorongan ke server berjalan (jika tidak, semua ditahan dan tes load tidak berarti).
gate.openSnapshotPush()

const GROUPS = "starter.product-groups"
const CATS = "starter.product-categories"

let n = 0
const ok = async (name: string, fn: () => void | Promise<void>) => {
  reset()
  await fn()
  n++
  console.log("  ✓", name)
}
const readStored = (key: string) => JSON.parse(store.get(key) ?? "[]") as Array<Record<string, unknown>>

// ── Jalur baca ─────────────────────────────────────────────────────────────────────────────────
await ok("load* dengan cache kosong: default hanya di memori, tidak menyimpan, tidak mendorong ke server", async () => {
  const groups = cat.loadProductGroups()
  const categories = cat.loadProductCategories()
  assert.ok(groups.some((g) => g.id === "grp-umum"), "grup Umum ada di memori")
  assert.ok(categories.some((c) => c.code === "food"), "preset kategori ada di memori")
  await sleep(60)
  assert.equal(store.has(GROUPS), false, "tidak ada tulis cache grup")
  assert.equal(store.has(CATS), false, "tidak ada tulis cache kategori")
  assert.equal(store.has("starter.bridge.pending-ledger"), false, "tidak masuk ledger")
  assert.deepEqual(mutatingCalls(), [], "tidak ada permintaan tulis ke server")
  assert.equal(writes.filter((k) => k === GROUPS || k === CATS).length, 0)
})

await ok("grup & kategori buatan pengguna tidak hilang oleh load; isi cache tidak diubah", async () => {
  const stored = [
    { id: "grp-umum", code: "umum", name: "Umum", active: true, system: true },
    { id: "grp-x1", code: "minuman", name: "Minuman", active: true },
  ]
  const cats = [{ id: "cat-x2", code: "beras", name: "Beras", groupId: "grp-x1", active: true }]
  store.set(GROUPS, JSON.stringify(stored))
  store.set(CATS, JSON.stringify(cats))
  writes.length = 0
  const groups = cat.loadProductGroups()
  const categories = cat.loadProductCategories()
  assert.equal(groups.find((g) => g.id === "grp-x1")?.name, "Minuman")
  assert.equal(categories.find((c) => c.id === "cat-x2")?.groupId, "grp-x1")
  await sleep(60)
  assert.deepEqual(writes, [], "load tidak menulis apa pun")
  assert.deepEqual(readStored(GROUPS), stored)
  assert.deepEqual(mutatingCalls(), [])
})

await ok("nama grup sistem hasil edit pengguna tidak ditimpa default (dan tidak ada dorongan ulang)", async () => {
  store.set(GROUPS, JSON.stringify([{ id: "grp-umum", code: "umum", name: "Toko Utama", active: true, system: true }]))
  store.set(CATS, JSON.stringify([{ id: "cat-food", code: "food", name: "Sembako", groupId: "grp-umum", active: true, system: true }]))
  writes.length = 0
  assert.equal(cat.loadProductGroups().find((g) => g.id === "grp-umum")?.name, "Toko Utama")
  assert.equal(cat.loadProductCategories().find((c) => c.code === "food")?.name, "Sembako")
  await sleep(60)
  assert.deepEqual(mutatingCalls(), [])
  assert.deepEqual(writes, [])
})

await ok("cache kosong setelah grup pengguna ada di server: load tidak menghapusnya di server", async () => {
  // Basis (data server terakhir) memuat grup pengguna, tetapi cache lokal hilang (epoch/impor).
  store.set("starter.bridge.base.product_groups", JSON.stringify({ "grp-x1": plan.fieldHashes({ code: "minuman", name: "Minuman", active: true }) }))
  cat.loadProductGroups()
  cat.loadProductCategories()
  await sleep(60)
  assert.deepEqual(mutatingCalls(), [], "tidak ada remove/update ke server dari jalur baca")
})

// ── commitCollectionRows ───────────────────────────────────────────────────────────────────────
await ok("commit sukses: server dulu, lalu cache, basis, dan ledger", async () => {
  store.set("starter.bridge.base.product_groups", JSON.stringify({ "grp-old": plan.fieldHashes({ code: "old", name: "Old", active: true }) }))
  store.set(GROUPS, JSON.stringify([{ id: "grp-old", code: "old", name: "Old", active: true }]))
  ledger.updateCollectionSyncLedger((l) => ledger.ledgerAdd(l, "product_groups", { upsertIds: ["grp-a"] }, 1))
  await direct.commitCollectionRows("product_groups", {
    upserts: [{ id: "grp-a", code: "a", name: "A", active: true }],
    deletes: ["grp-old"],
  })
  const sent = batchCalls("product_groups")
  assert.equal(sent.length, 1)
  const ops = (sent[0]!.body as { ops: Array<{ kind: string; id?: string; body?: { id: string } }> }).ops
  assert.deepEqual(ops.map((o) => `${o.kind}:${o.id ?? o.body?.id}`), ["create:grp-a", "remove:grp-old"])
  assert.deepEqual(readStored(GROUPS).map((r) => r.id), ["grp-a"])
  const base = JSON.parse(store.get("starter.bridge.base.product_groups")!) as Record<string, unknown>
  assert.deepEqual(Object.keys(base), ["grp-a"], "basis memuat baris baru, baris terhapus keluar")
  assert.equal(store.has("starter.bridge.pending-ledger"), false, "ledger terkonfirmasi")
})

await ok("commit tanpa basis: basis tidak dibuat (hindari create massal baris lain)", async () => {
  await direct.commitCollectionRows("product_groups", { upserts: [{ id: "grp-a", code: "a", name: "A", active: true }] })
  assert.equal(store.has("starter.bridge.base.product_groups"), false)
  assert.deepEqual(readStored(GROUPS).map((r) => r.id), ["grp-a"])
})

await ok("hasil sebagian: baris yang diterima tersimpan, yang ditolak tidak; error membawa pesan server", async () => {
  batchReply = (ops) =>
    json({
      results: ops.map((op) =>
        op.body?.id === "grp-bad"
          ? { ok: false, kind: op.kind, id: "grp-bad", error: "Nama grup sudah dipakai" }
          : { ok: true, kind: op.kind, id: op.body?.id ?? op.id },
      ),
    })
  try {
    await assert.rejects(
      direct.commitCollectionRows("product_groups", {
        upserts: [
          { id: "grp-1", code: "satu", name: "Satu", active: true },
          { id: "grp-bad", code: "bad", name: "Bad", active: true },
          { id: "grp-2", code: "dua", name: "Dua", active: true },
        ],
      }),
      (error: unknown) => {
        assert.ok(error instanceof direct.CollectionCommitError)
        assert.match(error.message, /Nama grup sudah dipakai/)
        assert.deepEqual(error.committed.sort(), ["grp-1", "grp-2"])
        assert.deepEqual(error.failures.map((f) => f.id), ["grp-bad"])
        return true
      },
    )
    assert.deepEqual(readStored(GROUPS).map((r) => r.id).sort(), ["grp-1", "grp-2"])
  } finally {
    batchReply = defaultReply
  }
})

await ok("server menolak seluruh permintaan (403): error dilempar, cache lokal tidak berubah", async () => {
  store.set(GROUPS, JSON.stringify([{ id: "grp-old", code: "old", name: "Old", active: true }]))
  batchReply = () => json({ message: "Hanya Manager yang boleh mengubah grup" }, 403)
  try {
    await assert.rejects(
      direct.commitCollectionRows("product_groups", { upserts: [{ id: "grp-a", code: "a", name: "A", active: true }] }),
      /Hanya Manager yang boleh mengubah grup/,
    )
    assert.deepEqual(readStored(GROUPS).map((r) => r.id), ["grp-old"])
  } finally {
    batchReply = defaultReply
  }
})

await ok("master tidak terjangkau: pesan jelas, tidak ada yang tersimpan", async () => {
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/devices/me")) return json({ role: "master" })
    throw new TypeError("fetch failed")
  }) as typeof fetch
  try {
    await assert.rejects(
      cat.upsertProductGroup({ name: "Frozen Food" }),
      /Master tidak terjangkau/,
    )
    assert.equal(store.has(GROUPS), false)
  } finally {
    globalThis.fetch = realFetch
  }
})

await ok("lebih dari 100 op dipecah per 100", async () => {
  const upserts = Array.from({ length: 230 }, (_, i) => ({ id: `grp-${i}`, code: `g${i}`, name: `G${i}`, active: true }))
  await direct.commitCollectionRows("product_groups", { upserts })
  const sizes = batchCalls("product_groups").map((c) => (c.body as { ops: unknown[] }).ops.length)
  assert.deepEqual(sizes, [100, 100, 30])
  assert.equal(readStored(GROUPS).length, 230)
})

// ── API toko (async, server dulu) ──────────────────────────────────────────────────────────────
await ok("upsertProductGroup: commit ke server lalu tersimpan lokal; nama grup sistem bisa diganti", async () => {
  const created = await cat.upsertProductGroup({ name: "Pakaian Anak" })
  assert.ok(created)
  assert.equal(batchCalls("product_groups").length, 1)
  const renamed = await cat.upsertProductGroup({ ...cat.loadProductGroups().find((g) => g.id === "grp-umum")!, name: "Toko Utama" })
  assert.equal(renamed?.id, "grp-umum")
  assert.equal(renamed?.system, true)
  assert.equal(cat.loadProductGroups().find((g) => g.id === "grp-umum")?.name, "Toko Utama")
  // Hanya baris yang diubah yang ditulis lokal; default tidak ikut tersimpan.
  assert.deepEqual(readStored(GROUPS).map((r) => r.id).sort(), ["grp-umum", created!.id].sort())
})

await ok("upsertProductGroup ditolak server: tidak tersimpan diam-diam di lokal", async () => {
  batchReply = (ops) => json({ results: ops.map((op) => ({ ok: false, kind: op.kind, id: op.body?.id, error: "Grup tidak boleh diubah" })) })
  try {
    await assert.rejects(cat.upsertProductGroup({ name: "Ditolak" }), /Grup tidak boleh diubah/)
    assert.equal(store.has(GROUPS), false)
    assert.equal(cat.loadProductGroups().some((g) => g.name === "Ditolak"), false)
  } finally {
    batchReply = defaultReply
  }
})

await ok("setProductGroupActive / removeProductGroup: commit; grup yang masih punya kategori tidak dihapus", async () => {
  const group = (await cat.upsertProductGroup({ name: "Elektronik" }))!
  assert.equal(await cat.setProductGroupActive(group.id, false), true)
  assert.equal(cat.loadProductGroups().find((g) => g.id === group.id)?.active, false)
  const category = (await cat.upsertProductCategory({ name: "Kabel", groupId: group.id }))!
  calls.length = 0
  assert.equal(await cat.removeProductGroup(group.id), false, "masih punya kategori")
  assert.equal(batchCalls("product_groups").length, 0, "penolakan lokal tidak menyentuh server")
  assert.equal(await cat.removeProductCategory(category.id), true)
  assert.equal(await cat.removeProductGroup(group.id), true)
  assert.equal(cat.loadProductGroups().some((g) => g.id === group.id), false)
  assert.equal(await cat.removeProductGroup("grp-umum"), false, "grup sistem tidak bisa dihapus")
})

await ok("upsertProductCategory: kategori lain berkode sama dikirim sebagai remove eksplisit", async () => {
  const group = (await cat.upsertProductGroup({ name: "Rumah Tangga" }))!
  await cat.upsertProductCategory({ id: "cat-1", code: "sabun", name: "Sabun", groupId: group.id })
  await cat.upsertProductCategory({ id: "cat-2", code: "mie", name: "Mie", groupId: group.id })
  calls.length = 0
  // cat-2 diubah memakai kode "sabun" yang dipegang cat-1: cat-1 harus dihapus di server juga.
  const row = (await cat.upsertProductCategory({ id: "cat-2", code: "sabun", name: "Sabun Cuci", groupId: group.id }))!
  assert.equal(row.id, "cat-2")
  const ops = (batchCalls("product_categories")[0]!.body as { ops: Array<{ kind: string; id?: string; body?: { id: string } }> }).ops
  assert.deepEqual(ops.map((o) => `${o.kind}:${o.id ?? o.body?.id}`).sort(), ["create:cat-2", "remove:cat-1"])
  assert.deepEqual(readStored(CATS).map((r) => r.id), ["cat-2"])
})

await ok("upsertProductCategory: grup tidak dikenal → null tanpa permintaan", async () => {
  assert.equal(await cat.upsertProductCategory({ name: "Yatim", groupId: "grp-tidak-ada" }), null)
  assert.deepEqual(mutatingCalls(), [])
})

// ── ensureCategoryExists tetap sinkron ─────────────────────────────────────────────────────────
await ok("ensureCategoryExists: sinkron, hanya baris baru yang disimpan & dikirim sebagai upsert id baru", async () => {
  const code = cat.ensureCategoryExists("Kosmetik Wajah")
  assert.equal(code, "kosmetik-wajah")
  const stored = readStored(CATS)
  assert.deepEqual(stored.map((r) => r.code), ["kosmetik-wajah"], "preset default tidak ikut tersimpan")
  assert.equal(cat.loadProductCategories().some((c) => c.code === "kosmetik-wajah"), true)
  // Kode yang sudah ada tidak membuat baris baru.
  assert.equal(cat.ensureCategoryExists("food"), "food")
  assert.equal(readStored(CATS).length, 1)
  await sleep(80)
  const ops = batchCalls("product_categories").flatMap((c) => (c.body as { ops: Array<{ kind: string; body?: { id: string } }> }).ops)
  assert.ok(ops.every((o) => o.kind === "create"), "hanya create/upsert, tidak ada remove")
  assert.deepEqual(ops.map((o) => o.body?.code), ["kosmetik-wajah"])
})

// ── Ledger semua peran ─────────────────────────────────────────────────────────────────────────
await ok("trackLedger aktif di master: perubahan yang gagal terkirim tercatat dan tidak ganda", async () => {
  // Master (bukan slave): kirim gagal (server mati) → entri ledger bertahan untuk dikirim ulang.
  const realFetch = globalThis.fetch
  const realWarn = console.warn
  console.warn = () => {} // kegagalan kirim memang diharapkan di tes ini
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/devices/me")) return json({ role: "master" })
    throw new TypeError("fetch failed")
  }) as typeof fetch
  try {
    store.set("starter.bridge.base.product_categories", JSON.stringify({}))
    const rows = [{ id: "cat-m1", code: "m1", name: "M1", groupId: "grp-umum", active: true }]
    await bridge.syncCollectionSnapshot("product_categories", rows, { dirty: { upsertIds: ["cat-m1"] } })
    await bridge.syncCollectionSnapshot("product_categories", rows, { dirty: { upsertIds: ["cat-m1"] } })
    const entry = ledger.loadCollectionSyncLedger().product_categories
    assert.ok(entry, "master punya entri ledger")
    assert.deepEqual(entry!.upsertIds, ["cat-m1"], "id yang sama tidak ganda")
  } finally {
    console.warn = realWarn
    globalThis.fetch = realFetch
  }
})

function defaultReply(ops: Array<{ kind: string; id?: string; body?: Record<string, unknown> }>): Response {
  return json({ results: ops.map((op) => ({ ok: true, kind: op.kind, id: op.id ?? (op.body?.id as string) })) })
}

console.log(`category-master self-check: ${n} lulus`)
process.exit(0)
