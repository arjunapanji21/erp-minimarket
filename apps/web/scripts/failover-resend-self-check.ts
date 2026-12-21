/**
 * Kirim ulang transaksi dari jurnal "sent" setelah failover: pemilihan item (murni) + pengembalian ke antrean.
 * Jalankan: node --import ./scripts/register-alias.mjs scripts/failover-resend-self-check.ts
 */
import assert from "node:assert/strict"
import {
  buildMissingQuery,
  chunkMissingQuery,
  describeResendCount,
  eligibleSentRecords,
  mergeMissingResults,
  planFailoverResend,
  selectMissingRecords,
  type ResendPayload,
  type SentRecordLike,
} from "../src/lib/failover-resend.ts"
import {
  OUTBOX_ITEM_PREFIX,
  OUTBOX_SENT_PREFIX,
  OUTBOX_SENT_RETENTION_MS,
  OutboxJournal,
  type KvStore,
} from "../src/lib/pos-outbox-store.ts"

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse("2026-12-21T12:00:00Z")
const ago = (ms: number) => new Date(NOW - ms).toISOString()

let seqCounter = 0
const rec = (payload: ResendPayload, sentAgoMs: number | null, seq = ++seqCounter): SentRecordLike => ({
  key: `${OUTBOX_SENT_PREFIX}${String(seq).padStart(15, "0")}.x`,
  entry: { opId: `${payload.kind}:${seq}`, seq, kind: payload.kind, payload, ...(sentAgoMs === null ? {} : { sentAt: ago(sentAgoMs) }) },
})

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log(`  ok  ${name}`)
}

const sale = (id: string, ageMs = DAY) => rec({ kind: "sale", sale: { id } }, ageMs)

ok("hanya item dalam retensi 7 hari yang diperiksa; lebih tua/tanpa sentAt dilewati", () => {
  const records = [sale("s-new", 1000), sale("s-edge", OUTBOX_SENT_RETENTION_MS), sale("s-old", OUTBOX_SENT_RETENTION_MS + 1), rec({ kind: "sale", sale: { id: "s-nodate" } }, null)]
  const ids = eligibleSentRecords(records, NOW).map((r) => (r.entry.payload as { sale: { id: string } }).sale.id)
  assert.deepEqual(ids.sort(), ["s-edge", "s-new"])
})

ok("sentAt tidak valid dianggap tidak bisa diperiksa", () => {
  const bad = rec({ kind: "sale", sale: { id: "s-bad" } }, 0)
  bad.entry.sentAt = "bukan-tanggal"
  assert.equal(eligibleSentRecords([bad], NOW).length, 0)
})

ok("query dikelompokkan per jenis dan tanpa duplikat", () => {
  const q = buildMissingQuery([
    sale("s1"), sale("s1"), sale("s2"),
    rec({ kind: "sale-status", saleId: "s1", status: "voided" }, DAY),
    rec({ kind: "sale-return", saleId: "s2", payload: { id: "r1" } }, DAY),
    rec({ kind: "cash-movement", movement: { id: "c1" } }, DAY),
    rec({ kind: "shift-open", shift: { id: "sh1" } }, DAY),
    rec({ kind: "shift-close", shiftId: "sh1" }, DAY),
  ])
  assert.deepEqual(q, { sales: ["s1", "s2"], returns: ["r1"], cashMovements: ["c1"], shifts: ["sh1"], saleStatuses: ["s1"], closedShifts: ["sh1"] })
})

ok("permintaan besar dipecah ≤ batas dan tidak ada id yang hilang", () => {
  const q = buildMissingQuery(Array.from({ length: 1203 }, (_, i) => sale(`s${i}`)))
  const chunks = chunkMissingQuery(q, 500)
  assert.deepEqual(chunks.map((c) => c.sales.length), [500, 500, 203])
  assert.equal(chunks.flatMap((c) => c.sales).length, 1203)
  assert.deepEqual(chunkMissingQuery(buildMissingQuery([])), [])
})

ok("balasan master digabung; balasan rusak diabaikan", () => {
  const merged = mergeMissingResults([{ sales: ["a", "b"], returns: ["r"] }, { sales: ["b", "c"] }, null, { sales: "bukan-daftar", shifts: [1, "sh"] }])
  assert.deepEqual(merged.sales, ["a", "b", "c"])
  assert.deepEqual(merged.returns, ["r"])
  assert.deepEqual(merged.shifts, ["sh"])
})

ok("hanya item yang dilaporkan hilang dipilih, berurutan sesuai antrean asal", () => {
  const records = [
    rec({ kind: "shift-open", shift: { id: "sh1" } }, DAY, 10),
    rec({ kind: "sale", sale: { id: "s-hilang" } }, DAY, 30),
    rec({ kind: "sale", sale: { id: "s-ada" } }, DAY, 20),
    rec({ kind: "sale-status", saleId: "s-hilang", status: "refunded" }, DAY, 40),
  ]
  const picked = selectMissingRecords(records, { sales: ["s-hilang"], returns: [], cashMovements: [], shifts: ["sh1"], saleStatuses: ["s-hilang"], closedShifts: [] })
  assert.deepEqual(picked.map((r) => r.entry.seq), [10, 30, 40])
})

ok("rencana: item lama tidak diperiksa dan tidak pernah ikut dikirim ulang", () => {
  const old = sale("s-old", 8 * DAY)
  const fresh = sale("s-fresh", DAY)
  const plan = planFailoverResend([old, fresh], { sales: ["s-old", "s-fresh"], returns: [], cashMovements: [], shifts: [], saleStatuses: [], closedShifts: [] }, NOW)
  assert.equal(plan.checked, 1)
  assert.equal(plan.skippedOld, 1)
  assert.deepEqual(plan.toResend.map((r) => r.entry.opId), [fresh.entry.opId])
})

ok("tidak ada yang hilang → tidak ada yang dikirim; fungsi tidak mengubah masukan", () => {
  const input = [sale("s1"), sale("s2")]
  const snapshot = JSON.stringify(input)
  const plan = planFailoverResend(input, { sales: [], returns: [], cashMovements: [], shifts: [], saleStatuses: [], closedShifts: [] }, NOW)
  assert.equal(plan.toResend.length, 0)
  assert.equal(JSON.stringify(input), snapshot)
})

ok("ringkasan Bahasa Indonesia", () => {
  assert.equal(describeResendCount([]), "tidak ada")
  assert.equal(describeResendCount([sale("a"), sale("b"), rec({ kind: "sale-return", saleId: "a", payload: { id: "r" } }, DAY)]), "2 nota, 1 retur")
})

/* requeueSent: dasar pengiriman ulang lewat antrean biasa */
type Item = { kind: "sale"; id: string }
function memStore(failAfterWrites = Infinity) {
  const m = new Map<string, string>()
  let writes = 0
  const store: KvStore = {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => {
      if (writes++ >= failAfterWrites) throw new DOMException("quota", "QuotaExceededError")
      m.set(k, v)
    },
    removeItem: (k) => void m.delete(k),
    keys: (prefix) => [...m.keys()].filter((k) => k.startsWith(prefix)),
  }
  return { m, store }
}
const mkJournal = (store: KvStore) => new OutboxJournal<Item>({ store, opIdOf: (i) => `sale:${i.id}`, kindOf: (i) => i.kind, now: () => NOW })

ok("requeueSent: pindah dari sent ke antrean aktif dengan seq asal, tanpa sentAt", () => {
  const { m, store } = memStore()
  const j = mkJournal(store)
  const sent = j.markSent(j.append({ kind: "sale", id: "s1" }))
  assert.equal(j.listSent().length, 1)
  const back = j.requeueSent(sent)
  assert.ok(back.key.startsWith(OUTBOX_ITEM_PREFIX))
  assert.equal(j.listSent().length, 0)
  assert.equal(j.listActive().length, 1)
  assert.equal(j.listActive()[0].entry.seq, sent.entry.seq)
  assert.equal(j.listActive()[0].entry.sentAt, undefined)
  assert.equal([...m.keys()].length, 1)
})

ok("requeueSent: bila penulisan gagal, entri sent tetap utuh (tidak hilang)", () => {
  const { m, store } = memStore()
  const j = mkJournal(store)
  const sent = j.markSent(j.append({ kind: "sale", id: "s1" }))
  const failing = memStore(0)
  failing.m.set(sent.key, m.get(sent.key) as string)
  const j2 = mkJournal(failing.store)
  assert.throws(() => j2.requeueSent(sent))
  assert.equal(j2.listSent().length, 1)
  assert.equal(j2.listActive().length, 0)
})

ok("requeueSent: setelah kirim ulang berhasil, item kembali ke sent (markSent) dan tidak digandakan", () => {
  const { store } = memStore()
  const j = mkJournal(store)
  const back = j.requeueSent(j.markSent(j.append({ kind: "sale", id: "s1" })))
  j.markSent(back)
  assert.equal(j.listSent().length, 1)
  assert.equal(j.listActive().length, 0)
  assert.equal(j.append({ kind: "sale", id: "s1" }).key.startsWith(OUTBOX_SENT_PREFIX), true)
})

console.log(`failover-resend self-check: ${n} lulus`)
process.exit(0)
