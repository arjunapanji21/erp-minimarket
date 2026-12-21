// Step 1 of moving POS posting to the API: the pure planner (backends/api/src/finance/pos-posting-rules.ts)
// must produce exactly what the real web UI code posts (ops-gl-bridge + pos-finance-bridge).
// For every fixture step this runs the REAL UI reconcile functions on a stubbed localStorage, then
//   (a) compares the UI result with `expected` stored in backends/api/fixtures/pos-posting-fixtures.json
//   (b) runs the API planner (loaded straight from source) and compares it with the same `expected`
// Rows are compared one by one (number, date, memo, lines / account, type, amount, memo, date).
// Regenerate `expected` from the UI after an intentional UI change:
//   UPDATE_FIXTURE=1 node --import ./scripts/register-alias.mjs scripts/pos-posting-parity-self-check.ts
// Jalankan: node --import ./scripts/register-alias.mjs scripts/pos-posting-parity-self-check.ts
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PostingContext } from "../../../backends/api/src/finance/pos-posting-rules.ts"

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
const tax = await import("../src/lib/tax-settings.ts")
const day = await import("../src/lib/business-day.ts")
// The API package is commonjs, so Node would not load its ESM-syntax .ts as a module: load an exact
// copy of the planner source as .mts (the planner is dependency-free on purpose).
const rulesCopy = join(mkdtempSync(join(tmpdir(), "pos-posting-rules-")), "pos-posting-rules.mts")
writeFileSync(rulesCopy, readFileSync(new URL("../../../backends/api/src/finance/pos-posting-rules.ts", import.meta.url), "utf8"))
const rules = (await import(rulesCopy)) as typeof import("../../../backends/api/src/finance/pos-posting-rules.ts")

const FIXTURE_URL = new URL("../../../backends/api/fixtures/pos-posting-fixtures.json", import.meta.url)
const fixture = JSON.parse(readFileSync(FIXTURE_URL, "utf8")) as {
  description: string
  context: Record<string, unknown> & { digits: number; accounts: Array<{ id: string; name: string; type: "cash" | "bank"; status: "active" | "closed" }> }
  cases: Array<{ name: string; pkp: boolean; steps: Array<{ kind: "sale" | "cash-movement" | "shift"; input: Record<string, unknown>; expected?: Canon }> }>
}
const update = process.env.UPDATE_FIXTURE === "1"

type CanonJournal = { number: string; date: string; memo: string; status: string; lines: Array<{ accountId: string; debit: number; credit: number }> }
type CanonMovement = { accountId: string; type: string; amount: number; memo: string; date: string; counterpartyAccountId?: string }
type Canon = { journals: CanonJournal[]; movements: CanonMovement[]; errors: string[] }

const sortCanon = (c: Canon): Canon => ({
  journals: [...c.journals].sort((a, b) => a.number.localeCompare(b.number)),
  movements: [...c.movements].sort((a, b) => `${a.memo}|${a.type}`.localeCompare(`${b.memo}|${b.type}`)),
  errors: c.errors,
})
const json = (c: Canon) => JSON.stringify(sortCanon(c))

// Real Kas & Bank accounts of the fixture (fixed ids so the UI uses the same accounts as the planner).
const currency = cb.loadCashBankStore().accounts[0]?.currency ?? "IDR"
cb.persistCashBankStore({
  accounts: fixture.context.accounts.map((a) => ({
    id: a.id,
    name: a.name,
    type: a.type,
    currency,
    balance: 0,
    status: a.status,
    updatedAt: "2026-12-01",
  })),
  movements: [],
})
ok(posb.ensurePosDrawerAccount().id === "cba_pos_drawer", "fixture drawer is the UI drawer account")

const seenJournals = new Set<string>()
const seenMovements = new Set<string>()
const uiJournals = () => gl.loadGlStore().journals
const uiMovements = () => cb.loadCashBankStore().movements

function captureUiDelta(): Canon {
  const journals: CanonJournal[] = []
  for (const j of uiJournals()) {
    if (seenJournals.has(j.id)) continue
    seenJournals.add(j.id)
    journals.push({
      number: j.number,
      date: j.date,
      memo: j.memo ?? "",
      status: j.status,
      lines: j.lines.map((l) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit })),
    })
  }
  const movements: CanonMovement[] = []
  for (const m of uiMovements()) {
    if (seenMovements.has(m.id)) continue
    seenMovements.add(m.id)
    const row: CanonMovement = { accountId: m.accountId, type: m.type, amount: m.amount, memo: m.memo, date: m.date }
    if (m.counterpartyAccountId) row.counterpartyAccountId = m.counterpartyAccountId
    movements.push(row)
  }
  return { journals, movements, errors: [] }
}
for (const j of uiJournals()) seenJournals.add(j.id)
for (const m of uiMovements()) seenMovements.add(m.id)

function plannerCanon(plan: { journals: Array<{ number: string; date: string; memo: string; status: string; lines: Array<{ accountId: string; debit: number; credit: number }> }>; movements: Array<{ accountId: string; type: string; amount: number; memo: string; date: string; counterpartyAccountId?: string }>; errors: Array<{ error: string }> }): Canon {
  return {
    journals: plan.journals.map((j) => ({
      number: j.number,
      date: j.date,
      memo: j.memo,
      status: j.status,
      lines: j.lines.map((l) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit })),
    })),
    movements: plan.movements.map((m) => {
      const row: CanonMovement = { accountId: m.accountId, type: m.type, amount: m.amount, memo: m.memo, date: m.date }
      if (m.counterpartyAccountId) row.counterpartyAccountId = m.counterpartyAccountId
      return row
    }),
    errors: plan.errors.map((e) => e.error),
  }
}

const baseContext = { ...fixture.context, pkp: false } as unknown as PostingContext

let state = rules.emptyPostedState()
let steps = 0
for (const testCase of fixture.cases) {
  tax.saveTaxSettings({ enabled: true, ratePercent: 11, label: "PPN", pkp: testCase.pkp })
  ok(tax.loadTaxSettings().pkp === testCase.pkp, `${testCase.name}: PKP flag applied to the UI`)
  const context = { ...baseContext, pkp: testCase.pkp }
  state = rules.emptyPostedState() // sale numbers / movement ids are unique per case

  for (const [index, step] of testCase.steps.entries()) {
    const label = `${testCase.name} #${index + 1} (${step.kind})`

    // ── real UI ──
    const before = day.businessDate(new Date())
    let uiError: string | null = null
    if (step.kind === "sale") {
      const r = posb.reconcilePosSaleToLedger(step.input as never)
      if (!r.ok) uiError = r.error
    } else if (step.kind === "cash-movement") {
      const r = posb.reconcilePosCashMovementToLedger(step.input as never)
      if (!r.ok) uiError = r.error
    } else {
      const r = posb.reconcilePosShiftVarianceToLedger(step.input as never)
      if (!r.ok) uiError = r.error
    }
    const after = day.businessDate(new Date())
    const ui = captureUiDelta()
    if (uiError) ui.errors = [uiError]

    // The UI dates the HPP reversal on the day the reconcile runs; the planner uses the refund event
    // day on purpose (documented in the planner). Check the UI really used "today", then compare on
    // the event day taken from the UI's own refund-event helper.
    for (const j of ui.journals) {
      if (!j.number.startsWith("JE-POS-COGS-REV-")) continue
      ok(j.date === before || j.date === after, `${label}: UI dates the HPP reversal on the reconcile day`)
      const sale = step.input as { status?: string; statusUpdatedAt?: string; updatedAt?: string }
      const at = posb.posRefundEventAt(sale as never)
      j.date = (at ? day.businessDate(at) : "") || (fixture.context.today as string)
    }

    // ── fixture ──
    if (update) step.expected = sortCanon(ui)
    assert.ok(step.expected, `${label}: fixture has no expected result (run with UPDATE_FIXTURE=1)`)
    const expected = step.expected as Canon
    assert.equal(json(ui), json(expected), `${label}: UI output differs from the fixture`)
    n += 1

    // ── API planner ──
    const plan =
      step.kind === "sale"
        ? rules.planSalePosting(step.input as never, context, state)
        : step.kind === "cash-movement"
          ? rules.planCashMovementPosting(step.input as never, context, state)
          : rules.planShiftVariancePosting(step.input as never, context, state)
    const planned = plannerCanon(plan)
    assert.equal(json(planned), json(expected), `${label}: planner differs from the UI/fixture`)
    n += 1
    for (const j of plan.journals) ok(rules.journalImbalance(j) === 0, `${label}: ${j.number} balanced`)
    state = rules.applyPlanToState(state, plan)
    steps += 1
  }
}

ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "UI ledger balanced after the whole fixture")

if (update) {
  writeFileSync(FIXTURE_URL, JSON.stringify(fixture, null, 2) + "\n")
  console.log(`fixture updated from the UI (${steps} steps)`)
}
console.log(`pos-posting-parity self-check: ${n} checks passed over ${steps} steps (${fixture.cases.length} cases)`)
