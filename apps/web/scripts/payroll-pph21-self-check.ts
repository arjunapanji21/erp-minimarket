// #220: PPh 21 TER (PP 58/2023) + December Pasal 17 recalculation + BPJS JP / employer contributions.
// Expected figures come from the official DJP leaflet and PMK 168/2023 Lampiran examples.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/payroll-pph21-self-check.ts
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

const ter = await import("../src/lib/pph21-ter.ts")
const pay = await import("../src/lib/payroll-store.ts")

// --- PTKP (PMK 101/PMK.010/2016) and category mapping (PP 58/2023) ---
ok(ter.annualPtkp("TK/0") === 54_000_000, "PTKP TK/0 = 54jt")
ok(ter.annualPtkp("K/0") === 58_500_000, "PTKP K/0 = 58.5jt (DJP leaflet example)")
ok(ter.annualPtkp("K/3") === 72_000_000, "PTKP K/3 = 72jt")
ok(ter.terCategory("TK/1") === "A" && ter.terCategory("K/1") === "B" && ter.terCategory("TK/3") === "B" && ter.terCategory("K/3") === "C", "TER category mapping")

// --- TER table edges (Lampiran PP 58/2023) ---
ok(ter.terMonthlyRate(5_400_000, "TK/0") === 0, "A: up to 5.4jt is 0%")
ok(ter.terMonthlyRate(5_400_001, "TK/0") === 0.0025, "A: above 5.4jt is 0.25%")
ok(ter.terMonthlyRate(15_000_000, "K/0") === 0.06, "A: 15jt is 6% (DJP leaflet example)")
ok(ter.terMonthlyRate(6_200_000, "K/1") === 0 && ter.terMonthlyRate(9_200_001, "K/1") === 0.015, "B edges")
ok(ter.terMonthlyRate(6_600_000, "K/3") === 0 && ter.terMonthlyRate(11_200_000, "K/3") === 0.0175, "C edges")
ok(ter.terMonthlyRate(2_000_000_000, "TK/0") === 0.34, "top bracket 34%")

// --- Annual Pasal 17 (official examples) ---
// DJP leaflet: K/0, 15jt/month, iuran pensiun 150rb/month → 11.055.000 a year.
const leaflet = ter.annualPph21({ annualBruto: 180_000_000, months: 12, pensionContributions: 1_800_000, status: "K/0" })
ok(leaflet.pkp === 113_700_000 && leaflet.tax === 11_055_000, `leaflet annual tax: ${JSON.stringify(leaflet)}`)
// PMK 168/2023 Lampiran (Tuan B): TK/0, 4 months, bruto 62jt, pensiun 400rb → biaya jabatan capped at 4 × 500rb.
const tuanB = ter.annualPph21({ annualBruto: 62_000_000, months: 4, pensionContributions: 400_000, status: "TK/0" })
ok(tuanB.biayaJabatan === 2_000_000 && tuanB.pkp === 5_600_000 && tuanB.tax === 280_000, `PMK example Tuan B: ${JSON.stringify(tuanB)}`)
ok(ter.pasal17Tax(600_000_000) === 3_000_000 + 28_500_000 + 62_500_000 + 30_000_000, "Pasal 17 layers up to 30%")

// --- Payroll line: low wage is not taxed any more (old code taxed 5% of gross) ---
const base = { employeeName: "A", department: "D", title: "T", transportAllowance: 0, mealAllowance: 0, otherAllowance: 0, overtimeHours: 0, bonus: 0, absentDays: 0, unpaidLeaveDays: 0, otherDeduction: 0 }
const low = pay.computePayrollLine({ ...base, employeeId: "e1", baseSalary: 5_000_000, ptkpStatus: "TK/0", period: "2026-03" })
ok(low.taxBruto === 5_000_000 + 12_000 + 15_000 + 200_000, `tax bruto adds employer JKK/JKM/Kesehatan: ${low.taxBruto}`)
ok(low.tax === 0, `5jt TK/0 is below the TER threshold: ${low.tax}`)
ok(low.bpjsJp === 50_000 && low.bpjsJht === 100_000 && low.bpjsKesehatan === 50_000, "employee BPJS 1% JP + 2% JHT + 1% Kesehatan")
ok(low.bpjsEmployee === 200_000 && low.net === 4_800_000, "net = gross − employee BPJS")
ok(low.employerContributions === 200_000 + 185_000 + 12_000 + 15_000 + 100_000, `employer BPJS: ${low.employerContributions}`)

const capped = pay.computePayrollLine({ ...base, employeeId: "e2", baseSalary: 20_000_000, ptkpStatus: "TK/0", period: "2026-03", settings: { jkkRate: 0.0024, jpWageCap: 10_547_400 } })
ok(capped.bpjsJp === 105_474 && capped.bpjsKesehatan === 120_000, "JP and Kesehatan respect wage caps")

// --- Full year: Jan–Nov TER, December settles to the annual Pasal 17 figure ---
let store: any = { runs: [], salaryConfigs: [{ employeeId: "e3", baseSalary: 15_000_000, transportAllowance: 0, mealAllowance: 0, otherAllowance: 0, ptkpStatus: "K/0" }] }
const emp = [{ id: "e3", name: "C", department: "D", title: "T" }]
const noSources = { overtimeHoursByEmployee: new Map(), unpaidLeaveDaysByEmployee: new Map(), absentDaysByEmployee: new Map() }
for (let m = 1; m <= 12; m++) {
  const period = `2026-${String(m).padStart(2, "0")}`
  const lines = pay.buildPayrollLines(emp, store.salaryConfigs, noSources, { period, runs: store.runs })
  const created = pay.createPayrollRun(store, { period, payDate: `${period}-25`, lines })
  assert.ok(!("error" in created))
  store = created
  const run = store.runs[0]
  store = pay.approvePayrollRun(store, run.id)
  store = pay.payPayrollRun(store, run.id)
}
const byPeriod = (p: string) => store.runs.find((r: any) => r.period === p).lines[0]
const jan = byPeriod("2026-01")
const dec = byPeriod("2026-12")
ok(jan.terRate !== null && dec.terRate === null, "December uses the annual recalculation")
const totalTax = store.runs.reduce((s: number, r: any) => s + r.lines[0].tax - r.lines[0].taxRefund, 0)
const annual = ter.annualPph21({
  annualBruto: jan.taxBruto * 12, months: 12,
  pensionContributions: (jan.bpjsJht + jan.bpjsJp) * 12, status: "K/0",
})
ok(totalTax === annual.tax, `year total equals annual Pasal 17: ${totalTax} vs ${annual.tax}`)

// Over-withholding is refunded in December (bonus early in the year pushes TER up).
let s2: any = { runs: [], salaryConfigs: [{ employeeId: "e4", baseSalary: 6_000_000, transportAllowance: 0, mealAllowance: 0, otherAllowance: 0, ptkpStatus: "TK/0" }] }
const emp4 = [{ id: "e4", name: "D", department: "D", title: "T" }]
for (const period of ["2026-01", "2026-12"]) {
  let lines = pay.buildPayrollLines(emp4, s2.salaryConfigs, noSources, { period, runs: s2.runs })
  const created = pay.createPayrollRun(s2, { period, payDate: `${period}-25`, lines })
  assert.ok(!("error" in created))
  s2 = created
  const run = s2.runs[0]
  if (period === "2026-01") {
    const line = run.lines[0]
    s2 = pay.updatePayrollLine(s2, run.id, line.id, { baseSalary: 6_000_000, transportAllowance: 0, mealAllowance: 0, otherAllowance: 0, overtimeHours: 0, bonus: 30_000_000, unpaidLeaveDays: 0, otherDeduction: 0 })
    lines = s2.runs[0].lines
  }
  s2 = pay.approvePayrollRun(s2, run.id)
  s2 = pay.payPayrollRun(s2, run.id)
}
const dec4 = s2.runs.find((r: any) => r.period === "2026-12").lines[0]
const jan4 = s2.runs.find((r: any) => r.period === "2026-01").lines[0]
ok(jan4.tax > 0, "January bonus month withholds TER")
const annual4 = ter.annualPph21({ annualBruto: jan4.taxBruto + dec4.taxBruto, months: 2, pensionContributions: jan4.bpjsJht + jan4.bpjsJp + dec4.bpjsJht + dec4.bpjsJp, status: "TK/0" })
ok(dec4.tax === 0 && dec4.taxRefund === jan4.tax - annual4.tax, `December refunds over-withholding: ${dec4.taxRefund}`)
ok(dec4.net === dec4.gross - dec4.totalDeductions + dec4.taxRefund, "refund is paid out in net pay")

// --- Journal amounts include employer BPJS ---
const amounts = pay.payrollJournalAmounts({ lines: [low] } as any)
ok(amounts.expense === low.gross + low.employerContributions && amounts.net === low.net, "journal expense includes employer BPJS")

// --- Paid runs keep their stored amounts on reload (no retroactive recalculation) ---
const legacyLine = { id: "old1", employeeId: "e9", employeeName: "Old", department: "", title: "", baseSalary: 5_000_000, transportAllowance: 0, mealAllowance: 0, otherAllowance: 0, overtimeHours: 0, overtimeRate: 0, overtimePay: 0, bonus: 0, absentDays: 0, unpaidLeaveDays: 0, tax: 250_000, bpjsKesehatan: 50_000, bpjsJht: 100_000, bpjsEmployee: 150_000, unpaidLeaveDeduction: 0, otherDeduction: 0, gross: 5_000_000, totalDeductions: 400_000, net: 4_600_000 }
localStorage.setItem(pay.PAYROLL_STORAGE_KEY, JSON.stringify({
  runs: [
    { id: "r1", number: "PAY-1001", period: "2026-01", payDate: "2026-01-25", status: "paid", lines: [legacyLine], createdAt: "x", updatedAt: "x" },
    { id: "r2", number: "PAY-1002", period: "2026-02", payDate: "2026-02-25", status: "draft", lines: [{ ...legacyLine, id: "old2" }], createdAt: "x", updatedAt: "x" },
  ],
  salaryConfigs: [],
}))
const loaded = pay.loadPayrollStore()
const paidLine = loaded.runs.find((r) => r.id === "r1")!.lines[0]
const draftLine = loaded.runs.find((r) => r.id === "r2")!.lines[0]
ok(paidLine.tax === 250_000 && paidLine.net === 4_600_000, "paid line keeps the amounts it was paid with")
ok(draftLine.tax === 0 && draftLine.bpjsJp === 50_000, "draft line is recalculated with the new rules")
ok(loaded.settings?.jpWageCap === pay.DEFAULT_JP_WAGE_CAP, "settings default on old data")

// --- Settings recalculate drafts only ---
const updated = pay.updatePayrollSettings(loaded, { jpWageCap: 4_000_000 })
ok(updated.runs.find((r) => r.id === "r2")!.lines[0].bpjsJp === 40_000, "new JP cap applies to drafts")
ok(updated.runs.find((r) => r.id === "r1")!.lines[0].net === 4_600_000, "paid run untouched by settings")

console.log(`payroll-pph21 self-check: ${n} checks passed`)
