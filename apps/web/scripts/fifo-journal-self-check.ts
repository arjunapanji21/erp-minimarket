// Owner policy (#253): stock count / adjustment journals are booked at the FIFO value the master
// returns for each movement (shortage = oldest layers, surplus = latest purchase cost).
// Jalankan: node --import ./scripts/register-alias.mjs scripts/fifo-journal-self-check.ts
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
const g = globalThis as Record<string, unknown>
g.Storage = StorageShim
g.localStorage = new StorageShim()
g.sessionStorage = new StorageShim()
g.window = { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {}, localStorage: g.localStorage, location: { hostname: "localhost", search: "" } }
g.Event = class {}
g.CustomEvent = class {}

let n = 0
const ok = (cond: boolean, label: string) => {
  assert.equal(cond, true, label)
  n += 1
}

const fifo = await import("../src/lib/fifo-cost-client.ts")
const gl = await import("../src/lib/gl-store.ts")
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0

// Master FIFO values: shortage of 3 draws 2 @ 9 + 1 @ 10 = −28; surplus of 2 at latest cost 12 = +24.
const values: Record<string, number | null> = { "mv-short": -28, "mv-surplus": 24, "mv-late": null }
fifo.setFifoApplier(async (movements) => movements.map((m) => ({ id: m.id, status: "applied", value: values[m.id] ?? null })))

const mv = (id: string, quantity: number) => ({ id, type: "adjustment", quantity, itemId: "a", sku: "A", name: "A", unit: "pcs", date: "2026-11-05", fromLocationId: "warehouse", toLocationId: "warehouse", locationId: "warehouse", refNumber: "ST-1", transferId: "st-1" }) as any

ok(fifo.fifoEntryValue({ kind: "stock-adj", id: "x", ref: "x", memo: "x", date: "2026-11-05", movements: [mv("mv-short", -3), mv("mv-surplus", 2)] }, [
  { id: "mv-short", status: "applied", value: -28 },
  { id: "mv-surplus", status: "applied", value: 24 },
]) === -4, "net count value = FIFO shortage + surplus at latest cost")
ok(fifo.fifoEntryValue({ kind: "stock-adj", id: "x", ref: "x", memo: "x", date: "2026-11-05", movements: [mv("mv-late", 1)] }, [{ id: "mv-late", status: "pending", value: null }]) === null, "unknown value → wait, never estimate")

fifo.queueFifoJournal({ kind: "stock-adj", id: "st-1", ref: "ST st-1", memo: "Stok opname ST-1", date: "2026-11-05", movements: [mv("mv-short", -3), mv("mv-surplus", 2)] })
const r = await fifo.flushFifoJournals()
ok(r.posted === 1 && r.pending === 0, "count journal posted")
ok(bal("gla_sys_inventory") === -4 && bal("gla_sys_inventory_variance") === 4, `Persediaan −4 / Selisih +4 (got ${bal("gla_sys_inventory")})`)
const journal = gl.loadGlStore().journals.find((j) => (j.memo ?? "").includes("[STOCK-ADJ ST st-1]"))
ok(journal?.date === "2026-11-05", "journal dated the count day")

fifo.queueFifoJournal({ kind: "stock-adj", id: "late", ref: "ADJ late", memo: "x", date: "2026-11-05", movements: [mv("mv-late", 1)] })
await fifo.flushFifoJournals()
ok(fifo.pendingFifoJournalCount() === 1, "movement without a FIFO value stays queued")
values["mv-late"] = 12
await fifo.flushFifoJournals()
ok(fifo.pendingFifoJournalCount() === 0 && bal("gla_sys_inventory") === 8, "posted once the master value arrives")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced")

// B4: a GR that fills negative stock → NEW correction journal for actual − booked HPP.
const cogs = () => bal("gla_sys_cogs")
const corrections: Record<string, number> = { "mv-gr-a": 6, "mv-gr-b": -2, "mv-gr-c": 0 }
fifo.setFifoApplier(async (movements) => movements.map((m) => ({ id: m.id, status: "applied", value: 48, deficitCorrection: corrections[m.id] ?? 0 })))
const grMv = (id: string) => ({ ...mv(id, 4), type: "purchase_in" }) as any
const inv0 = bal("gla_sys_inventory")
const cogs0 = cogs()
fifo.queueFifoJournal({ kind: "deficit-correction", id: "gr-a", ref: "GR-A", date: "2026-11-06", movements: [grMv("mv-gr-a")] })
await fifo.flushFifoJournals()
ok(cogs() - cogs0 === 6 && inv0 - bal("gla_sys_inventory") === 6, `costlier GR: Dr HPP 6 / Cr Persediaan 6 (got ${cogs() - cogs0})`)
const corr = gl.loadGlStore().journals.find((j) => (j.memo ?? "").includes("[FIFO-MINUS GR-A mv-gr-a]"))
ok(corr?.date === "2026-11-06", "correction is a new journal dated the receipt day")
fifo.queueFifoJournal({ kind: "deficit-correction", id: "gr-a", ref: "GR-A", date: "2026-11-06", movements: [grMv("mv-gr-a")] })
await fifo.flushFifoJournals()
ok(cogs() - cogs0 === 6, "replayed correction is not posted twice")
fifo.queueFifoJournal({ kind: "deficit-correction", id: "gr-b", ref: "GR-B", date: "2026-11-07", movements: [grMv("mv-gr-b")] })
await fifo.flushFifoJournals()
ok(cogs() - cogs0 === 4, "cheaper GR: Dr Persediaan 2 / Cr HPP 2")
const before = gl.loadGlStore().journals.length
fifo.queueFifoJournal({ kind: "deficit-correction", id: "gr-c", ref: "GR-C", date: "2026-11-07", movements: [grMv("mv-gr-c")] })
await fifo.flushFifoJournals()
ok(gl.loadGlStore().journals.length === before && fifo.pendingFifoJournalCount() === 0, "no negative stock → no journal, entry cleared")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced after corrections")

console.log(`fifo-journal self-check: ${n} checks passed`)
