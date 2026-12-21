/**
 * Rincian laporan penjualan (produk / kategori / kasir / metode bayar) dihitung di master,
 * agar klien jarak jauh tidak perlu menyimpan nota penuh. Retur dikurangkan pada hari retur
 * (aturan sama dengan `return-day.ts`).
 */
import { businessDayKey } from "../business-day";
import type { DataStore, EntityRow } from "../database";

const SALES = "pos_sales";
const RETURNS = "pos_returns";
const INVENTORY = "inventory";
const PAGE = 500;
const CAP = 20_000;

export type BreakdownBy = "product" | "category" | "cashier" | "payment";

export const BREAKDOWN_KINDS: readonly BreakdownBy[] = ["product", "category", "cashier", "payment"];

export type ProductBreakdownRow = { id: string; sku: string; name: string; qty: number; amount: number; txnCount: number };
export type CategoryBreakdownRow = { id: string; categoryCode: string; qty: number; amount: number; txnCount: number };
export type CashierBreakdownRow = { id: string; cashier: string; txnCount: number; itemCount: number; total: number; discount: number };
export type PaymentBreakdownRow = { id: string; paymentMethod: string; txnCount: number; total: number };
export type BreakdownRow = ProductBreakdownRow | CategoryBreakdownRow | CashierBreakdownRow | PaymentBreakdownRow;

export type BreakdownResult = {
  by: BreakdownBy;
  rows: BreakdownRow[];
  total: number;
  /** true bila pemindaian mencapai batas dan hasil bisa kurang dari sebenarnya. */
  partial: boolean;
};

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
}

function saleDay(row: EntityRow): string {
  return businessDayKey(row.completedAt ?? row.businessDate ?? "");
}

async function scan(
  db: DataStore,
  collection: string,
  where: Record<string, string>,
  dateField: string,
  from: string,
  to: string,
  visit: (row: EntityRow) => Promise<void> | void,
): Promise<boolean> {
  let scanned = 0;
  for (let offset = 0; ; offset += PAGE) {
    if (scanned >= CAP) return true;
    const rows = await db.find(collection, where, {
      includeDeleted: false,
      order: "asc",
      limit: PAGE,
      offset,
      dateField,
      dateFrom: from,
      dateTo: to,
    });
    for (const row of rows) await visit(row);
    scanned += rows.length;
    if (rows.length < PAGE) return false;
  }
}

type LineLike = {
  productId?: unknown;
  inventoryId?: unknown;
  sku?: unknown;
  name?: unknown;
  quantity?: unknown;
  lineTotal?: unknown;
  amount?: unknown;
};

function lineKey(line: LineLike): { key: string; sku: string; name: string } {
  const sku = str(line.sku) || "—";
  const name = str(line.name) || sku;
  const id = str(line.productId) || str(line.inventoryId);
  return { key: id || `${sku}::${name}`, sku, name };
}

export async function salesBreakdown(
  db: DataStore,
  input: {
    by: BreakdownBy;
    from?: string;
    to?: string;
    cashier?: string;
    paymentMethod?: string;
    limit?: number;
    offset?: number;
  },
): Promise<BreakdownResult> {
  const from = (input.from || "2000-01-01").slice(0, 10);
  const to = (input.to || "2100-12-31").slice(0, 10);
  const cashierNeedle = str(input.cashier).toLowerCase();
  const payNeedle = str(input.paymentMethod).toLowerCase();
  const byKind = input.by;

  const categoryCache = new Map<string, string>();
  const categoryOf = async (line: LineLike): Promise<string> => {
    const id = str(line.productId) || str(line.inventoryId);
    if (id) {
      const cached = categoryCache.get(id);
      if (cached !== undefined) return cached;
      const item = await db.get(INVENTORY, id);
      const code = str(item?.category) || "—";
      categoryCache.set(id, code);
      return code;
    }
    return "—";
  };

  const saleMeta = new Map<string, { cashier: string; counted: boolean }>();
  const products = new Map<string, ProductBreakdownRow & { txns: Set<string> }>();
  const categories = new Map<string, CategoryBreakdownRow & { txns: Set<string> }>();
  const cashiers = new Map<string, CashierBreakdownRow>();
  const payments = new Map<string, PaymentBreakdownRow>();

  const touchProduct = (line: LineLike) => {
    const { key, sku, name } = lineKey(line);
    let row = products.get(key);
    if (!row) {
      row = { id: key, sku, name, qty: 0, amount: 0, txnCount: 0, txns: new Set() };
      products.set(key, row);
    }
    return row;
  };
  const touchCategory = (code: string) => {
    let row = categories.get(code);
    if (!row) {
      row = { id: code, categoryCode: code, qty: 0, amount: 0, txnCount: 0, txns: new Set() };
      categories.set(code, row);
    }
    return row;
  };
  const touchCashier = (name: string) => {
    let row = cashiers.get(name);
    if (!row) {
      row = { id: name, cashier: name, txnCount: 0, itemCount: 0, total: 0, discount: 0 };
      cashiers.set(name, row);
    }
    return row;
  };
  const touchPayment = (method: string) => {
    let row = payments.get(method);
    if (!row) {
      row = { id: method, paymentMethod: method, txnCount: 0, total: 0 };
      payments.set(method, row);
    }
    return row;
  };

  const cashierLabel = (sale: EntityRow) => str(sale.cashierName) || str(sale.cashierUsername) || "—";
  const passes = (sale: EntityRow) => {
    if (cashierNeedle && !`${str(sale.cashierUsername)} ${str(sale.cashierName)}`.toLowerCase().includes(cashierNeedle)) return false;
    if (payNeedle && !str(sale.paymentMethod).toLowerCase().includes(payNeedle)) return false;
    return true;
  };

  const partialSales = await scan(db, SALES, {}, "completedAt", from, to, async (sale) => {
    if (str(sale.status || "completed") === "voided") return;
    const day = saleDay(sale);
    if (day.length !== 10 || day < from || day > to) return;
    if (!passes(sale)) return;
    const id = str(sale.id);
    const cashier = cashierLabel(sale);
    saleMeta.set(id, { cashier, counted: true });
    const lines = Array.isArray(sale.lines) ? (sale.lines as LineLike[]) : [];
    if (byKind === "product") {
      for (const line of lines) {
        const row = touchProduct(line);
        row.qty += num(line.quantity);
        row.amount += num(line.lineTotal);
        row.txns.add(id);
      }
    } else if (byKind === "category") {
      for (const line of lines) {
        const row = touchCategory(await categoryOf(line));
        row.qty += num(line.quantity);
        row.amount += num(line.lineTotal);
        row.txns.add(id);
      }
    } else if (byKind === "cashier") {
      const row = touchCashier(cashier);
      row.txnCount += 1;
      row.itemCount += lines.reduce((s, l) => s + Math.max(0, num((l as LineLike).quantity)), 0);
      row.total += num(sale.total);
      row.discount += num(sale.discount);
    } else {
      const row = touchPayment(str(sale.paymentMethod) || "—");
      row.txnCount += 1;
      row.total += num(sale.total);
    }
  });

  // Retur dicatat pada harinya sendiri: kurangi dari baris yang sama.
  const applyReturn = async (
    saleId: string,
    method: string,
    amount: number,
    lines: LineLike[],
  ) => {
    let meta = saleMeta.get(saleId);
    if (!meta) {
      const sale = await db.get(SALES, saleId);
      if (!sale || !passes(sale)) return;
      meta = { cashier: cashierLabel(sale), counted: false };
      saleMeta.set(saleId, meta);
    }
    if (byKind === "product") {
      for (const l of lines) {
        const row = touchProduct(l);
        row.qty -= num(l.quantity);
        row.amount -= num(l.amount ?? l.lineTotal);
      }
    } else if (byKind === "category") {
      for (const l of lines) {
        const row = touchCategory(await categoryOf(l));
        row.qty -= num(l.quantity);
        row.amount -= num(l.amount ?? l.lineTotal);
      }
    } else if (byKind === "cashier") {
      touchCashier(meta.cashier).total -= amount;
    } else {
      touchPayment(method || "—").total -= amount;
    }
  };

  const partialReturns = await scan(db, RETURNS, {}, "createdAt", from, to, async (ret) => {
    const day = businessDayKey(ret.createdAt ?? "");
    if (day.length !== 10 || day < from || day > to) return;
    const lines = Array.isArray(ret.lines) ? (ret.lines as LineLike[]) : [];
    await applyReturn(str(ret.saleId), str(ret.paymentMethod), num(ret.amount), lines);
  });
  const partialRefunds = await scan(db, SALES, { status: "refunded" }, "statusUpdatedAt", from, to, async (sale) => {
    if (sale.returnMode === "lines" || sale.deletedAt) return;
    const day = businessDayKey(sale.statusUpdatedAt ?? sale.updatedAt ?? sale.completedAt ?? "");
    if (day.length !== 10 || day < from || day > to) return;
    const lines = Array.isArray(sale.lines) ? (sale.lines as LineLike[]) : [];
    await applyReturn(
      str(sale.id),
      str(sale.paymentMethod),
      Math.max(0, num(sale.total) - num(sale.returnedAmount)),
      lines.map((l) => ({ ...l, amount: l.lineTotal })),
    );
  });

  let rows: BreakdownRow[];
  if (byKind === "product") {
    rows = [...products.values()].map(({ txns, ...rest }) => ({ ...rest, txnCount: txns.size })).sort((a, b) => b.amount - a.amount);
  } else if (byKind === "category") {
    rows = [...categories.values()].map(({ txns, ...rest }) => ({ ...rest, txnCount: txns.size })).sort((a, b) => b.amount - a.amount);
  } else if (byKind === "cashier") {
    rows = [...cashiers.values()].sort((a, b) => b.total - a.total);
  } else {
    rows = [...payments.values()].sort((a, b) => b.total - a.total);
  }
  const offset = Math.max(0, Math.floor(input.offset ?? 0));
  const limit = Math.min(500, Math.max(1, Math.floor(input.limit ?? 100)));
  return {
    by: byKind,
    rows: rows.slice(offset, offset + limit),
    total: rows.length,
    partial: partialSales || partialReturns || partialRefunds,
  };
}
