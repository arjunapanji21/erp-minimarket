/**
 * Master side of the shift reconcile (I/O). The decision is the pure `planShiftReconcile`
 * (sync/shift-reconcile.ts). A run NEVER changes sales, cash movements or shift rows: it only stores
 * the comparison report (read-only), writes the audit entry and raises / clears the review flag on
 * Pengecualian POS. The caller wraps a run in one database transaction.
 */
import { BadRequestException, NotFoundException } from "@nestjs/common";
import type { DataStore, EntityRow } from "../database";
import type { AuthedDevice } from "../devices/device-auth.guard";
import {
  auditSnapshot,
  planShiftReconcile,
  reportFingerprint,
  type ReconcileMovementRef,
  type ReconcileSaleRef,
  type ShiftClosing,
  type ShiftReconcilePlan,
  type ShiftReconcileReport,
  type ShiftSideSnapshot,
} from "../sync/shift-reconcile";
import { isUncountedAutoShift } from "./shift-status";

export const SHIFT_RECONCILES = "_shift_reconciles";

const SHIFTS = "pos_shifts";
const SALES = "pos_sales";
const CASH_MOVEMENTS = "pos_cash_movements";
const EXCEPTIONS = "pos_exceptions";
const MAX_ITEMS = 5_000;

/** The cashier PC's snapshot of one shift. */
export type ShiftReconcileRequest = Omit<ShiftSideSnapshot, "shiftId">;

export type ReconcilePort = {
  db: DataStore;
  device: AuthedDevice;
  save: (collection: string, row: EntityRow, op: "insert" | "update") => Promise<void>;
  exception: (type: string, detail: EntityRow) => EntityRow;
  now: () => string;
};

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function nullableNum(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function list(value: unknown, what: string): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new BadRequestException(`${what} harus berupa daftar`);
  if (value.length > MAX_ITEMS) throw new BadRequestException(`${what} terlalu banyak (maks ${MAX_ITEMS})`);
  return value;
}

/** Validate the cashier PC's body (never trust shapes from the network). */
export function coerceReconcileRequest(body: unknown): ShiftReconcileRequest {
  if (!body || typeof body !== "object") throw new BadRequestException("Body rekonsiliasi wajib");
  const b = body as Record<string, unknown>;
  const closingRaw = b.closing && typeof b.closing === "object" ? (b.closing as Record<string, unknown>) : null;
  return {
    registerCode: str(b.registerCode),
    openingCash: num(b.openingCash),
    openedAt: str(b.openedAt),
    closing: closingRaw
      ? {
          closedAt: str(closingRaw.closedAt),
          countedCash: nullableNum(closingRaw.countedCash),
          variance: nullableNum(closingRaw.variance),
          expectedCash: nullableNum(closingRaw.expectedCash),
        }
      : null,
    sales: list(b.sales, "sales").map((raw) => {
      const r = (raw ?? {}) as Record<string, unknown>;
      if (!str(r.id)) throw new BadRequestException("id nota wajib");
      return {
        id: str(r.id),
        saleNo: str(r.saleNo),
        total: num(r.total),
        status: str(r.status) || "completed",
        paidCash: r.paidCash === true,
        completedAt: str(r.completedAt),
      };
    }),
    cashMovements: list(b.cashMovements, "cashMovements").map((raw) => {
      const r = (raw ?? {}) as Record<string, unknown>;
      const kind = str(r.kind);
      if (!str(r.id) || (kind !== "cash-in" && kind !== "cash-out")) throw new BadRequestException("Pergerakan kas tidak valid");
      return { id: str(r.id), kind: kind as "cash-in" | "cash-out", amount: num(r.amount), at: str(r.at) };
    }),
  };
}

function saleRef(row: EntityRow): ReconcileSaleRef {
  return {
    id: str(row.id),
    saleNo: str(row.saleNo),
    total: num(row.total),
    status: row.returnMode === "lines" ? "completed" : str(row.status) || "completed",
    paidCash: str(row.paymentMethod ?? "cash") === "cash",
    completedAt: str(row.completedAt),
    receivedAt: str(row.serverReceivedAt) || undefined,
  };
}

function movementRef(row: EntityRow): ReconcileMovementRef {
  return {
    id: str(row.id),
    kind: row.kind === "cash-out" ? "cash-out" : "cash-in",
    amount: num(row.amount),
    at: str(row.at),
    receivedAt: str(row.serverReceivedAt) || undefined,
  };
}

export async function masterSnapshot(db: DataStore, shift: EntityRow): Promise<ShiftSideSnapshot> {
  const id = str(shift.id);
  const sales = await db.find(SALES, { shiftId: id }, { includeDeleted: false });
  const moves = await db.find(CASH_MOVEMENTS, { shiftId: id });
  // An auto-created shift that nobody counted is hanging, not closed.
  const closing: ShiftClosing | null =
    shift.status !== "open" && !isUncountedAutoShift(shift)
      ? {
          closedAt: str(shift.closedAt),
          countedCash: nullableNum(shift.countedCash),
          variance: nullableNum(shift.variance),
          expectedCash: nullableNum(shift.expectedCash),
        }
      : null;
  return {
    shiftId: id,
    registerCode: str(shift.registerCode),
    openingCash: num(shift.openingCash),
    openedAt: str(shift.openedAt),
    closing,
    sales: sales.filter((row) => !row.deletedAt).map(saleRef),
    cashMovements: moves.filter((row) => !row.deletedAt).map(movementRef),
  };
}

export type ShiftReconcileResult = {
  shiftId: string;
  reconcileId: string;
  decision: ShiftReconcilePlan["decision"];
  status: ShiftReconcilePlan["status"];
  rule: string;
  report: ShiftReconcileReport;
  /** Only on "resolved" (both sides equal): ids the master holds, the cashier PC may drop them. */
  confirmedSaleIds: string[];
  confirmedMovementIds: string[];
  /** Master's closing of the shift (what the cashier PC adopts when it closes its copy). */
  masterClosing: {
    closedAt: string;
    closedByUsername: string;
    openingCash: number;
    countedCash: number | null;
    expectedCash: number;
    variance: number | null;
  } | null;
  /** true = report unchanged since the last run; nothing was written. */
  replayed: boolean;
  ackAt: string;
};

function closingOf(shift: EntityRow): ShiftReconcileResult["masterClosing"] {
  if (shift.status === "open" || isUncountedAutoShift(shift)) return null;
  return {
    closedAt: str(shift.closedAt),
    closedByUsername: str(shift.closedByUsername),
    openingCash: num(shift.openingCash),
    countedCash: nullableNum(shift.countedCash),
    expectedCash: num(shift.expectedCash),
    variance: nullableNum(shift.variance),
  };
}

function money(value: number): string {
  const n = Math.round(value);
  return `${n < 0 ? "-" : ""}Rp ${String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
}

function reviewMessage(shiftId: string, report: ShiftReconcileReport): string {
  const head =
    report.state === "tutup"
      ? `Shift ${shiftId} (tutup): selisih terhadap data lengkap ${money(report.gapVsComplete)}`
      : `Shift ${shiftId} (gantung): kas diharapkan data lengkap ${money(report.expectedFull)}`;
  const count = report.countedCash === null ? "belum ada hitungan kas" : `hitungan kas ${money(report.countedCash)}, selisih ${money(report.varianceFull ?? 0)}`;
  const late = report.causes.filter((c) => c.late).length;
  return `${head}; ${count}; ${late} item terlambat. Data tidak diubah — tinjau di laporan rekonsiliasi.`;
}

/**
 * Compare one shift and store the report. Idempotent: the same data writes nothing (`replayed`).
 * Must run inside the caller's transaction.
 */
export async function runShiftReconcile(
  port: ReconcilePort,
  shiftId: string,
  request: ShiftReconcileRequest,
): Promise<ShiftReconcileResult> {
  const { db, device } = port;
  const shift = await db.get(SHIFTS, shiftId);
  if (!shift || shift.deletedAt) throw new NotFoundException("Shift tidak ditemukan");
  const master = await masterSnapshot(db, shift);
  const slave: ShiftSideSnapshot = { ...request, shiftId, registerCode: request.registerCode || str(shift.registerCode) };
  const plan = planShiftReconcile({ slave, master });
  const now = port.now();
  const reconcileId = `shift-reconcile-${shiftId}`;
  const result: ShiftReconcileResult = {
    shiftId,
    reconcileId,
    decision: plan.decision,
    status: plan.status,
    rule: plan.rule,
    report: plan.report,
    confirmedSaleIds: plan.status === "resolved" ? master.sales.map((s) => s.id) : [],
    confirmedMovementIds: plan.status === "resolved" ? master.cashMovements.map((m) => m.id) : [],
    masterClosing: closingOf(shift),
    replayed: false,
    ackAt: now,
  };
  if (plan.decision === "noop") return result;

  const record = await db.get(SHIFT_RECONCILES, shiftId);
  const fingerprint = `${plan.status}|${reportFingerprint(plan.report)}`;
  if (record && record.fingerprint === fingerprint) return { ...result, replayed: true };

  const runs = num(record?.runs) + 1;
  await port.save(
    SHIFT_RECONCILES,
    {
      ...(record ?? { createdAt: now, deletedAt: null, originDeviceId: device.id }),
      id: shiftId,
      shiftId,
      registerCode: shift.registerCode ?? null,
      cashierUsername: shift.cashierUsername ?? null,
      decision: plan.decision,
      status: plan.status,
      rule: plan.rule,
      report: plan.report,
      slaveSnapshot: request,
      slaveDeviceId: device.role === "master" ? record?.slaveDeviceId ?? null : device.id,
      fingerprint,
      runs,
      computedAt: now,
      version: num(record?.version) + 1,
      updatedAt: now,
    },
    record ? "update" : "insert",
  );
  await port.save(
    "audit_logs",
    {
      id: `audit-shift-reconcile-${shiftId}-${runs}`,
      at: now,
      createdAt: now,
      updatedAt: now,
      version: 1,
      deletedAt: null,
      originDeviceId: device.id,
      actor: { name: String(device.name ?? "Perangkat"), email: "", role: "device" },
      action: "shift-reconcile",
      module: "POS",
      entity: `Shift ${shiftId}`,
      details: `${plan.rule}. Selisih: ${plan.report.comparison.diffs.join(", ") || "-"}.`,
      metadata: {
        reconcileId,
        shiftId,
        decision: plan.decision,
        status: plan.status,
        rule: plan.rule,
        diffs: plan.report.comparison.diffs,
        slave: auditSnapshot(slave),
        master: auditSnapshot(master),
        report: plan.report,
        at: now,
      },
    },
    "insert",
  );
  const excId = `exc-shift-reconcile-${shiftId}`;
  const existing = await db.get(EXCEPTIONS, excId);
  if (plan.status === "needs-review") {
    const detail: EntityRow = {
      id: excId,
      shiftId,
      registerCode: shift.registerCode ?? null,
      cashierUsername: shift.cashierUsername ?? null,
      shiftState: plan.report.state,
      gapVsComplete: plan.report.gapVsComplete,
      varianceFull: plan.report.varianceFull,
      lateItems: plan.report.causes.filter((c) => c.late).map((c) => c.id),
      message: reviewMessage(shiftId, plan.report),
    };
    if (existing) {
      await port.save(EXCEPTIONS, { ...existing, ...detail, status: "open", version: num(existing.version) + 1, updatedAt: now }, "update");
    } else {
      await port.save(EXCEPTIONS, port.exception("shift-reconcile-review", detail), "insert");
    }
  } else if (existing && existing.status === "open") {
    await port.save(EXCEPTIONS, { ...existing, status: "resolved", resolvedAt: now, version: num(existing.version) + 1, updatedAt: now }, "update");
  }
  return result;
}

/** Recompute a stored report from the master's current data and the last cashier snapshot. */
export async function recomputeShiftReconcile(port: ReconcilePort, shiftId: string): Promise<ShiftReconcileResult> {
  const record = await port.db.get(SHIFT_RECONCILES, shiftId);
  if (!record?.slaveSnapshot) throw new NotFoundException("Belum ada laporan rekonsiliasi untuk shift ini");
  return runShiftReconcile(port, shiftId, coerceReconcileRequest(record.slaveSnapshot));
}
