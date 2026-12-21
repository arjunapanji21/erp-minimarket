/** Cek-id read-only untuk failover: melaporkan id yang belum ada di master, tanpa menulis apa pun. */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "missing-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { PosService } = require("../dist/pos/pos.service.js");
const { PosController } = require("../dist/pos/pos.controller.js");
const { MISSING_CHECK_MAX_IDS } = require("../dist/pos/missing-records.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));

const db = await createDataStore();
const controller = new PosController(new PosService(db, {}));
const now = new Date().toISOString();
const base = { version: 1, deletedAt: null, createdAt: now, updatedAt: now, originDeviceId: "seed" };
await db.put("pos_sales", { ...base, id: "sale-a", status: "completed" });
await db.put("pos_sales", { ...base, id: "sale-b", status: "voided" });
await db.put("pos_returns", { ...base, id: "ret-a" });
await db.put("pos_cash_movements", { ...base, id: "cash-a" });
await db.put("pos_shifts", { ...base, id: "sh-open", status: "open" });
await db.put("pos_shifts", { ...base, id: "sh-closed", status: "closed" });

const before = JSON.stringify([await db.all("pos_sales"), await db.all("pos_shifts")]);
const res = await controller.missingRecords({
  sales: ["sale-a", "sale-x", "sale-x"],
  returns: ["ret-a", "ret-x"],
  cashMovements: ["cash-a", "cash-x"],
  shifts: ["sh-open", "sh-x"],
  saleStatuses: ["sale-a", "sale-b", "sale-x"],
  closedShifts: ["sh-open", "sh-closed", "sh-x"],
});
check("nota: hanya yang tidak ada (tanpa duplikat)", JSON.stringify(res.sales) === '["sale-x"]', res.sales);
check("retur", JSON.stringify(res.returns) === '["ret-x"]', res.returns);
check("kas", JSON.stringify(res.cashMovements) === '["cash-x"]', res.cashMovements);
check("shift buka", JSON.stringify(res.shifts) === '["sh-x"]', res.shifts);
check("status nota: hilang bila nota tak ada atau masih completed", JSON.stringify(res.saleStatuses) === '["sale-a","sale-x"]', res.saleStatuses);
check("tutup shift: hilang bila tak ada atau masih open", JSON.stringify(res.closedShifts) === '["sh-open","sh-x"]', res.closedShifts);
check("read-only: data tidak berubah", before === JSON.stringify([await db.all("pos_sales"), await db.all("pos_shifts")]));
check("body kosong → semua daftar kosong", Object.values(await controller.missingRecords(undefined as never)).every((v) => Array.isArray(v) && v.length === 0));

async function status(fn: () => Promise<unknown>): Promise<number | "ok"> {
  try {
    await fn();
    return "ok";
  } catch (error) {
    return (error as { getStatus?: () => number }).getStatus?.() ?? 500;
  }
}
check("id kosong → 400", (await status(() => controller.missingRecords({ sales: ["  "] }))) === 400);
check("bukan daftar → 400", (await status(() => controller.missingRecords({ sales: "sale-a" }))) === 400);
check("terlalu banyak id → 400", (await status(() => controller.missingRecords({ sales: Array.from({ length: MISSING_CHECK_MAX_IDS + 1 }, (_, i) => `s${i}`) }))) === 400);

if (failures.length) {
  console.log(`pos-missing-records-test: ${failures.length} gagal`);
  process.exit(1);
}
console.log(`pos-missing-records-test: ${passed} lulus`);
process.exit(0);
