/**
 * Replay rules for the POS outbox (pure, Node-testable: scripts/pos-outbox-failure-log-self-check.ts).
 *
 * - `orderOutboxForReplay`: send order that keeps every shift's items before its close and the
 *   close before the next shift.
 * - `outboxFailureScope`: whether a failed item stops the whole queue or only itself.
 * - `OutboxHoldTracker`: which later items must wait for a held item.
 *
 * Nothing here drops an item: held items stay in the outbox and are retried later.
 */
import type { OutboxFailureHandling, OutboxFailureReason, OutboxItemKindName } from "@/lib/pos-outbox-failure-log"

/** Minimal structural view of an outbox item (see `OutboxItem` in pos-master-sync.ts). */
export type OutboxItemRef =
  | { kind: "sale"; sale: { id: string; saleNo?: string; shiftId?: string | null } }
  | { kind: "sale-status"; saleId: string; refundShiftId?: string }
  | { kind: "sale-return"; saleId: string; payload: { id: string; refundShiftId?: string } }
  | { kind: "cash-movement"; movement: { id: string; shiftId: string } }
  | { kind: "shift-open"; shift: { id: string } }
  | { kind: "shift-close"; shiftId: string }

export function outboxShiftIdOf(item: OutboxItemRef): string {
  if (item.kind === "sale") return item.sale.shiftId ?? ""
  if (item.kind === "cash-movement") return item.movement.shiftId
  if (item.kind === "shift-open") return item.shift.id
  if (item.kind === "shift-close") return item.shiftId
  return ""
}

/** Human id of the item (sale number when known, otherwise the record id). */
export function outboxItemLabelId(item: OutboxItemRef): string {
  if (item.kind === "sale") return item.sale.saleNo || item.sale.id
  if (item.kind === "sale-status" || item.kind === "sale-return") return item.saleId
  if (item.kind === "cash-movement") return item.movement.id
  if (item.kind === "shift-open") return item.shift.id
  return item.shiftId
}

/**
 * A shift close must not precede items of the same shift (the master would treat them as late),
 * and must not move behind the next shift's items either: a later `shift-open` sent while the
 * previous shift is still open on the master is rejected (REGISTER_SHIFT_OPEN) and either holds
 * the queue forever (other cashier — the close sits behind it) or merges the new shift into the
 * old one (same cashier).
 *
 * Rule: the close keeps its own position; items of that shift found after it (re-queued dead
 * letters, reconciled old receipts) are moved to just before it. Only the latest close per shift
 * is kept (same as before). Everything else keeps its original order.
 */
export function orderOutboxForReplay<T extends OutboxItemRef>(items: readonly T[]): T[] {
  const closeAt = new Map<string, number>()
  items.forEach((item, index) => {
    if (item.kind === "shift-close") closeAt.set(item.shiftId, index)
  })
  if (closeAt.size === 0) return [...items]
  const late = new Map<string, T[]>()
  items.forEach((item, index) => {
    if (item.kind === "shift-close") return
    const shiftId = outboxShiftIdOf(item)
    const at = shiftId ? closeAt.get(shiftId) : undefined
    if (at !== undefined && index > at) late.set(shiftId, [...(late.get(shiftId) ?? []), item])
  })
  const out: T[] = []
  items.forEach((item, index) => {
    if (item.kind === "shift-close") {
      if (closeAt.get(item.shiftId) !== index) return
      out.push(...(late.get(item.shiftId) ?? []), item)
      return
    }
    const shiftId = outboxShiftIdOf(item)
    const at = shiftId ? closeAt.get(shiftId) : undefined
    if (at !== undefined && index > at) return
    out.push(item)
  })
  return out
}

/**
 * How far a non-permanent failure stops the queue:
 * - `network`: master not reachable / not answering → stop the flush, back off globally.
 * - `blocked`: stop the rest of the queue (shift lifecycle order matters, or the whole server
 *   is not ready); the item stays first.
 * - `held`: keep only this item (and what depends on it) waiting; later independent items continue.
 *
 * A failing shift open/close keeps everything after it waiting (see `orderOutboxForReplay`).
 * The one exception is "Shift sudah tertutup" on a close: the master says that shift is already
 * closed, so later shifts cannot collide with it.
 */
export function outboxFailureScope(
  kind: OutboxItemKindName,
  reason: OutboxFailureReason,
): Exclude<OutboxFailureHandling, "dead"> {
  if (reason === "network" || reason === "timeout") return "network"
  if (
    reason === "gateway" ||
    reason === "device-revoked" ||
    reason === "login-required" ||
    reason === "pin-locked" ||
    reason === "shift-conflict" ||
    reason === "license-readonly"
  ) {
    return "blocked"
  }
  if (kind === "shift-open") return "blocked"
  if (kind === "shift-close") return reason === "shift-closed" ? "held" : "blocked"
  return "held"
}

/**
 * Tracks items held back in one flush so their dependents also wait (no reordering that the
 * master would turn into a 404 dead letter or a wrong shift total):
 * - void/refund/return wait for their sale and for an earlier correction of the same sale;
 * - a shift close waits for every held sale / cash movement / correction of that shift.
 * A close that must wait also stops the rest of the queue (caller), like a failing close.
 */
export class OutboxHoldTracker {
  private readonly sales = new Set<string>()
  private readonly shifts = new Set<string>()
  /** A held correction without a known drawer shift: every later close waits. */
  private anyShift = false
  held = 0

  mustWait(item: OutboxItemRef): boolean {
    if (item.kind === "sale-status" || item.kind === "sale-return") return this.sales.has(item.saleId)
    if (item.kind === "shift-close") return this.anyShift || this.shifts.has(item.shiftId)
    return false
  }

  hold(item: OutboxItemRef): void {
    this.held += 1
    if (item.kind === "sale") {
      this.sales.add(item.sale.id)
      if (item.sale.shiftId) this.shifts.add(item.sale.shiftId)
    } else if (item.kind === "sale-status" || item.kind === "sale-return") {
      this.sales.add(item.saleId)
      const refundShift = item.kind === "sale-status" ? item.refundShiftId : item.payload.refundShiftId
      if (refundShift) this.shifts.add(refundShift)
      else this.anyShift = true
    } else if (item.kind === "cash-movement") {
      this.shifts.add(item.movement.shiftId)
    }
  }
}
