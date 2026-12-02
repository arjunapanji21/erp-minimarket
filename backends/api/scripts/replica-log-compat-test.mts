/**
 * Backward compatibility: with the replica change log on, the legacy `/sync/pull` (sync_log, used by
 * slaves) returns exactly what it returns with the log off — same rows, cursors, secret stripping,
 * `_` collections still hidden.
 */
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "replica-compat-"));
process.env.DATABASE_KIND = "sqlite";
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore, putAndLog } = require("../dist/database.js");
const { SyncService } = require("../dist/sync/sync.service.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (ok) passed += 1;
  else {
    failures.push(name);
    console.log(`  FAIL ${name}`, detail === undefined ? "" : JSON.stringify(detail).slice(0, 300));
  }
};

const slave = { id: "slave1", name: "Kasir 2", role: "slave", registerCode: "K2", clientKind: null };
const master = { id: "master", name: "PC master", role: "master", registerCode: null, clientKind: null };
const manager = { accountId: "u1", role: "owner" };

async function scenario(replica: boolean) {
  process.env.DATABASE_FILE = join(dir, `${replica ? "on" : "off"}.db`);
  process.env.KIT_REPLICA_LOG = replica ? "true" : "false";
  const db = await createDataStore();
  const at = (i: number) => new Date(Date.parse("2026-11-01T00:00:00Z") + i * 1000).toISOString();
  const row = (id: string, i: number, extra: Record<string, unknown> = {}) => ({
    id, createdAt: at(i), updatedAt: at(i), version: 1, deletedAt: null, originDeviceId: "server", ...extra,
  });
  const log = (collection: string, entity: Record<string, unknown>, i: number, op = "insert") =>
    putAndLog(db, collection, entity, {
      changeId: `c-${collection}-${entity.id}-${i}`, collection, entityId: String(entity.id), operation: op,
      payload: entity, version: Number(entity.version), originDeviceId: "server", changedAt: at(i),
    });
  for (let i = 0; i < 25; i += 1) await log("inventory", row(`inv${i}`, i, { name: `Item ${i}` }), i);
  await log("pos_users", row("u1", 30, { name: "Owner", pinSalt: "salt-placeholder", pinHash: "hash-placeholder" }), 30);
  await log("auth_accounts", row("a1", 31, { username: "owner", salt: "salt-placeholder", hash: "hash-placeholder" }), 31);
  await log("_stock_ledger", row("l1", 32), 32); // internal: logged in sync_log here only to prove it stays hidden
  await db.put("_stock_ledger", row("l2", 33)); // put without sync_log (real POS path)
  await log("inventory", { ...row("inv3", 34, { name: "Item 3b" }), version: 2 }, 34, "update");
  await log("inventory", { ...row("inv4", 35), version: 2, deletedAt: at(35) }, 35, "delete");
  await db.transaction(async () => {
    await log("pos_sales", row("s1", 36, { total: 5 }), 36);
    await log("members", row("m1", 37), 37);
  });
  const svc = new SyncService(db, {} as never, {} as never);
  const pages: unknown[] = [];
  for (const [device, user] of [[slave, null], [master, null], [slave, manager]] as const) {
    let cursor = "0";
    for (let guard = 0; guard < 20; guard += 1) {
      const page = await svc.pull(device, cursor, "7", undefined, user);
      pages.push(page);
      cursor = page.nextCursor;
      if (!page.hasMore) break;
    }
  }
  pages.push(await svc.pull(slave, "0", "1000", "inventory,pos_users"));
  pages.push(await svc.cursor());
  const replicaRows = replica ? Number((await db.query("SELECT COUNT(*) AS n FROM replica_log"))[0].n) : 0;
  db.close();
  return { pages, replicaRows };
}

const off = await scenario(false);
const on = await scenario(true);
check("legacy sync/pull identical with replica log on/off", JSON.stringify(off.pages) === JSON.stringify(on.pages), {
  off: JSON.stringify(off.pages).length,
  on: JSON.stringify(on.pages).length,
});
check("replica log actually captured rows in the 'on' run", on.replicaRows > 0, on.replicaRows);
const text = JSON.stringify(on.pages);
check("legacy pull still strips secrets", !/pinHash|"hash"|"salt"|pinSalt/.test(text));
check("legacy pull still hides `_` collections", !text.includes("_stock_ledger"));
const { remoteDenyReason } = require("../dist/net/request-origin.js");
check("replica feed route blocked from the tunnel", Boolean(remoteDenyReason("GET", "/system/replica-log/pull")) && Boolean(remoteDenyReason("POST", "/api/v1/system/replica-log/ack")) === Boolean(remoteDenyReason("POST", "/api/v1/system/replica/manifest")));

rmSync(dir, { recursive: true, force: true });
if (failures.length) {
  console.log(`replica-log-compat-test: ${failures.length} gagal, ${passed} lulus`);
  process.exit(1);
}
console.log(`replica-log-compat-test: ${passed} lulus`);
process.exit(0);
