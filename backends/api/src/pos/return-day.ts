/**
 * Returns count on the day they happen, not on the original receipt's day.
 *
 * Omzet(day) = gross receipts of that day (completed, or refunded later; voids excluded)
 *            − returns recorded that day (line returns from `pos_returns` + whole-receipt refunds).
 * The original receipt is never rewritten, so a closed day keeps its omzet; the return is its own
 * dated transaction linked to the receipt (`saleId`). HPP and qty follow the same rule: the cost
 * reversed by the return (`costReversed`, already written by returnSaleLines) lands on the return day.
 *
 * Mirror for the browser: apps/web/src/lib/pos-returns.ts (`saleReturnEvents`).
 */
import { businessDayKey } from "../business-day";
import type { DataStore, EntityRow } from "../database";

const SALES = "pos_sales";
const RETURNS = "pos_returns";

export type ReturnDeduction = {
  id: string;
  saleId: string;
  day: string;
  paymentMethod: string;
  amount: number;
  quantity: number;
  cost: number;
};

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** A line return document (`pos_returns`), dated when it was recorded. */
export function lineReturnDeduction(ret: EntityRow): ReturnDeduction {
  const lines = Array.isArray(ret.lines) ? (ret.lines as EntityRow[]) : [];
  return {
    id: String(ret.id),
    saleId: String(ret.saleId ?? ""),
    day: businessDayKey(ret.createdAt ?? ""),
    paymentMethod: String(ret.paymentMethod ?? "—"),
    amount: num(ret.amount),
    quantity: lines.reduce((s, l) => s + Math.max(0, num(l.quantity)), 0),
    cost: lines.reduce((s, l) => s + Math.max(0, num(l.costReversed)), 0),
  };
}

/**
 * A whole-receipt refund (status `refunded` without line returns), dated when the status changed.
 * A receipt fully returned line by line is already covered by its `pos_returns` documents.
 */
export function fullRefundDeduction(sale: EntityRow): ReturnDeduction | null {
  if (String(sale.status ?? "") !== "refunded" || sale.returnMode === "lines" || sale.deletedAt) return null;
  const lines = Array.isArray(sale.lines) ? (sale.lines as EntityRow[]) : [];
  let quantity = 0;
  let cost = 0;
  for (const line of lines) {
    const qty = num(line.quantity);
    if (!(qty > 0)) continue;
    quantity += qty;
    const unitCost = num(line.unitCost);
    if (unitCost > 0) cost += qty * unitCost;
  }
  return {
    id: `refund-${String(sale.id)}`,
    saleId: String(sale.id),
    day: businessDayKey(sale.statusUpdatedAt ?? sale.updatedAt ?? sale.completedAt ?? ""),
    paymentMethod: String(sale.paymentMethod ?? "—"),
    amount: Math.max(0, num(sale.total) - num(sale.returnedAmount)),
    quantity,
    cost,
  };
}

async function scanRange(
  db: DataStore,
  collection: string,
  where: Record<string, string>,
  dateField: string,
  from: string,
  to: string,
  visit: (row: EntityRow) => void,
): Promise<boolean> {
  const page = 500;
  const cap = 20_000;
  let scanned = 0;
  for (let offset = 0; ; offset += page) {
    if (scanned >= cap) return true;
    const rows = await db.find(collection, where, {
      includeDeleted: false,
      order: "asc",
      limit: page,
      offset,
      dateField,
      dateFrom: from,
      dateTo: to,
    });
    for (const row of rows) visit(row);
    scanned += rows.length;
    if (rows.length < page) return false;
  }
}

/** Returns and whole refunds recorded within [from, to] (business days, WIB). */
export async function collectReturnDeductions(
  db: DataStore,
  from: string,
  to: string,
): Promise<{ items: ReturnDeduction[]; partial: boolean }> {
  const items: ReturnDeduction[] = [];
  const inRange = (d: ReturnDeduction) => d.day.length === 10 && d.day >= from && d.day <= to;
  const partialReturns = await scanRange(db, RETURNS, {}, "createdAt", from, to, (row) => {
    const d = lineReturnDeduction(row);
    if (inRange(d)) items.push(d);
  });
  const partialRefunds = await scanRange(db, SALES, { status: "refunded" }, "statusUpdatedAt", from, to, (row) => {
    const d = fullRefundDeduction(row);
    if (d && inRange(d)) items.push(d);
  });
  return { items, partial: partialReturns || partialRefunds };
}

type DayRow = { day: string; transactions: number; revenue: number };
type PayRow = { paymentMethod: string; transactions: number; revenue: number };

/** Gross figures (receipts on their sale day) minus returns on their return day. */
export function applyReturnDeductions(
  gross: { byDay: DayRow[]; byPayment: PayRow[]; cogs: number; itemsSold: number },
  deductions: ReturnDeduction[],
): { byDay: DayRow[]; byPayment: PayRow[]; cogs: number; itemsSold: number } {
  const days = new Map(gross.byDay.map((r) => [r.day, { ...r }]));
  const pays = new Map(gross.byPayment.map((r) => [r.paymentMethod, { ...r }]));
  let cogs = gross.cogs;
  let itemsSold = gross.itemsSold;
  for (const d of deductions) {
    const day = days.get(d.day) ?? { day: d.day, transactions: 0, revenue: 0 };
    day.revenue -= d.amount;
    days.set(d.day, day);
    const pay = pays.get(d.paymentMethod) ?? { paymentMethod: d.paymentMethod, transactions: 0, revenue: 0 };
    pay.revenue -= d.amount;
    pays.set(d.paymentMethod, pay);
    cogs -= d.cost;
    itemsSold -= d.quantity;
  }
  return {
    byDay: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
    byPayment: [...pays.values()].sort((a, b) => b.revenue - a.revenue),
    cogs,
    itemsSold,
  };
}
