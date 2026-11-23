/**
 * #253 A1: /sync/push with a stock movement must not deadlock against a POS task that holds the
 * stock queue and is waiting for the push transaction to settle (e.g. submitSale reading the DB).
 * Old order: push opened the transaction, then waited for the stock queue -> permanent hang.
 */
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "sync-deadlock-"));
process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(dir, "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { PosService } = require("../dist/pos/pos.service.js");
const { SyncService } = require("../dist/sync/sync.service.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TIMEOUT = Symbol("timeout");
const withTimeout = <T>(p: Promise<T>, ms = 3000): Promise<T | typeof TIMEOUT> =>
  Promise.race([p, sleep(ms).then(() => TIMEOUT)]);

const db = await createDataStore();
const pos = new PosService(db, {});
const license = { assertMutationAllowed: async () => undefined };
const sync = new SyncService(db, pos, license);
const master = { id: "master-pc", name: "master", role: "master" } as never;
const manager = { id: "u1", username: "owner", role: "owner" } as never;

const now = new Date().toISOString();
const base = { version: 1, deletedAt: null, createdAt: now, updatedAt: now, originDeviceId: "t" };
await db.put("inventory", { ...base, id: "item-a", name: "A", sku: "A", unit: "pcs", quantity: 10 });

const movementChange = (id: string, qty: number) => ({
  changeId: `chg-${id}`,
  entity: "stock_movements",
  entityId: id,
  operation: "insert",
  version: 1,
  changedAt: now,
  payload: {
    id, type: "purchase_in", itemId: "item-a", sku: "A", name: "A", unit: "pcs", quantity: qty,
    toLocationId: "loc-main", locationId: "loc-main", refNumber: `GRN-${id}`,
  },
});

// 1. Deterministic interleaving: a stock-queue holder (like submitSale) yields, then reads the DB
//    while the push is in flight. Reach the private queue at runtime so the test also runs on old code.
const holder = (pos as unknown as { exclusiveStock: <T>(fn: () => Promise<T>) => Promise<T> }).exclusiveStock(async () => {
  await sleep(30); // push starts meanwhile
  return db.get("inventory", "item-a");
});
const push = sync.push(master, [movementChange("mv1", 5)], manager);
const both = await withTimeout(Promise.all([holder, push]));
check("push + stock holder finish (no deadlock)", both !== TIMEOUT);
if (both !== TIMEOUT) {
  const [, res] = both as [unknown, { acceptedChangeIds: string[]; rejected: unknown[] }];
  check("movement accepted", res.acceptedChangeIds.includes("chg-mv1"), res);
  check("stock applied once", Number((await db.get("inventory", "item-a"))?.quantity) === 15);
}

// 2. Concurrent mix: several pushes and stock tasks at once must all finish.
if (both !== TIMEOUT) {
  const tasks: Promise<unknown>[] = [];
  for (let i = 0; i < 5; i += 1) {
    tasks.push(sync.push(master, [movementChange(`mv-mix-${i}`, 1)], manager));
    tasks.push(pos.recordOpeningBalance({ ...base, id: `item-new-${i}`, name: "N", sku: `N${i}`, unit: "pcs", quantity: 3 }, "t"));
  }
  const mix = await withTimeout(Promise.all(tasks));
  check("concurrent pushes and stock tasks finish", mix !== TIMEOUT);
  if (mix !== TIMEOUT) check("all mixed movements applied", Number((await db.get("inventory", "item-a"))?.quantity) === 20);
  // 3. The DB is usable afterwards (no stuck transaction).
  check("db read after", (await withTimeout(db.get("inventory", "item-a"), 1000)) !== TIMEOUT);
}

rmSync(dir, { recursive: true, force: true });
if (failures.length) {
  console.log(`sync-stock-deadlock-test: ${failures.length} failed`);
  process.exit(1);
}
console.log(`sync-stock-deadlock-test: ${passed} checks passed`);
process.exit(0);
