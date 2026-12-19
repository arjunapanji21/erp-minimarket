// V15: a sale posted from the POS (master) is journaled on the sale's business date (WIB), not "today".
// Jalankan: node --import ./scripts/register-alias.mjs scripts/pos-ledger-date-self-check.ts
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

const cashDate = (saleNo: string) => cb.loadCashBankStore().movements.find((m) => m.memo.includes(`POS penjualan ${saleNo}`))?.date
const glDate = (saleNo: string) => gl.loadGlStore().journals.find((j) => (j.memo ?? "").includes(`[POS-SALE ${saleNo}]`))?.date

const account = posb.ensurePosDrawerAccount()

function post(saleNo: string, completedAt: string) {
  const r = posb.postPosSaleToLedger({
    accountId: account.id,
    amount: 25_000,
    saleNo,
    paymentLabel: "Tunai",
    sale: { tax: 0, total: 25_000, completedAt },
  })
  ok(r.ok === true, `${saleNo} posted: ${JSON.stringify(r)}`)
}

// 23:30 WIB on 5 Nov = 16:30Z same day; 00:10 WIB on 6 Nov = 17:10Z on 5 Nov (UTC day differs from WIB day).
post("V15-NIGHT", "2026-11-05T16:30:00.000Z")
post("V15-AFTER-MIDNIGHT", "2026-11-05T17:10:00.000Z")

ok(cashDate("V15-NIGHT") === "2026-11-05", `23:30 WIB Kas & Bank on 5 Nov (got ${cashDate("V15-NIGHT")})`)
ok(glDate("V15-NIGHT") === "2026-11-05", `23:30 WIB GL on 5 Nov (got ${glDate("V15-NIGHT")})`)
ok(cashDate("V15-AFTER-MIDNIGHT") === "2026-11-06", `00:10 WIB Kas & Bank on 6 Nov (got ${cashDate("V15-AFTER-MIDNIGHT")})`)
ok(glDate("V15-AFTER-MIDNIGHT") === "2026-11-06", `00:10 WIB GL on 6 Nov (got ${glDate("V15-AFTER-MIDNIGHT")})`)

// Same dates as the reconcile path would produce for the same notes (no drift between the two paths).
for (const [no, at] of [["V15-R1", "2026-11-05T16:30:00.000Z"], ["V15-R2", "2026-11-05T17:10:00.000Z"]] as const) {
  const sale: any = {
    id: no, saleNo: no, registerCode: "R1", shiftId: null, cashierUsername: "k", cashierName: "K",
    completedAt: at, lines: [], itemCount: 1, subtotal: 25_000, discount: 0, tax: 0, total: 25_000,
    paymentMethod: "cash", tendered: 25_000, change: 0, paymentReference: null, status: "completed",
  }
  ok(posb.reconcilePosSaleToLedger(sale).ok === true, `${no} reconciled`)
}
ok(cashDate("V15-R1") === cashDate("V15-NIGHT") && glDate("V15-R1") === glDate("V15-NIGHT"), "reconcile and live post agree for 23:30")
ok(cashDate("V15-R2") === cashDate("V15-AFTER-MIDNIGHT") && glDate("V15-R2") === glDate("V15-AFTER-MIDNIGHT"), "reconcile and live post agree for 00:10")

// Without completedAt the live post still falls back to today (unchanged behaviour).
const fallback = posb.postPosSaleToLedger({ accountId: account.id, amount: 1_000, saleNo: "V15-NOTIME", paymentLabel: "Tunai" })
ok(fallback.ok === true && Boolean(cashDate("V15-NOTIME")), "no completedAt → still recorded")

console.log(`pos-ledger-date self-check: ${n} checks passed`)
