/**
 * Pemulihan shift register (storage perangkat direset saat shift master masih
 * terbuka). Modul murni agar bisa diuji `scripts/pos-cash-self-check.ts`.
 */

type ShiftBoundItem =
  | { kind: "sale"; sale: { shiftId: string | null } }
  | { kind: "cash-movement"; movement: { shiftId: string } }
  | { kind: "shift-close"; shiftId: string }
  | { kind: "sale-status"; refundShiftId?: string }
  | { kind: "sale-return"; payload: { refundShiftId?: string } }
  | { kind: "shift-open"; shift: { id: string } }

/** Ganti shiftId lokal → id shift master pada item outbox (mutasi in-place). */
export function remapOutboxShiftId<T extends ShiftBoundItem>(items: T[], from: string, to: string): number {
  let changed = 0
  for (const item of items as ShiftBoundItem[]) {
    if (item.kind === "sale" && item.sale.shiftId === from) {
      item.sale = { ...item.sale, shiftId: to }
      changed += 1
    } else if (item.kind === "cash-movement" && item.movement.shiftId === from) {
      item.movement = { ...item.movement, shiftId: to }
      changed += 1
    } else if (item.kind === "shift-close" && item.shiftId === from) {
      item.shiftId = to
      changed += 1
    } else if (item.kind === "sale-status" && item.refundShiftId === from) {
      item.refundShiftId = to
      changed += 1
    } else if (item.kind === "sale-return" && item.payload.refundShiftId === from) {
      item.payload = { ...item.payload, refundShiftId: to }
      changed += 1
    }
  }
  return changed
}

/**
 * Put a shift's open in the queue before its first item (receipt / cash / correction / close) when
 * it is missing. Idempotent: an open already queued leaves the queue unchanged.
 */
export function queueShiftOpenFirst<T extends ShiftBoundItem>(items: readonly T[], open: T & { kind: "shift-open" }): T[] {
  const id = open.shift.id
  if (items.some((item) => item.kind === "shift-open" && item.shift.id === id)) return [...items]
  const boundTo = (item: ShiftBoundItem): boolean =>
    (item.kind === "sale" && item.sale.shiftId === id) ||
    (item.kind === "cash-movement" && item.movement.shiftId === id) ||
    (item.kind === "shift-close" && item.shiftId === id) ||
    (item.kind === "sale-status" && item.refundShiftId === id) ||
    (item.kind === "sale-return" && item.payload.refundShiftId === id)
  const at = items.findIndex((item) => boundTo(item))
  if (at < 0) return [...items, open]
  return [...items.slice(0, at), open, ...items.slice(at)]
}
