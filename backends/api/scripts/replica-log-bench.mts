/**
 * Replica change-log overhead on the cashier path (not part of `npm test`). Run on the target
 * master PC: `node scripts/replica-log-bench.mts [sales=500]`. One simulated sale = one transaction
 * writing the sale (~3 KB), 3 inventory rows (~1.5 KB), 3 `_stock_ledger` rows, with sync_log.
 */
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SALES = Number(process.argv[2] ?? 500);
const dir = mkdtempSync(join(tmpdir(), "replica-bench-"));
process.env.DATABASE_KIND = "sqlite";
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore, putAndLog } = require("../dist/database.js");

let runNo = 0;
async function run(replica: boolean) {
  process.env.DATABASE_FILE = join(dir, `run${(runNo += 1)}-${replica ? "on" : "off"}.db`);
  process.env.KIT_REPLICA_LOG = replica ? "true" : "false";
  const db = await createDataStore();
  const now = new Date().toISOString();
  const base = (id: string, extra: Record<string, unknown>) => ({ id, createdAt: now, updatedAt: now, version: 1, deletedAt: null, originDeviceId: "server", ...extra });
  const change = (collection: string, e: Record<string, unknown>) => ({ changeId: `${collection}-${e.id}-${Math.random()}`, collection, entityId: e.id, operation: "update", payload: e, version: 1, originDeviceId: "server", changedAt: now });
  for (let i = 0; i < 300; i += 1) await db.put("inventory", base(`inv${i}`, { name: `Item ${i}`, quantity: 1000, notes: "x".repeat(1400) }));
  const times: number[] = [];
  for (let s = 0; s < SALES; s += 1) {
    const t0 = performance.now();
    await db.transaction(async () => {
      const sale = base(`sale${s}`, { lines: "y".repeat(3000), total: 1 });
      await putAndLog(db, "pos_sales", sale, change("pos_sales", sale));
      for (let k = 0; k < 3; k += 1) {
        const inv = base(`inv${(s * 3 + k) % 300}`, { name: "Item", quantity: 1000 - s, notes: "x".repeat(1400) });
        await putAndLog(db, "inventory", inv, change("inventory", inv));
        await db.put("_stock_ledger", base(`led${s}-${k}`, { saleId: sale.id, qty: -1 }));
      }
    });
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const logBytes = replica ? Number((await db.query("SELECT COALESCE(SUM(LENGTH(body) + LENGTH(COALESCE(meta,'')) + 60), 0) AS n FROM replica_log WHERE txn <> 0"))[0].n) : 0;
  db.close();
  return { avg: times.reduce((a, b) => a + b, 0) / times.length, p95: times[Math.floor(times.length * 0.95)], logBytesPerSale: logBytes / SALES };
}

// Warm-up, then alternate rounds (order effects on the JIT / file cache dominate otherwise).
await run(false);
const offs: Array<Awaited<ReturnType<typeof run>>> = [];
const ons: typeof offs = [];
for (let round = 0; round < 3; round += 1) {
  offs.push(await run(false));
  ons.push(await run(true));
}
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const off = { avg: median(offs.map((r) => r.avg)), p95: median(offs.map((r) => r.p95)) };
const on = { avg: median(ons.map((r) => r.avg)), p95: median(ons.map((r) => r.p95)), logBytesPerSale: ons[0].logBytesPerSale };
const fmt = (n: number) => n.toFixed(2);
console.log(`sales=${SALES} off avg ${fmt(off.avg)} ms p95 ${fmt(off.p95)} ms | on avg ${fmt(on.avg)} ms p95 ${fmt(on.p95)} ms | +${fmt(on.avg - off.avg)} ms/sale | log ≈ ${Math.round(on.logBytesPerSale)} B/sale`);
rmSync(dir, { recursive: true, force: true });
