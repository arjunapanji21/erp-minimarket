/** Id wajib dari klien (kunci idempoten) pada nota, shift, kas, dan retur; kiriman ulang tidak menggandakan. */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "sale-id-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { PosService } = require("../dist/pos/pos.service.js");
const { PosController } = require("../dist/pos/pos.controller.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));

const db = await createDataStore();
const pos = new PosService(db, {});
const controller = new PosController(pos);
const slave = { id: "dev-k1", name: "Kasir 1", role: "slave", registerCode: "K1" };
const req = { device: slave, headers: {} };
const now = new Date().toISOString();
const base = { version: 1, deletedAt: null, createdAt: now, updatedAt: now, originDeviceId: "seed" };
await db.addDevice(slave.id, slave.name, "hash-k1");
await db.put("_device_meta", { ...base, id: slave.id, role: "slave", registerCode: "K1" });
await db.put("inventory", { ...base, id: "item-a", name: "Item a", sku: "A", unit: "pcs", sellPrice: 10_000, quantity: 100 });
await db.put("pos_shifts", { ...base, id: "sh-k1", registerCode: "K1", deviceId: slave.id, cashierUsername: "kasir", cashierName: "Kasir", openingCash: 0, status: "open", openedAt: now });

async function status(fn: () => Promise<unknown> | unknown): Promise<number | "ok"> {
  try {
    await fn();
    return "ok";
  } catch (error) {
    return (error as { getStatus?: () => number }).getStatus?.() ?? 500;
  }
}
const sale = (id?: string, no = "S-1") => ({
  ...(id !== undefined ? { id } : {}),
  registerCode: "K1", saleNo: no, shiftId: "sh-k1", status: "completed", completedAt: now, cashierUsername: "kasir", cashierName: "Kasir",
  paymentMethod: "cash", tendered: 10_000, total: 10_000, tax: 0, promoDiscount: 0, pointsRedeemValue: 0, discount: 0,
  lines: [{ productId: "item-a", sku: "A", name: "Item a", unit: "pcs", quantity: 1, unitPrice: 10_000, lineTotal: 10_000 }],
});

check("nota tanpa id → 400", (await status(() => controller.submitSale(req, sale(undefined)))) === 400);
check("nota id kosong → 400", (await status(() => controller.submitSale(req, sale("   ")))) === 400);
check("tidak ada nota yang tersimpan tanpa id", (await db.all("pos_sales")).length === 0);
check("shift tanpa id → 400", (await status(() => controller.openShift(req, { registerCode: "K1", cashierUsername: "kasir", cashierName: "K", openingCash: 0 } as never))) === 400);
check("kas tanpa id → 400", (await status(() => controller.recordCashMovement(req, "sh-k1", { kind: "cash-out", amount: 1000, reason: "x" }))) === 400);
check("retur tanpa id → 400", (await status(() => controller.returnSaleLines(req, "sale-x", { lines: [] }))) === 400);

check("nota ber-id diterima", (await status(() => controller.submitSale(req, sale("sale-uuid-1")))) === "ok");
check("kiriman ulang id sama = satu baris", (await status(() => controller.submitSale(req, sale("sale-uuid-1")))) === "ok" && (await db.all("pos_sales")).length === 1);
check("kiriman ulang mengembalikan nota yang sama", (await controller.submitSale(req, sale("sale-uuid-1"))).id === "sale-uuid-1");
check("stok hanya terpotong sekali", Number((await db.get("inventory", "item-a")).quantity) === 99);
const shift = await controller.openShift(req, { id: "SHF-20261221-K2-abcd1234", registerCode: "K2", cashierUsername: "kasir", cashierName: "K", openingCash: 0 } as never).catch((e: unknown) => e);
check("shift ber-id lolos validasi id", !(shift as { getStatus?: () => number }).getStatus || (shift as { getStatus: () => number }).getStatus() !== 400, shift);

if (failures.length) {
  console.log(`pos-sale-id-required-test: ${failures.length} gagal`);
  process.exit(1);
}
console.log(`pos-sale-id-required-test: ${passed} lulus`);
process.exit(0);
