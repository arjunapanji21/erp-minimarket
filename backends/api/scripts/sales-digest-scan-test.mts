/** #168: digest mode scan = digest SQL (hari WIB, hanya nota dalam rentang, tanpa penanda partial). */
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "digest-scan-"));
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
const sale = (id: string, completedAt: string, total: number, extra: Record<string, unknown> = {}) =>
  db.put("pos_sales", {
    id, registerCode: "K1", saleNo: id, status: "completed", completedAt, total, paymentMethod: "cash",
    lines: [{ quantity: 2, unitCost: 100 }], updatedAt: completedAt, ...extra,
  });
await sale("a", "2026-11-16T19:00:00.000Z", 1000); // 17 Nov 02.00 WIB
await sale("b", "2026-11-17T05:00:00.000Z", 2000); // 17 Nov 12.00 WIB
await sale("c", "2026-11-16T10:00:00.000Z", 5000); // 16 Nov 17.00 WIB → di luar
await sale("d", "2026-11-17T06:00:00.000Z", 9000, { status: "voided" });

const withSql = new PosService(db, {});
const noSql = Object.create(db, { query: { value: undefined } });
const scan = new PosService(noSql, {});

const a = await withSql.salesReportDigest({ from: "2026-11-17", to: "2026-11-17" });
const b = await scan.salesReportDigest({ from: "2026-11-17", to: "2026-11-17" });
check("SQL: 2 nota hari 17 Nov WIB, omzet 3000", a.transactions === 2 && a.revenue === 3000, a);
check("scan memakai jalur scan", b.source === "scan" && a.source === "sql", b.source);
check("scan = SQL (transaksi, omzet, HPP, item)", b.transactions === a.transactions && b.revenue === a.revenue && b.cogs === a.cogs && b.itemsSold === a.itemsSold, [a, b]);
check("scan tidak partial untuk periode kecil", b.partial === false);
check("hari 17 Nov, bukan 16", b.byDay.length === 1 && b.byDay[0].day === "2026-11-17", b.byDay);

const all = await scan.salesReportDigest({});
check("tanpa rentang: 3 nota selesai", all.transactions === 3, all.transactions);

rmSync(dir, { recursive: true, force: true });
if (failures.length) {
  console.log(`sales-digest-scan-test: ${failures.length} gagal`);
  process.exit(1);
}
console.log(`sales-digest-scan-test: ${passed} lulus`);
process.exit(0);
