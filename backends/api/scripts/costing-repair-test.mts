/** #185: costing repair covers every sale, never overwrites concurrent changes, and stores the HPP it reports. */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "costing-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { planCostingRepair, applyCostingRepair } = require("../dist/system/costing-repair.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));

const db = await createDataStore();
const now = new Date().toISOString();
const base = { version: 1, deletedAt: null, createdAt: now, updatedAt: now, originDeviceId: "t" };
await db.put("inventory", { ...base, id: "item-a", sku: "A", name: "A", unit: "pcs", quantity: 10 });
await db.put("stock_movements", { ...base, id: "ob-a", type: "opening_balance", itemId: "item-a", notes: "Saldo awal HPP 700" });
// NOTE: no valuations/valuation_current document on purpose.

const N = 5300; // beyond the old 5000 plan cap
for (let i = 0; i < N; i += 1) {
  await db.put("pos_sales", { ...base, id: `s${i}`, status: "completed", total: 1000, lines: [{ sku: "A", productId: "item-a", quantity: 1, unitPrice: 1000, unitCost: 0 }] });
}

const plan = await planCostingRepair(db);
check("plan counts every sale (no 5000 cap)", plan.salesWithZeroCost === N, plan.salesWithZeroCost);

// Concurrent void between the scan and the write of one candidate.
const originalGet = db.get.bind(db);
let flipped = false;
db.get = async (collection: string, id: string) => {
  if (!flipped && collection === "pos_sales" && id === "s10") {
    flipped = true;
    const cur = await originalGet("pos_sales", "s10");
    await db.put("pos_sales", { ...cur, status: "voided", version: cur.version + 1 });
  }
  return originalGet(collection, id);
};

const result = await applyCostingRepair(db);
db.get = originalGet;
check("every sale repaired", result.salesTouched === N && result.saleLinesFilled === N, result);
const s10 = await db.get("pos_sales", "s10");
check("concurrent void is preserved", s10.status === "voided" && s10.lines[0].unitCost === 700, s10);
check("last sale repaired", (await db.get("pos_sales", `s${N - 1}`)).lines[0].unitCost === 700);

const val = await db.get("valuations", "valuation_current");
check("valuation document created when missing", !!val && val.costs["item-a"] === 700, val);
const again = await applyCostingRepair(db);
check("second run is a no-op", again.hppFilled === 0 && again.salesTouched === 0, again);

if (failures.length) {
  console.log(`costing-repair: ${failures.length} failed`);
  process.exit(1);
}
console.log(`costing-repair: ${passed} checks passed`);
process.exit(0);
