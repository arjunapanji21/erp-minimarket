// PR-H: kas keluar POS dengan tujuan setor/transfer ke rekening bank pemilik.
// Dr Bank / Cr Kas (bukan beban), idempoten, reconcile tidak dobel, jalur lama tidak berubah.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/pos-cash-transfer-self-check.ts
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
const rules = await import("../src/lib/pos-cash-rules.ts")
const zr = await import("../src/lib/pos-z-report.ts")

const glBal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0
const acct = (id: string) => cb.loadCashBankStore().accounts.find((a) => a.id === id)!
const drawerId = posb.ensurePosDrawerAccount().id
const bank = cb.createCashBankAccount({ name: "BCA 123", type: "bank", currency: cb.loadCashBankStore().accounts[0]!.currency, balance: 1_000_000 })
cb.persistCashBankStore({ accounts: [...cb.loadCashBankStore().accounts, bank], movements: cb.loadCashBankStore().movements })
const dest = { kind: "bank" as const, accountId: bank.id, accountLabel: "BCA 123" }
const at = "2026-12-18T10:00:00+07:00"

// Laci buku = 0 (sengaja kurang dari nominal): POS laci memang boleh overdraft.
ok(acct(drawerId).balance === 0, "drawer starts at 0")

// 1) Jalur lama (tanpa destination) tidak berubah: Dr Beban lain-lain, Cr Kas, tanpa transfer.
const plain = posb.postPosCashOutToLedger({ amount: 50_000, reason: "Bayar kurir", movementId: "CASH-PLAIN", shiftId: "sh1" })
ok(plain.ok, "plain cash-out ok")
ok(acct(drawerId).balance === -50_000 && acct(bank.id).balance === 1_000_000, "plain: only the drawer moves")
ok(glBal("gla_sys_other_expense") === 50_000 && glBal("gla_sys_cash") === -50_000, "plain: Dr Beban lain-lain / Cr Kas")
ok(cb.loadCashBankStore().movements.some((m) => m.type === "withdrawal" && m.memo.startsWith("POS kas keluar · Bayar kurir")), "plain: withdrawal movement")
ok(!cb.loadCashBankStore().movements.some((m) => m.type === "transfer_out"), "plain: no transfer movement")

// 2) Transfer: laci berkurang, bank bertambah, jurnal Dr Bank / Cr Kas, BUKAN beban.
const t1 = posb.postPosCashOutToLedger({ amount: 200_000, reason: "Setor ke BCA 123", movementId: "CASH-T1", shiftId: "sh1", destination: dest })
ok(t1.ok, `transfer ok ${JSON.stringify(t1)}`)
ok(acct(drawerId).balance === -250_000, "transfer: drawer reduced (overdraft allowed)")
ok(acct(bank.id).balance === 1_200_000, "transfer: bank balance up by the amount")
ok(glBal("gla_sys_bank") === 200_000, "transfer: Dr Bank")
ok(glBal("gla_sys_cash") === -250_000, "transfer: Cr Kas")
ok(glBal("gla_sys_other_expense") === 50_000, "transfer: expense unchanged (not a cost)")
const journal = gl.loadGlStore().journals.find((j) => j.memo.includes("[POS-CASH-TRF CASH-T1]"))
ok(!!journal && journal.status === "posted", "GL journal tagged [POS-CASH-TRF id]")
ok(journal!.lines.length === 2 && journal!.lines.some((l) => l.debit === 200_000) && journal!.lines.some((l) => l.credit === 200_000), "journal has one debit and one credit of the amount")
ok(journal!.memo.includes("BCA 123"), "journal memo names the account")
const out = cb.loadCashBankStore().movements.find((m) => m.type === "transfer_out" && m.memo.startsWith("POS setor/transfer · Setor ke BCA 123 · sh1 · CASH-T1"))
const inn = cb.loadCashBankStore().movements.find((m) => m.type === "transfer_in" && m.memo.startsWith("POS setor/transfer · Setor ke BCA 123 · sh1 · CASH-T1"))
ok(!!out && !!inn && out.accountId === drawerId && inn.accountId === bank.id && out.amount === 200_000, "Kas & Bank: transfer laci → bank with POS memo")
ok(!cb.loadCashBankStore().movements.some((m) => m.type === "withdrawal" && m.memo.includes("CASH-T1")), "no separate withdrawal for the transfer")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced")

// 3) Idempoten: kirim ulang / reconcile movement yang sama tidak menambah apa pun.
const movesBefore = cb.loadCashBankStore().movements.length
const journalsBefore = gl.loadGlStore().journals.length
ok(posb.postPosCashOutToLedger({ amount: 200_000, reason: "Setor ke BCA 123", movementId: "CASH-T1", shiftId: "sh1", destination: dest }).ok, "replay ok")
const rec1 = posb.reconcilePosCashMovementToLedger({ id: "CASH-T1", shiftId: "sh1", kind: "cash-out", amount: 200_000, reason: "Setor ke BCA 123", at, destination: dest })
ok(rec1.ok && !rec1.posted, "reconcile of an already posted transfer posts nothing")
ok(cb.loadCashBankStore().movements.length === movesBefore && gl.loadGlStore().journals.length === journalsBefore, "no new rows after replay + reconcile")
ok(acct(bank.id).balance === 1_200_000 && acct(drawerId).balance === -250_000, "balances unchanged after replay")

// 4) Reconcile master untuk kas keluar dari slave (sekali, lalu idempoten).
const rec2 = posb.reconcilePosCashMovementToLedger({ id: "CASH-T2", shiftId: "sh2", kind: "cash-out", amount: 75_000, reason: "Setor ke BCA 123", at, destination: dest })
ok(rec2.ok && rec2.posted, "slave transfer reconciled once on master")
ok(acct(bank.id).balance === 1_275_000 && glBal("gla_sys_bank") === 275_000, "bank + GL up for the slave transfer")
const rec2b = await posb.reconcileMasterPosCashMovementsToFinanceAsync([
  { id: "CASH-T2", shiftId: "sh2", kind: "cash-out", amount: 75_000, reason: "Setor ke BCA 123", at, destination: dest },
  { id: "CASH-T1", shiftId: "sh1", kind: "cash-out", amount: 200_000, reason: "Setor ke BCA 123", at, destination: dest },
])
ok(rec2b.posted === 0 && rec2b.errors.length === 0, "batch reconcile posts nothing twice")
ok(acct(bank.id).balance === 1_275_000, "bank balance not doubled by batch reconcile")
// Event date: Kas & Bank + GL ikut tanggal kejadian.
ok(cb.loadCashBankStore().movements.filter((m) => m.memo.includes("CASH-T2")).every((m) => m.date === "2026-12-18"), "Kas & Bank uses the event business date")
ok(gl.loadGlStore().journals.find((j) => j.memo.includes("[POS-CASH-TRF CASH-T2]"))?.date === "2026-12-18", "GL uses the event business date")

// 5) Cache needle hilang: reconcile tetap tidak dobel (memindai memo Kas & Bank + tag GL).
mem.delete("starter.finance.cash-posted-needles")
mem.delete("starter.finance.gl-posted-tags")
const fresh = await import("../src/lib/pos-finance-bridge.ts?fresh=1")
ok(fresh !== posb, "fresh module instance (own caches)")
const rec3 = fresh.reconcilePosCashMovementToLedger({ id: "CASH-T1", shiftId: "sh1", kind: "cash-out", amount: 200_000, reason: "Setor ke BCA 123", at, destination: dest })
ok(rec3.ok && !rec3.posted, "after cache loss: still no duplicate")
ok(acct(bank.id).balance === 1_275_000 && acct(drawerId).balance === -325_000, "after cache loss: balances unchanged")

// 6) Rekening tujuan tidak ada / ditutup: gagal jelas, tidak jatuh ke beban, tidak ada setengah posting.
const ghost = { kind: "bank" as const, accountId: "cba_hilang", accountLabel: "BRI 999" }
const bad = posb.postPosCashOutToLedger({ amount: 10_000, reason: "Setor", movementId: "CASH-BAD", shiftId: "sh1", destination: ghost })
ok(!bad.ok && /BRI 999.*tidak ditemukan/.test((bad as { error: string }).error), "missing account → clear error")
ok(acct(drawerId).balance === -325_000 && glBal("gla_sys_other_expense") === 50_000, "missing account: nothing posted, no fallback to expense")
cb.persistCashBankStore({ accounts: cb.loadCashBankStore().accounts.map((a) => (a.id === bank.id ? { ...a, status: "closed" as const } : a)), movements: cb.loadCashBankStore().movements })
const closedRes = posb.postPosCashOutToLedger({ amount: 10_000, reason: "Setor", movementId: "CASH-CLOSED", shiftId: "sh1", destination: dest })
ok(!closedRes.ok, "closed account → error")
ok(acct(drawerId).balance === -325_000, "closed account: drawer untouched")
cb.persistCashBankStore({ accounts: cb.loadCashBankStore().accounts.map((a) => (a.id === bank.id ? { ...a, status: "active" as const } : a)), movements: cb.loadCashBankStore().movements })
const retry = posb.reconcilePosCashMovementToLedger({ id: "CASH-CLOSED", shiftId: "sh1", kind: "cash-out", amount: 10_000, reason: "Setor", at, destination: dest })
ok(retry.ok && retry.posted && acct(bank.id).balance === 1_285_000, "retry once the account is active posts exactly once")

// 7) Aturan & laporan.
const policy = rules.normalizeStorePolicy({ cashOutTransferAccounts: [{ accountId: "a", label: "BCA" }, { accountId: "a", label: "dobel" }, { label: "tanpa id" }, null, { accountId: "b" }] })
ok(policy.cashOutTransferAccounts.length === 2 && policy.cashOutTransferAccounts[1]!.label === "b", "policy: dedup, drop invalid, label falls back to id")
ok(rules.normalizeStorePolicy(null).cashOutTransferAccounts.length === 0, "policy default: no accounts")
ok(rules.parseCashOutDestination({ kind: "cash", accountId: "x" }) === null && rules.parseCashOutDestination(null) === null, "destination must be a bank with an id")
ok(rules.parseCashOutDestination(dest)?.accountId === bank.id, "destination parsed")
// Kas keluar transfer tetap dihitung penuh di ekspektasi laci (rumus sama dengan kas keluar biasa).
const movs = [
  { id: "m1", shiftId: "s", kind: "cash-out" as const, amount: 300_000, destination: dest },
  { id: "m2", shiftId: "s", kind: "cash-out" as const, amount: 20_000 },
  { id: "m3", shiftId: "s", kind: "cash-out" as const, amount: 100_000, destination: dest },
  { id: "m4", shiftId: "other", kind: "cash-out" as const, amount: 999, destination: dest },
]
const shift = { id: "s", openingCash: 1_000_000, cashSalesTotal: 0 }
const dBreak = rules.drawerBreakdown(shift, movs)
ok(dBreak.cashOut === 420_000 && dBreak.expected === 580_000, "expected cash counts transfers as cash-out")
const bd = rules.cashOutTransferBreakdown(movs, "s")
ok(bd.length === 1 && bd[0]!.amount === 400_000 && bd[0]!.label === "BCA 123", "breakdown per account within the shift")
ok(rules.evaluateCashMovement({ kind: "cash-out", amount: 600_000, drawerCash: 1_000_000, limits: { ...rules.DEFAULT_STORE_POLICY, cashOutApprovalThreshold: 500_000 } }).ok, "PIN threshold rule is the existing one")
const report = zr.buildZReport({
  shift: { id: "s", cashierName: "Kasir", openedAt: at, openingCash: 1_000_000 },
  sales: [], cashRefunds: 0, cashIn: 0, cashOut: 420_000,
  cashOutTransfers: bd, expectedCash: 580_000, countedCash: 580_000, variance: 0,
  closedAt: at, closedBy: "kasir", formatMoney: (v) => `Rp ${v}`,
})
const labels = report.metaLines.map((l) => l.label)
const cashOutIdx = labels.indexOf("Kas keluar")
ok(cashOutIdx >= 0 && labels[cashOutIdx + 1] === "  ↳ Transfer ke BCA 123", "Z-report: transfer line under Kas keluar")
ok(report.metaLines[cashOutIdx]!.value === "-Rp 420000", "Z-report: total cash-out still includes the transfer")
const plainReport = zr.buildZReport({
  shift: { id: "s", cashierName: "Kasir", openedAt: at, openingCash: 0 },
  sales: [], cashRefunds: 0, cashIn: 0, cashOut: 0, expectedCash: 0, countedCash: 0, variance: 0,
  closedAt: at, closedBy: "kasir", formatMoney: (v) => `Rp ${v}`,
})
ok(!plainReport.metaLines.some((l) => l.label.includes("Transfer ke")), "Z-report: no transfer line without transfers")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced at the end")

console.log(`pos-cash-transfer self-check: ${n} checks passed`)
