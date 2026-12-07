/**
 * Cashier side of the automatic shift reconcile (pure). Jalankan: node scripts/pos-shift-reconcile-self-check.ts
 */
import assert from "node:assert/strict"
import {
  applyShiftReconcileToOutbox,
  buildShiftReconcileRequest,
  localClosingFromResult,
  markShiftReconcilePending,
  nextShiftReconcileState,
  pruneShiftReconcileStates,
  shiftReconcileDue,
  shiftReconcileHolds,
  shiftReconcileTrigger,
  type ReconcileOutboxItem,
  type ShiftReconcileResponse,
  type ShiftReconcileStates,
} from "../src/lib/pos-shift-reconcile.ts"

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log("  ✓", name)
}

const NOW = "2026-12-07T08:00:00.000Z"
const S = "SHF-20261206-8MSY"
const sale = (id: string, total: number, shiftId = S, at = "2026-12-07T02:00:00.000Z") => ({
  id, saleNo: id.toUpperCase(), shiftId, total, status: "completed", paymentMethod: "cash", completedAt: at,
})
const cash = { id: "CASH-MW25RUWU-QC7V", shiftId: S, kind: "cash-in" as const, amount: 200_000, at: "2026-12-07T01:00:00.000Z", reason: "modal", actorUsername: "widya" }
const outbox: ReconcileOutboxItem[] = [
  { kind: "sale", sale: sale("n1", 612_500) },
  { kind: "cash-movement", movement: cash },
  { kind: "sale", sale: sale("n2", 410_400) },
  { kind: "sale", sale: sale("n3", 450_000) },
  { kind: "shift-open", shift: { id: "SHF-NEXT" } },
  { kind: "sale", sale: sale("x1", 5_000, "SHF-NEXT") },
  { kind: "shift-close", shiftId: S },
]
const result = (over: Partial<ShiftReconcileResponse>): ShiftReconcileResponse => ({
  shiftId: S, decision: "in-sync", status: "resolved", rule: "Aturan 1", targetShiftId: null, relocated: [],
  confirmedSaleIds: [], confirmedMovementIds: [],
  masterClosing: { closedAt: "2026-12-06T23:00:00.000Z", closedByUsername: "spv", openingCash: 200_000, countedCash: 400_000, expectedCash: 400_000, variance: 0 },
  ackAt: NOW, ...over,
})

ok("trigger: master asks for reconcile → hold items", () => {
  assert.deepEqual(shiftReconcileTrigger("sale", { status: 409, message: "HTTP 409 Shift sudah tertutup di master — rekonsiliasi shift diperlukan", code: "SHIFT_RECONCILE_REQUIRED" }), { holdItems: true })
})
ok("trigger: plain 'Shift sudah tertutup' (older master) → reconcile, no hold", () => {
  assert.deepEqual(shiftReconcileTrigger("cash-movement", { status: 409, message: "HTTP 409 Shift sudah tertutup" }), { holdItems: false })
  assert.equal(shiftReconcileTrigger("shift-open", { status: 409, message: "Shift sudah tertutup" }), null)
  assert.equal(shiftReconcileTrigger("sale", { status: 500, message: "boom" }), null)
})

ok("gate: only items of a held shift wait; other shifts flow", () => {
  let states: ShiftReconcileStates = {}
  states = markShiftReconcilePending(states, S, { holdItems: true, reason: "409", now: NOW })
  assert.equal(shiftReconcileHolds(states, outbox[0]), true)
  assert.equal(shiftReconcileHolds(states, outbox[1]), true)
  assert.equal(shiftReconcileHolds(states, outbox[5]), false, "next shift must not wait")
  assert.equal(shiftReconcileHolds(states, outbox[4]), false, "shift-open of the next shift must not wait")
  const soft = markShiftReconcilePending({}, S, { holdItems: false, reason: "409", now: NOW })
  assert.equal(shiftReconcileHolds(soft, outbox[0]), false, "older master keeps late-offline acceptance")
})

ok("due: pending runs soon, review retried calmly", () => {
  const states = markShiftReconcilePending({}, S, { holdItems: true, reason: "409", now: NOW })
  assert.deepEqual(shiftReconcileDue(states, Date.parse(NOW)), [S])
  const review = nextShiftReconcileState(states, S, result({ decision: "needs-review", status: "needs-review", masterClosing: null }), NOW)
  assert.deepEqual(shiftReconcileDue(review, Date.parse(NOW) + 60_000), [])
  assert.deepEqual(shiftReconcileDue(review, Date.parse(NOW) + 16 * 60_000), [S])
})

ok("request: local + queued items, full payloads, pending corrections counted", () => {
  const body = buildShiftReconcileRequest({
    shift: { id: S, openingCash: 200_000, openedAt: "2026-12-06T08:00:00.000Z", closing: null },
    registerCode: "K2",
    localSales: [sale("a1", 120_000), sale("n1", 612_500), sale("other", 1, "SHF-OLD")],
    localMovements: [],
    outbox: [...outbox, { kind: "sale-status", saleId: "a1" }],
  })
  assert.deepEqual(body.sales.map((s) => s.id).sort(), ["a1", "n1", "n2", "n3"])
  assert.deepEqual(body.pendingSales.map((s) => s.id).sort(), ["n1", "n2", "n3"])
  assert.deepEqual(body.cashMovements.map((m) => m.id), ["CASH-MW25RUWU-QC7V"])
  assert.equal(body.pendingCorrections, 1)
  assert.equal(body.closing, null)
})

ok("(a) in-sync: removed only after the ack, synced stamped from the ack", () => {
  const before = markShiftReconcilePending({}, S, { holdItems: true, reason: "409", now: NOW })
  assert.equal(before[S].syncedAt, undefined, "not synced before the master answers")
  const r = result({ confirmedSaleIds: ["n1", "n2", "n3"], confirmedMovementIds: [cash.id] })
  const applied = applyShiftReconcileToOutbox(outbox, r)
  assert.deepEqual(applied.items.map((i) => i.kind), ["shift-open", "sale"])
  const after = nextShiftReconcileState(before, S, r, NOW)
  assert.equal(after[S].status, "resolved")
  assert.equal(after[S].syncedAt, NOW)
  assert.equal(after[S].holdItems, false)
  assert.deepEqual(localClosingFromResult(r), { closedAt: "2026-12-06T23:00:00.000Z", countedCash: 400_000, expectedCash: 400_000, variance: 0, closedBy: "spv" })
})

ok("(c) master-wins: moved items leave the outbox; awaiting-target keeps everything", () => {
  const moved = result({
    decision: "master-wins", targetShiftId: "SHF-NEXT",
    relocated: [
      { kind: "sale", id: "n1", targetShiftId: "SHF-NEXT", afterClose: true },
      { kind: "sale", id: "n2", targetShiftId: "SHF-NEXT", afterClose: true },
      { kind: "sale", id: "n3", targetShiftId: "SHF-NEXT", afterClose: true },
      { kind: "cash-movement", id: cash.id, targetShiftId: "SHF-NEXT", afterClose: true },
    ],
  })
  assert.equal(applyShiftReconcileToOutbox(outbox, moved).items.length, 2)
  const waiting = result({ decision: "master-wins", status: "awaiting-target" })
  const kept = applyShiftReconcileToOutbox(outbox, waiting)
  assert.equal(kept.items.length, outbox.length)
  assert.equal(kept.delivered.length, 0)
  const state = nextShiftReconcileState({}, S, waiting, NOW)
  assert.equal(state[S].holdItems, true, "items wait for the open shift")
  assert.equal(state[S].syncedAt, undefined)
  assert.ok(localClosingFromResult(waiting), "slave follows master's figures")
})

ok("(d) needs-review: nothing removed, nothing closed locally", () => {
  const r = result({ decision: "needs-review", status: "needs-review" })
  assert.equal(applyShiftReconcileToOutbox(outbox, r).items.length, outbox.length)
  assert.equal(localClosingFromResult(r), null)
  assert.equal(nextShiftReconcileState({}, S, r, NOW)[S].holdItems, true)
})

ok("(e) applying the same ack twice changes nothing more", () => {
  const r = result({ confirmedSaleIds: ["n1"], confirmedMovementIds: [] })
  const once = applyShiftReconcileToOutbox(outbox, r).items
  const twice = applyShiftReconcileToOutbox(once, r)
  assert.deepEqual(twice.items, once)
  assert.equal(twice.delivered.length, 0)
})

ok("(g) no item lost: kept + delivered = before, delivered ⊆ confirmed by master", () => {
  const r = result({ confirmedSaleIds: ["n2"], relocated: [{ kind: "sale", id: "n3", targetShiftId: "SHF-NEXT", afterClose: true }] })
  const { items, delivered } = applyShiftReconcileToOutbox(outbox, r)
  assert.equal(items.length + delivered.length, outbox.length)
  for (const d of delivered) {
    if (d.kind === "sale") assert.ok(["n2", "n3"].includes(d.sale.id))
  }
  assert.ok(items.some((i) => i.kind === "sale" && i.sale.id === "n1"), "unconfirmed receipt stays queued")
})

ok("noop: state cleared, prune keeps open items", () => {
  const states = markShiftReconcilePending({}, S, { holdItems: true, reason: "x", now: NOW })
  assert.deepEqual(nextShiftReconcileState(states, S, result({ decision: "noop", status: "noop" }), NOW), {})
  const old = nextShiftReconcileState({}, S, result({ ackAt: "2026-11-01T00:00:00.000Z" }), "2026-11-01T00:00:00.000Z")
  assert.deepEqual(pruneShiftReconcileStates(old, Date.parse(NOW)), {})
  assert.ok(pruneShiftReconcileStates(states, Date.parse(NOW))[S])
})

console.log(`pos-shift-reconcile self-check: ${n} lulus`)
