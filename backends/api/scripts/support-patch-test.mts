/**
 * P0–P2: HPP saat nota disimpan, shift yatim, dan hitungan HTTP 413 di log.
 * Jalankan setelah `tsc` (npm test sudah mengompilasi dulu).
 */
import { createRequire } from "node:module";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { saleLineUnitCost } = require("../dist/pos/pos-rules.js") as {
  saleLineUnitCost: (existing: unknown, base: number, factor: number) => number;
};
const { collectOrphanSales, markerSeeds } = require("../dist/system/orphan-shifts.js") as {
  collectOrphanSales: (sales: Record<string, unknown>[], shiftIds: Set<string>) => { shiftId: string; saleNo: string }[];
  markerSeeds: (rows: { shiftId: string; saleNo: string }[]) => { shiftId: string; saleNo: string }[];
};
const { countRecentEvents } = require("../dist/system/logger.js") as {
  countRecentEvents: (event: string, withinMs: number, now?: number) => number;
};

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    passed += 1;
    console.log(`  ok  ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name} ${JSON.stringify(detail ?? "").slice(0, 300)}`);
  }
}

check("HPP klien yang sudah ada tidak ditimpa", saleLineUnitCost(1500, 900, 12) === 1500, saleLineUnitCost(1500, 900, 12));
check("HPP kosong diisi dasar × faktor satuan", saleLineUnitCost(0, 1000, 12) === 12000, saleLineUnitCost(0, 1000, 12));
check("tanpa HPP master tetap 0", saleLineUnitCost(undefined, 0, 1) === 0);

const sales = [
  { saleNo: "A-2", shiftId: "missing", registerCode: "K1", completedAt: "2026-10-02T00:00:00.000Z", deletedAt: null },
  { saleNo: "A-1", shiftId: "missing", registerCode: "K1", completedAt: "2026-10-01T00:00:00.000Z", deletedAt: null },
  { saleNo: "B-1", shiftId: "ada", registerCode: "K1", completedAt: "2026-10-01T00:00:00.000Z", deletedAt: null },
  { saleNo: "C-1", shiftId: "lain", registerCode: "K2", completedAt: "2026-10-03T00:00:00.000Z", deletedAt: "2026-10-04T00:00:00.000Z" },
];
const orphans = collectOrphanSales(sales, new Set(["ada"]));
check("semua nota yatim terhitung, termasuk di luar 2000 terbaru", orphans.length === 2, orphans);
check("nota terhapus tidak dihitung", !orphans.some((row) => row.saleNo === "C-1"));
const seeds = markerSeeds(orphans);
check("satu penanda per shift, dari nota paling awal", seeds.length === 1 && seeds[0].saleNo === "A-1", seeds);

const dir = mkdtempSync(join(tmpdir(), "kit-413-"));
const prev = process.env.KIT_LOG_DIR;
process.env.KIT_LOG_DIR = dir;
const now = Date.parse("2026-11-06T12:00:00.000Z");
writeFileSync(
  join(dir, "kit-api.jsonl"),
  [
    JSON.stringify({ at: "2026-11-05T11:00:00.000Z", event: "http.413" }),
    JSON.stringify({ at: "2026-11-06T11:00:00.000Z", event: "http.413" }),
    JSON.stringify({ at: "2026-11-06T11:30:00.000Z", event: "server.start" }),
  ].join("\n") + "\n",
);
check("413 dalam 24 jam terhitung, yang lama dan event lain tidak", countRecentEvents("http.413", 24 * 60 * 60 * 1000, now) === 1);
if (prev === undefined) delete process.env.KIT_LOG_DIR;
else process.env.KIT_LOG_DIR = prev;
rmSync(dir, { recursive: true, force: true });

if (failures.length) {
  console.error(`support-patch: ${failures.length} gagal`);
  process.exit(1);
}
console.log(`support-patch: ${passed} lulus`);
