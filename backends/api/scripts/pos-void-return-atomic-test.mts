/** #180: void/refund and line returns are atomic; retry after a mid-way failure is correct. */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "pos-atomic-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { PosService } = require("../dist/pos/pos.service.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));

const db = await createDataStore();
const pos = new PosService(db, {});
const device = { id: "dev-master", name: "Master", role: "master", registerCode: "K1" };
const now = new Date().toISOString();
const base = { version: 1, deletedAt: null, createdAt: now, updatedAt: now, originDeviceId: device.id };
for (const [id, price] of [["a", 10_000], ["b", 5_000]] as const) {
  await db.put("inventory", { ...base, id: `item-${id}`, name: `Item ${id}`, sku: id.toUpperCase(), unit: "pcs", sellPrice: price, quantity: 50 });
}
await db.put("pos_shifts", { ...base, id: "sh1", registerCode: "K1", deviceId: device.id, cashierUsername: "kasir", cashierName: "Kasir", openingCash: 0, status: "open", openedAt: now });

let n = 0;
async function sell() {
  n += 1;
  return pos.submitSale(device, {
    id: `sale-${n}`, registerCode: "K1", saleNo: `S-${n}`, shiftId: "sh1", status: "completed", completedAt: now,
    cashierUsername: "kasir", cashierName: "Kasir", paymentMethod: "cash", tendered: 15_000, total: 15_000, tax: 0,
    promoDiscount: 0, pointsRedeemValue: 0, discount: 0,
    lines: [
      { productId: "item-a", sku: "A", name: "Item a", unit: "pcs", quantity: 1, unitPrice: 10_000, lineTotal: 10_000 },
      { productId: "item-b", sku: "B", name: "Item b", unit: "pcs", quantity: 1, unitPrice: 5_000, lineTotal: 5_000 },
    ],
  });
}
const qty = async (id: string) => Number((await db.get("inventory", id)).quantity);

// Make the 2nd stock write fail once.
function failSecondWriteOnce() {
  const original = pos.writeStock.bind(pos);
  let calls = 0;
  pos.writeStock = async (...args: unknown[]) => {
    calls += 1;
    if (calls === 2) {
      pos.writeStock = original;
      throw new Error("simulated crash");
    }
    return original(...args);
  };
}

// ---- void
const s1 = await sell();
check("stock deducted after sale", (await qty("item-a")) === 49 && (await qty("item-b")) === 49);
failSecondWriteOnce();
let failed = false;
try { await pos.updateSaleStatus(device, s1.id, "voided"); } catch { failed = true; }
check("void fails mid-way", failed);
check("sale stays completed after failed void", (await db.get("pos_sales", s1.id)).status === "completed");
check("no partial stock restore", (await qty("item-a")) === 49 && (await qty("item-b")) === 49, [await qty("item-a"), await qty("item-b")]);
await pos.updateSaleStatus(device, s1.id, "voided");
check("retry voids and restores both lines", (await db.get("pos_sales", s1.id)).status === "voided" && (await qty("item-a")) === 50 && (await qty("item-b")) === 50);

// ---- return
const s2 = await sell();
failSecondWriteOnce();
failed = false;
try { await pos.returnSaleLines(device, s2.id, { id: "ret-1", lines: [{ lineIndex: 0, quantity: 1 }, { lineIndex: 1, quantity: 1 }], reason: "t" }); } catch { failed = true; }
check("return fails mid-way", failed);
check("no return doc after failure", !(await db.get("pos_returns", "ret-1")));
check("sale unchanged after failed return", !(await db.get("pos_sales", s2.id)).returnedQuantities && (await qty("item-a")) === 49 && (await qty("item-b")) === 49);
const ok = await pos.returnSaleLines(device, s2.id, { id: "ret-1", lines: [{ lineIndex: 0, quantity: 1 }, { lineIndex: 1, quantity: 1 }], reason: "t" });
check("retry returns once", ok.sale.status === "refunded" && (await qty("item-a")) === 50 && (await qty("item-b")) === 50, [await qty("item-a"), await qty("item-b")]);
const again = await pos.returnSaleLines(device, s2.id, { id: "ret-1", lines: [{ lineIndex: 0, quantity: 1 }], reason: "t" });
check("replay of same return id is idempotent", (await qty("item-a")) === 50 && again.return.id === "ret-1");

if (failures.length) {
  console.log(`pos-void-return-atomic: ${failures.length} failed`);
  process.exit(1);
}
console.log(`pos-void-return-atomic: ${passed} checks passed`);
process.exit(0);
