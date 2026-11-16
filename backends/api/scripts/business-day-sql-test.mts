/** #167: hari bisnis WIB di SQL (laporan/indeks) = fungsi JS; nota 00.00–06.59 WIB tidak jatuh ke hari sebelumnya. */
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const m = require("../dist/business-day.js") as typeof import("../src/business-day");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`)));

const samples: Array<[string, string]> = [
  ["2026-11-16T19:00:00.000Z", "2026-11-17"], // 02.00 WIB
  ["2026-11-16T16:59:59.999Z", "2026-11-16"], // 23.59 WIB
  ["2026-11-16T17:00:00.000Z", "2026-11-17"], // 00.00 WIB
  ["2026-12-31T20:00:00Z", "2027-01-01"],
  ["2026-11-17T02:00:00+07:00", "2026-11-17"],
  ["2026-11-17T00:30:00+07:00", "2026-11-17"],
  ["2026-11-17", "2026-11-17"], // tanggal polos tidak digeser
  ["2026-11-17 02:00:00", "2026-11-17"], // tanpa zona: apa adanya
];
for (const [input, want] of samples) check(`JS ${input}`, m.businessDayKey(input) === want);

const db = new DatabaseSync(":memory:");
db.exec("CREATE TABLE entities (collection TEXT, id TEXT, data TEXT, deleted_at TEXT)");
const ins = db.prepare("INSERT INTO entities VALUES ('pos_sales', ?, ?, NULL)");
samples.forEach(([input], i) => ins.run(`s${i}`, JSON.stringify({ completedAt: input, total: 1000 })));
ins.run("biz", JSON.stringify({ businessDate: "2026-11-20", total: 1 }));
ins.run("none", JSON.stringify({ total: 1 }));

const rows = db.prepare(`SELECT id, ${m.saleDaySql("data")} AS day FROM entities`).all() as Array<{ id: string; day: string }>;
const byId = new Map(rows.map((r) => [r.id, r.day]));
samples.forEach(([input, want], i) => check(`SQL ${input}`, byId.get(`s${i}`) === want));
check("SQL businessDate dipakai bila tanpa completedAt", byId.get("biz") === "2026-11-20");
check("SQL tanpa tanggal = kosong", byId.get("none") === "");

const range = db.prepare(`SELECT COUNT(*) AS n FROM entities WHERE ${m.saleDaySql("data")} >= ? AND ${m.saleDaySql("data")} <= ?`).get("2026-11-17", "2026-11-17") as { n: number };
check("rentang 17 Nov memuat nota 02.00 WIB", range.n >= 5);
db.exec(`CREATE INDEX idx ON entities(collection, ${m.saleDaySql("data")})`);
check("indeks ekspresi dapat dibuat (deterministik)", true);

if (failures.length) {
  console.log(`business-day-sql-test: ${failures.length} gagal`);
  process.exit(1);
}
console.log(`business-day-sql-test: ${passed} lulus`);
