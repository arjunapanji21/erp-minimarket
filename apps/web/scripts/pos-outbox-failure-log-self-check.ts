/**
 * POS outbox failure log + replay rules (stuck queue visibility, one bad item must not hold the rest).
 * Jalankan: node --import ./scripts/register-alias.mjs scripts/pos-outbox-failure-log-self-check.ts
 */
import assert from "node:assert/strict"
import {
  clearOutboxWaits,
  coerceOutboxFailureLog,
  describeOutboxBlocker,
  describeOutboxFailure,
  emptyOutboxFailureLog,
  OUTBOX_FAILURE_ENTRIES_MAX,
  outboxFailureReportText,
  outboxFailureSupportView,
  outboxItemWaiting,
  outboxRejectionBannerText,
  outboxRetryDelayMs,
  pruneOutboxFailureLog,
  recordOutboxFailure,
  recordOutboxSuccess,
  sanitizeFailureMessage,
  summarizeOutboxFailures,
  type OutboxFailureLog,
} from "../src/lib/pos-outbox-failure-log.ts"
import {
  OutboxHoldTracker,
  orderOutboxForReplay,
  outboxFailureScope,
  outboxItemLabelId,
  type OutboxItemRef,
} from "../src/lib/pos-outbox-replay.ts"

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log("  ✓", name)
}

class HttpErr extends Error {
  readonly status: number
  readonly body: unknown
  constructor(status: number, message: string, body: unknown = null) {
    super(`HTTP ${status} ${message}`)
    this.status = status
    this.body = body
  }
}

const sale = (id: string, shiftId = "S1"): OutboxItemRef => ({ kind: "sale", sale: { id, saleNo: `TRX-${id}`, shiftId } })
const cash = (id: string, shiftId = "S1"): OutboxItemRef => ({ kind: "cash-movement", movement: { id, shiftId } })
const open = (id: string): OutboxItemRef => ({ kind: "shift-open", shift: { id } })
const close = (shiftId: string): OutboxItemRef => ({ kind: "shift-close", shiftId })
const voidOf = (saleId: string, refundShiftId?: string): OutboxItemRef => ({ kind: "sale-status", saleId, refundShiftId })
const label = (items: OutboxItemRef[]) =>
  items.map((i) => `${i.kind === "sale" ? "sale" : i.kind}:${outboxItemLabelId(i)}`)

ok("klasifikasi alasan: jaringan, timeout, 409, shift tertutup, 5xx, konflik shift, 4xx", () => {
  assert.equal(describeOutboxFailure(new TypeError("Failed to fetch")).reason, "network")
  const t = new Error("Master tidak menjawab /pos/sales dalam 45 detik (timeout)")
  t.name = "TimeoutError"
  assert.equal(describeOutboxFailure(t).reason, "timeout")
  assert.equal(describeOutboxFailure(new HttpErr(409, "Id pergerakan kas K1 sudah dipakai")).reason, "conflict")
  const closed = describeOutboxFailure(new HttpErr(409, "Shift sudah tertutup"))
  assert.equal(closed.reason, "shift-closed")
  assert.equal(closed.status, 409)
  assert.equal(describeOutboxFailure(new HttpErr(500, "Internal server error")).reason, "server-error")
  assert.equal(describeOutboxFailure(new HttpErr(503, "")).reason, "gateway")
  assert.equal(
    describeOutboxFailure(new HttpErr(409, "Register K1 masih mempunyai shift terbuka", { code: "REGISTER_SHIFT_OPEN" })).reason,
    "shift-conflict",
  )
  assert.equal(describeOutboxFailure(new HttpErr(422, "Uang diterima kurang dari total")).reason, "rejected")
  assert.equal(describeOutboxFailure(new Error("HTTP 409 bentrok")).status, 409, "status dari teks pesan")
})

ok("pesan disaring: PIN/token/kode, email, telepon, string acak panjang, dipotong", () => {
  const raw =
    'PIN force-close: 123456 token=abcDEF "code":"778899" kirim ke a.b@toko.id / 081234567890 ' +
    "x".repeat(10) + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v2"
  const safe = sanitizeFailureMessage(raw)
  assert.ok(!safe.includes("123456"), safe)
  assert.ok(!safe.includes("abcDEF"), safe)
  assert.ok(!safe.includes("778899"), safe)
  assert.ok(!safe.includes("a.b@toko.id"), safe)
  assert.ok(!safe.includes("081234567890"), safe)
  assert.ok(!/[A-Za-z0-9]{40,}/.test(safe), safe)
  assert.ok(sanitizeFailureMessage("y ".repeat(200)).length <= 160)
})

ok("cakupan: jaringan menghentikan flush, 409/5xx menahan item saja, buka/tutup shift menahan antrean", () => {
  assert.equal(outboxFailureScope("sale", "network"), "network")
  assert.equal(outboxFailureScope("sale", "timeout"), "network")
  assert.equal(outboxFailureScope("sale", "conflict"), "held")
  assert.equal(outboxFailureScope("sale", "server-error"), "held")
  assert.equal(outboxFailureScope("cash-movement", "shift-closed"), "held")
  assert.equal(outboxFailureScope("sale", "gateway"), "blocked")
  assert.equal(outboxFailureScope("shift-open", "conflict"), "blocked")
  assert.equal(outboxFailureScope("shift-close", "conflict"), "blocked")
  assert.equal(outboxFailureScope("shift-close", "shift-closed"), "held", "master sudah menutup shift itu")
  assert.equal(outboxFailureScope("sale", "shift-conflict"), "blocked")
})

ok("urutan replay: tutup shift tidak pindah ke belakang shift berikutnya (dulu: ke akhir antrean)", () => {
  // Nota S1 sudah terkirim semua; tutup S1 masih di antrean lalu shift S2 dibuka.
  const ordered = orderOutboxForReplay([close("S1"), open("S2"), sale("a", "S2"), sale("b", "S2")])
  assert.deepEqual(label(ordered), ["shift-close:S1", "shift-open:S2", "sale:TRX-a", "sale:TRX-b"])
})

ok("urutan replay: nota S1 yang masuk antrean belakangan dipindah ke sebelum tutup S1", () => {
  const ordered = orderOutboxForReplay([
    sale("a", "S1"),
    close("S1"),
    open("S2"),
    sale("b", "S2"),
    sale("late", "S1"),
    cash("k", "S1"),
  ])
  assert.deepEqual(label(ordered), [
    "sale:TRX-a",
    "sale:TRX-late",
    "cash-movement:k",
    "shift-close:S1",
    "shift-open:S2",
    "sale:TRX-b",
  ])
})

ok("urutan replay: tanpa tutup shift urutan tetap; tutup ganda disimpan yang terakhir; tidak ada item hilang", () => {
  const plain = [sale("a"), voidOf("a"), cash("k")]
  assert.deepEqual(orderOutboxForReplay(plain), plain)
  const dup = orderOutboxForReplay([close("S1"), sale("a", "S2"), close("S1")])
  assert.deepEqual(label(dup), ["sale:TRX-a", "shift-close:S1"])
  const many = [open("S1"), ...Array.from({ length: 50 }, (_, i) => sale(`n${i}`, "S1")), close("S1"), open("S2"), sale("z", "S2")]
  const out = orderOutboxForReplay(many)
  assert.equal(out.length, many.length)
  assert.deepEqual(new Set(out), new Set(many))
})

/** Mirrors the decision part of flushPosOutbox: which items are sent now. */
function simulate(queue: OutboxItemRef[], fail: (item: OutboxItemRef) => Error | null) {
  const holds = new OutboxHoldTracker()
  const sent: string[] = []
  const kept: string[] = []
  let blocked = false
  for (const item of orderOutboxForReplay(queue)) {
    const id = label([item])[0]
    if (blocked) {
      kept.push(id)
      continue
    }
    if (holds.mustWait(item)) {
      kept.push(id)
      holds.hold(item)
      if (item.kind === "shift-close") blocked = true
      continue
    }
    const error = fail(item)
    if (!error) {
      sent.push(id)
      continue
    }
    kept.push(id)
    const scope = outboxFailureScope(item.kind, describeOutboxFailure(error).reason)
    if (scope === "held") holds.hold(item)
    else blocked = true
  }
  return { sent, kept }
}

ok("satu kas keluar 409 di depan tidak lagi menahan 722 nota lain", () => {
  const queue = [cash("k1"), ...Array.from({ length: 722 }, (_, i) => sale(`s${i}`))]
  const { sent, kept } = simulate(queue, (item) => (item.kind === "cash-movement" ? new HttpErr(409, "Shift sudah tertutup") : null))
  assert.equal(sent.length, 722)
  assert.deepEqual(kept, ["cash-movement:k1"])
})

ok("nota tertahan: void nota itu dan tutup shift-nya ikut menunggu; nota lain jalan", () => {
  const queue = [sale("bad"), sale("ok1"), voidOf("bad", "S1"), sale("ok2"), close("S1"), open("S2"), sale("x", "S2")]
  const { sent, kept } = simulate(queue, (item) => (item.kind === "sale" && item.sale.id === "bad" ? new HttpErr(500, "boom") : null))
  assert.deepEqual(sent, ["sale:TRX-ok1", "sale:TRX-ok2"])
  assert.deepEqual(kept, ["sale:TRX-bad", "sale-status:bad", "shift-close:S1", "shift-open:S2", "sale:TRX-x"])
})

ok("jaringan putus: berhenti di item pertama (tidak ada yang dianggap ditolak)", () => {
  const queue = [sale("a"), sale("b"), sale("c")]
  const { sent, kept } = simulate(queue, () => new TypeError("Failed to fetch"))
  assert.deepEqual(sent, [])
  assert.equal(kept.length, 3)
})

ok("tutup shift 'sudah tertutup' di master tidak menahan shift berikutnya", () => {
  const queue = [close("S1"), open("S2"), sale("a", "S2")]
  const { sent, kept } = simulate(queue, (item) => (item.kind === "shift-close" ? new HttpErr(409, "Shift sudah tertutup") : null))
  assert.deepEqual(kept, ["shift-close:S1"])
  assert.deepEqual(sent, ["shift-open:S2", "sale:TRX-a"])
})

ok("tutup shift gagal karena hal lain tetap menahan antrean (hindari shift baru digabung ke shift lama)", () => {
  const queue = [close("S1"), open("S2"), sale("a", "S2")]
  const { sent } = simulate(queue, (item) => (item.kind === "shift-close" ? new HttpErr(500, "db locked") : null))
  assert.deepEqual(sent, [])
})

const t0 = Date.parse("2026-11-30T03:00:00.000Z")

ok("log: percobaan bertambah, jeda per item hanya untuk item tertahan, sukses menghapus status", () => {
  let log: OutboxFailureLog = emptyOutboxFailureLog()
  const failure = describeOutboxFailure(new HttpErr(409, "Shift sudah tertutup"))
  log = recordOutboxFailure(log, { key: "cash:k1", kind: "cash-movement", itemId: "k1", failure, handling: "held", now: t0 }).log
  const second = recordOutboxFailure(log, { key: "cash:k1", kind: "cash-movement", itemId: "k1", failure, handling: "held", now: t0 + 1000 })
  log = second.log
  assert.equal(second.attempts, 2)
  assert.equal(log.items["cash:k1"].firstAt, new Date(t0).toISOString())
  assert.ok(outboxItemWaiting(log, "cash:k1", t0 + 2000))
  assert.ok(!outboxItemWaiting(log, "cash:k1", t0 + 1000 + outboxRetryDelayMs(2) + 1))
  assert.ok(!outboxItemWaiting(clearOutboxWaits(log), "cash:k1", t0 + 2000), "Sync manual mengabaikan jeda")
  log = recordOutboxFailure(log, {
    key: "sale:a",
    kind: "sale",
    itemId: "TRX-a",
    failure: describeOutboxFailure(new TypeError("Failed to fetch")),
    handling: "network",
    now: t0,
  }).log
  assert.equal(log.items["sale:a"].nextAttemptAt, undefined, "jaringan: jeda global, bukan per item")
  assert.equal(log.byReason["shift-closed"]?.count, 2)
  assert.equal(log.byReason["shift-closed"]?.kinds["cash-movement"], 2)
  log = recordOutboxSuccess(log, "cash:k1", t0 + 5000)
  assert.equal(log.items["cash:k1"], undefined)
  assert.equal(log.lastSuccessAt, new Date(t0 + 5000).toISOString())
  log = recordOutboxFailure(log, { key: "sale:d", kind: "sale", itemId: "d", failure, handling: "dead", now: t0 }).log
  assert.equal(log.items["sale:d"], undefined, "dead letter dilacak di antrean gagal, bukan di status item")
})

ok("log dibatasi: 50 entri terbaru, status item dipangkas ke isi antrean", () => {
  let log = emptyOutboxFailureLog()
  const failure = describeOutboxFailure(new HttpErr(500, "x"))
  for (let i = 0; i < 120; i += 1) {
    log = recordOutboxFailure(log, { key: `sale:${i}`, kind: "sale", itemId: String(i), failure, handling: "held", now: t0 + i }).log
  }
  assert.equal(log.entries.length, OUTBOX_FAILURE_ENTRIES_MAX)
  assert.equal(log.entries[0].itemId, "119")
  assert.equal(log.byReason["server-error"]?.count, 120)
  const pruned = pruneOutboxFailureLog(log, new Set(["sale:1", "sale:2"]))
  assert.deepEqual(Object.keys(pruned.items).sort(), ["sale:1", "sale:2"])
  assert.deepEqual(coerceOutboxFailureLog("rusak"), emptyOutboxFailureLog())
})

ok("teks: banner bilang 'Master menolak', bukan 'tidak terjangkau', saat master menjawab", () => {
  let log = emptyOutboxFailureLog()
  const res = recordOutboxFailure(log, {
    key: "cash:k1",
    kind: "cash-movement",
    itemId: "k1",
    failure: describeOutboxFailure(new HttpErr(409, "Shift sudah tertutup")),
    handling: "held",
    now: t0,
  })
  log = { ...res.log, lastFlush: { at: "", sent: 722, held: 1, pending: 1, blocker: { ...res.log.entries[0], key: "cash:k1" } } }
  const summary = summarizeOutboxFailures(log)
  const banner = outboxRejectionBannerText(summary) ?? ""
  assert.match(banner, /^Master menolak kas masuk\/keluar: Shift sudah ditutup di master \(HTTP 409\)/)
  assert.doesNotMatch(banner, /tidak terjangkau/)
  assert.match(describeOutboxBlocker(summary.blocker!), /kas masuk\/keluar k1 .*dicoba 1×/)
  assert.match(outboxFailureReportText(summary) ?? "", /Penyebab terakhir: .*Item tertahan per alasan: Shift sudah ditutup di master \(HTTP 409\) ×1/)
  const net = recordOutboxFailure(emptyOutboxFailureLog(), {
    key: "sale:a",
    kind: "sale",
    itemId: "a",
    failure: describeOutboxFailure(new TypeError("Failed to fetch")),
    handling: "network",
    now: t0,
  }).log
  const netSummary = summarizeOutboxFailures({ ...net, lastFlush: { at: "", sent: 0, held: 0, pending: 1, blocker: { ...net.entries[0], key: "sale:a" } } })
  assert.equal(outboxRejectionBannerText(netSummary), null, "jaringan: banner offline yang lama tetap dipakai")
  assert.equal(outboxFailureReportText(summarizeOutboxFailures(emptyOutboxFailureLog())), null)
})

ok("paket support: ringkasan tanpa payload nota/rahasia", () => {
  const log = recordOutboxFailure(emptyOutboxFailureLog(), {
    key: "close:S1",
    kind: "shift-close",
    itemId: "S1",
    failure: describeOutboxFailure(new HttpErr(403, "PIN force-close tidak valid pin=4321")),
    handling: "blocked",
    now: t0,
  }).log
  const view = JSON.stringify(outboxFailureSupportView(log))
  assert.ok(!view.includes("4321"), view)
  assert.ok(view.includes("close:S1"))
  assert.ok(!/forceClosePin|countedCash|lines/.test(view))
})

ok("402 licence read-only blocks the queue instead of failing items one by one", () => {
  const d = describeOutboxFailure(new Error("HTTP 402 Masa uji habis — aktifkan lisensi di Pengaturan untuk menulis data lagi"))
  assert.equal(d.reason, "license-readonly")
  assert.equal(d.status, 402)
  assert.equal(outboxFailureScope("sale", d.reason), "blocked")
  assert.equal(outboxFailureScope("cash-movement", d.reason), "blocked")
})

console.log(`pos-outbox-failure-log self-check: ${n} lulus`)
