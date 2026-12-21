/**
 * PC master menulis transaksi POS langsung ke API lokal (tanpa antrean); gagal = tidak ada yang tersimpan.
 * Klien jarak jauh (slave EXE & browser) menulis dulu ke jurnal antrean (write-ahead), mengirim segera,
 * menunggu OK sebentar, lalu antre bila master tidak menjawab (tidak ada transaksi yang hilang).
 * Jalankan: node --import ./scripts/register-alias.mjs scripts/pos-direct-write-self-check.ts
 */
import assert from "node:assert/strict"

const mem = new Map<string, string>()
class StorageShim {
  getItem(k: string) { return mem.get(k) ?? null }
  setItem(k: string, v: string) { mem.set(k, String(v)) }
  removeItem(k: string) { mem.delete(k) }
  clear() { mem.clear() }
  key(i: number) { return [...mem.keys()][i] ?? null }
  get length() { return mem.size }
}
const smem = new Map<string, string>()
class SessionShim extends StorageShim {
  getItem(k: string) { return smem.get(k) ?? null }
  setItem(k: string, v: string) { smem.set(k, String(v)) }
  removeItem(k: string) { smem.delete(k) }
}
const g = globalThis as Record<string, unknown>
g.Storage = StorageShim
g.localStorage = new StorageShim()
g.sessionStorage = new SessionShim()
const win = {
  setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
  clearTimeout: (id: unknown) => clearTimeout(id as never),
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {},
  localStorage: g.localStorage,
  location: { hostname: "localhost", origin: "http://localhost:5173", protocol: "http:", search: "" },
}
g.window = win
g.Event = class {}
g.CustomEvent = class {}

type Call = { method: string; path: string; body: unknown }
let calls: Call[] = []
type Mode = "ok" | "down" | "reject" | "shift-exists" | "shift-conflict" | "hang" | "login"
let mode: Mode = "ok"
let healthOk = true

g.fetch = async (input: unknown, init?: { method?: string; body?: string; signal?: AbortSignal }) => {
  const url = new URL(String(input))
  const path = url.pathname + url.search
  const method = init?.method ?? "GET"
  if (path.startsWith("/devices/me")) return json(200, { role: "master" })
  if (path.startsWith("/health")) {
    if (!healthOk) throw new TypeError("fetch failed")
    return json(200, { ok: true })
  }
  if (path.startsWith("/pos/sales?")) {
    return json(200, hydrateRows, { "x-total-count": String(hydrateRows.length) })
  }
  if (method === "GET") return json(200, [])
  calls.push({ method, path, body: init?.body ? JSON.parse(init.body) : null })
  if (mode === "down") throw new TypeError("fetch failed")
  if (mode === "hang") {
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
    })
  }
  if (mode === "login") return json(401, { statusCode: 401, code: "LOGIN_REQUIRED", message: "Silakan login terlebih dahulu" })
  if (mode === "reject") return json(400, { statusCode: 400, message: "Penjualan tanpa baris item" })
  if (mode === "shift-exists" && path === "/pos/shifts/open") return json(409, { statusCode: 409, message: "Shift SHF-1 sudah ada di master" })
  if (mode === "shift-conflict" && path === "/pos/shifts/open") {
    return json(409, {
      statusCode: 409,
      code: "REGISTER_SHIFT_OPEN",
      message: "Register R1 masih mempunyai shift terbuka (SHF-OLD)",
      activeShift: { id: "SHF-OLD", registerCode: "R1", cashierUsername: "budi", cashierName: "Budi", openingCash: 0, openedAt: "2026-12-01T00:00:00.000Z" },
    })
  }
  return json(200, { ok: true })
}
function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })
}

let n = 0
const ok = async (name: string, fn: () => void | Promise<void>) => {
  await fn()
  n += 1
  console.log("  ✓", name)
}

const OUTBOX_KEY = "starter.pos.master-outbox"
const journalKeys = (prefix: string) => [...mem.keys()].filter((k) => k.startsWith(prefix))
const outboxLen = () => journalKeys("starter.pos.outbox.item.").length
const deadLen = () => journalKeys("starter.pos.outbox.dead.").length
const sentLen = () => journalKeys("starter.pos.outbox.sent.").length
const queuedIds = () =>
  journalKeys("starter.pos.outbox.item.").sort().map((k) => (JSON.parse(mem.get(k) as string) as { opId: string }).opId)
const acks = () => JSON.parse(localStorage.getItem("starter.pos.master-sale-acks") ?? "[]") as string[]
const salePosts = () => calls.filter((c) => c.method === "POST" && c.path === "/pos/sales")

const sync = await import("../src/lib/pos-master-sync.ts")
const lan = await import("../src/lib/lan-status.ts")

const sale = (id: string) =>
  ({
    id, saleNo: `TRX-R1-20261219-${id}`, registerCode: "R1", shiftId: "SHF-1", cashierUsername: "budi", cashierName: "Budi",
    completedAt: new Date().toISOString(), itemCount: 1, subtotal: 10, discount: 0, tax: 0, total: 10,
    paymentMethod: "cash", tendered: 10, change: 0, paymentReference: null, status: "completed",
    lines: [{ productId: "p", name: "P", sku: "P", quantity: 1, unitPrice: 10, lineTotal: 10 }],
  }) as never
let hydrateRows: unknown[] = []

function asMaster() {
  localStorage.removeItem("starter.lan.master-host")
  sessionStorage.removeItem("starter.runtime.force-browser-server-only")
  localStorage.setItem("starter.lan.device-token", "tok-master")
}
function asSlave() {
  sessionStorage.removeItem("starter.runtime.force-browser-server-only")
  localStorage.setItem("starter.lan.master-host", "192.168.1.5")
  localStorage.setItem("starter.lan.device-token", "tok-slave")
}
function asBrowser() {
  localStorage.removeItem("starter.lan.master-host")
  sessionStorage.setItem("starter.runtime.force-browser-server-only", "1")
}
const reset = () => {
  calls = []
  mode = "ok"
  healthOk = true
  localStorage.removeItem(OUTBOX_KEY)
  for (const key of [...mem.keys()]) if (key.startsWith("starter.pos.outbox.")) mem.delete(key)
  localStorage.removeItem("starter.pos.master-sale-acks")
  localStorage.removeItem("starter.pos.shift-open-acks")
  lan.resetLanStatusForTests()
}

await ok("posWritesDirect: semua klien menyimpan lewat commitPosAction (master langsung, klien jarak jauh write-ahead)", () => {
  asMaster()
  assert.equal(sync.posWritesDirect(), true)
  asBrowser()
  assert.equal(sync.posWritesDirect(), true)
  asSlave()
  assert.equal(sync.posWritesDirect(), true)
})

await ok("master: nota ditulis langsung, tidak masuk outbox, di-ack", async () => {
  asMaster()
  reset()
  const outcome = await sync.commitPosAction({ kind: "sale", sale: sale("s1") })
  assert.equal(outcome, "sent")
  assert.equal(salePosts().length, 1)
  assert.equal(outboxLen(), 0)
  assert.ok(acks().includes("s1"))
})

await ok("browser: nota ditulis dulu ke jurnal, terkirim segera (OK) lalu pindah ke 'sent'", async () => {
  asBrowser()
  reset()
  assert.equal(await sync.commitPosAction({ kind: "sale", sale: sale("b1") }), "sent")
  assert.equal(salePosts().length, 1)
  assert.equal(outboxLen(), 0)
  assert.equal(sentLen(), 1, "jurnal sent menyimpan nota yang sudah diterima master")
  assert.ok(acks().includes("b1"))
})

await ok("server mati: PosWriteError 'tidak terjangkau', tanpa outbox & tanpa ack", async () => {
  asMaster()
  reset()
  mode = "down"
  await assert.rejects(
    () => sync.commitPosAction({ kind: "sale", sale: sale("s2") }),
    (e: unknown) => {
      assert.ok(e instanceof sync.PosWriteError)
      assert.equal(e.kind, "unreachable")
      assert.match(e.message, /BELUM tersimpan/)
      return true
    },
  )
  assert.equal(outboxLen(), 0)
  assert.ok(!acks().includes("s2"))
})

await ok("server menolak: PosWriteError 'rejected' membawa pesan server", async () => {
  asMaster()
  reset()
  mode = "reject"
  await assert.rejects(
    () => sync.commitPosAction({ kind: "sale", sale: sale("s3") }),
    (e: unknown) => {
      assert.ok(e instanceof sync.PosWriteError)
      assert.equal(e.kind, "rejected")
      assert.equal(e.status, 400)
      assert.match(e.message, /Penjualan tanpa baris item/)
      return true
    },
  )
  assert.equal(outboxLen(), 0)
  assert.ok(!acks().includes("s3"))
})

await ok("timeout: sendPosItem menjatuhkan permintaan yang menggantung", async () => {
  asMaster()
  reset()
  mode = "hang"
  await assert.rejects(() => sync.sendPosItem({ kind: "sale", sale: sale("s4") }, { timeoutMs: 30 }), /timeout/i)
  assert.ok(!acks().includes("s4"))
})

await ok("coba lagi dengan id yang sama setelah gagal tidak menggandakan (satu id, server idempoten)", async () => {
  asMaster()
  reset()
  mode = "down"
  await assert.rejects(() => sync.commitPosAction({ kind: "sale", sale: sale("s5") }))
  mode = "ok"
  await sync.commitPosAction({ kind: "sale", sale: sale("s5") })
  assert.deepEqual(salePosts().map((c) => (c.body as { id: string }).id), ["s5", "s5"])
  assert.ok(acks().includes("s5"))
})

await ok("409 shift sudah ada di master = sukses (already-open) dan di-ack", async () => {
  asMaster()
  reset()
  mode = "shift-exists"
  const shift = { id: "SHF-1", registerCode: "R1", cashierUsername: "budi", cashierName: "Budi", openingCash: 0 }
  assert.equal(await sync.commitPosAction({ kind: "shift-open", shift }), "already-open")
  assert.equal(sync.isShiftOpenAcked("SHF-1"), true)
  assert.equal(outboxLen(), 0)
})

await ok("konflik shift register: tidak diantre, error membawa shift aktif master", async () => {
  asMaster()
  reset()
  mode = "shift-conflict"
  const shift = { id: "SHF-2", registerCode: "R1", cashierUsername: "ani", cashierName: "Ani", openingCash: 0 }
  await assert.rejects(
    () => sync.commitPosAction({ kind: "shift-open", shift }),
    (e: unknown) => {
      assert.ok(e instanceof sync.PosWriteError)
      assert.equal(sync.registerShiftConflict(e.original)?.id, "SHF-OLD")
      return true
    },
  )
  assert.equal(outboxLen(), 0)
  assert.equal(sync.isShiftOpenAcked("SHF-2"), false)
})

await ok("ensureShiftOpenOnMaster: kirim sekali, lalu dilewati bila sudah di-ack", async () => {
  asMaster()
  reset()
  const shift = { id: "SHF-3", registerCode: "R1", cashierUsername: "budi", cashierName: "Budi", openingCash: 0 }
  await Promise.all([sync.ensureShiftOpenOnMaster(shift), sync.ensureShiftOpenOnMaster(shift)])
  await sync.ensureShiftOpenOnMaster(shift)
  assert.equal(calls.filter((c) => c.path === "/pos/shifts/open").length, 1)
})

await ok("jenis lain (status, retur, kas, tutup shift) juga langsung", async () => {
  asMaster()
  reset()
  await sync.commitPosAction({ kind: "sale-status", saleId: "s1", status: "voided" })
  await sync.commitPosAction({ kind: "sale-return", saleId: "s1", payload: { id: "RET-1", lines: [{ lineIndex: 0, quantity: 1 }], reason: "x" } })
  await sync.commitPosAction({ kind: "cash-movement", movement: { id: "C1", shiftId: "SHF-1", kind: "cash-out", amount: 5, reason: "x", actorUsername: "budi", at: "2026-12-19T00:00:00.000Z" } })
  await sync.commitShiftClose({ shiftId: "SHF-1", countedCash: 10, expectedCash: 10, variance: 0, closedByUsername: "budi" })
  assert.deepEqual(
    calls.map((c) => c.path),
    ["/pos/sales/s1/status", "/pos/sales/s1/returns", "/pos/shifts/SHF-1/cash-movements", "/pos/shifts/SHF-1/close"],
  )
  assert.equal(outboxLen(), 0)
})

await ok("tutup shift: shift sudah hilang/tertutup di master dikenali (tidak menahan penutupan lokal)", async () => {
  const mk = (status: number, message: string) =>
    new sync.PosWriteError("rejected", message, "shift-close", status, null)
  assert.equal(sync.isShiftGoneOnMaster(mk(404, "Shift tidak ditemukan")), true)
  assert.equal(sync.isShiftGoneOnMaster(mk(409, "Shift sudah tertutup")), true)
  assert.equal(sync.isShiftGoneOnMaster(mk(403, "PIN force-close tidak valid")), false)
  assert.equal(sync.isShiftGoneOnMaster(new Error("x")), false)
})

await ok("slave EXE: master mati → 'queued', nota aman di jurnal, tidak ada ack", async () => {
  asSlave()
  reset()
  mode = "down"
  assert.equal(await sync.commitPosAction({ kind: "sale", sale: sale("sl1") }), "queued")
  assert.deepEqual(queuedIds(), ["sale:sl1"])
  assert.ok(!acks().includes("sl1"))
})

await ok("browser: putus saat kirim lalu 'refresh' (modul dimuat ulang) → tetap antre dan terkirim SEKALI", async () => {
  asBrowser()
  reset()
  mode = "down"
  assert.equal(await sync.commitPosAction({ kind: "sale", sale: sale("rf1") }), "queued")
  assert.deepEqual(queuedIds(), ["sale:rf1"])
  // Refresh = memori hilang, hanya localStorage yang tersisa: antrean dibaca ulang dari jurnal.
  mode = "ok"
  calls = []
  const left = await sync.flushPosOutbox({ deferPostSync: true, force: true })
  assert.equal(left, 0)
  assert.equal(outboxLen(), 0)
  assert.equal(sentLen(), 1)
  assert.deepEqual(salePosts().map((c) => (c.body as { id: string }).id), ["rf1"])
  await sync.flushPosOutbox({ deferPostSync: true, force: true })
  assert.equal(salePosts().length, 1, "tidak terkirim dua kali")
})

await ok("urutan terjaga: buka shift → nota → tutup shift dikirim berurutan setelah master kembali", async () => {
  asBrowser()
  reset()
  mode = "down"
  const shift = { id: "SHF-ORD", registerCode: "B1", cashierUsername: "budi", cashierName: "Budi", openingCash: 0 }
  assert.equal(await sync.commitPosAction({ kind: "shift-open", shift }), "queued")
  assert.equal(await sync.commitPosAction({ kind: "sale", sale: { ...(sale("ord1") as object), shiftId: "SHF-ORD" } as never }), "queued")
  assert.equal(await sync.commitShiftClose({ shiftId: "SHF-ORD", countedCash: 10, expectedCash: 10, variance: 0 }), "queued")
  mode = "ok"
  calls = []
  await sync.flushPosOutbox({ deferPostSync: true, force: true })
  assert.deepEqual(
    calls.map((c) => c.path),
    ["/pos/shifts/open", "/pos/sales", "/pos/shifts/SHF-ORD/close"],
  )
  assert.equal(outboxLen(), 0)
})

await ok("transaksi baru tidak mendahului antrean yang masih tertahan", async () => {
  asBrowser()
  reset()
  mode = "down"
  await sync.commitPosAction({ kind: "sale", sale: sale("q1") })
  await sync.commitPosAction({ kind: "sale", sale: sale("q2") })
  assert.deepEqual(queuedIds(), ["sale:q1", "sale:q2"])
  assert.equal(lan.getLanStatus(), "offline", "dua kegagalan berturut-turut = offline: transaksi langsung antre tanpa menunggu")
  assert.equal(await sync.commitPosAction({ kind: "sale", sale: sale("q2b") }), "queued")
  mode = "ok"
  calls = []
  lan.setLanStatus("online") // master terdeteksi kembali
  assert.equal(await sync.commitPosAction({ kind: "sale", sale: sale("q3") }), "sent")
  assert.deepEqual(salePosts().map((c) => (c.body as { id: string }).id), ["q1", "q2", "q2b", "q3"])
})

await ok("browser: server menolak permanen (400) → PosWriteError, nota tidak tertinggal di antrean/dead letter", async () => {
  asBrowser()
  reset()
  mode = "reject"
  await assert.rejects(
    () => sync.commitPosAction({ kind: "sale", sale: sale("rj1") }),
    (e: unknown) => {
      assert.ok(e instanceof sync.PosWriteError)
      assert.equal(e.kind, "rejected")
      assert.equal(e.status, 400)
      assert.match(e.message, /BELUM tersimpan.*Penjualan tanpa baris item/)
      return true
    },
  )
  assert.equal(outboxLen(), 0)
  assert.equal(deadLen(), 0)
})

await ok("penyimpanan penuh: PosWriteError 'storage' — penjualan TIDAK dianggap selesai", async () => {
  asBrowser()
  reset()
  const realSet = StorageShim.prototype.setItem
  const original = (localStorage as unknown as { setItem: (k: string, v: string) => void }).setItem.bind(localStorage)
  ;(localStorage as unknown as { setItem: (k: string, v: string) => void }).setItem = (k: string, v: string) => {
    if (k.startsWith("starter.pos.outbox.")) throw new DOMException("quota", "QuotaExceededError")
    original(k, v)
  }
  try {
    await assert.rejects(
      () => sync.commitPosAction({ kind: "sale", sale: sale("full1") }),
      (e: unknown) => {
        assert.ok(e instanceof sync.PosWriteError)
        assert.equal(e.kind, "storage")
        assert.match(e.message, /BELUM tersimpan.*penyimpanan perangkat penuh/)
        return true
      },
    )
  } finally {
    ;(localStorage as unknown as { setItem: unknown }).setItem = realSet
  }
  assert.equal(outboxLen(), 0)
  assert.equal(salePosts().length, 0, "tidak dikirim bila belum aman tersimpan")
})

await ok("sesi login habis (401 LOGIN_REQUIRED): antrean ditahan, perangkat TIDAK dicabut", async () => {
  asBrowser()
  reset()
  mode = "login"
  localStorage.setItem("starter.lan.device-token", "tok-keep")
  assert.equal(await sync.commitPosAction({ kind: "sale", sale: sale("lg1") }), "queued")
  assert.deepEqual(queuedIds(), ["sale:lg1"])
  assert.equal(deadLen(), 0)
  assert.equal(localStorage.getItem("starter.lan.device-token"), "tok-keep", "kredensial perangkat tidak dihapus")
  mode = "ok"
  calls = []
  await sync.flushPosOutbox({ deferPostSync: true, force: true })
  assert.equal(outboxLen(), 0)
  assert.equal(salePosts().length, 1)
})

await ok("migrasi antrean lama (array + dead letter) ke jurnal, aman diulang, lalu terkirim", async () => {
  asSlave()
  reset()
  localStorage.setItem(OUTBOX_KEY, JSON.stringify([{ kind: "sale", sale: sale("mg1") }, { kind: "sale", sale: sale("mg2") }]))
  localStorage.setItem("starter.pos.master-outbox-dead", JSON.stringify([{ kind: "sale", sale: sale("mgd"), failedAt: "2026-12-01T00:00:00.000Z", error: "HTTP 400 x", attempts: 1 }]))
  sync.migrateLegacyOutbox()
  assert.deepEqual(queuedIds(), ["sale:mg1", "sale:mg2"])
  assert.equal(deadLen(), 1)
  assert.equal(localStorage.getItem(OUTBOX_KEY), null)
  assert.equal(localStorage.getItem("starter.pos.master-outbox-dead"), null)
  sync.migrateLegacyOutbox()
  assert.equal(outboxLen(), 2, "migrasi kedua tidak menggandakan")
  await sync.flushPosOutbox({ deferPostSync: true, force: true })
  assert.deepEqual(salePosts().map((c) => (c.body as { id: string }).id).sort(), ["mg1", "mg2"])
})

await ok("preflight: master offline → false; online → true; slave tidak diperiksa", async () => {
  asMaster()
  reset()
  healthOk = false
  assert.equal(await sync.preflightDirectWrite(), false)
  healthOk = true
  assert.equal(await sync.preflightDirectWrite(), true)
  asSlave()
  healthOk = false
  assert.equal(await sync.preflightDirectWrite(), true)
  asBrowser()
  assert.equal(await sync.preflightDirectWrite(), true, "browser boleh menjual walau master putus (antre)")
})

await ok("outbox lama di master tetap terkuras (titik rollback)", async () => {
  asMaster()
  reset()
  localStorage.setItem(OUTBOX_KEY, JSON.stringify([{ kind: "sale", sale: sale("old1") }, { kind: "sale", sale: sale("old2") }]))
  sync.migrateLegacyOutbox()
  const left = await sync.flushPosOutbox({ deferPostSync: true })
  assert.equal(left, 0)
  assert.equal(outboxLen(), 0)
  assert.ok(acks().includes("old1") && acks().includes("old2"))
})

await ok("S5: nota kasir lain hasil hidrasi tidak dikirim ulang oleh master", async () => {
  asMaster()
  reset()
  localStorage.setItem("starter.pos.ack-repair-v2", "1")
  hydrateRows = ["h1", "h2", "h3"].map((id) => sale(id))
  const pulled = await sync.hydratePosSalesFromMaster({ limit: 50 })
  assert.equal(pulled, 3)
  assert.ok(["h1", "h2", "h3"].every((id) => acks().includes(id)))
  assert.equal(sync.reconcileLocalSalesToOutbox(), 0)
  assert.equal(outboxLen(), 0)
})

console.log(`pos-direct-write self-check: ${n} lulus`)
process.exit(0)
