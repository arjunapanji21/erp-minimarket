// #219: a paid payroll run books Beban Gaji / Kas / withholdings in the GL.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/payroll-gl-self-check.ts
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

const pay = await import("../src/lib/payroll-store.ts")
const bridge = await import("../src/lib/ops-gl-bridge.ts")
const gl = await import("../src/lib/gl-store.ts")
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0

const base = { employeeName: "A", department: "D", title: "T", transportAllowance: 200_000, mealAllowance: 300_000, otherAllowance: 0, overtimeHours: 0, bonus: 0, absentDays: 0, otherDeduction: 50_000 }
const l1 = { id: "l1", ...pay.computePayrollLine({ ...base, employeeId: "e1", baseSalary: 6_000_000, unpaidLeaveDays: 2 }) }
const l2 = { id: "l2", ...pay.computePayrollLine({ ...base, employeeId: "e2", baseSalary: 4_000_000, unpaidLeaveDays: 0 }) }
const run = { lines: [l1, l2] } as any
const { expense, net } = pay.payrollJournalAmounts(run)
ok(expense === l1.gross - l1.unpaidLeaveDeduction + l2.gross + l1.employerContributions + l2.employerContributions, "expense = gross minus unpaid-leave deduction plus employer BPJS (#220)")
ok(net === l1.net + l2.net, "net = sum of net pay")
ok(expense > net, "withholdings exist")

const r = bridge.postPayrollRunToGl({ runNumber: "PAY-1", expense, netPaid: net, paidFromKind: "cash", date: "2026-11-25" })
ok(r.ok === true, "payroll posts: " + JSON.stringify(r))
ok(bal("gla_sys_salary") === expense, "Beban Gaji debited by expense")
ok(bal("gla_sys_cash") === -net, "Kas credited by net pay")
ok(bal("gla_sys_accrued") === expense - net, "withholdings credited to Beban Masih Harus Dibayar")
const again = bridge.postPayrollRunToGl({ runNumber: "PAY-1", expense, netPaid: net, paidFromKind: "cash" })
ok("skipped" in again && again.skipped === true, "idempotent per run number")
ok(bal("gla_sys_salary") === expense, "no double posting")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced")
const bank = bridge.postPayrollRunToGl({ runNumber: "PAY-2", expense: 1_000_000, netPaid: 1_000_000, paidFromKind: "bank" })
ok(bank.ok === true && bal("gla_sys_bank") === -1_000_000, "bank source works, no withholding line")
ok(!bridge.postPayrollRunToGl({ runNumber: "PAY-3", expense: 0, netPaid: 0, paidFromKind: "cash" }).ok, "zero run is refused")
// #220: a December PPh 21 refund can make net pay exceed the cost — the excess reduces the accrual.
const accruedBefore = bal("gla_sys_accrued")
const refund = bridge.postPayrollRunToGl({ runNumber: "PAY-4", expense: 1_000_000, netPaid: 1_100_000, paidFromKind: "cash" })
ok(refund.ok === true && bal("gla_sys_accrued") === accruedBefore - 100_000, "refund debits the accrued withholding")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced after refund run")
console.log(`payroll-gl self-check: ${n} checks passed`)
