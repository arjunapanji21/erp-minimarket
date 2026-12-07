/**
 * Shift reconcile between a cashier PC (slave) and the master — pure module (no storage, network or
 * clock). The I/O side lives in `pos/shift-reconcile-runner.ts` (master) and
 * `apps/web/src/lib/pos-shift-reconcile.ts` (cashier PC).
 *
 * Owner rules (revised):
 * - Every receipt and cash movement stays on the shift it was rung up on (shiftId never changes).
 * - Per shift — closed ("tutup") or hanging ("gantung": open, or closed on one side only) — the
 *   expected cash is recomputed from the COMPLETE data of both sides:
 *   opening cash + cash sales + cash in − cash out (late items included, flagged "terlambat"),
 *   and compared with the cash counted at close (or the last count of a hanging shift).
 * - A closed shift keeps its counted cash and its stored figures; the gap against the complete data
 *   is only reported ("selisih terhadap data lengkap") with the items causing it.
 * - Both sides equal → the cashier PC marks the shift closed and synced (after the master's ack).
 *   Otherwise nothing is changed: the report is stored (read-only), audited, and flagged for a
 *   supervisor on Pengecualian POS. Recomputing is idempotent.
 */

export type ReconcileSaleRef = {
  id: string;
  saleNo: string;
  total: number;
  status: string;
  paidCash: boolean;
  completedAt: string;
  /** Master only: when the master received it (late = after the shift was closed). */
  receivedAt?: string;
};

export type ReconcileMovementRef = {
  id: string;
  kind: "cash-in" | "cash-out";
  amount: number;
  at: string;
  receivedAt?: string;
};

export type ShiftClosing = {
  closedAt: string;
  countedCash: number | null;
  variance: number | null;
  /** Expected cash stored when the shift was closed (master: server figure). */
  expectedCash?: number | null;
};

export type ShiftSideSnapshot = {
  shiftId: string;
  registerCode: string;
  openingCash: number;
  openedAt: string;
  /** null = still open on this side. */
  closing: ShiftClosing | null;
  sales: ReconcileSaleRef[];
  cashMovements: ReconcileMovementRef[];
};

export type ShiftFigures = {
  saleCount: number;
  salesTotal: number;
  openingCash: number;
  cashSales: number;
  cashIn: number;
  cashOut: number;
  expectedCash: number;
  countedCash: number | null;
  variance: number | null;
};

export type ShiftDiffField =
  | "saleCount"
  | "salesTotal"
  | "openingCash"
  | "expectedCash"
  | "countedCash"
  | "variance"
  | "saleList"
  | "cashMovements";

export type ShiftComparison = {
  equal: boolean;
  diffs: ShiftDiffField[];
  slaveOnlySales: string[];
  masterOnlySales: string[];
  conflictingSales: string[];
  slaveOnlyMovements: string[];
  masterOnlyMovements: string[];
  conflictingMovements: string[];
};

export type ShiftState = "tutup" | "gantung" | "terbuka";

export type ReportItem = {
  kind: "sale" | "cash-movement";
  id: string;
  label: string;
  /** Effect on the drawer (cash sale / cash in > 0, cash out < 0, non-cash sale = 0). */
  cashEffect: number;
  at: string;
  source: "both" | "slave-only" | "master-only";
  /** Not part of the figures the shift was closed with. */
  late: boolean;
  /** Same id on both sides with different values (master value used). */
  conflict: boolean;
};

export type ShiftReconcileReport = {
  shiftId: string;
  registerCode: string;
  state: ShiftState;
  /** Where the counted cash comes from ("master" / "slave"), null = nobody counted yet. */
  countedFrom: "master" | "slave" | null;
  openingCash: number;
  countedCash: number | null;
  /** Expected cash of the data the shift was closed with (same formula as expectedFull). */
  expectedAtClose: number;
  /** Figures stored on the closed shift (never rewritten; shown for reference). */
  storedExpectedCash: number | null;
  storedVariance: number | null;
  /** Expected cash of the complete data (late items included). */
  expectedFull: number;
  varianceAtClose: number | null;
  varianceFull: number | null;
  /** expectedFull − expectedAtClose: the gap the late items cause. */
  gapVsComplete: number;
  saleCountFull: number;
  salesTotalFull: number;
  /** Items behind the gap (late) and conflicting items. */
  causes: ReportItem[];
  comparison: ShiftComparison;
};

export type ReconcileDecision = "noop" | "in-sync" | "different";
export type ReconcileStatus = "noop" | "resolved" | "needs-review";

export type ShiftReconcilePlan = {
  decision: ReconcileDecision;
  status: ReconcileStatus;
  rule: string;
  report: ShiftReconcileReport;
  /** The cashier PC closes its copy (only when both sides are equal, after the ack). */
  slaveClosesLocal: boolean;
};

const MONEY_EPSILON = 0.005;

function money(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function sameMoney(a: number | null, b: number | null): boolean {
  if (a === null || b === null) return a === b;
  return Math.abs(a - b) < MONEY_EPSILON;
}

/** Sales that count for the drawer (voided / refunded ones do not). */
function counted(sale: ReconcileSaleRef): boolean {
  return sale.status === "completed";
}

function saleCash(sale: ReconcileSaleRef): number {
  return counted(sale) && sale.paidCash ? money(sale.total) : 0;
}

function movementCash(m: ReconcileMovementRef): number {
  return m.kind === "cash-out" ? -money(m.amount) : money(m.amount);
}

/** Shift figures computed the same way for both sides (no formula drift). */
export function shiftFigures(side: ShiftSideSnapshot): ShiftFigures {
  let saleCount = 0;
  let salesTotal = 0;
  let cashSales = 0;
  for (const sale of side.sales) {
    if (!counted(sale)) continue;
    saleCount += 1;
    salesTotal += money(sale.total);
    cashSales += saleCash(sale);
  }
  let cashIn = 0;
  let cashOut = 0;
  for (const m of side.cashMovements) {
    if (m.kind === "cash-in") cashIn += money(m.amount);
    else if (m.kind === "cash-out") cashOut += money(m.amount);
  }
  const openingCash = money(side.openingCash);
  const expectedCash = money(openingCash + cashSales + cashIn - cashOut);
  const countedCash = side.closing && side.closing.countedCash !== null ? money(side.closing.countedCash) : null;
  return {
    saleCount,
    salesTotal: money(salesTotal),
    openingCash,
    cashSales: money(cashSales),
    cashIn: money(cashIn),
    cashOut: money(cashOut),
    expectedCash,
    countedCash,
    variance: countedCash === null ? null : money(countedCash - expectedCash),
  };
}

const saleSignature = (s: ReconcileSaleRef) => `${s.status}|${money(s.total)}|${s.paidCash ? 1 : 0}`;
const movementSignature = (m: ReconcileMovementRef) => `${m.kind}|${money(m.amount)}`;

function diffById<T extends { id: string }>(slave: readonly T[], master: readonly T[], signature: (row: T) => string) {
  const masterById = new Map(master.map((row) => [row.id, row]));
  const slaveIds = new Set(slave.map((row) => row.id));
  const slaveOnly: string[] = [];
  const conflicting: string[] = [];
  for (const row of slave) {
    const other = masterById.get(row.id);
    if (!other) slaveOnly.push(row.id);
    else if (signature(other) !== signature(row)) conflicting.push(row.id);
  }
  const masterOnly = master.filter((row) => !slaveIds.has(row.id)).map((row) => row.id);
  return { slaveOnly: slaveOnly.sort(), masterOnly: masterOnly.sort(), conflicting: conflicting.sort() };
}

/** Equality check of rule "sama persis". Counted cash / variance only when both sides closed. */
export function compareShiftSnapshots(slave: ShiftSideSnapshot, master: ShiftSideSnapshot): ShiftComparison {
  const a = shiftFigures(slave);
  const b = shiftFigures(master);
  const diffs: ShiftDiffField[] = [];
  if (a.saleCount !== b.saleCount) diffs.push("saleCount");
  if (!sameMoney(a.salesTotal, b.salesTotal)) diffs.push("salesTotal");
  if (!sameMoney(a.openingCash, b.openingCash)) diffs.push("openingCash");
  if (!sameMoney(a.expectedCash, b.expectedCash)) diffs.push("expectedCash");
  if (slave.closing && master.closing) {
    if (!sameMoney(a.countedCash, b.countedCash)) diffs.push("countedCash");
    if (!sameMoney(a.variance, b.variance)) diffs.push("variance");
  }
  const sales = diffById(slave.sales, master.sales, saleSignature);
  if (sales.slaveOnly.length || sales.masterOnly.length || sales.conflicting.length) diffs.push("saleList");
  const moves = diffById(slave.cashMovements, master.cashMovements, movementSignature);
  if (moves.slaveOnly.length || moves.masterOnly.length || moves.conflicting.length) diffs.push("cashMovements");
  return {
    equal: diffs.length === 0,
    diffs,
    slaveOnlySales: sales.slaveOnly,
    masterOnlySales: sales.masterOnly,
    conflictingSales: sales.conflicting,
    slaveOnlyMovements: moves.slaveOnly,
    masterOnlyMovements: moves.masterOnly,
    conflictingMovements: moves.conflicting,
  };
}

export function shiftState(slave: ShiftSideSnapshot, master: ShiftSideSnapshot): ShiftState {
  if (slave.closing && master.closing) return "tutup";
  if (!slave.closing && !master.closing) return "terbuka";
  return "gantung";
}

/**
 * Per-shift comparison against the complete data (union of both sides, master value on conflicts).
 * The count used is the side that closed the shift (master first); "late" = not part of the data
 * that count was made against.
 */
export function buildShiftReport(slave: ShiftSideSnapshot, master: ShiftSideSnapshot): ShiftReconcileReport {
  const comparison = compareShiftSnapshots(slave, master);
  const state = shiftState(slave, master);
  const countSide: "master" | "slave" | null = master.closing ? "master" : slave.closing ? "slave" : null;
  const closing = countSide === "master" ? master.closing : countSide === "slave" ? slave.closing : null;
  const closedAt = Date.parse(closing?.closedAt ?? "");
  const receivedLate = (receivedAt?: string) =>
    countSide === "master" && Number.isFinite(closedAt) && Number.isFinite(Date.parse(receivedAt ?? "")) && Date.parse(receivedAt!) > closedAt;

  const masterSales = new Map(master.sales.map((s) => [s.id, s]));
  const slaveSales = new Map(slave.sales.map((s) => [s.id, s]));
  const masterMoves = new Map(master.cashMovements.map((m) => [m.id, m]));
  const slaveMoves = new Map(slave.cashMovements.map((m) => [m.id, m]));
  const conflictSales = new Set(comparison.conflictingSales);
  const conflictMoves = new Set(comparison.conflictingMovements);

  const items: ReportItem[] = [];
  for (const id of new Set([...masterSales.keys(), ...slaveSales.keys()])) {
    const m = masterSales.get(id);
    const s = slaveSales.get(id);
    const row = (m ?? s)!;
    const source = m && s ? "both" : m ? "master-only" : "slave-only";
    // Late: missing on the counting side, or received by the master after it closed the shift.
    const late = countSide === "master" ? !m || receivedLate(m.receivedAt) : countSide === "slave" ? !s : false;
    items.push({
      kind: "sale",
      id,
      label: `Nota ${row.saleNo || id}`,
      cashEffect: saleCash(row),
      at: row.completedAt,
      source,
      late,
      conflict: conflictSales.has(id),
    });
  }
  for (const id of new Set([...masterMoves.keys(), ...slaveMoves.keys()])) {
    const m = masterMoves.get(id);
    const s = slaveMoves.get(id);
    const row = (m ?? s)!;
    const source = m && s ? "both" : m ? "master-only" : "slave-only";
    const late = countSide === "master" ? !m || receivedLate(m.receivedAt) : countSide === "slave" ? !s : false;
    items.push({
      kind: "cash-movement",
      id,
      label: `Kas ${row.kind === "cash-out" ? "keluar" : "masuk"} ${id}`,
      cashEffect: movementCash(row),
      at: row.at,
      source,
      late,
      conflict: conflictMoves.has(id),
    });
  }
  items.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const openingCash = money(countSide === "slave" ? slave.openingCash : master.openingCash);
  const full = money(items.reduce((sum, item) => sum + item.cashEffect, openingCash));
  const computedAtClose = money(items.filter((i) => !i.late).reduce((sum, item) => sum + item.cashEffect, openingCash));
  const stored = closing?.expectedCash;
  const expectedAtClose = computedAtClose;
  const countedCash = closing && closing.countedCash !== null ? money(closing.countedCash) : null;
  let saleCountFull = 0;
  let salesTotalFull = 0;
  for (const id of new Set([...masterSales.keys(), ...slaveSales.keys()])) {
    const row = (masterSales.get(id) ?? slaveSales.get(id))!;
    if (!counted(row)) continue;
    saleCountFull += 1;
    salesTotalFull += money(row.total);
  }
  return {
    shiftId: master.shiftId || slave.shiftId,
    registerCode: master.registerCode || slave.registerCode,
    state,
    countedFrom: countSide,
    openingCash,
    countedCash,
    expectedAtClose,
    storedExpectedCash: stored !== null && stored !== undefined && Number.isFinite(Number(stored)) ? money(stored) : null,
    storedVariance: closing && closing.variance !== null ? money(closing.variance) : null,
    expectedFull: full,
    varianceAtClose: countedCash === null ? null : money(countedCash - expectedAtClose),
    varianceFull: countedCash === null ? null : money(countedCash - full),
    gapVsComplete: money(full - expectedAtClose),
    saleCountFull,
    salesTotalFull: money(salesTotalFull),
    causes: items.filter((i) => i.late || i.conflict),
    comparison,
  };
}

/**
 * Decide for one shift. Never changes business data: equal → the cashier PC closes its copy and
 * marks it synced; different → report + review. Deterministic (same input, same plan).
 */
export function planShiftReconcile(input: { slave: ShiftSideSnapshot; master: ShiftSideSnapshot }): ShiftReconcilePlan {
  const report = buildShiftReport(input.slave, input.master);
  if (report.state === "terbuka") {
    return { decision: "noop", status: "noop", rule: "Shift masih terbuka di kedua sisi — tidak ada konflik", report, slaveClosesLocal: false };
  }
  if (report.comparison.equal) {
    return {
      decision: "in-sync",
      status: "resolved",
      rule: "Data PC kasir dan master sama persis — shift ditutup dan ditandai terkirim",
      report,
      slaveClosesLocal: Boolean(input.master.closing),
    };
  }
  return {
    decision: "different",
    status: "needs-review",
    rule:
      report.state === "tutup"
        ? "Shift tertutup berbeda dengan data lengkap — hitungan kas tidak diubah, selisih ditampilkan untuk ditinjau supervisor"
        : "Shift gantung berbeda antara PC kasir dan master — tidak ditutup otomatis, selisih ditampilkan untuk ditinjau supervisor",
    report,
    slaveClosesLocal: false,
  };
}

/** Stable fingerprint of a report (recompute writes nothing when it is unchanged). */
export function reportFingerprint(report: ShiftReconcileReport): string {
  return JSON.stringify([
    report.state,
    report.countedFrom,
    report.openingCash,
    report.countedCash,
    report.expectedAtClose,
    report.expectedFull,
    report.comparison.diffs,
    report.causes.map((c) => [c.kind, c.id, c.cashEffect, c.source, c.late, c.conflict]),
  ]);
}

/** Compact snapshot for the audit log (both sides, figures + item ids). */
export function auditSnapshot(side: ShiftSideSnapshot): Record<string, unknown> {
  return {
    figures: shiftFigures(side),
    closing: side.closing,
    openedAt: side.openedAt,
    sales: side.sales.map((s) => ({ id: s.id, saleNo: s.saleNo, total: money(s.total), status: s.status, paidCash: s.paidCash, at: s.completedAt })),
    cashMovements: side.cashMovements.map((m) => ({ id: m.id, kind: m.kind, amount: money(m.amount), at: m.at })),
  };
}
