/**
 * Cashier (slave) side of the shift reconcile — pure, Node-testable
 * (scripts/pos-shift-reconcile-self-check.ts). The master compares and stores a read-only report
 * (backends/api/src/sync/shift-reconcile.ts); this module only:
 * - tracks which shifts need a comparison (a 409 "Shift sudah tertutup", or a shift the master
 *   closed while this PC still has it);
 * - builds the request (this PC's snapshot of the shift);
 * - applies the master's answer: only when both sides are equal does this PC close its copy and
 *   mark it synced (after the ack). Otherwise nothing changes here — no item is moved, held or
 *   dropped; a supervisor reviews the report on Pengecualian POS.
 */

export type ShiftReconcileStatus = "pending" | "needs-review" | "resolved" | "unsupported"

export type ShiftReconcileState = {
  shiftId: string
  status: ShiftReconcileStatus
  detectedAt: string
  reason?: string
  decision?: string
  rule?: string
  lastRunAt?: string
  /** Set only after the master's answer (ack) said both sides are equal. */
  syncedAt?: string
}

export type ShiftReconcileStates = Record<string, ShiftReconcileState>

/** Minimal outbox view (same shape as OutboxItem in pos-master-sync.ts). */
export type ReconcileOutboxItem =
  | { kind: "sale"; sale: ReconcileSalePayload }
  | { kind: "sale-status"; saleId: string }
  | { kind: "sale-return"; saleId: string }
  | { kind: "cash-movement"; movement: ReconcileMovementPayload }
  | { kind: "shift-open"; shift: { id: string } }
  | { kind: "shift-close"; shiftId: string }

export type ReconcileSalePayload = {
  id: string
  saleNo: string
  shiftId: string | null
  total: number
  status: string
  paymentMethod: string
  completedAt: string
}

export type ReconcileMovementPayload = {
  id: string
  shiftId: string
  kind: "cash-in" | "cash-out"
  amount: number
  at: string
}

export type ShiftReconcileRequestBody = {
  registerCode: string
  openingCash: number
  openedAt: string
  closing: { closedAt: string; countedCash: number | null; variance: number | null; expectedCash: number | null } | null
  sales: Array<{ id: string; saleNo: string; total: number; status: string; paidCash: boolean; completedAt: string }>
  cashMovements: Array<{ id: string; kind: "cash-in" | "cash-out"; amount: number; at: string }>
}

export type ShiftReconcileResponse = {
  shiftId: string
  decision: "noop" | "in-sync" | "different"
  status: "noop" | "resolved" | "needs-review"
  rule: string
  confirmedSaleIds: string[]
  confirmedMovementIds: string[]
  masterClosing: {
    closedAt: string
    closedByUsername: string
    openingCash: number
    countedCash: number | null
    expectedCash: number
    variance: number | null
  } | null
  ackAt: string
}

/** Shift an outbox item is bound to. */
export function reconcileShiftIdOf(item: ReconcileOutboxItem): string {
  if (item.kind === "sale") return item.sale.shiftId ?? ""
  if (item.kind === "cash-movement") return item.movement.shiftId
  if (item.kind === "shift-close") return item.shiftId
  return ""
}

/** A master answer meaning "this shift is already closed here" → compare the shift. */
export function isShiftClosedRejection(kind: ReconcileOutboxItem["kind"], failure: { status: number | null; message: string }): boolean {
  if (kind !== "sale" && kind !== "cash-movement" && kind !== "shift-close") return false
  return failure.status === 409 && /shift sudah tertutup/i.test(failure.message)
}

export function markShiftReconcilePending(
  states: ShiftReconcileStates,
  shiftId: string,
  input: { reason: string; now: string },
): ShiftReconcileStates {
  if (!shiftId) return states
  const prev = states[shiftId]
  if (prev && (prev.status === "pending" || prev.status === "needs-review")) return states
  return { ...states, [shiftId]: { shiftId, status: "pending", detectedAt: input.now, reason: input.reason } }
}

/** Shifts the scheduled job should (re)compare now. */
export function shiftReconcileDue(states: ShiftReconcileStates, nowMs: number): string[] {
  const out: string[] = []
  for (const state of Object.values(states)) {
    const last = Date.parse(state.lastRunAt ?? "") || 0
    const waitMs =
      state.status === "pending"
        ? 30_000
        : state.status === "needs-review"
          ? 15 * 60_000
          : state.status === "unsupported"
            ? 6 * 3_600_000
            : Number.POSITIVE_INFINITY
    if (nowMs - last >= waitMs) out.push(state.shiftId)
  }
  return out.sort()
}

type LocalShift = {
  id: string
  openingCash: number
  openedAt: string
  closing: ShiftReconcileRequestBody["closing"]
}

/** This PC's snapshot of one shift: local sales / cash plus what is still queued for the master. */
export function buildShiftReconcileRequest(input: {
  shift: LocalShift
  registerCode: string
  localSales: readonly ReconcileSalePayload[]
  localMovements: readonly ReconcileMovementPayload[]
  outbox: readonly ReconcileOutboxItem[]
}): ShiftReconcileRequestBody {
  const shiftId = input.shift.id
  const sales = new Map<string, ReconcileSalePayload>()
  for (const sale of input.localSales) if (sale.shiftId === shiftId) sales.set(sale.id, sale)
  const movements = new Map<string, ReconcileMovementPayload>()
  for (const m of input.localMovements) if (m.shiftId === shiftId) movements.set(m.id, m)
  for (const item of input.outbox) {
    if (item.kind === "sale" && item.sale.shiftId === shiftId && !sales.has(item.sale.id)) sales.set(item.sale.id, item.sale)
    if (item.kind === "cash-movement" && item.movement.shiftId === shiftId && !movements.has(item.movement.id)) {
      movements.set(item.movement.id, item.movement)
    }
  }
  return {
    registerCode: input.registerCode,
    openingCash: Number(input.shift.openingCash) || 0,
    openedAt: input.shift.openedAt,
    closing: input.shift.closing,
    sales: [...sales.values()].map((s) => ({
      id: s.id,
      saleNo: s.saleNo,
      total: Number(s.total) || 0,
      status: s.status || "completed",
      paidCash: (s.paymentMethod || "cash") === "cash",
      completedAt: s.completedAt,
    })),
    cashMovements: [...movements.values()].map((m) => ({ id: m.id, kind: m.kind, amount: Number(m.amount) || 0, at: m.at })),
  }
}

/**
 * Apply the master's ack to the outbox. Only a "resolved" (equal) answer removes items: those the
 * master confirmed it holds, and the now-pointless close of that shift. Nothing else is touched.
 */
export function applyShiftReconcileToOutbox<T extends ReconcileOutboxItem>(
  items: readonly T[],
  result: ShiftReconcileResponse,
): { items: T[]; delivered: T[] } {
  if (result.status !== "resolved") return { items: [...items], delivered: [] }
  const sales = new Set(result.confirmedSaleIds)
  const moves = new Set(result.confirmedMovementIds)
  const keep: T[] = []
  const delivered: T[] = []
  for (const item of items) {
    const done =
      (item.kind === "sale" && sales.has(item.sale.id)) ||
      (item.kind === "cash-movement" && moves.has(item.movement.id)) ||
      (item.kind === "shift-close" && item.shiftId === result.shiftId && result.masterClosing !== null)
    if (done) delivered.push(item)
    else keep.push(item)
  }
  return { items: keep, delivered }
}

/** New state after the master's answer. `syncedAt` only on an equal (resolved) answer = ack. */
export function nextShiftReconcileState(
  states: ShiftReconcileStates,
  shiftId: string,
  result: ShiftReconcileResponse,
  now: string,
): ShiftReconcileStates {
  const prev = states[shiftId]
  if (result.status === "noop") {
    const next = { ...states }
    delete next[shiftId]
    return next
  }
  const base = { shiftId, detectedAt: prev?.detectedAt ?? now, lastRunAt: now, decision: result.decision, rule: result.rule }
  if (result.status === "resolved") return { ...states, [shiftId]: { ...base, status: "resolved", syncedAt: result.ackAt || now } }
  return { ...states, [shiftId]: { ...base, status: "needs-review" } }
}

export function pruneShiftReconcileStates(states: ShiftReconcileStates, nowMs: number, keepMs = 7 * 86_400_000): ShiftReconcileStates {
  const next: ShiftReconcileStates = {}
  for (const [id, state] of Object.entries(states)) {
    const at = Date.parse(state.syncedAt ?? state.lastRunAt ?? state.detectedAt) || nowMs
    if (state.status === "resolved" && nowMs - at > keepMs) continue
    next[id] = state
  }
  return next
}

/** Closing this PC adopts — only for an equal (resolved) answer of a shift the master closed. */
export function localClosingFromResult(
  result: ShiftReconcileResponse,
): { closedAt: string; countedCash: number | null; expectedCash: number; variance: number | null; closedBy: string } | null {
  if (result.status !== "resolved" || !result.masterClosing) return null
  const c = result.masterClosing
  return { closedAt: c.closedAt, countedCash: c.countedCash, expectedCash: c.expectedCash, variance: c.variance, closedBy: c.closedByUsername || "rekonsiliasi" }
}
