// Audit: manual Kas & Bank deposits / withdrawals reach the GL against the chosen counter account.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/cash-bank-manual-gl-self-check.ts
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

const glb = await import("../src/lib/ops-gl-bridge.ts")
const gl = await import("../src/lib/gl-store.ts")
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0

ok(glb.postManualCashMovementToGl({ movementId: "m1", kind: "cash", direction: "in", counter: "equity", amount: 1_000_000, memo: "Setoran modal" }).ok, "owner top-up posts")
ok(bal("gla_sys_cash") === 1_000_000 && bal("gla_sys_equity") === 1_000_000, "Dr Kas / Cr Modal Pemilik")
const again = glb.postManualCashMovementToGl({ movementId: "m1", kind: "cash", direction: "in", counter: "equity", amount: 1_000_000, memo: "x" })
ok(again.ok && "skipped" in again, "idempotent per movement")
glb.postManualCashMovementToGl({ movementId: "m2", kind: "bank", direction: "out", counter: "other_expense", amount: 150_000, memo: "Biaya admin bank" })
ok(bal("gla_sys_bank") === -150_000 && bal("gla_sys_other_expense") === 150_000, "Dr Beban Lain-lain / Cr Bank")
glb.postManualCashMovementToGl({ movementId: "m3", kind: "cash", direction: "in", counter: "other_income", amount: 20_000, memo: "Jual kardus bekas" })
ok(bal("gla_sys_other_income") === 20_000 && bal("gla_sys_cash") === 1_020_000, "Dr Kas / Cr Pendapatan Lain-lain")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced")
console.log(`cash-bank-manual-gl self-check: ${n} checks passed`)
