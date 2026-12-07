/**
 * Master side of the automatic shift reconcile (I/O). The decision itself is the pure
 * `planShiftReconcile` (sync/shift-reconcile.ts); this file reads the master's copy of the shift,
 * applies the plan and records the audit trail. The caller (PosService.reconcileShift) holds the
 * stock + register queues and wraps the whole run in ONE database transaction, so a failure in the
 * middle leaves nothing half-applied.
 */
import { BadRequestException, NotFoundException } from "@nestjs/common";
import type { DataStore, EntityRow } from "../database";
import type { AuthedDevice } from "../devices/device-auth.guard";
import { DEVICE_META } from "../devices/devices.service";
import {
  auditSnapshot,
  planShiftReconcile,
  planWritesMasterData,
  resolveShiftOwner,
  shiftFigures,
  type ReconcileMovementRef,
  type ReconcileSaleRef,
  type ShiftClosing,
  type ShiftReconcilePlan,
  type ShiftSideSnapshot,
} from "../sync/shift-reconcile";

export const SHIFT_RECONCILES = "_shift_reconciles";
export const SHIFT_RECONCILE_REQUIRED_CODE = "SHIFT_RECONCILE_REQUIRED";
/** Message keeps "Shift sudah tertutup" so older cashier builds hold the item instead of dropping it. */
export const SHIFT_RECONCILE_REQUIRED_MESSAGE = "Shift sudah tertutup di master — rekonsiliasi shift diperlukan";

const SHIFTS = "pos_shifts";
const SALES = "pos_sales";
const CASH_MOVEMENTS = "pos_cash_movements";
const EXCEPTIONS = "pos_exceptions";
const MAX_ITEMS = 5_000;
const MAX_PAYLOADS = 300;
const HARD_MAX_CASH_MOVEMENT = 1_000_000_000;

export type ReconcileCashMovementInput = ReconcileMovementRef & { reason?: string; actorUsername?: string };

export type ShiftReconcileRequest = {
  registerCode: string;
  openingCash: number;
  openedAt: string;
  closing: ShiftClosing | null;
  sales: ReconcileSaleRef[];
  cashMovements: ReconcileCashMovementInput[];
  /** Full sale payloads the slave still holds in its outbox / dead letters for this shift. */
  pendingSales: EntityRow[];
  pendingCorrections: number;
};

export type SubmitForReconcile = (
  sale: EntityRow,
  opts: { reconcileId: string; relocatedFromShiftId?: string; afterClose?: boolean },
) => Promise<EntityRow>;

export type ReconcilePort = {
  db: DataStore;
  device: AuthedDevice;
  save: (collection: string, row: EntityRow, op: "insert" | "update") => Promise<void>;
  submitSale: SubmitForReconcile;
  serverExpectedCash: (shift: EntityRow) => Promise<{
    expectedCash: number;
    cashSales: number;
    cashRefunds: number;
    cashIn: number;
    cashOut: number;
  }>;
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

function list(value: unknown, what: string, max: number): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new BadRequestException(`${what} harus berupa daftar`);
  if (value.length > max) throw new BadRequestException(`${what} terlalu banyak (maks ${max})`);
  return value;
}

/** Validate the slave's request body (never trust shapes from the network). */
export function coerceReconcileRequest(body: unknown): ShiftReconcileRequest {
  if (!body || typeof body !== "object") throw new BadRequestException("Body rekonsiliasi wajib");
  const b = body as Record<string, unknown>;
  const closingRaw = b.closing && typeof b.closing === "object" ? (b.closing as Record<string, unknown>) : null;
  const sales = list(b.sales, "sales", MAX_ITEMS).map((raw) => {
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
  });
  const cashMovements = list(b.cashMovements, "cashMovements", MAX_ITEMS).map((raw) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const kind = str(r.kind);
    if (!str(r.id) || (kind !== "cash-in" && kind !== "cash-out")) throw new BadRequestException("Pergerakan kas tidak valid");
    return {
      id: str(r.id),
      kind: kind as "cash-in" | "cash-out",
      amount: num(r.amount),
      at: str(r.at),
      reason: str(r.reason),
      actorUsername: str(r.actorUsername),
    };
  });
  const pendingSales = list(b.pendingSales, "pendingSales", MAX_PAYLOADS).filter(
    (row): row is EntityRow => Boolean(row) && typeof row === "object" && Boolean(str((row as EntityRow).id)),
  );
  return {
    registerCode: str(b.registerCode),
    openingCash: num(b.openingCash),
    openedAt: str(b.openedAt),
    closing: closingRaw
      ? {
          closedAt: str(closingRaw.closedAt),
          countedCash: nullableNum(closingRaw.countedCash),
          variance: nullableNum(closingRaw.variance),
        }
      : null,
    sales,
    cashMovements,
    pendingSales,
    pendingCorrections: Math.max(0, Math.trunc(num(b.pendingCorrections))),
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
  };
}

function movementRef(row: EntityRow): ReconcileMovementRef {
  return { id: str(row.id), kind: row.kind === "cash-out" ? "cash-out" : "cash-in", amount: num(row.amount), at: str(row.at) };
}

async function masterSnapshot(db: DataStore, shift: EntityRow): Promise<ShiftSideSnapshot & { status: string }> {
  const id = str(shift.id);
  const sales = await db.find(SALES, { shiftId: id }, { includeDeleted: false });
  const moves = await db.find(CASH_MOVEMENTS, { shiftId: id });
  const closed = shift.status !== "open";
  return {
    shiftId: id,
    registerCode: str(shift.registerCode),
    openingCash: num(shift.openingCash),
    openedAt: str(shift.openedAt),
    status: str(shift.status),
    closing: closed
      ? { closedAt: str(shift.closedAt), countedCash: nullableNum(shift.countedCash), variance: nullableNum(shift.variance) }
      : null,
    sales: sales.filter((row) => !row.deletedAt).map(saleRef),
    cashMovements: moves.filter((row) => !row.deletedAt).map(movementRef),
  };
}

/** Device that opened the shift: `originDeviceId` is set once at insert and never rewritten. */
function openerDeviceId(shift: EntityRow): string | null {
  const previous = Array.isArray(shift.previousDeviceIds) ? shift.previousDeviceIds.map(String) : [];
  return str(shift.originDeviceId) || previous[0] || str(shift.deviceId) || null;
}

async function openerRole(db: DataStore, deviceId: string | null): Promise<"master" | "slave" | null> {
  if (!deviceId) return null;
  const meta = await db.get(DEVICE_META, deviceId);
  if (meta?.role === "master") return "master";
  if (meta?.role === "slave") return "slave";
  return null;
}

export type ShiftReconcileResult = {
  shiftId: string;
  reconcileId: string;
  decision: ShiftReconcilePlan["decision"];
  status: ShiftReconcilePlan["status"];
  rule: string;
  owner: string;
  ownerBasis: string;
  diffs: string[];
  targetShiftId: string | null;
  relocated: Array<{ kind: "sale" | "cash-movement"; id: string; targetShiftId: string; afterClose: boolean }>;
  insertedSaleIds: string[];
  insertedMovementIds: string[];
  /** Ids the master now holds for the slave's items (in this shift or moved). Only on "resolved". */
  confirmedSaleIds: string[];
  confirmedMovementIds: string[];
  /** Final figures of the shift on the master (what the slave adopts when it closes locally). */
  masterClosing: {
    closedAt: string;
    closedByUsername: string;
    openingCash: number;
    countedCash: number | null;
    expectedCash: number;
    variance: number | null;
  } | null;
  /** true = answer comes from an earlier run; nothing was written now. */
  replayed: boolean;
  ackAt: string;
};

/** Read-only part: snapshots + plan. Exported for tests. */
export async function planForRequest(
  db: DataStore,
  device: AuthedDevice,
  shift: EntityRow,
  request: ShiftReconcileRequest,
  record: EntityRow | null,
): Promise<{ plan: ShiftReconcilePlan; slave: ShiftSideSnapshot; master: ShiftSideSnapshot & { status: string } }> {
  const shiftId = str(shift.id);
  const master = await masterSnapshot(db, shift);
  const slave: ShiftSideSnapshot = {
    shiftId,
    registerCode: request.registerCode || str(shift.registerCode),
    openingCash: request.openingCash,
    openedAt: request.openedAt,
    closing: request.closing,
    sales: request.sales,
    cashMovements: request.cashMovements.map(({ id, kind, amount, at }) => ({ id, kind, amount, at })),
  };
  const masterSaleIds = new Set(master.sales.map((s) => s.id));
  const masterMoveIds = new Set(master.cashMovements.map((m) => m.id));
  const elsewhereSales: string[] = [];
  for (const sale of slave.sales) {
    if (masterSaleIds.has(sale.id)) continue;
    const row = await db.get(SALES, sale.id);
    if (row && !row.deletedAt && str(row.shiftId) !== shiftId) elsewhereSales.push(sale.id);
  }
  const elsewhereMoves: string[] = [];
  for (const m of slave.cashMovements) {
    if (masterMoveIds.has(m.id)) continue;
    const row = await db.get(CASH_MOVEMENTS, m.id);
    if (row && str(row.shiftId) !== shiftId) elsewhereMoves.push(m.id);
  }
  const opener = openerDeviceId(shift);
  const owner = resolveShiftOwner({
    ownerOverride: record?.ownerOverride === "slave" || record?.ownerOverride === "master" ? record.ownerOverride : null,
    offlineReplay: shift.offlineReplay === true,
    openerDeviceId: opener,
    openerRole: await openerRole(db, opener),
    shiftRegisterCode: str(shift.registerCode),
    requesterRegisterCode: device.role === "master" ? str(shift.registerCode) : device.registerCode,
  });
  const registerCode = str(shift.registerCode);
  const open = await db.find(SHIFTS, { registerCode, status: "open" });
  const target = open.find((row) => str(row.id) !== shiftId && !row.deletedAt && str(row.deviceId) === device.id) ?? null;
  const plan = planShiftReconcile({
    slave,
    master,
    owner,
    slavePayloadSaleIds: request.pendingSales.map((row) => str(row.id)),
    pendingCorrections: request.pendingCorrections,
    knownElsewhere: { sales: elsewhereSales, movements: elsewhereMoves },
    targetShiftId: target ? str(target.id) : null,
  });
  return { plan, slave, master };
}

function closingOf(shift: EntityRow): ShiftReconcileResult["masterClosing"] {
  if (shift.status === "open") return null;
  return {
    closedAt: str(shift.closedAt),
    closedByUsername: str(shift.closedByUsername),
    openingCash: num(shift.openingCash),
    countedCash: nullableNum(shift.countedCash),
    expectedCash: num(shift.expectedCash),
    variance: nullableNum(shift.variance),
  };
}

async function confirmedIds(
  db: DataStore,
  shiftId: string,
  request: ShiftReconcileRequest,
): Promise<{ sales: string[]; movements: string[] }> {
  const sales: string[] = [];
  for (const sale of request.sales) {
    const row = await db.get(SALES, sale.id);
    if (row && !row.deletedAt && (str(row.shiftId) === shiftId || str(row.relocatedFromShiftId) === shiftId)) sales.push(sale.id);
  }
  const movements: string[] = [];
  for (const m of request.cashMovements) {
    const row = await db.get(CASH_MOVEMENTS, m.id);
    if (row && (str(row.shiftId) === shiftId || str(row.relocatedFromShiftId) === shiftId)) movements.push(m.id);
  }
  return { sales, movements };
}

/**
 * Run one reconcile. Must be called inside the caller's transaction + POS queues.
 * Idempotent: a second call with the same data writes nothing and returns the stored outcome.
 */
export async function runShiftReconcile(
  port: ReconcilePort,
  shiftId: string,
  request: ShiftReconcileRequest,
): Promise<ShiftReconcileResult> {
  const { db, device } = port;
  const shift = await db.get(SHIFTS, shiftId);
  if (!shift || shift.deletedAt) throw new NotFoundException("Shift tidak ditemukan");
  const record = await db.get(SHIFT_RECONCILES, shiftId);
  const { plan, slave, master } = await planForRequest(db, device, shift, request, record);
  const reconcileId = `shift-reconcile-${shiftId}`;
  const now = port.now();
  const base = (current: EntityRow, replayed: boolean): ShiftReconcileResult => ({
    shiftId,
    reconcileId,
    decision: plan.decision,
    status: plan.status,
    rule: plan.rule,
    owner: plan.owner.owner,
    ownerBasis: plan.owner.basis,
    diffs: plan.comparison.diffs,
    targetShiftId: plan.targetShiftId,
    relocated: [],
    insertedSaleIds: [],
    insertedMovementIds: [],
    confirmedSaleIds: [],
    confirmedMovementIds: [],
    masterClosing: closingOf(current),
    replayed,
    ackAt: now,
  });

  if (plan.decision === "noop") return base(shift, false);

  const writes = planWritesMasterData(plan);
  // Re-run of an applied plan: the stored outcome stands, nothing is written again.
  if (record && !writes && (plan.status === record.status || (plan.decision === "in-sync" && record.status === "resolved"))) {
    const result = base(shift, true);
    result.decision = (str(record.decision) || plan.decision) as ShiftReconcileResult["decision"];
    result.status = (str(record.status) || plan.status) as ShiftReconcileResult["status"];
    result.rule = str(record.rule) || plan.rule;
    result.targetShiftId = str(record.targetShiftId) || null;
    result.relocated = Array.isArray(record.relocated) ? (record.relocated as ShiftReconcileResult["relocated"]) : [];
    if (result.status === "resolved") {
      const ids = await confirmedIds(db, shiftId, request);
      result.confirmedSaleIds = ids.sales;
      result.confirmedMovementIds = ids.movements;
    }
    return result;
  }

  const payloads = new Map(request.pendingSales.map((row) => [str(row.id), row]));
  const movementInput = new Map(request.cashMovements.map((m) => [m.id, m]));
  const result = base(shift, false);
  let current = shift;

  const cashRow = (m: ReconcileCashMovementInput, targetShift: EntityRow, extra: EntityRow): EntityRow => {
    const amount = Math.round(num(m.amount) * 100) / 100;
    if (!(amount > 0) || amount > HARD_MAX_CASH_MOVEMENT) {
      throw new BadRequestException(`Nominal pergerakan kas ${m.id} tidak valid`);
    }
    return {
      id: m.id,
      shiftId: str(targetShift.id),
      registerCode: targetShift.registerCode ?? null,
      kind: m.kind,
      amount,
      reason: (m.reason || "Kas dari rekonsiliasi shift").slice(0, 200),
      approvalId: null,
      approverUsername: null,
      actorUsername: m.actorUsername || str(targetShift.cashierUsername),
      at: m.at || now,
      deviceId: device.id,
      serverReceivedAt: now,
      reconcileId,
      reviewRequired: true,
      version: 1,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      originDeviceId: device.id,
      ...extra,
    };
  };

  if (plan.status === "resolved" && plan.decision === "slave-wins") {
    for (const saleId of plan.insertIntoShift.saleIds) {
      const payload = payloads.get(saleId);
      if (!payload) throw new BadRequestException(`Isi nota ${saleId} tidak dikirim`);
      await port.submitSale({ ...payload, shiftId }, { reconcileId });
      result.insertedSaleIds.push(saleId);
    }
    const closedAt = Date.parse(str(shift.closedAt));
    for (const movementId of plan.insertIntoShift.movementIds) {
      const m = movementInput.get(movementId)!;
      const late = Number.isFinite(closedAt) && Date.parse(m.at) > closedAt;
      await port.save(CASH_MOVEMENTS, cashRow(m, shift, late ? { lateAfterClose: true } : {}), "insert");
      result.insertedMovementIds.push(movementId);
    }
    const patch = plan.masterShiftPatch!;
    const adopted: EntityRow = { ...shift, openingCash: patch.openingCash };
    const server = await port.serverExpectedCash(adopted);
    current = {
      ...adopted,
      countedCash: patch.countedCash,
      expectedCash: server.expectedCash,
      variance: patch.countedCash === null ? null : patch.countedCash - server.expectedCash,
      serverCashSales: server.cashSales,
      serverCashRefunds: server.cashRefunds,
      serverCashIn: server.cashIn,
      serverCashOut: server.cashOut,
      reconcileId,
      reconciledAt: now,
      reconcileDecision: "slave-wins",
      countedCashFrom: patch.countedFrom,
      version: num(shift.version || 1) + 1,
      updatedAt: now,
    };
    await port.save(SHIFTS, current, "update");
    if (!(await db.get(EXCEPTIONS, `exc-shift-reconciled-${shiftId}`))) {
      await port.save(
        EXCEPTIONS,
        port.exception("shift-reconciled", {
          id: `exc-shift-reconciled-${shiftId}`,
          shiftId,
          registerCode: shift.registerCode ?? null,
          cashierUsername: shift.cashierUsername ?? null,
          message: `Shift ${shiftId} diperbarui ke nilai PC kasir (dibuka di kasir): ${result.insertedSaleIds.length} nota dan ${result.insertedMovementIds.length} kas masuk/keluar ditambahkan setelah shift ditutup di master`,
        }),
        "insert",
      );
    }
  }

  if (plan.status === "resolved" && plan.decision === "master-wins" && plan.relocate.length) {
    const target = await db.get(SHIFTS, plan.targetShiftId!);
    if (!target || target.status !== "open") throw new BadRequestException("Shift tujuan tidak terbuka");
    for (const item of plan.relocate) {
      const note = item.afterClose ? "terjadi setelah shift ditutup di master" : "belum ada di master saat shift ditutup";
      if (item.kind === "sale") {
        const payload = payloads.get(item.id);
        if (!payload) throw new BadRequestException(`Isi nota ${item.id} tidak dikirim`);
        await port.submitSale(
          { ...payload, shiftId: str(target.id), relocatedFromShiftId: shiftId, lateReview: true },
          { reconcileId, relocatedFromShiftId: shiftId, afterClose: item.afterClose },
        );
      } else {
        const m = movementInput.get(item.id)!;
        await port.save(
          CASH_MOVEMENTS,
          cashRow(m, target, { relocatedFromShiftId: shiftId, lateReview: true, lateAfterClose: item.afterClose }),
          "insert",
        );
        await port.save(
          EXCEPTIONS,
          port.exception("late-after-shift-close", {
            id: `exc-late-${item.id}`,
            movementId: item.id,
            shiftId: str(target.id),
            originShiftId: shiftId,
            registerCode: target.registerCode ?? null,
            message: `Kas ${m.kind === "cash-in" ? "masuk" : "keluar"} ${item.id} (${note}) dipindah dari shift ${shiftId} ke shift ${str(target.id)} — terlambat, perlu ditinjau`,
          }),
          "insert",
        );
      }
      result.relocated.push({ kind: item.kind, id: item.id, targetShiftId: str(target.id), afterClose: item.afterClose });
    }
  }

  if (plan.status === "needs-review" && !(await db.get(EXCEPTIONS, `exc-shift-reconcile-${shiftId}`))) {
    await port.save(
      EXCEPTIONS,
      port.exception("shift-reconcile-review", {
        id: `exc-shift-reconcile-${shiftId}`,
        shiftId,
        registerCode: shift.registerCode ?? null,
        cashierUsername: shift.cashierUsername ?? null,
        diffs: plan.comparison.diffs,
        message: `Shift ${shiftId} berbeda antara PC kasir dan master dan tidak diselesaikan otomatis: ${plan.rule}`,
      }),
      "insert",
    );
  }

  const runs = num(record?.runs) + 1;
  const stored: EntityRow = {
    ...(record ?? { createdAt: now, deletedAt: null, originDeviceId: device.id }),
    id: shiftId,
    shiftId,
    registerCode: shift.registerCode ?? null,
    decision: plan.decision,
    status: plan.status,
    rule: plan.rule,
    owner: plan.owner.owner,
    ownerBasis: plan.owner.basis,
    targetShiftId: plan.targetShiftId,
    relocated: [...(Array.isArray(record?.relocated) ? (record!.relocated as unknown[]) : []), ...result.relocated],
    insertedSaleIds: [...(Array.isArray(record?.insertedSaleIds) ? (record!.insertedSaleIds as unknown[]) : []), ...result.insertedSaleIds],
    insertedMovementIds: [
      ...(Array.isArray(record?.insertedMovementIds) ? (record!.insertedMovementIds as unknown[]) : []),
      ...result.insertedMovementIds,
    ],
    runs,
    lastDeviceId: device.id,
    version: num(record?.version) + 1,
    updatedAt: now,
  };
  await port.save(SHIFT_RECONCILES, stored, record ? "update" : "insert");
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
      actor: { name: String(device.name ?? "Perangkat kasir"), email: "", role: "device" },
      action: "shift-reconcile",
      module: "POS",
      entity: `Shift ${shiftId}`,
      details: `${plan.rule}. Pemilik: ${plan.owner.owner} (${plan.owner.basis}). Selisih: ${plan.comparison.diffs.join(", ") || "-"}.`,
      metadata: {
        reconcileId,
        shiftId,
        decision: plan.decision,
        status: plan.status,
        rule: plan.rule,
        owner: plan.owner,
        diffs: plan.comparison.diffs,
        slave: auditSnapshot(slave),
        master: auditSnapshot(master),
        masterAfter: closingOf(current),
        relocated: result.relocated,
        insertedSaleIds: result.insertedSaleIds,
        insertedMovementIds: result.insertedMovementIds,
        targetShiftId: plan.targetShiftId,
        at: now,
      },
    },
    "insert",
  );
  result.masterClosing = closingOf(current);
  if (plan.status === "resolved") {
    const ids = await confirmedIds(db, shiftId, request);
    result.confirmedSaleIds = ids.sales;
    result.confirmedMovementIds = ids.movements;
  }
  return result;
}

/** Figures of the master shift after a run (tests / diagnostics). */
export async function masterShiftFigures(db: DataStore, shiftId: string) {
  const shift = await db.get(SHIFTS, shiftId);
  if (!shift) return null;
  return shiftFigures(await masterSnapshot(db, shift));
}
