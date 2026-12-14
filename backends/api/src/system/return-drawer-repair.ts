/**
 * Repair for cash refunds recorded without a drawer (shift) before the refund-drawer rule
 * (pos/refund-drawer.ts): a line return or a full refund/void whose own shift was already closed
 * and that carried no open target shift was stored with no shift, so no drawer's expected cash
 * went down and the cashier closed with a shortage.
 *
 * Per record: the shift that was open on the paying PC at return time is linked. Open shift →
 * its expected cash is right at close. Closed shift → its stored figures are NOT changed; an
 * adjustment exception with the corrected figures goes to Pengecualian POS for the owner.
 * Ambiguous (no shift / several shifts open then) → nothing changes, one review exception.
 * Idempotent: a linked record carries `drawerRepair` and leaves the candidate set; exception ids
 * are deterministic.
 * Never re-dates: `createdAt` (return) and `statusUpdatedAt` (refund) are kept, so omzet stays on
 * the day the return happened (pos/return-day.ts) and no receipt's own day is rewritten.
 */
import { randomUUID } from "node:crypto";
import { inTransaction, putAndLog, type DataStore, type EntityRow } from "../database";
import { rupiah } from "../pos/pos.service";
import { isCashRefund, pickDrawerShift } from "../pos/refund-drawer";

const ORIGIN = "system-return-drawer-repair";
const RETURNS = "pos_returns";
const SALES = "pos_sales";
const SHIFTS = "pos_shifts";
const EXCEPTIONS = "pos_exceptions";

type Kind = "return" | "refund";

export type ReturnDrawerItem = {
  kind: Kind;
  id: string;
  saleNo: string | null;
  amount: number;
  at: string;
  shiftId: string | null;
  shiftStatus: string | null;
  ambiguous: boolean;
};

export type ReturnDrawerPlan = {
  /** Cash refunds stored without a drawer. */
  candidates: number;
  /** Linkable to a shift still open (expected cash corrects itself at close). */
  toOpenShift: number;
  /** Linkable to a closed shift (adjustment record only, stored figures untouched). */
  toClosedShift: number;
  /** No / several shifts open at return time: manual review. */
  unresolved: number;
  /** Unresolved ones already on Pengecualian POS (nothing left to apply for them). */
  unresolvedReported: number;
  amount: number;
  items: ReturnDrawerItem[];
};

export type ReturnDrawerApplyResult = {
  linked: number;
  toOpenShift: number;
  adjustments: number;
  unresolved: number;
  /** Unresolved ones reported to Pengecualian POS by this run. */
  unresolvedReported: number;
  shiftsAffected: string[];
};

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function nowIso(): string {
  return new Date().toISOString();
}

async function scanAll(db: DataStore, collection: string, visit: (row: EntityRow) => void): Promise<void> {
  const page = 500;
  for (let offset = 0; ; offset += page) {
    const rows = await db.find(collection, {}, { limit: page, offset, order: "asc" });
    for (const row of rows) visit(row);
    if (rows.length < page) return;
  }
}

/** Cash a record took out of a drawer, or 0 when it is not a drawerless cash refund. */
function drawerlessCash(kind: Kind, row: EntityRow): number {
  if (row.deletedAt || row.drawerRepair) return 0;
  const paidCash = String(row.paymentMethod ?? "cash") === "cash";
  if (!isCashRefund(row.refundMethod, paidCash)) return 0;
  if (kind === "return") return row.shiftId ? 0 : num(row.amount);
  const status = String(row.status ?? "");
  if (status !== "refunded" && status !== "voided") return 0;
  if (row.returnMode === "lines" || row.refundedInShiftId) return 0;
  return num(row.total);
}

function eventOf(kind: Kind, row: EntityRow): { at: string; deviceId: string; registerCode: string | null } {
  return kind === "return"
    ? { at: String(row.createdAt ?? ""), deviceId: String(row.deviceId ?? row.originDeviceId ?? ""), registerCode: (row.registerCode as string) ?? null }
    : {
        at: String(row.statusUpdatedAt ?? row.updatedAt ?? ""),
        deviceId: String(row.statusUpdatedByDeviceId ?? ""),
        registerCode: (row.registerCode as string) ?? null,
      };
}

/** Cash effect on the linked shift (an own-shift void of a cash sale nets to zero there). */
function drawerEffect(kind: Kind, row: EntityRow, shiftId: string, amount: number): number {
  if (kind === "refund" && String(row.paymentMethod ?? "cash") === "cash" && row.shiftId === shiftId) return 0;
  return amount;
}

function unresolvedExceptionId(kind: Kind, id: string): string {
  return `exc-return-drawer-unresolved-${kind}-${id}`;
}

/** Already on Pengecualian POS: by an earlier run, or by the live path (`exc-refund-drawer-<id>`). */
async function alreadyReported(db: DataStore, kind: Kind, id: string): Promise<boolean> {
  for (const excId of [unresolvedExceptionId(kind, id), `exc-refund-drawer-${id}`]) {
    if (await db.get(EXCEPTIONS, excId)) return true;
  }
  return false;
}

async function collect(db: DataStore): Promise<{ records: Array<{ kind: Kind; row: EntityRow; amount: number }>; shifts: EntityRow[] }> {
  const records: Array<{ kind: Kind; row: EntityRow; amount: number }> = [];
  await scanAll(db, RETURNS, (row) => {
    const amount = drawerlessCash("return", row);
    if (amount > 0) records.push({ kind: "return", row, amount });
  });
  await scanAll(db, SALES, (row) => {
    const amount = drawerlessCash("refund", row);
    if (amount > 0) records.push({ kind: "refund", row, amount });
  });
  const shifts: EntityRow[] = [];
  if (records.length) await scanAll(db, SHIFTS, (row) => shifts.push(row));
  return { records, shifts };
}

export async function planReturnDrawerRepair(db: DataStore): Promise<ReturnDrawerPlan> {
  const { records, shifts } = await collect(db);
  const plan: ReturnDrawerPlan = {
    candidates: records.length,
    toOpenShift: 0,
    toClosedShift: 0,
    unresolved: 0,
    unresolvedReported: 0,
    amount: 0,
    items: [],
  };
  for (const { kind, row, amount } of records) {
    const event = eventOf(kind, row);
    const { shift, ambiguous } = pickDrawerShift(shifts, event);
    plan.amount += amount;
    if (!shift) {
      plan.unresolved += 1;
      if (await alreadyReported(db, kind, String(row.id))) plan.unresolvedReported += 1;
    } else if (shift.status === "open") plan.toOpenShift += 1;
    else plan.toClosedShift += 1;
    plan.items.push({
      kind,
      id: String(row.id),
      saleNo: (row.saleNo as string) ?? null,
      amount,
      at: event.at,
      shiftId: shift ? String(shift.id) : null,
      shiftStatus: shift ? String(shift.status ?? "") : null,
      ambiguous,
    });
  }
  return plan;
}

async function saveRow(db: DataStore, collection: string, row: EntityRow, operation: "insert" | "update"): Promise<void> {
  await putAndLog(db, collection, row, {
    changeId: randomUUID(),
    collection,
    entityId: String(row.id),
    operation,
    payload: row,
    version: num(row.version),
    originDeviceId: ORIGIN,
    changedAt: String(row.updatedAt ?? nowIso()),
  });
}

async function insertExceptionOnce(db: DataStore, row: EntityRow): Promise<boolean> {
  if (await db.get(EXCEPTIONS, String(row.id))) return false;
  const stamp = nowIso();
  await saveRow(db, EXCEPTIONS, { createdAt: stamp, updatedAt: stamp, deletedAt: null, version: 1, originDeviceId: ORIGIN, deviceId: ORIGIN, status: "open", ...row }, "insert");
  return true;
}

export async function applyReturnDrawerRepair(db: DataStore): Promise<ReturnDrawerApplyResult> {
  // Scan read-only first, then re-check each record inside its own transaction before writing.
  const { records, shifts } = await collect(db);
  const out: ReturnDrawerApplyResult = {
    linked: 0,
    toOpenShift: 0,
    adjustments: 0,
    unresolved: 0,
    unresolvedReported: 0,
    shiftsAffected: [],
  };
  for (const { kind, row: scanned } of records) {
    const collection = kind === "return" ? RETURNS : SALES;
    const id = String(scanned.id);
    await inTransaction(db, async () => {
      const row = await db.get(collection, id);
      if (!row) return;
      const amount = drawerlessCash(kind, row);
      if (!(amount > 0)) return;
      const event = eventOf(kind, row);
      const picked = pickDrawerShift(shifts, event);
      const label = kind === "return" ? "Retur" : String(row.status) === "voided" ? "Void" : "Refund";
      const saleNo = String(row.saleNo ?? row.saleId ?? id);
      if (!picked.shift) {
        out.unresolved += 1;
        if (await alreadyReported(db, kind, id)) return;
        const inserted = await insertExceptionOnce(db, {
          id: unresolvedExceptionId(kind, id),
          type: "refund-drawer-unresolved",
          ...(kind === "return" ? { returnId: id, saleId: row.saleId ?? null } : { saleId: id }),
          saleNo,
          amount,
          at: event.at,
          registerCode: event.registerCode,
          message: `${label} tunai ${rupiah(amount)} nota ${saleNo} (${event.at || "waktu tidak diketahui"}) tidak tercatat di laci mana pun dan ${picked.ambiguous ? "lebih dari satu" : "tidak ada"} shift terbuka di PC itu saat retur — tentukan shift secara manual`,
        });
        if (inserted) out.unresolvedReported += 1;
        return;
      }
      const shift = (await db.get(SHIFTS, String(picked.shift.id))) ?? picked.shift;
      const shiftId = String(shift.id);
      const closed = shift.status !== "open";
      const effect = drawerEffect(kind, row, shiftId, amount);
      const exceptionId = closed && effect > 0 ? `exc-return-drawer-${kind}-${id}` : null;
      const stamp = nowIso();
      const next: EntityRow = {
        ...row,
        ...(kind === "return" ? { shiftId } : { refundedInShiftId: shiftId }),
        drawerRepair: { at: stamp, by: ORIGIN, shiftId, shiftStatus: String(shift.status ?? ""), amount: effect, exceptionId },
        version: num(row.version) + 1,
        updatedAt: stamp,
      };
      await saveRow(db, collection, next, "update");
      out.linked += 1;
      if (!out.shiftsAffected.includes(shiftId)) out.shiftsAffected.push(shiftId);
      if (!closed) {
        out.toOpenShift += 1;
        return;
      }
      if (!exceptionId) return;
      // Closed shift: stored expected cash / variance stay as they were closed; the corrected
      // figures are an adjustment record for the owner to review.
      const storedExpected = shift.expectedCash == null ? null : num(shift.expectedCash);
      const storedVariance = shift.variance == null ? null : num(shift.variance);
      const inserted = await insertExceptionOnce(db, {
        id: exceptionId,
        type: "refund-drawer-adjustment",
        ...(kind === "return" ? { returnId: id, saleId: row.saleId ?? null } : { saleId: id }),
        saleNo,
        shiftId,
        registerCode: shift.registerCode ?? null,
        amount: effect,
        storedExpectedCash: storedExpected,
        correctedExpectedCash: storedExpected == null ? null : storedExpected - effect,
        storedVariance,
        correctedVariance: storedVariance == null ? null : storedVariance + effect,
        message: `${label} tunai ${rupiah(effect)} nota ${saleNo} dibayar dari laci shift ${shiftId} tetapi belum dikurangkan saat tutup shift. Perkiraan kas seharusnya ${storedExpected == null ? "-" : rupiah(storedExpected - effect)}, selisih seharusnya ${storedVariance == null ? "-" : rupiah(storedVariance + effect)} (angka shift tersimpan tidak diubah)`,
      });
      if (inserted) out.adjustments += 1;
    });
  }
  return out;
}
