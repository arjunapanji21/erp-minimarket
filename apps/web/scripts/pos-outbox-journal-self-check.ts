/**
 * Jurnal antrean kirim POS: satu entri per kunci, tulis-lalu-baca-ulang, dua tab tidak saling menimpa,
 * kuota penuh → ditolak (bukan hilang diam-diam), migrasi dari array lama aman diulang.
 * Jalankan: node scripts/pos-outbox-journal-self-check.ts
 */
import assert from "node:assert/strict"
import {
  OUTBOX_DEAD_PREFIX,
  OUTBOX_ITEM_PREFIX,
  OUTBOX_JOURNAL_PREFIXES,
  OUTBOX_SENT_PREFIX,
  OUTBOX_SENT_RETENTION_MS,
  OutboxJournal,
  OutboxWriteError,
  isOutboxJournalKey,
  migrateLegacyArrays,
  type KvStore,
} from "../src/lib/pos-outbox-store.ts"
import { POS_OUTBOX_JOURNAL_PREFIXES, isPosLedgerKey, ledgerShadowPlan } from "../src/lib/pos-ledger-audit.ts"
import { newClientId, newShiftId, newSaleId } from "../src/lib/client-id.ts"

type Item = { kind: "sale" | "shift-close"; id: string; enqueuedAt?: string; revivedAt?: string; big?: string }
const opIdOf = (i: Item) => (i.kind === "sale" ? `sale:${i.id}` : `close:${i.id}`)

function memStore(limit = Infinity, drop = false) {
  const m = new Map<string, string>()
  const store: KvStore = {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => {
      let used = 0
      for (const [key, value] of m) if (key !== k) used += key.length + value.length
      if (used + k.length + v.length > limit) throw new DOMException("quota", "QuotaExceededError")
      if (!drop) m.set(k, v)
    },
    removeItem: (k) => void m.delete(k),
    keys: (prefix) => [...m.keys()].filter((k) => k.startsWith(prefix)),
  }
  return { m, store }
}
const mk = (store: KvStore, now: () => number = Date.now) =>
  new OutboxJournal<Item>({ store, opIdOf, kindOf: (i) => i.kind, now })

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log(`  ok  ${name}`)
}

ok("kunci per item: awalan + 15 digit + acak; urutan = urutan masuk", () => {
  const { m, store } = memStore()
  let t = 1_000
  const j = mk(store, () => t++)
  j.append({ kind: "sale", id: "a" })
  j.append({ kind: "sale", id: "b" })
  j.append({ kind: "shift-close", id: "S1" })
  const keys = [...m.keys()]
  assert.equal(keys.length, 3)
  for (const k of keys) assert.match(k, /^starter\.pos\.outbox\.item\.\d{15}\.[a-z0-9]{6}$/)
  assert.deepEqual(j.listActive().map((r) => r.entry.payload.id), ["a", "b", "S1"])
  assert.equal(j.listActive()[0].entry.schema, 2)
  assert.equal(j.listActive()[0].entry.opId, "sale:a")
})

ok("append idempoten per opId (aktif atau sudah terkirim)", () => {
  const { store } = memStore()
  const j = mk(store)
  const first = j.append({ kind: "sale", id: "a" })
  const again = j.append({ kind: "sale", id: "a" })
  assert.equal(again.key, first.key)
  assert.equal(j.listActive().length, 1)
  j.markSent(first)
  const afterSent = j.append({ kind: "sale", id: "a" })
  assert.equal(afterSent.key.startsWith(OUTBOX_SENT_PREFIX), true, "sudah terkirim: tidak diantrekan lagi")
  assert.equal(j.listActive().length, 0)
})

ok("kuota penuh → OutboxWriteError dan tidak ada entri setengah jadi", () => {
  const { m, store } = memStore(300)
  const j = mk(store)
  j.append({ kind: "sale", id: "a" })
  assert.throws(() => j.append({ kind: "sale", id: "b", big: "x".repeat(2_000) }), (e: unknown) => e instanceof OutboxWriteError)
  assert.equal(j.listActive().length, 1)
  assert.ok([...m.keys()].every((k) => k.includes("item.")))
})

ok("penyimpanan yang menelan tulisan (baca ulang beda) → OutboxWriteError", () => {
  const { store } = memStore(Infinity, true)
  const j = mk(store)
  assert.throws(() => j.append({ kind: "sale", id: "a" }), (e: unknown) => e instanceof OutboxWriteError)
})

ok("kuota penuh: jurnal 'sent' tertua dibuang dulu agar transaksi baru tetap aman", () => {
  const { store } = memStore(2_900)
  let t = 1
  const j = mk(store, () => t++)
  for (let i = 0; i < 4; i++) j.markSent(j.append({ kind: "sale", id: `old${i}`, big: "y".repeat(300) }))
  assert.equal(j.listSent().length, 4)
  const rec = j.append({ kind: "sale", id: "baru", big: "z".repeat(600) })
  assert.ok(j.findActive("sale:baru"), rec.key)
  assert.ok(j.listSent().length < 4, "sent dipangkas")
})

ok("dua tab menulis bersamaan: kedua item ada, tidak saling menimpa", () => {
  const { store } = memStore()
  const tabA = mk(store, () => 5_000)
  const tabB = mk(store, () => 5_000)
  tabA.append({ kind: "sale", id: "dari-A" })
  tabB.append({ kind: "sale", id: "dari-B" })
  const ids = mk(store).listActive().map((r) => r.entry.payload.id).sort()
  assert.deepEqual(ids, ["dari-A", "dari-B"])
})

ok("markSent / markDead / revive memindahkan entri tanpa kehilangan isi", () => {
  const { m, store } = memStore()
  const j = mk(store)
  const a = j.append({ kind: "sale", id: "a" })
  const b = j.append({ kind: "sale", id: "b" })
  j.markSent(a)
  const dead = j.markDead(b, "HTTP 400 Penjualan tanpa baris item")
  assert.equal(j.listActive().length, 0)
  assert.equal(j.listSent()[0].entry.payload.id, "a")
  assert.ok(j.listSent()[0].entry.sentAt)
  assert.equal(j.listDead()[0].entry.error, "HTTP 400 Penjualan tanpa baris item")
  assert.ok(dead.key.startsWith(OUTBOX_DEAD_PREFIX))
  const revived = j.revive(j.listDead()[0], "2026-12-21T00:00:00.000Z")
  assert.ok(revived.key.startsWith(OUTBOX_ITEM_PREFIX))
  assert.equal(j.listDead().length, 0)
  assert.equal(j.listActive()[0].entry.revivedAt, "2026-12-21T00:00:00.000Z")
  assert.equal(j.listActive()[0].entry.error, undefined)
  assert.equal([...m.keys()].length, 2)
})

ok("jurnal sent dipangkas setelah 7 hari", () => {
  const { store } = memStore()
  const base = Date.parse("2026-12-01T00:00:00.000Z")
  let t = base
  const j = mk(store, () => t)
  j.markSent(j.append({ kind: "sale", id: "lama" }))
  t = base + OUTBOX_SENT_RETENTION_MS - 1_000
  j.markSent(j.append({ kind: "sale", id: "baru" }))
  t = base + OUTBOX_SENT_RETENTION_MS + 60_000
  assert.equal(j.pruneSent(t), 1)
  assert.deepEqual(j.listSent().map((r) => r.entry.payload.id), ["baru"])
})

ok("update memperbarui isi tanpa mengubah urutan (mis. id shift diganti)", () => {
  const { store } = memStore()
  const j = mk(store)
  j.append({ kind: "sale", id: "a" })
  const close = j.append({ kind: "shift-close", id: "LOCAL" })
  j.append({ kind: "sale", id: "c" })
  j.update(close, { kind: "shift-close", id: "MASTER" })
  assert.deepEqual(j.listActive().map((r) => r.entry.opId), ["sale:a", "close:MASTER", "sale:c"])
})

ok("migrasi array lama: disalin, opId deterministik, kunci lama dihapus, aman diulang", () => {
  const { m, store } = memStore()
  const j = mk(store)
  m.set("old.out", JSON.stringify([{ kind: "sale", id: "s1", enqueuedAt: "2026-12-20T01:00:00.000Z" }, { kind: "shift-close", id: "SH1" }]))
  m.set("old.dead", JSON.stringify([{ kind: "sale", id: "d1", failedAt: "2026-12-19T00:00:00.000Z", error: "HTTP 400 x", attempts: 2 }]))
  const first = migrateLegacyArrays(j, store, { outboxKey: "old.out", deadKey: "old.dead" })
  assert.deepEqual([first.migratedActive, first.migratedDead, first.removedLegacy], [2, 1, true])
  assert.equal(m.has("old.out") || m.has("old.dead"), false)
  assert.equal(j.listActive().length, 2)
  assert.equal(j.listActive()[0].entry.enqueuedAt, "2026-12-20T01:00:00.000Z")
  assert.equal(j.listDead()[0].entry.error, "HTTP 400 x")
  assert.equal(j.listDead()[0].entry.failedAt, "2026-12-19T00:00:00.000Z")
  // Diulang (mis. proses mati sebelum kunci lama terhapus): tidak menggandakan.
  m.set("old.out", JSON.stringify([{ kind: "sale", id: "s1" }]))
  const second = migrateLegacyArrays(j, store, { outboxKey: "old.out", deadKey: "old.dead" })
  assert.deepEqual([second.migratedActive, second.skipped], [0, 1])
  assert.equal(j.listActive().length, 2)
  assert.equal(m.has("old.out"), false)
})

ok("migrasi: format lama rusak tidak dihapus; tulis gagal → kunci lama tetap", () => {
  const { m, store } = memStore()
  const j = mk(store)
  m.set("old.out", "{bukan json")
  const bad = migrateLegacyArrays(j, store, { outboxKey: "old.out", deadKey: "old.dead" })
  assert.equal(bad.removedLegacy, false)
  assert.equal(m.get("old.out"), "{bukan json")
  const tiny = memStore(120)
  tiny.m.set("old.out", JSON.stringify([{ kind: "sale", id: "s1", big: "x".repeat(500) }]))
  assert.throws(() => migrateLegacyArrays(mk(tiny.store), tiny.store, { outboxKey: "old.out", deadKey: "old.dead" }))
  assert.ok(tiny.m.has("old.out"), "antrean lama utuh bila jurnal tidak bisa menulis")
})

ok("awalan jurnal konsisten dengan ledger SQLite (shadow + fsync) dan kunci dikenali", () => {
  assert.deepEqual([...OUTBOX_JOURNAL_PREFIXES], [...POS_OUTBOX_JOURNAL_PREFIXES])
  for (const prefix of OUTBOX_JOURNAL_PREFIXES) {
    assert.equal(isOutboxJournalKey(`${prefix}000000000000001.abc123`), true)
    assert.equal(isPosLedgerKey(`${prefix}000000000000001.abc123`), true)
  }
  assert.equal(isPosLedgerKey("starter.pos.outbox-failure-log"), false)
  const key = `${OUTBOX_ITEM_PREFIX}000000000000001.abc123`
  const plan = ledgerShadowPlan(new Map(), new Map([[key, "{}"], ["starter.pos.sales", "[]"]]))
  assert.deepEqual(plan.write.map(([k]) => k), ["starter.pos.sales", key])
})

ok("id klien: UUID unik tanpa randomUUID (http non-secure); id shift memuat register", () => {
  const original = (globalThis as { crypto?: Crypto }).crypto
  Object.defineProperty(globalThis, "crypto", { value: { getRandomValues: (a: Uint8Array) => (a.forEach((_, i) => (a[i] = Math.floor(Math.random() * 256))), a) }, configurable: true })
  try {
    const ids = new Set(Array.from({ length: 500 }, () => newClientId()))
    assert.equal(ids.size, 500)
    assert.match(newClientId(), /^[0-9a-f-]{36}$/)
    assert.match(newSaleId(), /^sale-[0-9a-f-]{36}$/)
    assert.match(newShiftId("r-1", new Date(2026, 11, 21)), /^SHF-20261221-R1-[0-9a-f]{8}$/)
  } finally {
    Object.defineProperty(globalThis, "crypto", { value: original, configurable: true })
  }
})

console.log(`pos-outbox-journal self-check: ${n} lulus`)
process.exit(0)
