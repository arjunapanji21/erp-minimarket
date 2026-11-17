/** #188: a stock movement that cannot be applied because stock diverged raises a POS exception. */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "diverged-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { PosService } = require("../dist/pos/pos.service.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));

const db = await createDataStore();
const pos = new PosService(db, {});
const now = new Date().toISOString();
const base = { version: 1, deletedAt: null, createdAt: now, updatedAt: now, originDeviceId: "t" };
await db.put("inventory", { ...base, id: "item-a", name: "A", sku: "A", unit: "pcs", quantity: 8 }); // sold meanwhile: 10 -> 8
// A crash left the ledger pending with before=10, after=15 (stock never written).
await db.put("_stock_ledger", { ...base, id: "mv1", itemId: "item-a", type: "purchase_in", delta: 5, status: "pending", before: 10, after: 15 });
const movement = { ...base, id: "mv1", type: "purchase_in", itemId: "item-a", sku: "A", name: "A", unit: "pcs", quantity: 5, toLocationId: "loc-main", locationId: "loc-main", refNumber: "GRN-1" };

const result = await pos.applyStockMovement(movement, "dev1");
check("reports stock-diverged", result.reason === "stock-diverged", result);
if (result.reason === "stock-diverged") {
  const exc = await db.get("pos_exceptions", "exc-stock-diverged-mv1");
  check("exception recorded", !!exc && exc.type === "stock-diverged" && exc.observed === 8 && exc.delta === 5, exc);
  await pos.applyStockMovement(movement, "dev1");
  const all = await db.find("pos_exceptions", {});
  check("one exception per movement", all.filter((e: { id: string }) => e.id === "exc-stock-diverged-mv1").length === 1);
  check("stock untouched", Number((await db.get("inventory", "item-a")).quantity) === 8);
}
if (failures.length) {
  console.log(`stock-diverged: ${failures.length} failed`);
  process.exit(1);
}
console.log(`stock-diverged: ${passed} checks passed`);
process.exit(0);
