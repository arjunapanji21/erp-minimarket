// Audit: shift close cash differences adjust the drawer (Kas & Bank) and book Beban Selisih Kas.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/pos-shift-variance-self-check.ts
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

const posb = await import("../src/lib/pos-finance-bridge.ts")
const cb = await import("../src/lib/cash-bank-store.ts")
const gl = await import("../src/lib/gl-store.ts")
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0
const drawer = () => cb.loadCashBankStore().accounts.find((a) => a.id === posb.ensurePosDrawerAccount().id)!.balance

posb.ensurePosDrawerAccount()
const short = posb.reconcilePosShiftVarianceToLedger({ id: "sh1", status: "closed", variance: -15_000, closedAt: "2026-11-18T15:00:00Z" })
ok(short.ok && short.posted, "shortage posted")
ok(drawer() === -15_000, "drawer reduced by the shortage")
ok(bal("gla_sys_cash_variance") === 15_000 && bal("gla_sys_cash") === -15_000, "Dr Beban Selisih Kas / Cr Kas")
const again = posb.reconcilePosShiftVarianceToLedger({ id: "sh1", status: "closed", variance: -15_000 })
ok(again.ok && !again.posted && drawer() === -15_000, "idempotent per shift")
posb.reconcilePosShiftVarianceToLedger({ id: "sh2", status: "closed", variance: 5_000 })
ok(drawer() === -10_000 && bal("gla_sys_cash_variance") === 10_000, "overage: Dr Kas / Cr Selisih")
for (const s of [
  { id: "sh3", status: "open", variance: -1_000 },
  { id: "sh4", status: "closed", variance: null },
  { id: "sh5", status: "closed", variance: 0 },
  { id: "sh6", status: "closed", variance: -9_000, ledgerIncomplete: true },
]) posb.reconcilePosShiftVarianceToLedger(s)
ok(drawer() === -10_000 && bal("gla_sys_cash_variance") === 10_000, "open / uncounted / zero / incomplete shifts are skipped")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced")
console.log(`pos-shift-variance self-check: ${n} checks passed`)
