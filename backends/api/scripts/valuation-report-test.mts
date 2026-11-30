/** Laporan valuasi di master: total, kelompok, filter, halaman, stok rendah. */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const m = require("../dist/pos/valuation-report.js") as typeof import("../src/pos/valuation-report");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`)));

const rows = [
  { id: "a", sku: "A1", name: "Kopi", category: "beverage", unit: "pcs", status: "active", quantity: 10, lowStockThreshold: 2 },
  { id: "b", sku: "B1", name: "Roti", category: "food", unit: "pcs", status: "low_stock", quantity: 1, lowStockThreshold: 5 },
  { id: "c", sku: "C1", name: "Gelas", category: "supplies", unit: "pcs", status: "out_of_stock", quantity: 0, lowStockThreshold: 3 },
  { id: "d", sku: "D1", name: "Lama", category: "food", unit: "pcs", status: "archived", quantity: 99, lowStockThreshold: 1 },
  { id: "e", sku: "E1", name: "Negatif", category: "food", unit: "pcs", status: "active", quantity: -4, lowStockThreshold: 1 },
];
const costs: Record<string, number> = { a: 100, B1: 50, c: 10, d: 1000 };
const costFor = (r: { id?: unknown; sku?: unknown }) => costs[String(r.id)] ?? costs[String(r.sku)] ?? 0;

const v = m.buildValuationReport(rows, costFor, { view: "valuation", limit: 2 });
check("arsip tidak dihitung", v.summary.skuCount === 4);
check("total nilai = 10*100 + 1*50", v.summary.totalValue === 1050);
check("kuantitas negatif dipotong 0", v.summary.totalUnits === 11);
check("tanpa HPP dihitung", v.summary.missingCostCount === 1);
check("low/out count", v.summary.lowStockCount === 1 && v.summary.outOfStockCount === 1);
check("nilai baris stok rendah", v.summary.lowStockValue === 50);
check("urut nilai menurun", (v.items[0] as { id: string }).id === "a");
check("halaman dibatasi limit", v.items.length === 2 && v.total === 4);
check("filteredValue = total tanpa filter", v.filteredValue === 1050);
check("kelompok kategori + porsi", v.byCategory[0].key === "beverage" && Math.round(v.byCategory[0].share) === 95);
check("facet kategori", v.facets.food === 2);

const f = m.buildValuationReport(rows, costFor, { view: "valuation", filter: "food", q: "ROT" });
check("filter+cari", f.total === 1 && (f.items[0] as { id: string }).id === "b" && f.filteredValue === 50);
const p2 = m.buildValuationReport(rows, costFor, { view: "valuation", limit: 2, offset: 2 });
check("halaman 2", p2.items.length === 2 && p2.total === 4);

const l = m.buildValuationReport(rows, costFor, { view: "low-stock" });
const lowIds = l.items.map((i) => (i as { id: string }).id);
check("stok rendah: habis dulu", lowIds.join(",") === "c,b");
const bLine = l.items[1] as import("../src/pos/valuation-report").LowStockLine;
check("kekurangan & reorder", bLine.shortage === 4 && bLine.reorderQty === 9 && bLine.value === 50);
check("facet status", l.facets.low_stock === 1 && l.facets.out_of_stock === 1 && l.lowStockTotal === 2);
const lf = m.buildValuationReport(rows, costFor, { view: "low-stock", filter: "out_of_stock" });
check("filter status", lf.total === 1);
const big = m.buildValuationReport(rows, costFor, { view: "valuation", limit: 99999 });
check("limit dibatasi 500", big.items.length === 4);

// Server sort: whole filtered list sorted BEFORE the page is cut; applied sort echoed.
const ids = (r: { items: unknown[] }) => r.items.map((i) => (i as { id: string }).id).join(",");
const byName = m.buildValuationReport(rows, costFor, { view: "valuation", limit: 2, sort: "name" });
check("sort nama: halaman 1 dari seluruh data", ids(byName) === "c,a" && byName.sort === "name:asc");
const byName2 = m.buildValuationReport(rows, costFor, { view: "valuation", limit: 2, offset: 2, sort: "name" });
check("sort nama: halaman 2 melanjutkan urutan", ids(byName2) === "e,b");
const byQtyDesc = m.buildValuationReport(rows, costFor, { view: "valuation", sort: "quantity:desc" });
check("sort qty menurun", ids(byQtyDesc) === "a,b,c,e" && byQtyDesc.sort === "quantity:desc");
const lowSort = m.buildValuationReport(rows, costFor, { view: "low-stock", sort: "shortage:desc" });
check("sort stok rendah per kekurangan", ids(lowSort) === "b,c");
const bad = m.buildValuationReport(rows, costFor, { view: "valuation", sort: "secret:desc" });
check("kolom tak dikenal diabaikan (urutan bawaan)", bad.sort === null && (bad.items[0] as { id: string }).id === "a");

if (failures.length) {
  console.log(`valuation-report-test: ${failures.length} gagal`);
  process.exit(1);
}
console.log(`valuation-report-test: ${passed} lulus`);
