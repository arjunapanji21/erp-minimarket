// #227: promo quota usage from the master raises the local per-device counter (never lowers it).
// Jalankan: node --import ./scripts/register-alias.mjs scripts/promo-usage-self-check.ts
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

const sync = await import("../src/lib/promo-usage-sync.ts")
const promo = await import("../src/lib/promo-store.ts")

const p = (id: string, usedCount: number, usageLimit = 5): any => ({ id, name: id, usedCount, usageLimit, active: true })
const merged = sync.mergePromoUsage([p("a", 1), p("b", 4), p("c", 0)], { a: 3, b: 2 })
ok(merged.changed === 1, "only the promo behind the master changes")
ok(merged.promos[0].usedCount === 3, "local 1 → master 3")
ok(merged.promos[1].usedCount === 4, "never lowered (local 4 > master 2)")
ok(merged.promos[2].usedCount === 0, "promo without master usage untouched")
const same = [p("a", 3)]
ok(sync.mergePromoUsage(same, { a: 3 }).promos === same, "no change keeps the same array")
const exhausted = sync.mergePromoUsage([p("q", 1, 2)], { q: 2 }).promos[0]
ok(promo.promoStatus({ ...exhausted, startsAt: "", endsAt: "" }) === "exhausted", "merged count makes the promo exhausted on this device")
ok(await sync.refreshPromoUsageFromMaster() === 0, "offline / no master → 0, nothing written")
console.log(`promo-usage self-check: ${n} checks passed`)
