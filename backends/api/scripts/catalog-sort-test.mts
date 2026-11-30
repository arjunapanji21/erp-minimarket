/**
 * Master Item server sort (`/pos/catalog/page?sort=field[:desc]`): the whole filtered list is
 * sorted before paging (page 2 continues page 1), unknown fields are ignored, and the applied sort
 * is echoed so clients can detect an older master. SQLite store (the master's default).
 * Run: pnpm build && node scripts/catalog-sort-test.mts
 */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "catsort-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore, pageCatalogRows } = require("../dist/database.js");
const { PosService } = require("../dist/pos/pos.service.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) =>
  ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d === undefined ? "" : JSON.stringify(d)));

const db = await createDataStore();
const pos = new PosService(db, {});
const base = (i: number) => {
  const at = new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString();
  return { version: 1, deletedAt: null, createdAt: at, updatedAt: at, originDeviceId: "m" };
};
const items = [
  { id: "i1", name: "Kopi", sku: "K1", category: "minuman", quantity: 10, lowStockThreshold: 2, status: "in_stock" },
  { id: "i2", name: "air mineral", sku: "A1", category: "minuman", quantity: 0, lowStockThreshold: 2, status: "in_stock" },
  { id: "i3", name: "Roti", sku: "R1", category: "makanan", quantity: 1, lowStockThreshold: 5, status: "in_stock" },
  { id: "i4", name: "Beras", sku: "B1", category: "", quantity: 50, lowStockThreshold: 5, status: "in_stock" },
  { id: "i5", name: "Gula", sku: "G1", category: "makanan", quantity: 7, lowStockThreshold: 5, status: "in_stock" },
];
for (const [i, item] of items.entries()) await db.put("inventory", { ...base(i), ...item });

const ids = (page: { items: Array<{ id: string }> }) => page.items.map((r) => r.id).join(",");
const p1 = await pos.catalogPage({ sort: "name", limit: 2, offset: 0 });
const p2 = await pos.catalogPage({ sort: "name", limit: 2, offset: 2 });
check("name asc, case-insensitive, page 1", ids(p1) === "i2,i4" && p1.sort === "name:asc", ids(p1));
check("name asc, page 2 continues the full order", ids(p2) === "i5,i1" && p2.total === 5, ids(p2));
const q = await pos.catalogPage({ sort: "quantity:desc", limit: 10 });
check("quantity desc", ids(q) === "i4,i1,i5,i3,i2" && q.sort === "quantity:desc", ids(q));
const cat = await pos.catalogPage({ sort: "category", limit: 10 });
check("empty category last", cat.items[cat.items.length - 1].id === "i4", ids(cat));
const st = await pos.catalogPage({ sort: "status", limit: 10 });
// Ties keep the default order (latest update first).
check("status uses the resolved status (in_stock < low_stock < out_of_stock)", ids(st) === "i5,i4,i1,i3,i2", ids(st));
const filtered = await pos.catalogPage({ sort: "name:desc", category: "makanan", limit: 10 });
check("sort applies after filters", ids(filtered) === "i3,i5" && filtered.total === 2, ids(filtered));
const none = await pos.catalogPage({ limit: 10 });
check("default order unchanged (latest update first), sort null", ids(none) === "i5,i4,i3,i2,i1" && none.sort === null, ids(none));
const bad = await pos.catalogPage({ sort: "data:desc", limit: 10 });
check("unknown field ignored", bad.sort === null && ids(bad) === ids(none), ids(bad));
// The in-memory (Postgres) path shares pageCatalogRows.
const mem = pageCatalogRows(items as never, { q: "", categories: [], statuses: [], stocks: [], offset: 0, limit: 3, sort: { field: "name", desc: false } });
check("pageCatalogRows sorts before slicing", mem.pageIds.join(",") === "i2,i4,i5" && mem.total === 5, mem);

if (failures.length) {
  console.log(`catalog-sort: ${failures.length} failed`);
  process.exit(1);
}
console.log(`catalog-sort: ${passed} checks passed`);
process.exit(0);
