/**
 * Laporan valuasi persediaan dihitung di master (pure) agar klien server-only tidak perlu
 * mengunduh seluruh katalog. Aturan sama dengan `valuation-store.ts` di web.
 */
import type { EntityRow } from "../database";
import { formatListSort, parseListSort, sortRows } from "../list-sort";

export type ValuationView = "valuation" | "low-stock";

export type ValuationReportQuery = {
  view: ValuationView;
  q?: string;
  /** Kategori (valuasi) atau status (stok rendah), dipisah koma. */
  filter?: string;
  offset?: number;
  limit?: number;
  /** `field[:desc]`, see VALUATION_SORT_FIELDS / LOW_STOCK_SORT_FIELDS; default order otherwise. */
  sort?: string;
};

/** Report columns the master can sort by (whole filtered list, before paging). */
export const VALUATION_SORT_FIELDS = ["name", "sku", "category", "quantity", "unitCost", "totalValue"] as const;
export const LOW_STOCK_SORT_FIELDS = ["name", "sku", "status", "quantity", "threshold", "shortage", "reorderQty", "value"] as const;

type Base = { id: string; sku: string; name: string; category: string; unit: string; status: string; quantity: number; unitCost: number };
export type ValuationLine = Base & { totalValue: number };
export type LowStockLine = Base & { threshold: number; shortage: number; reorderQty: number; value: number };
export type GroupRow = { key: string; skuCount: number; units: number; value: number; share: number };

export type ValuationSummary = {
  totalValue: number;
  totalUnits: number;
  skuCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  lowStockValue: number;
  missingCostCount: number;
};

export type ValuationReport = {
  summary: ValuationSummary;
  byCategory: GroupRow[];
  byStatus: GroupRow[];
  /** Jumlah baris setelah q/filter. */
  total: number;
  /** Jumlah nilai persediaan setelah q/filter (view valuasi). */
  filteredValue: number;
  facets: Record<string, number>;
  lowStockTotal: number;
  items: Array<ValuationLine | LowStockLine>;
  /** Applied sort (`field:asc|desc`), null = default order. Older masters omit it. */
  sort: string | null;
};

const MAX_LIMIT = 500;

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function str(v: unknown): string {
  return v == null ? "" : String(v);
}

function groupBy(lines: ValuationLine[], pick: (l: ValuationLine) => string, totalValue: number): GroupRow[] {
  const map = new Map<string, GroupRow>();
  for (const l of lines) {
    const key = pick(l);
    const g = map.get(key) ?? { key, skuCount: 0, units: 0, value: 0, share: 0 };
    g.skuCount += 1;
    g.units += l.quantity;
    g.value += l.totalValue;
    map.set(key, g);
  }
  const div = totalValue || 1;
  return [...map.values()].map((g) => ({ ...g, share: (g.value / div) * 100 })).sort((a, b) => b.value - a.value);
}

function matches(l: Base, q: string): boolean {
  return !q || `${l.name} ${l.sku} ${l.category}`.toLowerCase().includes(q);
}

export function buildValuationReport(
  rows: EntityRow[],
  costFor: (row: EntityRow) => number,
  query: ValuationReportQuery,
): ValuationReport {
  const q = str(query.q).trim().toLowerCase();
  const filters = str(query.filter).split(",").map((x) => x.trim()).filter(Boolean);
  const offset = Math.max(0, Math.floor(num(query.offset)));
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(num(query.limit) || 25)));

  const all: Base[] = rows.map((r) => ({
    id: str(r.id),
    sku: str(r.sku),
    name: str(r.name),
    category: str(r.category),
    unit: str(r.unit),
    status: str(r.status),
    quantity: num(r.quantity),
    unitCost: costFor(r),
  }));
  const thresholds = new Map(rows.map((r) => [str(r.id), num(r.lowStockThreshold)]));

  const valuation: ValuationLine[] = all
    .filter((l) => l.status !== "archived")
    .map((l) => {
      const quantity = Math.max(0, l.quantity);
      return { ...l, quantity, totalValue: quantity * l.unitCost };
    })
    .sort((a, b) => b.totalValue - a.totalValue || a.name.localeCompare(b.name));

  let totalValue = 0;
  let totalUnits = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  let lowStockValue = 0;
  let missingCostCount = 0;
  for (const l of valuation) {
    totalValue += l.totalValue;
    totalUnits += l.quantity;
    if (l.unitCost <= 0) missingCostCount += 1;
    if (l.status === "low_stock") {
      lowStockCount += 1;
      lowStockValue += l.totalValue;
    }
    if (l.status === "out_of_stock") outOfStockCount += 1;
  }
  const summary: ValuationSummary = { totalValue, totalUnits, skuCount: valuation.length, lowStockCount, outOfStockCount, lowStockValue, missingCostCount };

  const low: LowStockLine[] = all
    .filter((l) => l.status === "low_stock" || l.status === "out_of_stock")
    .map((l) => {
      const threshold = thresholds.get(l.id) ?? 0;
      return {
        ...l,
        threshold,
        shortage: Math.max(0, threshold - l.quantity),
        reorderQty: Math.max(1, threshold * 2 - l.quantity),
        value: l.quantity * l.unitCost,
      };
    })
    .sort((a, b) => a.quantity - b.quantity || b.shortage - a.shortage);

  const facets: Record<string, number> = {};
  let total: number;
  let filteredValue = 0;
  let items: Array<ValuationLine | LowStockLine>;
  const sort = parseListSort(query.sort, query.view === "low-stock" ? LOW_STOCK_SORT_FIELDS : VALUATION_SORT_FIELDS);
  const field = (row: object, key: string): unknown => (row as Record<string, unknown>)[key];
  if (query.view === "low-stock") {
    for (const l of low) facets[l.status] = (facets[l.status] ?? 0) + 1;
    const f = sortRows(low.filter((l) => (filters.length === 0 || filters.includes(l.status)) && matches(l, q)), sort, field);
    total = f.length;
    items = f.slice(offset, offset + limit);
  } else {
    for (const l of valuation) facets[l.category] = (facets[l.category] ?? 0) + 1;
    const f = sortRows(valuation.filter((l) => (filters.length === 0 || filters.includes(l.category)) && matches(l, q)), sort, field);
    total = f.length;
    for (const l of f) filteredValue += l.totalValue;
    items = f.slice(offset, offset + limit);
  }

  return {
    summary,
    byCategory: groupBy(valuation, (l) => l.category, totalValue),
    byStatus: groupBy(valuation, (l) => l.status, totalValue),
    total,
    filteredValue,
    facets,
    lowStockTotal: low.length,
    items,
    sort: formatListSort(sort),
  };
}
