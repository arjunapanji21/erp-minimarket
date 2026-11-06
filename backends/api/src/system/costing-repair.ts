/**
 * Perbaikan aman HPP / unitCost penjualan / shift −modal palsu.
 * Dipakai one-click "Cek & Perbaiki Sistem" (tanpa skrip di PC klien).
 */
import { randomUUID } from "node:crypto";
import { putAndLog, type DataStore, type EntityRow } from "../database";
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

  const sales = await db.find("pos_sales", { status: "completed" }, { limit: 5000, order: "desc" });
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
  const shifts = await db.find("pos_shifts", { status: "closed" }, { limit: 2000, order: "desc" });
  for (const sh of shifts) {
    const opening = num(sh.openingCash);
    const salesCash = num(sh.serverCashSales);
    const cin = num(sh.serverCashIn);
    const cout = num(sh.serverCashOut);
    const ref = num(sh.serverCashRefunds);
    const counted = sh.countedCash;
    if (!(opening > 0 && salesCash === 0 && cin === 0 && cout === 0 && ref === 0)) continue;
    if (counted !== 0 && counted !== 0.0) continue;
    if (sh.variance == null) continue;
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

  if (valRow && hppFilled > 0) {
    const next: EntityRow = {
      ...valRow,
      id: "valuation_current",
      costs: { ...costs },
      method: valRow.method || "average",
      updatedAt: nowIso(),
      version: num(valRow.version) + 1,
      repairNote: "system-check: HPP backfill dari opening_balance",
    };
    await putAndLog(db, "valuations", next, {
      changeId: randomUUID(),
      collection: "valuations",
      entityId: "valuation_current",
      operation: "update",
      payload: next,
      version: num(next.version),
      originDeviceId: ORIGIN,
      changedAt: nowIso(),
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

  let saleLinesFilled = 0;
  let salesTouched = 0;
  const sales = await db.find("pos_sales", {}, { includeDeleted: true, limit: 8000, order: "desc" });
  for (const sale of sales) {
    if (sale.deletedAt) continue;
    const lines = Array.isArray(sale.lines) ? (sale.lines as Record<string, unknown>[]) : [];
    if (!lines.length) continue;
    let changed = false;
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
        saleLinesFilled += 1;
        changed = true;
      }
    }
    if (!changed) continue;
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
      entityId: String(sale.id),
      operation: "update",
      payload: next,
      version: num(next.version),
      originDeviceId: ORIGIN,
      changedAt: nowIso(),
    });
    salesTouched += 1;
  }

  const shiftsFixed: string[] = [];
  const shifts = await db.find("pos_shifts", { status: "closed" }, { limit: 2000, order: "desc" });
  for (const sh of shifts) {
    const opening = num(sh.openingCash);
    const salesCash = num(sh.serverCashSales);
    const cin = num(sh.serverCashIn);
    const cout = num(sh.serverCashOut);
    const ref = num(sh.serverCashRefunds);
    const counted = sh.countedCash;
    if (!(opening > 0 && salesCash === 0 && cin === 0 && cout === 0 && ref === 0)) continue;
    if (counted !== 0 && counted !== 0.0) continue;
    if (sh.variance == null) continue;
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
      entityId: String(sh.id),
      operation: "update",
      payload: next,
      version: num(next.version),
      originDeviceId: ORIGIN,
      changedAt: nowIso(),
    });
    shiftsFixed.push(String(sh.id));
  }

  return { hppFilled, saleLinesFilled, salesTouched, shiftsFixed };
}
