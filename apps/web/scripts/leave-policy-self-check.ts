// #225: leave policy — work calendar, holidays, cross-year split, over-entitlement warning.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/leave-policy-self-check.ts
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

const att = await import("../src/lib/attendance-store.ts")
const pay = await import("../src/lib/payroll-store.ts")

const leave = (id: string, start: string, end: string, status = "approved", leaveType = "annual"): any => ({
  id, employeeId: "e1", employeeName: "A", department: "D", leaveType, startDate: start, endDate: end,
  status, createdAt: "", updatedAt: "",
})

// Default calendar: Mon–Fri, no holidays (unchanged behaviour).
ok(att.workingDaysBetween("2026-12-21", "2026-12-27") === 5, "default Mon–Fri week = 5 days")

// Cross-year leave (Mon 28 Dec 2026 – Fri 8 Jan 2027) is split per year.
const cross = leave("l1", "2026-12-28", "2027-01-08")
const b2026 = att.leaveBalanceFor([cross], [], "e1", 2026)
const b2027 = att.leaveBalanceFor([cross], [], "e1", 2027)
ok(b2026.used === 4, `2026 counts 28–31 Dec only: ${b2026.used}`)
ok(b2027.used === 6, `2027 counts 1–8 Jan: ${b2027.used}`)

// Store calendar: 6-day shop + holidays.
let store: any = { attendance: [], leaves: [cross], entitlements: [] }
const bad = att.setWorkCalendar(store, { workDays: [] })
ok("error" in bad, "at least one working day required")
const bad2 = att.setWorkCalendar(store, { holidays: ["25/12/2026"] })
ok("error" in bad2, "invalid holiday date rejected")
store = att.setWorkCalendar(store, { workDays: [1, 2, 3, 4, 5, 6], holidays: ["2026-12-25", "2027-01-01"] })
ok(att.persistAttendanceStore(store), "calendar saved")
ok(att.loadAttendanceStore().calendar?.workDays.length === 6, "calendar persisted")
ok(att.workingDaysBetween("2026-12-21", "2026-12-27") === 5, "6-day week minus Christmas = 5")
ok(att.leaveBalanceFor([cross], [], "e1", 2027).used === 6, "2027 with Saturdays and 1 Jan holiday: 2, 4–8 Jan = 6")
ok(pay.unpaidLeaveDaysInPeriod([leave("u1", "2026-12-24", "2026-12-26", "approved", "unpaid")], "e1", "2026-12") === 2, "payroll unpaid leave skips the holiday")

// Over-entitlement warning (not blocked).
let s2: any = { attendance: [], leaves: [leave("a1", "2026-03-02", "2026-03-13"), leave("p1", "2026-04-06", "2026-04-08", "pending")], entitlements: [{ employeeId: "e1", annualEntitlement: 12 }] }
const used = att.leaveBalanceFor(s2.leaves, s2.entitlements, "e1", 2026).used
const r = att.approveLeave(s2, "p1")
ok(!("error" in r), "approval still allowed")
const need = att.workingDaysBetween("2026-04-06", "2026-04-08")
ok(!("error" in r) && r.overEntitlementDays === Math.max(0, need - Math.max(0, 12 - used)), `over-entitlement reported: ${!("error" in r) && r.overEntitlementDays}`)
ok(!("error" in r) && r.overEntitlementDays > 0, "this request exceeds the remaining balance")
console.log(`leave-policy self-check: ${n} checks passed`)
