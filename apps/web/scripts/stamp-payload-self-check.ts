// #196: signed GAS payloads carry ts + nonce. Jalankan: node --import ./scripts/register-alias.mjs scripts/stamp-payload-self-check.ts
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
g.window = { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {}, localStorage: g.localStorage }
g.Event = class {}

let n = 0
const ok = (cond: boolean, label: string) => {
  assert.equal(cond, true, label)
  n += 1
}

const { stampPayload } = await import("../src/lib/cloud-publish.ts")
const stamped = JSON.parse(stampPayload(JSON.stringify({ action: "publish", site: { a: 1 } }), 1_700_000_000_000, "nonce-1"))
ok(stamped.action === "publish" && stamped.site.a === 1, "original fields kept")
ok(stamped.ts === 1_700_000_000_000 && stamped.nonce === "nonce-1", "ts and nonce added")
const a = JSON.parse(stampPayload("{}"))
const b = JSON.parse(stampPayload("{}"))
ok(typeof a.nonce === "string" && a.nonce.length > 8 && a.nonce !== b.nonce, "nonce is random per call")
ok(stampPayload("not json") === "not json", "non-JSON payload unchanged")
ok(stampPayload("[1,2]") === "[1,2]", "arrays unchanged")
console.log(`stamp-payload-self-check: ${n} checks passed`)
