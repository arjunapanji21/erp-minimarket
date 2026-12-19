// Stok opname: hitungan = event idempoten lewat antrean tahan-restart, overlay tidak hilang saat hidrasi,
// backoff, penolakan/404/409, posting diblokir saat antrean tidak kosong, pengaman sinkron `lines`.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/stock-count-queue-self-check.ts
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
const dispatched: Array<{ type: string; detail?: unknown }> = []
const g = globalThis as Record<string, unknown>
g.Storage = StorageShim
g.localStorage = new StorageShim()
g.sessionStorage = new StorageShim()
g.Event = class { type: string; constructor(type: string) { this.type = type } }
g.CustomEvent = class { type: string; detail: unknown; constructor(type: string, init?: { detail?: unknown }) { this.type = type; this.detail = init?.detail } }
g.window = {
  dispatchEvent: (e: { type: string; detail?: unknown }) => { dispatched.push(e); return true },
  addEventListener: () => {}, removeEventListener: () => {},
  localStorage: g.localStorage, location: { hostname: "localhost", search: "" },
}

let n = 0
const ok = (cond: boolean, label: string) => { assert.equal(cond, true, label); n += 1 }

const q = await import("../src/lib/stock-count-queue.ts")
const st = await import("../src/lib/stock-taking-store.ts")
const guard = await import("../src/lib/stock-taking-sync-guard.ts")

const item = (n: number, quantity = 10) => ({
  id: `itm_${n}`, sku: `SKU-${n}`, name: `Barang ${n}`, unit: "pcs", quantity, conversions: [],
  sellPrice: 1000, category: "Umum", status: "active", updatedAt: "2026-12-01",
}) as any
const actor = { name: "Budi", deviceId: "dev-1" }

function seedSession(lines: any[] = [], status = "counting") {
  const now = new Date().toISOString()
  const session = {
    id: "st_1", number: "ST-1001", date: "2026-12-01", locationId: "loc", status, countedBy: "Budi",
    lines, createdAt: now, updatedAt: now,
  }
  localStorage.setItem(st.STOCK_TAKING_STORAGE_KEY, JSON.stringify({ sessions: [session] }))
  return session
}
const view = () => st.loadStockTakingStore().sessions.find((s) => s.id === "st_1")!
const settle = () => new Promise((r) => setTimeout(r, 15))

type Call = { sessionId: string; ids: string[] }
const calls: Call[] = []
let mode: "ok" | "offline" | "409" | "404-endpoint" | "404-session" | "401" | "replay" = "ok"
const serverLines = new Map<string, any>()
q.setStockCountSender(async (sessionId: string, events: any[]) => {
  calls.push({ sessionId, ids: events.map((e) => e.id) })
  if (mode === "offline") throw new q.StockCountSendError("Failed to fetch", 0)
  if (mode === "409") throw new q.StockCountSendError("Sesi sudah selesai — hitungan tidak bisa ditambah", 409)
  if (mode === "404-endpoint") throw new q.StockCountSendError("Cannot POST /stock-taking/st_1/counts", 404)
  if (mode === "404-session") throw new q.StockCountSendError("Sesi stok opname tidak ditemukan", 404)
  if (mode === "401") throw new q.StockCountSendError("Login diperlukan", 403)
  // pura-pura master: terapkan ke baris server memakai logika yang sama
  let lines = [...serverLines.values()]
  const touched: any[] = []
  for (const e of events) {
    lines = q.applyCountEventToLines(lines, e)
    touched.push({ itemId: e.itemId, line: lines.find((l: any) => l.itemId === e.itemId) ?? null })
  }
  serverLines.clear()
  for (const l of lines) serverLines.set(l.itemId, l)
  return {
    applied: mode === "replay" ? 0 : events.length, duplicates: mode === "replay" ? events.length : 0,
    rejected: [], version: 2, updatedAt: new Date().toISOString(), status: "counting", touched,
  }
})

// ── backoff 3 → 30 dtk
ok(q.countBackoffMs(0) === 3_000 && q.countBackoffMs(1) === 6_000 && q.countBackoffMs(2) === 12_000, "backoff doubles from 3s")
ok(q.countBackoffMs(3) === 24_000 && q.countBackoffMs(4) === 30_000 && q.countBackoffMs(50) === 30_000, "backoff caps at 30s")

// ── id sekali pakai
const ids = new Set(Array.from({ length: 500 }, () => q.newCountEventId()))
ok(ids.size === 500, "event ids are unique")
ok([...ids].every((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)), "event ids are UUID v4")
const savedCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto")
Object.defineProperty(globalThis, "crypto", { value: { getRandomValues: (a: Uint8Array) => a.map(() => Math.floor(Math.random() * 256)) }, configurable: true })
ok(/^[0-9a-f-]{36}$/.test(q.newCountEventId()), "id works without randomUUID (HTTP LAN browser)")
if (savedCrypto) Object.defineProperty(globalThis, "crypto", savedCrypto)

// ── 1) offline: hitungan tersimpan, tampil, tidak hilang saat hidrasi
mode = "offline"
seedSession()
let r = q.recordStockCount(view(), actor, { item: item(1), countedQty: 5 })
assert.ok(r.ok, JSON.stringify(r))
await settle()
ok(q.pendingCountTotal("st_1") === 1, "offline count stays in the queue")
ok(JSON.parse(localStorage.getItem(q.STOCK_COUNT_QUEUE_KEY)!).length === 1, "queue is persisted in storage (survives reload)")
ok(st.loadStockTakingStore().sessions[0]!.lines.length === 0, "cache lines untouched (no whole-session write)")
let shown = q.withPendingCounts(view())
ok(shown.lines.length === 1 && shown.lines[0]!.countedQty === 5 && shown.lines[0]!.sku === "SKU-1", "overlay shows the unsent count")
ok(q.getCountQueueState().blocked === "offline", "state says offline")
const firstId = q.loadCountQueue()[0]!.id

// hidrasi dari server menimpa cache dengan sesi tanpa hitungan itu → overlay tetap
seedSession([])
shown = q.withPendingCounts(view())
ok(shown.lines[0]?.countedQty === 5, "hydration does not erase unsent counts")
// dua hitungan lagi saat offline: add + hapus
q.recordStockCount(shown, actor, { item: item(1), countedQty: 2, accumulate: true })
shown = q.withPendingCounts(view())
ok(shown.lines[0]!.countedQty === 7, "add accumulates on top of unsent set")
const lineId = shown.lines[0]!.id
q.recordLineCount(shown, actor, lineId, 9)
q.recordStockCount(shown, actor, { item: item(2), countedQty: 4 })
q.recordLineRemoval(q.withPendingCounts(view()), actor, q.withPendingCounts(view()).lines.find((l) => l.itemId === "itm_2")!.id)
shown = q.withPendingCounts(view())
ok(shown.lines.length === 1 && shown.lines[0]!.itemId === "itm_1" && shown.lines[0]!.countedQty === 9, "set/remove overlay in order")
await settle()
ok(q.pendingCountTotal("st_1") === 5, "five events waiting")

// ── 2) posting diblokir saat antrean tidak kosong
ok(q.postingBlockedReason("st_1") !== null && /5 hitungan belum terkirim/.test(q.postingBlockedReason("st_1")!), "posting blocked while unsent")
ok(q.postingBlockedReason("other-session") === null, "other session not blocked")

// ── 3) tersambung lagi: kirim dengan id yang SAMA, urut, antrean kosong, cache selaras
calls.length = 0
const idsBefore = q.loadCountQueue().map((e) => e.id)
ok(idsBefore[0] === firstId, "ids unchanged while waiting")
mode = "ok"
const out = await q.retryCountQueueNow()
ok(out.remaining === 0 && q.pendingCountTotal() === 0, "queue drained after reconnect")
ok(JSON.stringify(calls[0]!.ids) === JSON.stringify(idsBefore), "retry re-sends the same event ids in order")
ok(q.postingBlockedReason("st_1") === null, "posting allowed once the queue is empty")
const cached = view()
ok(cached.lines.length === 1 && cached.lines[0]!.itemId === "itm_1" && cached.lines[0]!.countedQty === 9, "cache reconciled from the master's lines")
ok(q.withPendingCounts(cached).lines[0]!.countedQty === 9, "overlay does not double count after drain")
ok(q.getCountQueueState().blocked === null, "state cleared")
ok(dispatched.some((e) => e.type === q.STOCK_TAKING_UPDATED_EVENT), "page is told the cache changed")

// ── 4) kirim ulang batch yang sama = duplicate, tidak mengubah apa pun
mode = "replay"
seedSession([])
q.enqueueCountEvent({ id: "fixed-1", sessionId: "st_1", itemId: "itm_1", mode: "set", qty: 3, item: { sku: "SKU-1", name: "Barang 1", unit: "pcs", quantity: 1 }, countedAt: "x", countedBy: "Budi" })
q.enqueueCountEvent({ id: "fixed-1", sessionId: "st_1", itemId: "itm_1", mode: "set", qty: 3, countedAt: "x", countedBy: "Budi" })
ok(q.pendingCountTotal() === 1, "enqueue is idempotent per id")
await q.retryCountQueueNow()
ok(q.pendingCountTotal() === 0, "duplicate response also clears the queue")
mode = "ok"

// ── 5) batch maksimal 200, urutan terjaga
seedSession([])
serverLines.clear()
calls.length = 0
mode = "offline"
for (let i = 0; i < 450; i++) q.enqueueCountEvent({ id: `b${String(i).padStart(3, "0")}`, sessionId: "st_1", itemId: "itm_1", mode: "add", qty: 1, item: { sku: "SKU-1", name: "Barang 1", unit: "pcs", quantity: 1 }, countedAt: "x", countedBy: "Budi" })
mode = "ok"
await q.retryCountQueueNow()
const flat = calls.filter((c) => c.ids[0]!.startsWith("b")).map((c) => c.ids.length)
ok(JSON.stringify(flat.slice(-3)) === JSON.stringify([200, 200, 50]), `batches of 200/200/50 (got ${flat})`)
ok(view().lines[0]!.countedQty === 450, "450 adds applied once each")

// ── 6) 409 / validasi: keluar dari antrean + pemberitahuan
seedSession([])
dispatched.length = 0
mode = "409"
r = q.recordStockCount(view(), actor, { item: item(3), countedQty: 1 })
await settle()
ok(q.pendingCountTotal() === 0, "409 drops the events (not held forever)")
const notice = dispatched.find((e) => e.type === q.STOCK_COUNT_NOTICE_EVENT)?.detail as any
ok(Boolean(notice) && notice.kind === "rejected" && /ditolak master/.test(notice.message), "user is told the counts were refused")

// ── 7) 404 endpoint tidak ada (master lama): tetap di antrean + pesan perbarui
dispatched.length = 0
mode = "404-endpoint"
q.recordStockCount(view(), actor, { item: item(4), countedQty: 2 })
await settle()
ok(q.pendingCountTotal() === 1, "old master (404 endpoint) keeps the count queued")
ok(q.getCountQueueState().blocked === "outdated-master", "state says outdated master")
const oldNotice = dispatched.find((e) => e.type === q.STOCK_COUNT_NOTICE_EVENT)?.detail as any
ok(oldNotice?.kind === "outdated-master" && /Perbarui aplikasi PC master/.test(oldNotice.message), "message asks to update the master app")
ok(q.getCountQueueState().nextRetryMs === 30_000, "outdated master retries at the slow interval")

// ── 8) 404 sesi hilang: dibuang dengan pesan; 403 perlu login: tetap
mode = "404-session"
dispatched.length = 0
await q.retryCountQueueNow()
ok(q.pendingCountTotal() === 0, "missing session drops the events")
ok((dispatched.find((e) => e.type === q.STOCK_COUNT_NOTICE_EVENT)?.detail as any)?.kind === "session-missing", "missing session is reported")
mode = "401"
q.recordStockCount(view(), actor, { item: item(5), countedQty: 1 })
await settle()
ok(q.pendingCountTotal() === 1 && q.getCountQueueState().blocked === "needs-login", "403 keeps counts and asks to sign in")
mode = "ok"
await q.retryCountQueueNow()
ok(q.pendingCountTotal() === 0, "sent after signing in")

// ── 9) penjagaan tulis
seedSession([], "completed")
ok(!q.recordStockCount(view(), actor, { item: item(1), countedQty: 1 }).ok, "completed session cannot be counted")
seedSession([])
const claimed = { ...view(), claimedBy: "Siti", claimedByDeviceId: "dev-2", claimedAt: new Date().toISOString() }
ok(!q.recordStockCount(claimed, actor, { item: item(1), countedQty: 1 }).ok, "claim held by another device still blocks")
const full = { ...view(), lines: Array.from({ length: st.STOCK_TAKING_MAX_LINES }, (_, i) => ({ id: `l${i}`, itemId: `x${i}`, sku: "S", name: "N", unit: "pcs", imageUrl: "", systemQty: 0, countedQty: 1, unitCost: 0 })) }
const capped = q.recordStockCount(full, actor, { item: item(99), countedQty: 1 })
ok(!capped.ok && /Maksimal 2\.000/.test((capped as any).error), "2000-line cap enforced before queueing")
ok(q.recordStockCount(full, actor, { item: { ...item(1), id: "x5" }, countedQty: 4 }).ok, "existing line at the cap can still be counted")
await q.retryCountQueueNow()

// ── 10) paritas dengan server (bila API sudah di-build)
try {
  const server = await import("../../../backends/api/dist/inventory/stock-count.js")
  const evs: any[] = [
    { id: "p1", sessionId: "s", itemId: "a", mode: "set", qty: 5, item: { sku: "A", name: "A", unit: "pcs", quantity: 3 } },
    { id: "p2", sessionId: "s", itemId: "b", mode: "add", qty: 2, item: { sku: "B", name: "B", unit: "kg", quantity: 1 } },
    { id: "p3", sessionId: "s", itemId: "a", mode: "add", qty: -9 },
    { id: "p4", sessionId: "s", itemId: "b", mode: "set", qty: 8, unitCost: 700, item: { sku: "B", name: "B", unit: "kg", quantity: 4 } },
    { id: "p5", sessionId: "s", itemId: "a", mode: "remove" },
  ]
  let clientLines: any[] = []
  const serverLinesArr: any[] = []
  for (const e of evs) {
    clientLines = q.applyCountEventToLines(clientLines, e)
    assert.equal(server.applyCountEvent(serverLinesArr, e), null)
  }
  ok(JSON.stringify(clientLines) === JSON.stringify(serverLinesArr), "client overlay and master apply events identically")
  ok(server.lineIdForEvent("abc-123") === q.lineIdForEvent("abc-123"), "line ids derived identically")
} catch (error) {
  if ((error as { code?: string }).code !== "ERR_MODULE_NOT_FOUND") throw error
  console.log("  (paritas server dilewati: backends/api belum di-build)")
}

// ── 11) pengaman sinkron koleksi
const rows = new Map<string, any>([
  ["c1", { id: "c1", status: "counting" }], ["d1", { id: "d1", status: "draft" }], ["x1", { id: "x1", status: "completed" }],
])
const lines = [{ id: "l" }]
let ops = guard.guardStockTakingOps("stock_taking", [
  { kind: "update", id: "c1", patch: { lines, claimedBy: "Budi" } },
  { kind: "update", id: "c1", patch: { lines } },
  { kind: "update", id: "d1", patch: { lines } },
  { kind: "update", id: "x1", patch: { lines, status: "completed" } },
  { kind: "create", row: { id: "n1", status: "counting", lines: [] } },
  { kind: "create", row: { id: "n2", status: "counting", lines } },
  { kind: "remove", id: "c1" },
] as any, rows)
ok(ops.length === 6, `empty patch dropped (got ${ops.length})`)
ok(!("lines" in (ops[0] as any).patch) && (ops[0] as any).patch.claimedBy === "Budi", "counting: lines stripped, other fields kept")
ok("lines" in (ops[1] as any).patch && (ops[1] as any).id === "d1", "draft may still send lines")
ok(!("lines" in (ops[2] as any).patch) && (ops[2] as any).patch.status === "completed", "completed: lines stripped, status kept")
ok(!("lines" in (ops[3] as any).row), "create with empty lines drops the empty array (replay cannot wipe counts)")
ok((ops[4] as any).row.lines.length === 1, "create with lines is sent as is")
const other = [{ kind: "update", id: "c1", patch: { lines } }] as any
ok(guard.guardStockTakingOps("inventory", other, rows) === other, "other collections untouched")

console.log(`stock-count-queue self-check: ${n} checks passed`)
process.exit(0)
