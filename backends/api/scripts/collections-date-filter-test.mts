/** Filter tanggal GET /collections/:name: daftar putih `dateField`, injeksi ditolak, batas hari WIB inklusif. */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "date-filter-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { EntitiesService, resolveDateField, COLLECTION_DATE_FIELDS } = require("../dist/entities/entities.service.js");
const { PosService } = require("../dist/pos/pos.service.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));
const throws = (fn: () => unknown) => {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
};

check("tanpa dateField dan tanpa from/to → tidak ada filter", resolveDateField({}) === undefined);
check("from/to tanpa dateField → default `date`", resolveDateField({ from: "2026-10-01" }) === "date");
check("field di daftar putih diterima", resolveDateField({ dateField: "issueDate", from: "2026-10-01" }) === "issueDate");
for (const bad of [
  "date') OR 1=1 --",
  "date; DROP TABLE entities",
  "data",
  "$.date",
  "a.b",
  "password",
  "date ",
]) {
  const rejected = bad.trim() === "date" ? false : throws(() => resolveDateField({ dateField: bad, from: "2026-10-01" }));
  if (bad.trim() === "date") check("spasi di sekitar nama dipangkas", resolveDateField({ dateField: bad }) === "date");
  else check(`ditolak: ${bad}`, rejected);
}
check("daftar putih tidak memuat kolom sensitif", !COLLECTION_DATE_FIELDS.has("passwordHash") && !COLLECTION_DATE_FIELDS.has("pin"));

const db = await createDataStore();
const svc = new EntitiesService(db, new PosService(db, {}));
const rows = [
  ["g1", "2026-09-30"],
  ["g2", "2026-10-01"],
  ["g3", "2026-10-15"],
  ["g4", "2026-10-31"],
  ["g5", "2026-11-01"],
];
for (const [id, date] of rows) await svc.create("goods_receipts", { id, date, number: id }, "dev1");

const inRange = await svc.list("goods_receipts", { from: "2026-10-01", to: "2026-10-31" });
check("rentang inklusif di kedua ujung", inRange.map((r: { id: string }) => r.id).sort().join() === "g2,g3,g4", inRange.map((r: { id: string }) => r.id));
check("count sama dengan list", (await svc.count("goods_receipts", { from: "2026-10-01", to: "2026-10-31" })) === 3);
const onlyFrom = await svc.list("goods_receipts", { from: "2026-10-31" });
check("hanya from", onlyFrom.map((r: { id: string }) => r.id).sort().join() === "g4,g5");
let rejected = false;
try {
  await svc.list("goods_receipts", { from: "2026-10-01", dateField: "date') OR 1=1 --" });
} catch {
  rejected = true;
}
check("service menolak dateField berbahaya (list)", rejected);
rejected = false;
try {
  await svc.count("goods_receipts", { dateField: "x'; --" });
} catch {
  rejected = true;
}
check("service menolak dateField berbahaya (count)", rejected);
check("data tidak rusak setelah percobaan injeksi", (await svc.count("goods_receipts", {})) === 5);

if (failures.length) {
  console.log(`collections-date-filter-test: ${failures.length} gagal`);
  process.exit(1);
}
console.log(`collections-date-filter-test: ${passed} ok`);
process.exit(0);
