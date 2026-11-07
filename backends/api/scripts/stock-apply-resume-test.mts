/**
 * #21 / #23: applyStockMovement klaim pending → tulis stok → applied;
 * retry setelah pending tidak memotong dua kali dan menuntaskan efek.
 */
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js") as {
  createDataStore: () => Promise<{
    put: (c: string, e: Record<string, unknown>) => Promise<void>;
    get: (c: string, id: string) => Promise<Record<string, unknown> | null>;
    appendChange: (c: Record<string, unknown>) => Promise<boolean>;
    changeExists: (id: string) => Promise<boolean>;
  }>;
};
const { PosService } = require("../dist/pos/pos.service.js") as {
  PosService: new (db: unknown, devices: unknown) => {
    applyStockMovement: (
      row: Record<string, unknown>,
      deviceId: string,
    ) => Promise<{ applied: boolean; reason?: string; quantity?: number }>;
  };
};
const { STOCK_LEDGER, STOCK_MOVEMENTS } = require("../dist/inventory/stock-ledger.js") as {
  STOCK_LEDGER: string;
  STOCK_MOVEMENTS: string;
};

const dir = mkdtempSync(join(tmpdir(), "stock-resume-"));
process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(dir, "kit-master.db");
process.env.KIT_APP_VERSION = "stock-resume-test";
process.env.KIT_LOG_STDOUT = "false";

let passed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (!ok) {
    console.log(`  FAIL ${name}`, detail ?? "");
    process.exitCode = 1;
    return;
  }
  passed += 1;
  console.log(`  ok  ${name}`);
}

const db = await createDataStore();
const pos = new PosService(db, {});

const now = new Date().toISOString();
await db.put("inventory", {
  id: "item-a",
  name: "Teh",
  sku: "TEH",
  unit: "pcs",
  quantity: 10,
  version: 1,
  deletedAt: null,
  createdAt: now,
  updatedAt: now,
  originDeviceId: "master",
});

const movement = {
  id: "mov-resume-1",
  _kind: "movement",
  type: "purchase_in",
  itemId: "item-a",
  quantity: 5,
  refNumber: "GR-R1",
  version: 1,
  deletedAt: null,
  createdAt: now,
  updatedAt: now,
  originDeviceId: "master",
};
await db.put(STOCK_MOVEMENTS, movement);

// Simulasikan crash setelah klaim pending, sebelum stok berubah.
await db.put(STOCK_LEDGER, {
  id: "mov-resume-1",
  createdAt: now,
  updatedAt: now,
  version: 1,
  deletedAt: null,
  originDeviceId: "master",
  itemId: "item-a",
  type: "purchase_in",
  delta: 5,
  refNumber: "GR-R1",
  status: "pending",
  before: 10,
  after: 15,
});

const first = await pos.applyStockMovement(movement, "master");
const qty1 = Number((await db.get("inventory", "item-a"))?.quantity ?? -1);
check("resume pending menerapkan +5 sekali", first.applied === true && qty1 === 15, { first, qty1 });

const second = await pos.applyStockMovement(movement, "master");
const qty2 = Number((await db.get("inventory", "item-a"))?.quantity ?? -1);
check("apply ulang tidak menambah stok", second.applied === false && qty2 === 15, { second, qty2 });

const ledger = await db.get(STOCK_LEDGER, "mov-resume-1");
check("ledger final berstatus applied", ledger?.status === "applied", ledger);

// Jalur baru: apply penuh dari nol.
await db.put("inventory", {
  ...(await db.get("inventory", "item-a"))!,
  quantity: 15,
  version: 2,
  updatedAt: now,
});
const movement2 = { ...movement, id: "mov-resume-2", quantity: 3 };
await db.put(STOCK_MOVEMENTS, movement2);
const fresh = await pos.applyStockMovement(movement2, "master");
const qty3 = Number((await db.get("inventory", "item-a"))?.quantity ?? -1);
check("apply baru menambah stok sekali", fresh.applied === true && qty3 === 18, { fresh, qty3 });
const again = await pos.applyStockMovement(movement2, "master");
check("apply baru idempoten", again.applied === false && Number((await db.get("inventory", "item-a"))?.quantity) === 18, again);

console.log(process.exitCode ? `FAILED (${passed} ok)` : `stock-apply-resume: ${passed} ok`);
rmSync(dir, { recursive: true, force: true });
