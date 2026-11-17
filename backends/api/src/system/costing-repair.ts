/**
 * Perbaikan aman HPP / unitCost penjualan / shift −modal palsu.
 * Dipakai one-click "Cek & Perbaiki Sistem" (tanpa skrip di PC klien).
 */
import { randomUUID } from "node:crypto";
import { inTransaction, putAndLog, type DataStore, type EntityRow, type WhereClause } from "../database";
import { resolveUnit } from "../pos/pos-rules";

const ORIGIN = "system-costing-repair";

function nowIso(): string {
  return new Date().toISOString();
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** Ambil HPP dari catatan opening_balance: `HPP 10400` / `hpp=10400`. */
export function hppFromOpeningNote(notes: unknown): number {
  const s = String(notes ?? "");
  const m = /\bHPP\s*[:=]?\s*(\d+(?:[.,]\d+)?)/i.exec(s) || /\bhpp\s*[:=]\s*(\d+(?:[.,]\d+)?)/i.exec(s);
  if (!m) return 0;
  return num(String(m[1]).replace(",", "."));
}

/** #185: read every matching row (no 5000/8000 caps), page by page; callers must not write while scanning. */
async function scanAll(db: DataStore, collection: string, where: WhereClause, visit: (row: EntityRow) => void): Promise<void> {
  const page = 500;
  for (let offset = 0; ; offset += page) {
    const rows = await db.find(collection, where, { limit: page, offset, order: "asc" });
    for (const row of rows) visit(row);
    if (rows.length < page) return;
  }
}

/** Fill `unitCost` on lines that lack it; returns how many lines were filled. */
function fillLineCosts(
  lines: Record<string, unknown>[],
  costs: Record<string, number>,
  costBySku: Map<string, number>,
  inventoryById: Map<string, EntityRow>,
): number {
  let filled = 0;
  for (const line of lines) {
    if (!line || typeof line !== "object") continue;
    if (num(line.unitCost) > 0) continue;
    const invId = String(line.inventoryId ?? line.productId ?? "").trim();
    const sku = String(line.sku ?? "")
      .trim()
      .toUpperCase();
    let hpp = invId ? num(costs[invId]) : 0;
    if (!(hpp > 0) && sku) hpp = costBySku.get(sku) || 0;
    if (hpp > 0) {
      const inv = invId ? inventoryById.get(invId) : undefined;
      const factor = inv ? (resolveUnit(inv, line.unit ?? inv.unit)?.factor ?? 1) : 1;
      line.unitCost = Math.round(hpp * (factor > 0 ? factor : 1) * 100) / 100;
      filled += 1;
    }
  }
  return filled;
}

/** Closed shift with a fake "−modal" variance: no cash movement at all but countedCash = 0. */
function isBogusShift(sh: EntityRow): boolean {
  const opening = num(sh.openingCash);
  if (!(opening > 0 && num(sh.serverCashSales) === 0 && num(sh.serverCashIn) === 0 && num(sh.serverCashOut) === 0 && num(sh.serverCashRefunds) === 0)) {
    return false;
  }
  if (sh.countedCash !== 0) return false;
  return sh.variance != null;
}

export type CostingPlan = {
  missingHpp: number;
  fillableHpp: number;
  salesWithZeroCost: number;
  saleLinesFillable: number;
  bogusShifts: string[];
};

export type CostingApplyResult = {
  hppFilled: number;
  saleLinesFilled: number;
  salesTouched: number;
  shiftsFixed: string[];
};

async function loadCosts(db: DataStore): Promise<{ row: EntityRow | null; costs: Record<string, number> }> {
  const row = await db.get("valuations", "valuation_current");
  const costs: Record<string, number> = {};
  const raw = row && typeof row.costs === "object" && row.costs ? (row.costs as Record<string, unknown>) : {};
  for (const [k, v] of Object.entries(raw)) {
    const n = num(v);
    if (n > 0) costs[k] = n;
  }
  return { row, costs };
}

export async function planCostingRepair(db: DataStore): Promise<CostingPlan> {
  const { costs } = await loadCosts(db);
  const inventory = await db.all("inventory");
  const noteCost = new Map<string, number>();
  const movements = await db.find("stock_movements", { type: "opening_balance" });
  for (const mv of movements) {
    const itemId = String(mv.itemId ?? "").trim();
    const hpp = hppFromOpeningNote(mv.notes);
    if (itemId && hpp > 0) noteCost.set(itemId, hpp);
  }

  let missingHpp = 0;
  let fillableHpp = 0;
  for (const inv of inventory) {
    if (inv.deletedAt) continue;
    const id = String(inv.id ?? "");
    if (!id) continue;
    if (num(costs[id]) > 0) continue;
    missingHpp += 1;
    if (noteCost.has(id)) fillableHpp += 1;
  }

  let salesWithZeroCost = 0;
  let saleLinesFillable = 0;
  const costBySku = new Map<string, number>();
  for (const inv of inventory) {
    if (inv.deletedAt) continue;
    const id = String(inv.id ?? "");
    const sku = String(inv.sku ?? "")
      .trim()
      .toUpperCase();
    const c = num(costs[id]) || noteCost.get(id) || 0;
    if (sku && c > 0) costBySku.set(sku, c);
  }

  const sales: EntityRow[] = [];
  await scanAll(db, "pos_sales", {}, (row) => sales.push(row));
  for (const sale of sales) {
    const lines = Array.isArray(sale.lines) ? sale.lines : [];
    let hasZero = false;
    for (const line of lines) {
      if (!line || typeof line !== "object") continue;
      const ln = line as Record<string, unknown>;
      if (num(ln.unitCost) > 0) continue;
      hasZero = true;
      const invId = String(ln.inventoryId ?? ln.productId ?? "").trim();
      const sku = String(ln.sku ?? "")
        .trim()
        .toUpperCase();
      const hpp = (invId ? num(costs[invId]) || noteCost.get(invId) || 0 : 0) || (sku ? costBySku.get(sku) || 0 : 0);
      if (hpp > 0) saleLinesFillable += 1;
    }
    if (hasZero) salesWithZeroCost += 1;
  }

  const bogusShifts: string[] = [];
  const shifts: EntityRow[] = [];
  await scanAll(db, "pos_shifts", { status: "closed" }, (row) => shifts.push(row));
  for (const sh of shifts) {
    if (!isBogusShift(sh)) continue;
    bogusShifts.push(String(sh.id));
  }

  return { missingHpp, fillableHpp, salesWithZeroCost, saleLinesFillable, bogusShifts };
}

export async function applyCostingRepair(db: DataStore): Promise<CostingApplyResult> {
  const noteCost = new Map<string, number>();
  const movements = await db.find("stock_movements", { type: "opening_balance" });
  for (const mv of movements) {
    const itemId = String(mv.itemId ?? "").trim();
    const hpp = hppFromOpeningNote(mv.notes);
    if (itemId && hpp > 0) noteCost.set(itemId, hpp);
  }

  const { row: valRow, costs } = await loadCosts(db);
  let hppFilled = 0;
  for (const [id, hpp] of noteCost) {
    if (num(costs[id]) > 0) continue;
    costs[id] = Math.round(hpp * 100) / 100;
    hppFilled += 1;
  }

  if (hppFilled > 0) {
    // #185: create the valuation document when it does not exist yet, so reported HPP is really stored.
    const stamp = nowIso();
    const next: EntityRow = {
      ...(valRow ?? { createdAt: stamp, deletedAt: null, originDeviceId: ORIGIN }),
      id: "valuation_current",
      costs: { ...costs },
      method: valRow?.method || "average",
      updatedAt: stamp,
      version: num(valRow?.version) + 1,
      repairNote: "system-check: HPP backfill dari opening_balance",
    };
    await putAndLog(db, "valuations", next, {
      changeId: randomUUID(),
      collection: "valuations",
      entityId: "valuation_current",
      operation: valRow ? "update" : "insert",
      payload: next,
      version: num(next.version),
      originDeviceId: ORIGIN,
      changedAt: stamp,
    });
  }

  const inventory = await db.all("inventory");
  const inventoryById = new Map(inventory.map((inv) => [String(inv.id ?? ""), inv]));
  const costBySku = new Map<string, number>();
  for (const inv of inventory) {
    if (inv.deletedAt) continue;
    const id = String(inv.id ?? "");
    const sku = String(inv.sku ?? "")
      .trim()
      .toUpperCase();
    const c = num(costs[id]);
    if (sku && c > 0) costBySku.set(sku, c);
  }

  // #185: scan first (read-only, all pages), then re-read each candidate inside a transaction right
  // before writing, so a void/refund/return that happened meanwhile is never overwritten.
  const saleIds: string[] = [];
  await scanAll(db, "pos_sales", {}, (sale) => {
    const lines = Array.isArray(sale.lines) ? (sale.lines as Record<string, unknown>[]) : [];
    if (lines.some((line) => line && typeof line === "object" && !(num(line.unitCost) > 0))) saleIds.push(String(sale.id));
  });

  let saleLinesFilled = 0;
  let salesTouched = 0;
  for (const id of saleIds) {
    await inTransaction(db, async () => {
      const sale = await db.get("pos_sales", id);
      if (!sale || sale.deletedAt) return;
      const lines = Array.isArray(sale.lines) ? (sale.lines as Record<string, unknown>[]) : [];
      const filled = fillLineCosts(lines, costs, costBySku, inventoryById);
      if (!filled) return;
      const next: EntityRow = {
        ...sale,
        lines,
        updatedAt: nowIso(),
        version: num(sale.version) + 1,
        repairNote: "system-check: sale line unitCost backfill",
      };
      await putAndLog(db, "pos_sales", next, {
        changeId: randomUUID(),
        collection: "pos_sales",
        entityId: id,
        operation: "update",
        payload: next,
        version: num(next.version),
        originDeviceId: ORIGIN,
        changedAt: nowIso(),
      });
      saleLinesFilled += filled;
      salesTouched += 1;
    });
  }

  const shiftsFixed: string[] = [];
  const shiftIds: string[] = [];
  await scanAll(db, "pos_shifts", { status: "closed" }, (sh) => {
    if (isBogusShift(sh)) shiftIds.push(String(sh.id));
  });
  for (const id of shiftIds) {
    await inTransaction(db, async () => {
      const sh = await db.get("pos_shifts", id);
      if (!sh || sh.deletedAt || sh.status !== "closed" || !isBogusShift(sh)) return;
      const opening = num(sh.openingCash);
      const next: EntityRow = {
        ...sh,
        countedCash: opening,
        expectedCash: opening,
        variance: 0,
        clientExpectedCash: opening,
        clientVariance: 0,
        updatedAt: nowIso(),
        version: num(sh.version) + 1,
        repairNote: "system-check: zero-sales countedCash 0 → modal",
      };
      await putAndLog(db, "pos_shifts", next, {
        changeId: randomUUID(),
        collection: "pos_shifts",
        entityId: id,
        operation: "update",
        payload: next,
        version: num(next.version),
        originDeviceId: ORIGIN,
        changedAt: nowIso(),
      });
      shiftsFixed.push(id);
    });
  }

  return { hppFilled, saleLinesFilled, salesTouched, shiftsFixed };
}
