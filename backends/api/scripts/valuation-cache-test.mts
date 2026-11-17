/** #170: valuation report / stock stats are cached per write revision and never stale. */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "val-cache-"));
process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(dir, "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { PosService } = require("../dist/pos/pos.service.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));

const db = await createDataStore();
for (let i = 0; i < 5000; i += 1) {
  await db.put("inventory", { id: `i${i}`, sku: `S${i}`, name: `P${i}`, category: "A", quantity: 10, unit: "pcs", lowStockThreshold: 3 });
}
await db.put("valuations", { id: "valuation_current", costs: { i0: 1000 } });
const pos = new PosService(db, {});
const q = { view: "valuation", limit: 5 };

const t0 = performance.now();
const first = await pos.valuationReport(q);
const cold = performance.now() - t0;
const t1 = performance.now();
const second = await pos.valuationReport(q);
const warm = performance.now() - t1;
check("hit returns same object", first === second);
check("warm is much faster", warm < cold / 3 || warm < 2, { cold, warm });

await db.put("inventory", { id: "i0", sku: "S0", name: "P0", category: "A", quantity: 99, unit: "pcs", lowStockThreshold: 3 });
const afterStock = await pos.valuationReport(q);
check("inventory write invalidates", afterStock !== first && afterStock.summary.totalValue !== first.summary.totalValue, afterStock.summary);

await db.put("valuations", { id: "valuation_current", costs: { i0: 2000 } });
const afterCost = await pos.valuationReport(q);
check("cost write invalidates", afterCost.summary.totalValue !== afterStock.summary.totalValue);

const other = await pos.valuationReport({ view: "valuation", limit: 5, offset: 5 });
check("different query is not served from cache", other !== afterCost);

const s1 = await pos.stockStats();
await db.put("inventory", { id: "i1", sku: "S1", name: "P1", category: "A", quantity: 0, unit: "pcs", lowStockThreshold: 3 });
const s2 = await pos.stockStats();
check("stats reflect write", s2.out === s1.out + 1, { s1: s1.out, s2: s2.out });

// Rolled-back rows must not linger in a snapshot taken mid-transaction.
const before = await pos.valuationReport(q);
try {
  await db.transaction(async () => {
    await db.put("inventory", { id: "i2", sku: "S2", name: "P2", category: "A", quantity: 777, unit: "pcs", lowStockThreshold: 3 });
    await pos.valuationReport(q);
    throw new Error("boom");
  });
} catch {
  /* expected */
}
const after = await pos.valuationReport(q);
check("rollback invalidates", after.summary.totalValue === before.summary.totalValue, { a: after.summary, b: before.summary });

console.log(`valuation-cache-test: ${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
