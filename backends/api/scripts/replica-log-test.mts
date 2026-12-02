/**
 * Cloud replica change log (pilot): triggers, tombstones, groups, cursor/idempotent batches,
 * backfill, and the full roundtrip master → feed → mirror → exported .db → row-by-row compare.
 */
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const dir = mkdtempSync(join(tmpdir(), "replica-log-"));
process.env.DATABASE_KIND = "sqlite";
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { REPLICA_TABLES } = require("../dist/sync/replica-log.js");
const { ReplicaMirror, ReplicaCursorMismatch, ReplicaResnapshotRequired, exportMirrorToSqlite } = require("../dist/sync/replica-mirror.js");
const { UserSessionsService, USER_SESSIONS } = require("../dist/auth/user-sessions.service.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (ok) passed += 1;
  else {
    failures.push(name);
    console.log(`  FAIL ${name}`, detail === undefined ? "" : JSON.stringify(detail).slice(0, 300));
  }
};

type Row = Record<string, unknown>;
const T0 = Date.parse("2026-11-01T00:00:00.000Z");
let clock = 0;
const iso = () => new Date(T0 + (clock += 1000)).toISOString();
const ent = (id: string, extra: Row = {}, version = 1): Row => {
  const at = iso();
  return { id, createdAt: at, updatedAt: at, version, deletedAt: null, originDeviceId: "server", ...extra };
};

async function openStore(file: string, replica: boolean) {
  process.env.DATABASE_FILE = file;
  process.env.KIT_REPLICA_LOG = replica ? "true" : "false";
  return createDataStore();
}
const logRows = (db: any) => db.query("SELECT seq, txn, tbl, pk, op FROM replica_log ORDER BY seq") as Promise<Row[]>;
const tail = async (db: any, n: number) => (await logRows(db)).slice(-n);

const LEGACY_DOC = `INSERT INTO legacy_archive_docs (id, source, kind, doc_no, doc_date, party_name, total, paid) VALUES (?, 'ipos', 'sale', ?, '2024-01-02', 'Budi', ?, ?)`;
const LEGACY_LINE = `INSERT INTO legacy_archive_lines (doc_id, sku, name, qty, unit, unit_price, line_total, unit_cost) VALUES (?, ?, ?, ?, 'pcs', ?, ?, ?)`;
const LEGACY_STAGE = `INSERT INTO legacy_archive_stage_lines (source, kind, doc_no, sku, name, qty, unit, unit_price, line_total) VALUES ('ipos', 'sale', ?, 'A', 'x', 1, 'pcs', 1, 1)`;

// ------------------------------------------------------------------ (a) triggers per table
{
  const db = await openStore(join(dir, "a.db"), true);
  check("a: log installed, empty", (await logRows(db)).length === 0);

  await db.put("products", ent("p1", { name: "Kopi" }));
  let [r] = await tail(db, 1);
  check("a: insert entities → logged upsert", r?.op === "U" && r?.tbl === "entities" && r?.pk === JSON.stringify(["products", "p1"]), r);
  const [body] = await db.query("SELECT body FROM replica_log ORDER BY seq DESC LIMIT 1");
  const [stored] = await db.query("SELECT data FROM entities WHERE collection = 'products' AND id = 'p1'");
  check("a: payload = raw data text (byte-identical)", body?.body === stored?.data);

  await db.put("products", ent("p1", { name: "Kopi Susu" }, 2));
  [r] = await tail(db, 1);
  check("a: update entities → U", r?.op === "U" && (await logRows(db)).length === 2, r);

  await db.put("_stock_ledger", ent("led1", { qty: 3 }));
  [r] = await tail(db, 1);
  check("a: _stock_ledger captured", r?.pk === JSON.stringify(["_stock_ledger", "led1"]) && r?.op === "U", r);
  for (const c of ["_migrations", "_license_enforcement", "_device_meta", "__public"]) {
    await db.put(c, ent(`${c}-1`));
    [r] = await tail(db, 1);
    check(`a: ${c} captured`, r?.pk === JSON.stringify([c, `${c}-1`]), r);
  }

  const n0 = (await logRows(db)).length;
  await db.put(USER_SESSIONS, ent("sess1", { accountId: "a" }));
  await db.addDevice("dev1", "Kasir 1", "hash-placeholder");
  await db.appendChange({ changeId: "c1", collection: "products", entityId: "p1", operation: "update", payload: {}, version: 2, originDeviceId: "x", changedAt: iso() });
  await db.bumpDbEpoch();
  await db.exec(LEGACY_STAGE, ["S-1"]);
  check("a: sessions/devices/sync_log/store_meta/stage not captured", (await logRows(db)).length === n0);
  // put the epoch back so the log generation stays valid for the next checks
  await db.exec("UPDATE store_meta SET value = '1' WHERE key = 'db_epoch'");

  await db.exec(LEGACY_DOC, ["d1", "N-1", 1000.5, 1000.5]);
  [r] = await tail(db, 1);
  check("a: legacy_archive_docs insert", r?.tbl === "legacy_archive_docs" && r?.pk === JSON.stringify(["d1"]) && r?.op === "I", r);
  await db.exec(LEGACY_LINE, ["d1", "A", "", 2, 250.25, 500.5, 0.1 + 0.2]);
  [r] = await tail(db, 1);
  const [line] = await db.query("SELECT rowid AS rid FROM legacy_archive_lines WHERE doc_id = 'd1'");
  check("a: legacy_archive_lines insert keyed by rowid", r?.tbl === "legacy_archive_lines" && r?.pk === JSON.stringify([line.rid]), r);
  await db.exec("UPDATE legacy_archive_lines SET name = 'Gula' WHERE name = ''");
  [r] = await tail(db, 1);
  check("a: legacy_archive_lines update → U", r?.op === "U" && r?.tbl === "legacy_archive_lines", r);
  await db.exec(`INSERT INTO legacy_import_runs (id, source, file_name, file_hash, imported_at, actor, mode, summary_json) VALUES ('run1', 'ipos', 'f.xlsx', 'h', ?, 'owner', 'apply', '{}')`, [iso()]);
  [r] = await tail(db, 1);
  check("a: legacy_import_runs insert", r?.tbl === "legacy_import_runs" && r?.op === "I", r);

  // groups: one transaction = one txn id; separate writes = separate ids
  await db.transaction(async () => {
    await db.put("pos_sales", ent("s1", { total: 10 }));
    await db.put("_stock_ledger", ent("led2", { qty: -1 }));
    await db.put("inventory", ent("i1", { quantity: 9 }));
    await db.exec(LEGACY_DOC, ["d2", "N-2", 1, 1]);
  });
  const group = await tail(db, 4);
  check("a: business transaction shares one txn", new Set(group.map((g) => g.txn)).size === 1, group);
  await db.put("pos_sales", ent("s2"));
  await db.put("pos_sales", ent("s3"));
  const singles = await tail(db, 2);
  check("a: autocommit writes get their own txn", singles[0].txn !== singles[1].txn && singles[0].txn !== group[0].txn, singles);

  // (c) physical deletes → tombstones
  await db.runInTransaction([{ sql: "DELETE FROM entities WHERE collection = 'pos_sales' AND id = 's3'" }]);
  [r] = await tail(db, 1);
  check("c: physical DELETE → D tombstone", r?.op === "D" && r?.pk === JSON.stringify(["pos_sales", "s3"]), r);
  await db.exec("DELETE FROM legacy_archive_lines WHERE doc_id = 'd1'");
  [r] = await tail(db, 1);
  check("c: legacy line delete → D by rowid", r?.op === "D" && r?.pk === JSON.stringify([line.rid]), r);
  const n1 = (await logRows(db)).length;
  await db.put(USER_SESSIONS, ent("old", { deletedAt: new Date(Date.now() - 90 * 864e5).toISOString() }));
  const pruned = await new UserSessionsService(db).pruneStale(Date.now());
  check("c: session prune deletes rows but logs nothing (sessions excluded)", pruned >= 1 && (await logRows(db)).length === n1, pruned);
  const live = Number((await db.query("SELECT COUNT(*) AS n FROM entities WHERE collection <> '_user_sessions'"))[0].n);
  await db.runInTransaction([{ sql: "DELETE FROM entities" }, { sql: "DELETE FROM sync_log" }]); // factory reset
  const reset = (await logRows(db)).slice(n1);
  check("c: factory reset → one tombstone per replicated row, one group", reset.length === live && reset.every((x) => x.op === "D") && new Set(reset.map((x) => x.txn)).size === 1, { live, n: reset.length });
  await db.bumpDbEpoch();
  const afterReset = await db.replicaPull(0);
  check("c: epoch moved → feed refuses cursor (resnapshot)", afterReset.gap === "epoch", afterReset.gap);
  const rs = await db.replicaResnapshot();
  check("c: resnapshot starts a new generation at the new epoch", rs.epoch === rs.dbEpoch && rs.pendingRows === Number((await db.query("SELECT (SELECT COUNT(*) FROM entities WHERE collection <> '_user_sessions') + (SELECT COUNT(*) FROM legacy_archive_docs) + (SELECT COUNT(*) FROM legacy_archive_lines) + (SELECT COUNT(*) FROM legacy_import_runs) AS n"))[0].n), rs);
}

// Guard: entities INSERT/UPDATE are logged by SqliteStore.putSync (no trigger, see replica-log.ts).
// Any other SQL that writes entity rows would bypass the replica log → fail here.
{
  const { readdirSync, readFileSync, statSync } = await import("node:fs");
  const hits: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const f = join(d, name);
      if (statSync(f).isDirectory()) walk(f);
      else if (f.endsWith(".ts")) {
        const n = (readFileSync(f, "utf8").match(/(INSERT(\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE)\s+entities\b/gi) ?? []).length;
        if (n) hits.push(`${f.split("/src/")[1]}:${n}`);
      }
    }
  };
  walk(new URL("../src", import.meta.url).pathname);
  // database.ts: SqliteStore.putSync + PostgresStore.put (Postgres has no replica log).
  check("guard: only putSync writes entity rows on SQLite", JSON.stringify(hits.sort()) === JSON.stringify(["database.ts:2"]), hits);
}

// ------------------------------------------------------------------ (b)(d) roundtrip with backfill
const masterFile = join(dir, "master.db");
{
  // existing store before the pilot: data written with the log off → backfilled on enable
  const pre = await openStore(masterFile, false);
  for (let i = 0; i < 40; i += 1) await pre.put("inventory", ent(`inv${i}`, { name: `Item ${i}`, quantity: i, price: 1000 + i * 0.1 }));
  await pre.put("pos_users", ent("u1", { name: "Owner", role: "owner", pinSalt: "salt-placeholder", pinHash: "hash-placeholder" }));
  await pre.exec(LEGACY_DOC, ["old1", "OLD-1", 5, 5]);
  await pre.exec(LEGACY_LINE, ["old1", "Z", "Lama", 1, 5, 5, null]);
  check("b: no log while flag off", (await pre.query("SELECT name FROM sqlite_master WHERE name = 'replica_log'")).length === 0);
  pre.close();
}
const master = await openStore(masterFile, true);
const st0 = await master.replicaStatus();
check("b: enable → backfill of existing rows", st0 && st0.backfillEndSeq - st0.startSeq === 43, st0);

const mirrorFile = join(dir, "mirror.db");
const mirror = await ReplicaMirror.open(mirrorFile);
const MAX = 6000;
let batches = 0;
let sawPartial = false;
let sizeOk = true;
let boundaryOk = true;
let deterministic = true;
async function drain(maxBytes = MAX) {
  for (;;) {
    const batch = await master.replicaPull(mirror.cursor(), maxBytes);
    const again = await master.replicaPull(mirror.cursor(), maxBytes);
    if (JSON.stringify(batch) !== JSON.stringify(again)) deterministic = false;
    if (batch.bytes > maxBytes && batch.rows.length > 1) sizeOk = false;
    if (batch.partial) sawPartial = true;
    if (!batch.partial && batch.hasMore && batch.rows.length) {
      const next = await master.replicaPull(batch.toSeq, maxBytes);
      const last = batch.rows[batch.rows.length - 1];
      if (next.rows[0] && last.txn !== 0 && next.rows[0].txn === last.txn) boundaryOk = false;
    }
    mirror.apply(batch);
    const dup = mirror.apply(batch);
    if (dup.applied !== 0) deterministic = false;
    batches += 1;
    if (!batch.hasMore) return;
  }
}

// write while the consumer drains: updates of backfilled rows, big group, deletes, secrets, legacy
await master.put("inventory", ent("inv3", { name: "Item 3 baru", quantity: 33 }, 2));
await drain();
await master.transaction(async () => {
  for (let i = 0; i < 30; i += 1) await master.put("pos_sales", ent(`big${i}`, { lines: "x".repeat(600), total: i }));
  await master.put("_stock_ledger", ent("big-ledger", { qty: -30 }));
});
// a partial batch stages the big group: none of it may be visible before the group is complete
{
  const first = await master.replicaPull(mirror.cursor(), MAX);
  check("d: oversized transaction is split (partial)", first.partial === true, { partial: first.partial, rows: first.rows.length });
  mirror.apply(first);
  const probe = new DatabaseSync(mirrorFile);
  const visible = Number((probe.prepare("SELECT COUNT(*) AS n FROM entities WHERE collection = 'pos_sales' AND id LIKE 'big%'").get() as { n: number }).n);
  probe.close();
  check("b: staged group not visible until complete (all or nothing)", visible === 0, visible);
  await drain();
  const probe2 = new DatabaseSync(mirrorFile);
  const after = Number((probe2.prepare("SELECT COUNT(*) AS n FROM entities WHERE collection = 'pos_sales' AND id LIKE 'big%'").get() as { n: number }).n);
  probe2.close();
  check("b: complete group visible at once", after === 30, after);
}
await master.put("pos_users", ent("u2", { name: "Kasir", role: "cashier", pinSalt: "s2-placeholder", pinHash: "h2-placeholder" }));
await master.put("products", ent("gone", { name: "hapus" }));
await master.put("products", ent("soft", { name: "soft" }));
await master.put("products", { ...ent("soft", { name: "soft" }, 2), deletedAt: iso() });
await master.runInTransaction([{ sql: "DELETE FROM entities WHERE collection = 'products' AND id = 'gone'" }]);
await master.runInTransaction([{ sql: "DELETE FROM entities WHERE collection = 'inventory' AND id = 'inv7'" }]);
await master.exec(LEGACY_DOC, ["new1", "NEW-1", 12.34, 12.34]);
await master.exec(LEGACY_LINE, ["new1", "B", "", 3, 4.1, 12.3, 0.7]);
await master.exec(LEGACY_STAGE, ["NEW-1"]);
await master.exec("UPDATE legacy_archive_lines SET name = 'Teh' WHERE name = ''");
await master.put(USER_SESSIONS, ent("s-live", { accountId: "u1" }));
await drain();

check("d: same cursor → identical batch; re-apply is a no-op", deterministic);
check("d: batches ≤ maxBytes (single oversized row excepted)", sizeOk);
check("d: non-partial batches end on a transaction boundary", boundaryOk);
check("d: saw partial batches", sawPartial);
check("d: drained in several batches", batches > 3, batches);

// cursor guards
const stale = await master.replicaPull(mirror.cursor());
check("d: caught up → empty batch, no more", stale.rows.length === 0 && !stale.hasMore, stale);
let threw = "";
try {
  mirror.apply({ ...stale, afterSeq: mirror.cursor() + 5, toSeq: mirror.cursor() + 9 });
} catch (error) {
  threw = error instanceof ReplicaCursorMismatch ? "cursor" : String(error);
}
check("d: batch skipping rows is rejected", threw === "cursor", threw);
check("d: cursor ahead of master → gap", (await master.replicaPull(mirror.cursor() + 1000)).gap === "ahead");

// ack prunes; an older cursor can no longer continue
const ack = await master.replicaAck(mirror.cursor());
check("d: ack prunes the log up to the cursor", ack.pruned > 0 && (await master.replicaStatus()).pendingRows === 0, ack);
const old = await master.replicaPull(1);
check("d: cursor older than ack → gap pruned", old.gap === "pruned", old.gap);
threw = "";
try {
  mirror.apply(old);
} catch (error) {
  threw = error instanceof ReplicaResnapshotRequired ? "resnapshot" : String(error);
}
check("d: mirror refuses a gap (resnapshot required)", threw === "resnapshot", threw);
mirror.close();

// export → compare every replicated table row by row with the master
const outFile = join(dir, "restored.db");
const report = await exportMirrorToSqlite(mirrorFile, outFile);
check("b: export integrity_check ok + counts match", report.ok, { integrity: report.integrity, mismatches: report.mismatches });

const m = new DatabaseSync(masterFile);
const x = new DatabaseSync(outFile);
const dump = (db: DatabaseSync, table: string, cols: string[], where = "") =>
  JSON.stringify(db.prepare(`SELECT ${cols.join(", ")} FROM ${table} ${where} ORDER BY ${cols.join(", ")}`).all());
for (const spec of REPLICA_TABLES) {
  const where = spec.name === "entities" ? "WHERE collection <> '_user_sessions'" : "";
  const a = dump(m, spec.name, spec.columns, where);
  const b = dump(x, spec.name, spec.columns);
  check(`b: ${spec.name} identical row by row`, a === b, { master: a.length, export: b.length });
}
const empty = (table: string, where = "") => Number((x.prepare(`SELECT COUNT(*) AS n FROM ${table} ${where}`).get() as { n: number }).n) === 0;
check("b: runtime state empty in export (sync_log, devices, stage, sessions)",
  empty("sync_log") && empty("devices") && empty("legacy_archive_stage_lines") && empty("entities", "WHERE collection = '_user_sessions'"));
const masterEpoch = Number((m.prepare("SELECT value FROM store_meta WHERE key = 'db_epoch'").get() as { value: string }).value);
const exportEpoch = Number((x.prepare("SELECT value FROM store_meta WHERE key = 'db_epoch'").get() as { value: string }).value);
check("b: export epoch = master epoch + 10", exportEpoch === masterEpoch + 10, { masterEpoch, exportEpoch });
const hashOf = (db: DatabaseSync) => (JSON.parse(String((db.prepare("SELECT data FROM entities WHERE collection = 'pos_users' AND id = 'u2'").get() as { data: string }).data)) as Row).pinHash;
check("b: PIN hash replicated (owner decision)", hashOf(m) === hashOf(x) && Boolean(hashOf(x)));
check("b: no replica tables in export", !x.prepare("SELECT 1 FROM sqlite_master WHERE name LIKE 'replica_%'").get());
m.close();
x.close();

// the app boots on the exported file (log on → new generation for the restored master)
const booted = await openStore(outFile, true);
check("b: app store opens the exported db healthy", booted.health().ok && (await booted.count("pos_sales")) > 0);
const bst = await booted.replicaStatus();
check("b: restored master starts a fresh log generation", bst && bst.epoch === exportEpoch && bst.backfillEndSeq > bst.startSeq, bst);
booted.close();

// flag off again → triggers and log removed (nothing grows without a consumer)
master.close();
const off = await openStore(masterFile, false);
check("flag off: replica tables dropped", (await off.query("SELECT name FROM sqlite_master WHERE name LIKE 'replica_%'")).length === 0);
off.close();

rmSync(dir, { recursive: true, force: true });
if (failures.length) {
  console.log(`replica-log-test: ${failures.length} gagal, ${passed} lulus`);
  process.exit(1);
}
console.log(`replica-log-test: ${passed} lulus`);
process.exit(0);
