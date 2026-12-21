/** Rincian laporan penjualan dari master: produk/kategori/kasir/metode bayar, retur dikurangkan di hari retur. */
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "report-breakdown-"));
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
await db.put("inventory", { id: "p1", sku: "S1", name: "Teh", category: "MINUM", updatedAt: "2026-11-01T00:00:00.000Z" });
await db.put("inventory", { id: "p2", sku: "S2", name: "Roti", category: "ROTI", updatedAt: "2026-11-01T00:00:00.000Z" });
const sale = (id: string, completedAt: string, cashier: string, pay: string, lines: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) =>
  db.put("pos_sales", {
    id, registerCode: "K1", saleNo: id, status: "completed", completedAt, paymentMethod: pay,
    cashierUsername: cashier, cashierName: cashier, discount: 0,
    total: lines.reduce((s, l) => s + Number(l.lineTotal), 0), lines, updatedAt: completedAt, ...extra,
  });
await sale("a", "2026-11-17T03:00:00.000Z", "ani", "cash", [
  { productId: "p1", sku: "S1", name: "Teh", quantity: 2, lineTotal: 10000 },
  { productId: "p2", sku: "S2", name: "Roti", quantity: 1, lineTotal: 5000 },
]);
await sale("b", "2026-11-17T04:00:00.000Z", "budi", "qris", [{ productId: "p1", sku: "S1", name: "Teh", quantity: 1, lineTotal: 5000 }]);
await sale("c", "2026-11-17T05:00:00.000Z", "ani", "cash", [{ productId: "p2", sku: "S2", name: "Roti", quantity: 3, lineTotal: 15000 }], { status: "voided" });
await sale("d", "2026-11-10T05:00:00.000Z", "ani", "cash", [{ productId: "p2", sku: "S2", name: "Roti", quantity: 1, lineTotal: 5000 }]);
await db.put("pos_returns", {
  id: "r1", saleId: "a", createdAt: "2026-11-17T08:00:00.000Z", paymentMethod: "cash", amount: 5000,
  lines: [{ productId: "p1", sku: "S1", name: "Teh", quantity: 1, amount: 5000 }], updatedAt: "2026-11-17T08:00:00.000Z",
});

const svc = new PosService(db, {});
const range = { from: "2026-11-17", to: "2026-11-17" };

const prod = await svc.salesReportBreakdown({ by: "product", ...range });
const teh = prod.rows.find((r: any) => r.sku === "S1");
const roti = prod.rows.find((r: any) => r.sku === "S2");
check("produk: void dan di luar rentang tidak dihitung", prod.total === 2, prod);
check("produk Teh: 3 qty - 1 retur = 2, omzet 15000-5000=10000", teh?.qty === 2 && teh?.amount === 10000 && teh?.txnCount === 2, teh);
check("produk Roti: 1 qty, 5000", roti?.qty === 1 && roti?.amount === 5000, roti);
check("urut omzet turun", prod.rows[0].sku === "S1");

const cat = await svc.salesReportBreakdown({ by: "category", ...range });
const minum = cat.rows.find((r: any) => r.categoryCode === "MINUM");
check("kategori MINUM dari inventory, retur dikurangi", minum?.amount === 10000 && minum?.qty === 2, cat);

const cash = await svc.salesReportBreakdown({ by: "cashier", ...range });
const ani = cash.rows.find((r: any) => r.cashier === "ani");
const budi = cash.rows.find((r: any) => r.cashier === "budi");
check("kasir ani: 1 nota, 15000 - 5000 retur", ani?.txnCount === 1 && ani?.total === 10000, ani);
check("kasir budi: 5000", budi?.total === 5000 && budi?.txnCount === 1, budi);

const pay = await svc.salesReportBreakdown({ by: "payment", ...range });
const cashPay = pay.rows.find((r: any) => r.paymentMethod === "cash");
const qris = pay.rows.find((r: any) => r.paymentMethod === "qris");
check("bayar cash: 15000 - 5000", cashPay?.total === 10000 && cashPay?.txnCount === 1, cashPay);
check("bayar qris: 5000", qris?.total === 5000, qris);

const onlyBudi = await svc.salesReportBreakdown({ by: "product", ...range, cashier: "budi" });
check("filter kasir budi: hanya Teh 1", onlyBudi.total === 1 && onlyBudi.rows[0].qty === 1, onlyBudi);

const page = await svc.salesReportBreakdown({ by: "product", ...range, limit: 1, offset: 1 });
check("paginasi: total 2, 1 baris", page.total === 2 && page.rows.length === 1 && page.rows[0].sku === "S2", page);

const filtered = await svc.listSales({ ...range, cashier: "budi" });
check("listSales filter cashier", filtered.rows.length === 1 && filtered.total === 1, filtered.rows.length);
const byPay = await svc.listSales({ ...range, paymentMethod: "cash" });
check("listSales filter paymentMethod (void ikut daftar)", byPay.rows.length === 2, byPay.rows.length);

rmSync(dir, { recursive: true, force: true });
if (failures.length) {
  console.log(`pos-report-breakdown-test: ${failures.length} gagal`);
  process.exit(1);
}
console.log(`pos-report-breakdown-test: ${passed} lulus`);
process.exit(0);
