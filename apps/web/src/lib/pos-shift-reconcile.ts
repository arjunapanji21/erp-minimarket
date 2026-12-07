/**
 * Cashier (slave) side of the automatic shift reconcile — pure, Node-testable
 * (scripts/pos-shift-reconcile-self-check.ts). The master decides (backends/api/src/sync/
 * shift-reconcile.ts); this module only:
 * - tracks which shifts need a reconcile and whether their items must wait;
 * - builds the request (the slave's snapshot + full payloads it still holds);
 * - applies the master's answer (the ack) to the outbox without losing an item.
 * Storage, network and the POS screen live in pos-master-sync.ts.
 */

export const SHIFT_RECONCILE_REQUIRED_CODE = "SHIFT_RECONCILE_REQUIRED"

export type ShiftReconcileStatus = "pending" | "awaiting-target" | "needs-review" | "resolved" | "unsupported"

export type ShiftReconcileState = {
  shiftId: string
  status: ShiftReconcileStatus
  /** Items of this shift wait in the outbox (not sent to a shift the master closed). */
  holdItems: boolean
  detectedAt: string
  reason?: string
  decision?: string
  rule?: string
  targetShiftId?: string | null
  lastRunAt?: string
  /** Set only after the master's answer (ack): the shift is closed and synced on this PC. */
  syncedAt?: string
}

export type ShiftReconcileStates = Record<string, ShiftReconcileState>

/** Minimal outbox view (same shape as OutboxItem in pos-master-sync.ts). */
export type ReconcileOutboxItem =
  | { kind: "sale"; sale: ReconcileSalePayload }
  | { kind: "sale-status"; saleId: string; refundShiftId?: string }
  | { kind: "sale-return"; saleId: string; payload: { refundShiftId?: string } }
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
  reason?: string
  actorUsername?: string
}

export type ShiftReconcileRequestBody = {
  registerCode: string
  openingCash: number
  openedAt: string
  closing: { closedAt: string; countedCash: number | null; variance: number | null } | null
  sales: Array<{ id: string; saleNo: string; total: number; status: string; paidCash: boolean; completedAt: string }>
  cashMovements: Array<{ id: string; kind: "cash-in" | "cash-out"; amount: number; at: string; reason: string; actorUsername: string }>
  pendingSales: ReconcileSalePayload[]
  pendingCorrections: number
}

export type ShiftReconcileResponse = {
  shiftId: string
  decision: "noop" | "in-sync" | "slave-wins" | "master-wins" | "needs-review"
  status: "noop" | "resolved" | "awaiting-target" | "needs-review"
  rule: string
  targetShiftId: string | null
  relocated: Array<{ kind: "sale" | "cash-movement"; id: string; targetShiftId: string; afterClose: boolean }>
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

/** Shift an outbox item is bound to (drawer of a sale / cash movement / close). */
export function reconcileShiftIdOf(item: ReconcileOutboxItem): string {
  if (item.kind === "sale") return item.sale.shiftId ?? ""
  if (item.kind === "cash-movement") return item.movement.shiftId
  if (item.kind === "shift-close") return item.shiftId
  return ""
}

/**
 * Failure that means "the master closed this shift": a reconcile must decide where the item goes.
 * `holdItems` only when the master itself asked for the reconcile (it supports the endpoint); an
 * older master keeps its late-offline acceptance, so nothing is held there.
 */
export function shiftReconcileTrigger(
  kind: ReconcileOutboxItem["kind"],
  failure: { status: number | null; message: string; code?: string | null },
): { holdItems: boolean } | null {
  if (kind !== "sale" && kind !== "cash-movement" && kind !== "shift-close") return null
  if (failure.code === SHIFT_RECONCILE_REQUIRED_CODE) return { holdItems: true }
  if (failure.status === 409 && /shift sudah tertutup/i.test(failure.message)) return { holdItems: false }
  return null
}

export function markShiftReconcilePending(
  states: ShiftReconcileStates,
  shiftId: string,
  input: { holdItems: boolean; reason: string; now: string },
): ShiftReconcileStates {
  if (!shiftId) return states
  const prev = states[shiftId]
  // A decided-but-waiting shift keeps its state; the scheduled run retries it.
  if (prev && (prev.status === "awaiting-target" || prev.status === "needs-review")) return states
  if (prev && prev.status === "pending" && (prev.holdItems || !input.holdItems)) return states
  return {
    ...states,
    [shiftId]: {
      shiftId,
      status: "pending",
      holdItems: input.holdItems || Boolean(prev?.status === "pending" && prev.holdItems),
      detectedAt: prev?.status === "pending" ? prev.detectedAt : input.now,
      reason: input.reason,
    },
  }
}

/** True when an outbox item must wait for its shift's reconcile (never dropped, never sent). */
export function shiftReconcileHolds(states: ShiftReconcileStates, item: ReconcileOutboxItem): boolean {
  const shiftId = reconcileShiftIdOf(item)
  if (!shiftId) return false
  const state = states[shiftId]
  return Boolean(state && state.holdItems && state.status !== "resolved" && state.status !== "unsupported")
}

/** Shifts the scheduled job should (re)run now. */
export function shiftReconcileDue(states: ShiftReconcileStates, nowMs: number): string[] {
  const out: string[] = []
  for (const state of Object.values(states)) {
    const last = Date.parse(state.lastRunAt ?? "") || 0
    const waitMs =
      state.status === "pending"
        ? 30_000
        : state.status === "awaiting-target"
          ? 2 * 60_000
          : state.status === "needs-review"
            ? 15 * 60_000
            : state.status === "unsupported"
              ? 6 * 3_600_000
              : Number.POSITIVE_INFINITY
    if (nowMs - last >= waitMs) out.push(state.shiftId)
  }
  return out.sort()
}

type LocalSale = ReconcileSalePayload
type LocalShift = {
  id: string
  openingCash: number
  openedAt: string
  closing: { closedAt: string; countedCash: number | null; variance: number | null } | null
}

/**
 * The slave's snapshot of one shift: every local sale / cash movement of the shift plus the full
 * payloads it still has to deliver (outbox + dead letters), so the master can apply them in one go.
 */
export function buildShiftReconcileRequest(input: {
  shift: LocalShift
  registerCode: string
  localSales: readonly LocalSale[]
  localMovements: readonly ReconcileMovementPayload[]
  outbox: readonly ReconcileOutboxItem[]
}): ShiftReconcileRequestBody {
  const shiftId = input.shift.id
  const sales = new Map<string, LocalSale>()
  for (const sale of input.localSales) if (sale.shiftId === shiftId) sales.set(sale.id, sale)
  const pendingSales = new Map<string, LocalSale>()
  const movements = new Map<string, ReconcileMovementPayload>()
  for (const m of input.localMovements) if (m.shiftId === shiftId) movements.set(m.id, m)
  let pendingCorrections = 0
  for (const item of input.outbox) {
    if (item.kind === "sale" && item.sale.shiftId === shiftId) {
      pendingSales.set(item.sale.id, item.sale)
      if (!sales.has(item.sale.id)) sales.set(item.sale.id, item.sale)
    } else if (item.kind === "cash-movement" && item.movement.shiftId === shiftId) {
      if (!movements.has(item.movement.id)) movements.set(item.movement.id, item.movement)
    }
  }
  for (const item of input.outbox) {
    if (item.kind !== "sale-status" && item.kind !== "sale-return") continue
    const refundShift = item.kind === "sale-status" ? item.refundShiftId : item.payload.refundShiftId
    if (refundShift === shiftId || sales.has(item.saleId)) pendingCorrections += 1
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
    cashMovements: [...movements.values()].map((m) => ({
      id: m.id,
      kind: m.kind,
      amount: Number(m.amount) || 0,
      at: m.at,
      reason: m.reason ?? "",
      actorUsername: m.actorUsername ?? "",
    })),
    pendingSales: [...pendingSales.values()],
    pendingCorrections,
  }
}

/**
 * Apply the master's ack to the outbox. Only a "resolved" answer removes items, and only those the
 * master confirmed it holds (in the shift or moved). Everything else stays queued.
 */
export function applyShiftReconcileToOutbox<T extends ReconcileOutboxItem>(
  items: readonly T[],
  result: ShiftReconcileResponse,
): { items: T[]; delivered: T[] } {
  if (result.status !== "resolved") return { items: [...items], delivered: [] }
  const sales = new Set([...result.confirmedSaleIds, ...result.relocated.filter((r) => r.kind === "sale").map((r) => r.id)])
  const moves = new Set([
    ...result.confirmedMovementIds,
    ...result.relocated.filter((r) => r.kind === "cash-movement").map((r) => r.id),
  ])
  const keep: T[] = []
  const delivered: T[] = []
  for (const item of items) {
    const done =
      (item.kind === "sale" && sales.has(item.sale.id)) ||
      (item.kind === "cash-movement" && moves.has(item.movement.id)) ||
      // The master holds the final close of this shift; resending it would only fail.
      (item.kind === "shift-close" && item.shiftId === result.shiftId)
    if (done) delivered.push(item)
    else keep.push(item)
  }
  return { items: keep, delivered }
}

/** New state after the master's answer. `syncedAt` only on a resolved answer (= ack). */
export function nextShiftReconcileState(
  states: ShiftReconcileStates,
  shiftId: string,
  result: ShiftReconcileResponse,
  now: string,
): ShiftReconcileStates {
  const prev = states[shiftId]
  const base = { shiftId, detectedAt: prev?.detectedAt ?? now, lastRunAt: now, decision: result.decision, rule: result.rule }
  if (result.status === "noop") {
    const next = { ...states }
    delete next[shiftId]
    return next
  }
  if (result.status === "resolved") {
    return { ...states, [shiftId]: { ...base, status: "resolved", holdItems: false, targetShiftId: result.targetShiftId, syncedAt: result.ackAt || now } }
  }
  return { ...states, [shiftId]: { ...base, status: result.status, holdItems: true, targetShiftId: result.targetShiftId } }
}

/** Keep the state map small: resolved entries older than `keepMs` are dropped. */
export function pruneShiftReconcileStates(states: ShiftReconcileStates, nowMs: number, keepMs = 7 * 86_400_000): ShiftReconcileStates {
  const next: ShiftReconcileStates = {}
  for (const [id, state] of Object.entries(states)) {
    const at = Date.parse(state.syncedAt ?? state.lastRunAt ?? state.detectedAt) || nowMs
    if (state.status === "resolved" && nowMs - at > keepMs) continue
    next[id] = state
  }
  return next
}

/** Local closing the cashier PC adopts (the winner's figures, from the master's answer). */
export function localClosingFromResult(
  result: ShiftReconcileResponse,
): { closedAt: string; countedCash: number | null; expectedCash: number; variance: number | null; closedBy: string } | null {
  if (result.status !== "resolved" && result.status !== "awaiting-target") return null
  const c = result.masterClosing
  if (!c) return null
  return {
    closedAt: c.closedAt,
    countedCash: c.countedCash,
    expectedCash: c.expectedCash,
    variance: c.variance,
    closedBy: c.closedByUsername || "rekonsiliasi",
  }
}
