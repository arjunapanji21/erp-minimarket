/**
 * Automatic resolution of a shift that conflicts between a slave (cashier PC) and the master.
 * Pure module: no storage, no network, no clock (callers pass `now`). The I/O side lives in
 * `PosService.reconcileShift` (master) and `apps/web/src/lib/pos-shift-reconcile.ts` (slave).
 *
 * Owner-approved rules:
 * 1. Both sides equal (sale count, sales total, opening cash, expected/counted cash, variance and
 *    the cash movement list) → the slave marks the shift closed and synced, only after the
 *    master's answer (ack).
 * 2. Different → the side that OPENED the shift wins:
 *    a. opened on the slave  → slave values win; the master shift is updated to them.
 *    b. opened on the master → master values win; the slave follows. Slave-only sales / cash
 *       movements are never dropped and never slipped into the closed shift: they move to the
 *       register's open shift on the master, flagged "terlambat / perlu ditinjau" with the
 *       origin shift id.
 * 3. Unknown owner, or anything a rule cannot settle without deleting / overwriting data →
 *    no automatic change; a person reviews it (Pengecualian POS).
 */

export type ReconcileSaleRef = {
  id: string;
  saleNo: string;
  total: number;
  status: string;
  paidCash: boolean;
  completedAt: string;
};

export type ReconcileMovementRef = {
  id: string;
  kind: "cash-in" | "cash-out";
  amount: number;
  at: string;
};

export type ShiftClosing = {
  closedAt: string;
  countedCash: number | null;
  variance: number | null;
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

export type ShiftOwner = "slave" | "master" | "unknown";

export type OwnerEvidence = {
  /** Manual decision recorded on the master (Pengecualian POS). */
  ownerOverride?: "slave" | "master" | null;
  /** Master created the shift itself from an offline receipt (the real opening was on a slave). */
  offlineReplay: boolean;
  /** Device that opened the shift on the master (row `originDeviceId`, else first owner). */
  openerDeviceId: string | null;
  /** Role of that device in the master's device registry (null = not known). */
  openerRole: "master" | "slave" | null;
  shiftRegisterCode: string;
  /** Register of the slave asking for the reconcile. */
  requesterRegisterCode: string | null;
};

export type OwnerResolution = { owner: ShiftOwner; basis: string };

export type ReconcileDecision = "noop" | "in-sync" | "slave-wins" | "master-wins" | "needs-review";
export type ReconcileStatus = "noop" | "resolved" | "awaiting-target" | "needs-review";

export type ReconcileRelocation = {
  kind: "sale" | "cash-movement";
  id: string;
  /** True when the item happened after the master closed the shift. */
  afterClose: boolean;
};

export type ShiftReconcileInput = {
  slave: ShiftSideSnapshot;
  master: ShiftSideSnapshot & { status: string };
  owner: OwnerResolution;
  /** Sales the slave can hand over in full (outbox / dead letters). */
  slavePayloadSaleIds: readonly string[];
  /** Pending void / refund / return items of this shift on the slave. */
  pendingCorrections: number;
  /** Slave items the master already holds outside this shift (earlier relocation, re-pair). */
  knownElsewhere: { sales: readonly string[]; movements: readonly string[] };
  /** Open shift on the master that can take relocated items (same register, this device). */
  targetShiftId: string | null;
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

export type ShiftReconcilePlan = {
  decision: ReconcileDecision;
  status: ReconcileStatus;
  /** Rule applied, in plain Indonesian (audit + UI). */
  rule: string;
  owner: OwnerResolution;
  comparison: ShiftComparison;
  slaveFigures: ShiftFigures;
  masterFigures: ShiftFigures;
  /** slave-wins: header values the master adopts. */
  masterShiftPatch: { openingCash: number; countedCash: number | null; countedFrom: "slave" | "master" } | null;
  /** slave-wins: slave-only items written into the shift on the master. */
  insertIntoShift: { saleIds: string[]; movementIds: string[] };
  /** master-wins: slave-only items moved to the register's open shift. */
  relocate: ReconcileRelocation[];
  targetShiftId: string | null;
  /** The slave closes its local copy of the shift with the winner's figures. */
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

/** Sales that count for the shift's turnover (voided / refunded ones do not). */
function counted(sale: ReconcileSaleRef): boolean {
  return sale.status === "completed";
}

/** Shift figures computed the same way for both sides, so a comparison never depends on formula drift. */
export function shiftFigures(side: ShiftSideSnapshot): ShiftFigures {
  let saleCount = 0;
  let salesTotal = 0;
  let cashSales = 0;
  for (const sale of side.sales) {
    if (!counted(sale)) continue;
    saleCount += 1;
    salesTotal += money(sale.total);
    if (sale.paidCash) cashSales += money(sale.total);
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

function saleSignature(sale: ReconcileSaleRef): string {
  return `${sale.status}|${money(sale.total)}|${sale.paidCash ? 1 : 0}`;
}

function movementSignature(m: ReconcileMovementRef): string {
  return `${m.kind}|${money(m.amount)}`;
}

function diffById<T extends { id: string }>(
  slave: readonly T[],
  master: readonly T[],
  signature: (row: T) => string,
): { slaveOnly: string[]; masterOnly: string[]; conflicting: string[] } {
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

/**
 * Rule 1 comparison. Counted cash / variance are compared only when both sides closed the shift
 * (a slave that is still open has not counted the drawer yet).
 */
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

/** Who opened the shift. Anything not provable from the master's records is "unknown". */
export function resolveShiftOwner(evidence: OwnerEvidence): OwnerResolution {
  if (evidence.ownerOverride === "slave" || evidence.ownerOverride === "master") {
    return { owner: evidence.ownerOverride, basis: "keputusan manual di PC master" };
  }
  const requester = (evidence.requesterRegisterCode ?? "").trim();
  if (!requester || requester !== evidence.shiftRegisterCode.trim()) {
    return { owner: "unknown", basis: "register perangkat tidak sama dengan register shift" };
  }
  if (evidence.offlineReplay) {
    return { owner: "slave", basis: "shift dibuat master dari nota offline slave (dibuka di slave)" };
  }
  if (!evidence.openerDeviceId) return { owner: "unknown", basis: "perangkat pembuka shift tidak tercatat" };
  if (evidence.openerRole === "master") return { owner: "master", basis: `dibuka oleh PC master (${evidence.openerDeviceId})` };
  if (evidence.openerRole === "slave") return { owner: "slave", basis: `dibuka oleh PC kasir (${evidence.openerDeviceId})` };
  return { owner: "unknown", basis: `peran perangkat pembuka ${evidence.openerDeviceId} tidak diketahui` };
}

function emptyPlan(
  input: ShiftReconcileInput,
  comparison: ShiftComparison,
  slaveFigures: ShiftFigures,
  masterFigures: ShiftFigures,
): Omit<ShiftReconcilePlan, "decision" | "status" | "rule"> {
  return {
    owner: input.owner,
    comparison,
    slaveFigures,
    masterFigures,
    masterShiftPatch: null,
    insertIntoShift: { saleIds: [], movementIds: [] },
    relocate: [],
    targetShiftId: null,
    slaveClosesLocal: false,
  };
}

function review(base: Omit<ShiftReconcilePlan, "decision" | "status" | "rule">, rule: string): ShiftReconcilePlan {
  return { ...base, decision: "needs-review", status: "needs-review", rule };
}

/**
 * Decide what to do with one conflicting shift. Deterministic: the same snapshots always give the
 * same plan, and a plan already applied gives a plan without writes (idempotent re-run).
 */
export function planShiftReconcile(input: ShiftReconcileInput): ShiftReconcilePlan {
  const elsewhereSales = new Set(input.knownElsewhere.sales);
  const elsewhereMoves = new Set(input.knownElsewhere.movements);
  // Items the master already holds in another shift (moved earlier) are not part of this shift.
  const slave: ShiftSideSnapshot = {
    ...input.slave,
    sales: input.slave.sales.filter((s) => !elsewhereSales.has(s.id)),
    cashMovements: input.slave.cashMovements.filter((m) => !elsewhereMoves.has(m.id)),
  };
  const comparison = compareShiftSnapshots(slave, input.master);
  const slaveFigures = shiftFigures(slave);
  const masterFigures = shiftFigures(input.master);
  const base = emptyPlan(input, comparison, slaveFigures, masterFigures);

  if (input.master.status === "open" || !input.master.closing) {
    return { ...base, decision: "noop", status: "noop", rule: "Shift masih terbuka di master — tidak ada konflik" };
  }
  if (input.pendingCorrections > 0) {
    return review(base, "Ada void/refund/retur tertunda untuk shift ini — tidak diselesaikan otomatis");
  }
  if (comparison.equal) {
    return {
      ...base,
      decision: "in-sync",
      status: "resolved",
      rule: "Aturan 1: data slave dan master sama persis — shift slave ditutup dan ditandai terkirim",
      slaveClosesLocal: true,
    };
  }
  if (input.owner.owner === "unknown") {
    return review(base, `Kepemilikan shift tidak jelas (${input.owner.basis}) — perlu ditinjau manusia`);
  }

  if (input.owner.owner === "slave") {
    if (comparison.masterOnlySales.length || comparison.masterOnlyMovements.length) {
      return review(base, "Slave menang, tetapi master punya transaksi yang tidak ada di slave — tidak dihapus otomatis");
    }
    if (comparison.conflictingSales.length || comparison.conflictingMovements.length) {
      return review(base, "Slave menang, tetapi nota/kas dengan id sama berbeda nilai di kedua sisi — tidak ditimpa otomatis");
    }
    const payload = new Set(input.slavePayloadSaleIds);
    const missingPayload = comparison.slaveOnlySales.filter((id) => !payload.has(id));
    if (missingPayload.length) {
      return review(base, `Slave menang, tetapi isi nota ${missingPayload.join(", ")} tidak tersedia di slave untuk dikirim`);
    }
    const countedFrom = slave.closing ? "slave" : "master";
    const countedCash = countedFrom === "slave" ? slaveFigures.countedCash : masterFigures.countedCash;
    return {
      ...base,
      decision: "slave-wins",
      status: "resolved",
      rule: "Aturan 2a: shift dibuka di slave — nilai slave menang, master diperbarui",
      masterShiftPatch: { openingCash: slaveFigures.openingCash, countedCash, countedFrom },
      insertIntoShift: { saleIds: comparison.slaveOnlySales, movementIds: comparison.slaveOnlyMovements },
      slaveClosesLocal: true,
    };
  }

  // owner === "master": the master shift stays; slave-only items move to the open shift.
  const payload = new Set(input.slavePayloadSaleIds);
  const missingPayload = comparison.slaveOnlySales.filter((id) => !payload.has(id));
  if (missingPayload.length) {
    return review(base, `Master menang, tetapi isi nota ${missingPayload.join(", ")} tidak tersedia di slave untuk dipindahkan`);
  }
  const closedAt = Date.parse(input.master.closing.closedAt);
  const after = (at: string) => Number.isFinite(closedAt) && Date.parse(at) > closedAt;
  const salesById = new Map(slave.sales.map((s) => [s.id, s]));
  const movesById = new Map(slave.cashMovements.map((m) => [m.id, m]));
  const relocate: ReconcileRelocation[] = [
    ...comparison.slaveOnlySales.map((id) => ({ kind: "sale" as const, id, afterClose: after(salesById.get(id)?.completedAt ?? "") })),
    ...comparison.slaveOnlyMovements.map((id) => ({ kind: "cash-movement" as const, id, afterClose: after(movesById.get(id)?.at ?? "") })),
  ];
  const waiting = relocate.length > 0 && !input.targetShiftId;
  return {
    ...base,
    decision: "master-wins",
    status: waiting ? "awaiting-target" : "resolved",
    rule: waiting
      ? "Aturan 2b: shift dibuka di master — nilai master menang; transaksi slave menunggu shift terbuka di register ini"
      : "Aturan 2b: shift dibuka di master — nilai master menang, transaksi slave dipindah ke shift terbuka",
    relocate,
    targetShiftId: relocate.length ? input.targetShiftId : null,
    slaveClosesLocal: true,
  };
}

/** True when applying the plan writes business data on the master (not just the record/audit). */
export function planWritesMasterData(plan: ShiftReconcilePlan): boolean {
  if (plan.status !== "resolved") return false;
  if (plan.insertIntoShift.saleIds.length || plan.insertIntoShift.movementIds.length) return true;
  if (plan.relocate.length) return true;
  if (plan.masterShiftPatch) {
    const m = plan.masterFigures;
    return !sameMoney(plan.masterShiftPatch.openingCash, m.openingCash) || !sameMoney(plan.masterShiftPatch.countedCash, m.countedCash);
  }
  return false;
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
