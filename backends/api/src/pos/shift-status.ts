/**
 * Status of shifts the master created itself from an offline receipt (`offlineReplay`). Such a
 * shift was never counted: it must not look closed with a zero variance. Pure helpers.
 */
import type { EntityRow } from "../database";

/** Created automatically from an offline receipt; waits for the cashier's count (or open). */
export const SHIFT_NEEDS_COUNT = "needs-count";

/**
 * Rows written before this status existed: auto-created as "closed" at sync time with no count and
 * no server close figures (closeShift always writes `serverCashSales`). Read as "needs-count";
 * the stored row is not rewritten.
 */
export function isLegacyUncountedAutoShift(row: EntityRow | null | undefined): boolean {
  return Boolean(
    row &&
      row.offlineReplay === true &&
      row.status === "closed" &&
      row.serverCashSales === undefined &&
      (row.countedCash === undefined || row.countedCash === null),
  );
}

/** Not counted yet: new needs-count rows and legacy auto-closed rows. */
export function isUncountedAutoShift(row: EntityRow | null | undefined): boolean {
  return Boolean(row && (row.status === SHIFT_NEEDS_COUNT || isLegacyUncountedAutoShift(row)));
}

/** Shift as shown to clients: an uncounted auto shift never reads as closed / counted. */
export function presentShift(row: EntityRow): EntityRow {
  if (!isUncountedAutoShift(row)) return row;
  const legacy = row.status !== SHIFT_NEEDS_COUNT;
  return {
    ...row,
    status: SHIFT_NEEDS_COUNT,
    needsCount: true,
    countedCash: null,
    variance: null,
    expectedCash: null,
    // The legacy close time was the sync time, not a real close.
    closedAt: legacy ? null : row.closedAt ?? null,
    ...(legacy ? { syncClosedAt: row.closedAt ?? null } : {}),
  };
}

/** Client-supplied event time (offline open / close): accepted only within sane bounds. */
export function clientEventTime(value: unknown, nowMs: number, notBefore?: unknown): string | null {
  const at = Date.parse(typeof value === "string" ? value : "");
  if (!Number.isFinite(at)) return null;
  if (at > nowMs + 10 * 60_000) return null; // clock far ahead
  if (at < nowMs - 30 * 86_400_000) return null; // older than any offline window
  const floor = Date.parse(typeof notBefore === "string" ? notBefore : "");
  if (Number.isFinite(floor) && at < floor - 60_000) return null;
  return new Date(at).toISOString();
}
