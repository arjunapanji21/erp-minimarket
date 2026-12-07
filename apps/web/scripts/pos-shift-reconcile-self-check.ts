/**
 * Cashier side of the shift reconcile (pure). Jalankan: node scripts/pos-shift-reconcile-self-check.ts
 * Rules: nothing is moved or dropped; only an equal shift is closed + marked synced after the ack.
 */
import assert from "node:assert/strict"
import {
  applyShiftReconcileToOutbox,
  buildShiftReconcileRequest,
  isShiftClosedRejection,
  localClosingFromResult,
  markShiftReconcilePending,
  nextShiftReconcileState,
  pruneShiftReconcileStates,
  reconcileShiftIdOf,
  shiftReconcileDue,
  type ReconcileOutboxItem,
  type ShiftReconcileResponse,
} from "../src/lib/pos-shift-reconcile.ts"
import { queueShiftOpenFirst } from "../src/lib/pos-shift-recovery.ts"

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log("  ✓", name)
}

const NOW = "2026-12-07T08:00:00.000Z"
const S = "SH-1"
const sale = (id: string, total: number, shiftId = S) => ({
  id, saleNo: id.toUpperCase(), shiftId, total, status: "completed", paymentMethod: "cash", completedAt: "2026-12-07T02:00:00.000Z",
})
const cash = { id: "CASH-1", shiftId: S, kind: "cash-in" as const, amount: 20_000, at: "2026-12-07T01:00:00.000Z" }
const outbox: ReconcileOutboxItem[] = [
  { kind: "sale", sale: sale("n1", 10_000) },
  { kind: "cash-movement", movement: cash },
  { kind: "shift-open", shift: { id: "SH-2" } },
  { kind: "sale", sale: sale("x1", 5_000, "SH-2") },
  { kind: "shift-close", shiftId: S },
]
const result = (over: Partial<ShiftReconcileResponse>): ShiftReconcileResponse => ({
  shiftId: S, decision: "in-sync", status: "resolved", rule: "sama", confirmedSaleIds: [], confirmedMovementIds: [],
  masterClosing: { closedAt: "2026-12-06T23:00:00.000Z", closedByUsername: "spv", openingCash: 100_000, countedCash: 130_000, expectedCash: 130_000, variance: 0 },
  ackAt: NOW, ...over,
})
const shiftsOf = (items: readonly ReconcileOutboxItem[]) => items.map((i) => `${i.kind}:${reconcileShiftIdOf(i)}`)

ok("trigger: 409 'Shift sudah tertutup' on sale / cash / close only", () => {
  assert.equal(isShiftClosedRejection("cash-movement", { status: 409, message: "HTTP 409 Shift sudah tertutup" }), true)
  assert.equal(isShiftClosedRejection("shift-open", { status: 409, message: "Shift sudah tertutup" }), false)
  assert.equal(isShiftClosedRejection("sale", { status: 500, message: "Shift sudah tertutup" }), false)
})

ok("due: pending soon, review recomputed calmly", () => {
  const states = markShiftReconcilePending({}, S, { reason: "409", now: NOW })
  assert.deepEqual(shiftReconcileDue(states, Date.parse(NOW)), [S])
  const review = nextShiftReconcileState(states, S, result({ decision: "different", status: "needs-review" }), NOW)
  assert.deepEqual(shiftReconcileDue(review, Date.parse(NOW) + 60_000), [])
  assert.deepEqual(shiftReconcileDue(review, Date.parse(NOW) + 16 * 60_000), [S])
})

ok("request: local + queued items of the shift only", () => {
  const body = buildShiftReconcileRequest({
    shift: { id: S, openingCash: 100_000, openedAt: "2026-12-06T08:00:00.000Z", closing: null },
    registerCode: "K2",
    localSales: [sale("a1", 7_000), sale("other", 1, "SH-0")],
    localMovements: [],
    outbox,
  })
  assert.deepEqual(body.sales.map((s) => s.id).sort(), ["a1", "n1"])
  assert.deepEqual(body.cashMovements.map((m) => m.id), ["CASH-1"])
})

ok("(a) different: no item moved, removed or re-pointed; nothing closed locally", () => {
  const r = result({ decision: "different", status: "needs-review" })
  const applied = applyShiftReconcileToOutbox(outbox, r)
  assert.deepEqual(applied.items, outbox)
  assert.deepEqual(shiftsOf(applied.items), shiftsOf(outbox))
  assert.equal(localClosingFromResult(r), null)
  assert.equal(nextShiftReconcileState({}, S, r, NOW)[S].syncedAt, undefined)
})

ok("equal: confirmed items leave the queue only after the ack, shift ids untouched", () => {
  const before = markShiftReconcilePending({}, S, { reason: "409", now: NOW })
  assert.equal(before[S].syncedAt, undefined)
  const r = result({ confirmedSaleIds: ["n1"], confirmedMovementIds: ["CASH-1"] })
  const { items, delivered } = applyShiftReconcileToOutbox(outbox, r)
  assert.deepEqual(shiftsOf(items), ["shift-open:", "sale:SH-2"])
  assert.equal(items.length + delivered.length, outbox.length, "nothing lost")
  for (const d of delivered) if (d.kind === "sale") assert.equal(d.sale.shiftId, S)
  const after = nextShiftReconcileState(before, S, r, NOW)
  assert.equal(after[S].syncedAt, NOW)
  assert.deepEqual(localClosingFromResult(r)?.countedCash, 130_000)
})

ok("(d) same ack twice changes nothing more", () => {
  const r = result({ confirmedSaleIds: ["n1"] })
  const once = applyShiftReconcileToOutbox(outbox, r).items
  const twice = applyShiftReconcileToOutbox(once, r)
  assert.deepEqual(twice.items, once)
  assert.equal(twice.delivered.length, 0)
})

ok("noop clears state; prune drops old resolved only", () => {
  const states = markShiftReconcilePending({}, S, { reason: "x", now: NOW })
  assert.deepEqual(nextShiftReconcileState(states, S, result({ decision: "noop", status: "noop" }), NOW), {})
  const old = nextShiftReconcileState({}, S, result({ ackAt: "2026-11-01T00:00:00.000Z" }), "2026-11-01T00:00:00.000Z")
  assert.deepEqual(pruneShiftReconcileStates(old, Date.parse(NOW)), {})
  assert.ok(pruneShiftReconcileStates(states, Date.parse(NOW))[S])
})

ok("offline-opened shift: open queued before its first item, once", () => {
  type Item = Parameters<typeof queueShiftOpenFirst>[0][number]
  const open = { kind: "shift-open" as const, shift: { id: "SH-OFF" } }
  const items: Item[] = [
    { kind: "sale", sale: { shiftId: "SH-PREV" } },
    { kind: "sale", sale: { shiftId: "SH-OFF" } },
    { kind: "cash-movement", movement: { shiftId: "SH-OFF" } },
  ]
  const once = queueShiftOpenFirst(items, open)
  assert.deepEqual(once.map((i) => i.kind), ["sale", "shift-open", "sale", "cash-movement"])
  assert.deepEqual(queueShiftOpenFirst(once, open), once, "idempotent")
  assert.deepEqual(queueShiftOpenFirst([], open).map((i) => i.kind), ["shift-open"], "no items yet → sent as open anyway")
})

console.log(`pos-shift-reconcile self-check: ${n} lulus`)
