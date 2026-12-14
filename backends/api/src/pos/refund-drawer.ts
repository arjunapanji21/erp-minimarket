/**
 * Which cash drawer (shift) pays a refund / void / line return.
 *
 * Cash leaves the drawer of the shift that is open on the paying PC at the moment of the return,
 * not the drawer of the original sale. Pure helpers, shared by the live path (PosService) and the
 * one-click repair of returns recorded before this rule (system/return-drawer-repair.ts).
 */
import type { EntityRow } from "../database";

/**
 * Refund paid in cash? Old documents without `refundMethod` follow the sale's payment method.
 * "exchange" (tukar barang) settles through the drawer like cash: the return amount pays part of
 * the new receipt (a cash sale in the same drawer), so the drawer only moves by the difference.
 */
export function isCashRefund(refundMethod: unknown, paidCash: boolean): boolean {
  if (refundMethod === "cash" || refundMethod === "exchange") return true;
  if (refundMethod === "original") return paidCash;
  return paidCash;
}

function ms(value: unknown): number {
  const n = Date.parse(String(value ?? ""));
  return Number.isFinite(n) ? n : Number.NaN;
}

/** Shift belongs to this device (also after a re-pair, see PosService.assertShiftOwnership). */
function ownedBy(shift: EntityRow, deviceId: string): boolean {
  if (String(shift.deviceId ?? "") === deviceId) return true;
  return Array.isArray(shift.previousDeviceIds) && shift.previousDeviceIds.map(String).includes(deviceId);
}

/** Shift was open at `atMs` (opened before, not closed yet or closed after). */
export function wasOpenAt(shift: EntityRow, atMs: number): boolean {
  if (shift.deletedAt) return false;
  const opened = ms(shift.openedAt ?? shift.createdAt);
  if (!Number.isFinite(opened) || opened > atMs) return false;
  if (shift.status === "open") return true;
  const closed = ms(shift.closedAt);
  return Number.isFinite(closed) && closed >= atMs;
}

/**
 * The single shift of `deviceId` that was open at `at`. Several candidates (overlapping shifts
 * on one PC) = ambiguous: nothing is guessed, the caller leaves the record for manual review.
 */
export function pickDrawerShift(
  shifts: EntityRow[],
  input: { deviceId: string; at: string; registerCode?: string | null },
): { shift: EntityRow | null; ambiguous: boolean } {
  const atMs = ms(input.at);
  if (!input.deviceId || !Number.isFinite(atMs)) return { shift: null, ambiguous: false };
  let candidates = shifts.filter((s) => ownedBy(s, input.deviceId) && wasOpenAt(s, atMs));
  if (candidates.length > 1 && input.registerCode) {
    const sameRegister = candidates.filter((s) => String(s.registerCode ?? "") === input.registerCode);
    if (sameRegister.length > 0) candidates = sameRegister;
  }
  if (candidates.length === 1) return { shift: candidates[0], ambiguous: false };
  return { shift: null, ambiguous: candidates.length > 1 };
}
