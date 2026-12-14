/**
 * Legacy line returns (recorded before sales carried `returnEvents`): copy each `pos_returns`
 * document onto its receipt as a dated event, at the return's own stored time (`createdAt`).
 * The master report already dates them by `pos_returns.createdAt`; with the events on the receipt
 * the cashier/master PCs' local reports use the same day, so both show the same omzet.
 *
 * Nothing is re-dated: the receipt keeps its date and totals, the return keeps `createdAt`.
 * Idempotent: a return already present as an event is skipped.
 */
import { randomUUID } from "node:crypto";
import { inTransaction, putAndLog, type DataStore, type EntityRow } from "../database";

const ORIGIN = "system-return-event-backfill";
const RETURNS = "pos_returns";
const SALES = "pos_sales";

export type ReturnEventBackfillPlan = { sales: number; returns: number };

function eventOf(ret: EntityRow): EntityRow {
  const lines = Array.isArray(ret.lines) ? (ret.lines as EntityRow[]) : [];
  return {
    id: String(ret.id),
    at: String(ret.createdAt ?? ""),
    amount: Number(ret.amount) || 0,
    shiftId: (ret.shiftId as string | null) ?? null,
    refundMethod: ret.refundMethod ?? null,
    lines: lines.map((l) => ({
      lineIndex: Number(l.lineIndex),
      quantity: Number(l.quantity) || 0,
      amount: Number(l.amount) || 0,
      cost: Number(l.costReversed) || 0,
    })),
  };
}

/** Returns per receipt that are not on the receipt as an event yet. */
async function missing(db: DataStore): Promise<Map<string, EntityRow[]>> {
  const bySale = new Map<string, EntityRow[]>();
  const page = 500;
  for (let offset = 0; ; offset += page) {
    const rows = await db.find(RETURNS, {}, { limit: page, offset, order: "asc" });
    for (const ret of rows) {
      if (ret.deletedAt || typeof ret.saleId !== "string" || !ret.createdAt) continue;
      const list = bySale.get(ret.saleId) ?? [];
      list.push(ret);
      bySale.set(ret.saleId, list);
    }
    if (rows.length < page) break;
  }
  const out = new Map<string, EntityRow[]>();
  for (const [saleId, rets] of bySale) {
    const sale = await db.get(SALES, saleId);
    if (!sale || sale.deletedAt) continue;
    const known = new Set((Array.isArray(sale.returnEvents) ? (sale.returnEvents as EntityRow[]) : []).map((e) => String(e.id)));
    const todo = rets.filter((r) => !known.has(String(r.id)));
    if (todo.length) out.set(saleId, todo);
  }
  return out;
}

export async function planReturnEventBackfill(db: DataStore): Promise<ReturnEventBackfillPlan> {
  const todo = await missing(db);
  let returns = 0;
  for (const list of todo.values()) returns += list.length;
  return { sales: todo.size, returns };
}

export async function applyReturnEventBackfill(db: DataStore): Promise<ReturnEventBackfillPlan> {
  const todo = await missing(db);
  const out: ReturnEventBackfillPlan = { sales: 0, returns: 0 };
  for (const [saleId, rets] of todo) {
    await inTransaction(db, async () => {
      const sale = await db.get(SALES, saleId);
      if (!sale) return;
      const current = Array.isArray(sale.returnEvents) ? (sale.returnEvents as EntityRow[]) : [];
      const known = new Set(current.map((e) => String(e.id)));
      const add = rets.filter((r) => !known.has(String(r.id))).map(eventOf);
      if (!add.length) return;
      const stamp = new Date().toISOString();
      const next: EntityRow = {
        ...sale,
        returnEvents: [...current, ...add].sort((a, b) => String(a.at).localeCompare(String(b.at))),
        version: (Number(sale.version) || 0) + 1,
        updatedAt: stamp,
      };
      await putAndLog(db, SALES, next, {
        changeId: randomUUID(),
        collection: SALES,
        entityId: saleId,
        operation: "update",
        payload: next,
        version: Number(next.version),
        originDeviceId: ORIGIN,
        changedAt: stamp,
      });
      out.sales += 1;
      out.returns += add.length;
    });
  }
  return out;
}
