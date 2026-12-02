import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

/**
 * Cloud replica change log (pilot, design: erp-lunakeras docs/design-cloud-backup-token.md §3).
 *
 * Every write to a replicated table appends to `replica_log` in the same transaction:
 * - legacy tables: AFTER INSERT/UPDATE/DELETE triggers (raw SQL import path);
 * - `entities` DELETE: trigger (physical deletes: session prune, factory reset, raw SQL);
 * - `entities` INSERT/UPDATE: logged by the store in `putSync`, the only SQL that writes entity rows
 *   (guarded by replica-log-test). Measured: ANY insert/update trigger on `entities` — even
 *   `WHEN 0` — makes SQLite maintain the 13 JSON expression indexes the slow way (~+1.2 ms per
 *   sale on an M-series Mac, ~3× the write time); the in-store insert costs a fraction of that.
 * Table coverage: docs/replica-table-inventory.md.
 *
 * Off by default (`KIT_REPLICA_LOG=true` turns it on). The old `/sync/pull` (sync_log) is untouched.
 *
 * SECURITY — owner decision: password/PIN hashes ARE replicated (auth_accounts, pos_users, users:
 * salt/hash/pinSalt/pinHash/...) so a master rebuilt from the replica can log in again. The feed is
 * therefore NOT a public API: it is only served to the master PC itself (loopback) for an
 * owner/admin session, and the cloud side must expose these fields to the admin role only.
 */

export const REPLICA_LOG_FLAG = "KIT_REPLICA_LOG";

export function replicaLogEnabled(): boolean {
  return (process.env[REPLICA_LOG_FLAG] ?? "").trim().toLowerCase() === "true";
}

/** `entities` collections never captured (session tokens: re-login after a restore). */
export const REPLICA_EXCLUDED_COLLECTIONS = ["_user_sessions"] as const;

/** Collections whose rows carry password/PIN hashes. Replica readers below admin must not see them. */
export const REPLICA_SECRET_COLLECTIONS = ["auth_accounts", "pos_users", "users"] as const;

export type ReplicaTableSpec = {
  name: string;
  /** Primary key columns; `rowid` for tables without a declared key. */
  pk: string[];
  /** Columns carried in the payload (incl. `rowid` when it is the key). */
  columns: string[];
};

/** Replicated tables (everything else is runtime state — see the inventory doc). */
export const REPLICA_TABLES: ReplicaTableSpec[] = [
  { name: "entities", pk: ["collection", "id"], columns: ["collection", "id", "data", "version", "deleted_at", "updated_at"] },
  {
    name: "legacy_archive_docs",
    pk: ["id"],
    columns: ["id", "source", "kind", "doc_no", "doc_date", "party_name", "party_code", "cashier_name", "total", "discount", "tax", "paid"],
  },
  {
    name: "legacy_archive_lines",
    pk: ["rowid"],
    columns: ["rowid", "doc_id", "sku", "name", "qty", "unit", "unit_price", "line_total", "unit_cost"],
  },
  {
    name: "legacy_import_runs",
    pk: ["id"],
    columns: ["id", "source", "file_name", "file_hash", "imported_at", "actor", "mode", "summary_json"],
  },
];

const TABLE_BY_NAME = new Map(REPLICA_TABLES.map((t) => [t.name, t]));

export function replicaTable(name: string): ReplicaTableSpec {
  const spec = TABLE_BY_NAME.get(name);
  if (!spec) throw new Error(`Tabel bukan bagian replika: ${name}`);
  return spec;
}

const LOG_DDL = `
CREATE TABLE IF NOT EXISTS replica_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  txn INTEGER NOT NULL,
  tbl TEXT NOT NULL,
  pk TEXT NOT NULL,
  op TEXT NOT NULL,
  body TEXT,
  meta TEXT,
  at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS replica_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  txn INTEGER NOT NULL,
  generation TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  start_seq INTEGER NOT NULL,
  backfill_end_seq INTEGER NOT NULL,
  acked_seq INTEGER NOT NULL
);
`;

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const EXCLUDED_SQL = REPLICA_EXCLUDED_COLLECTIONS.map((c) => `'${c}'`).join(", ");

function triggerName(table: string, op: "ai" | "au" | "ad"): string {
  return `replica_${table}_${op}`;
}

function pkExpr(spec: ReplicaTableSpec, ref: "NEW" | "OLD"): string {
  return `json_array(${spec.pk.map((c) => `${ref}.${c}`).join(", ")})`;
}

/** entities: raw `data` text (no re-serialisation, keeps export byte-identical); others: the row as JSON. */
function bodyExpr(spec: ReplicaTableSpec): string {
  if (spec.name === "entities") return "NEW.data";
  return `json_object(${spec.columns.map((c) => `'${c}', NEW.${c}`).join(", ")})`;
}

function metaExpr(spec: ReplicaTableSpec): string {
  return spec.name === "entities"
    ? "json_object('version', NEW.version, 'deleted_at', NEW.deleted_at, 'updated_at', NEW.updated_at)"
    : "NULL";
}

function capturedExpr(spec: ReplicaTableSpec, ref: "NEW" | "OLD"): string {
  return spec.name === "entities" ? `${ref}.collection NOT IN (${EXCLUDED_SQL})` : "1";
}

function unchangedExpr(spec: ReplicaTableSpec): string {
  return spec.columns.map((c) => `OLD.${c} IS NEW.${c}`).join(" AND ");
}

function keyChangedExpr(spec: ReplicaTableSpec): string {
  return spec.pk.map((c) => `OLD.${c} IS NOT NEW.${c}`).join(" OR ");
}

/**
 * One INSERT per written row; `txn` comes from `replica_state` (bumped by the store at each
 * BEGIN) so all rows of one business transaction share a group id. `FROM replica_state` keeps
 * the trigger fail-open: a missing state row skips logging instead of failing the cashier's write.
 */
export function replicaTriggerSql(spec: ReplicaTableSpec): string[] {
  const t = spec.name;
  const cols = "(txn, tbl, pk, op, body, meta, at)";
  const upsert = (op: "I" | "U") =>
    `INSERT INTO replica_log ${cols} SELECT txn, '${t}', ${pkExpr(spec, "NEW")}, '${op}', ${bodyExpr(spec)}, ${metaExpr(spec)}, ${NOW} FROM replica_state WHERE id = 1`;
  const remove = `CREATE TRIGGER ${triggerName(t, "ad")} AFTER DELETE ON ${t} WHEN ${capturedExpr(spec, "OLD")}
     BEGIN
       INSERT INTO replica_log ${cols} SELECT txn, '${t}', ${pkExpr(spec, "OLD")}, 'D', NULL, NULL, ${NOW} FROM replica_state WHERE id = 1;
     END`;
  // entities insert/update: see ENTITY_PUT_LOG_SQL (a trigger here slows every cashier write).
  if (spec.name === "entities") return [remove];
  return [
    `CREATE TRIGGER ${triggerName(t, "ai")} AFTER INSERT ON ${t} WHEN ${capturedExpr(spec, "NEW")}
     BEGIN ${upsert("I")}; END`,
    `CREATE TRIGGER ${triggerName(t, "au")} AFTER UPDATE ON ${t} WHEN NOT (${unchangedExpr(spec)})
     BEGIN
       INSERT INTO replica_log ${cols} SELECT txn, '${t}', ${pkExpr(spec, "OLD")}, 'D', NULL, NULL, ${NOW} FROM replica_state
         WHERE id = 1 AND (${keyChangedExpr(spec)}) AND ${capturedExpr(spec, "OLD")};
       ${upsert("U")} AND ${capturedExpr(spec, "NEW")};
     END`,
    remove,
  ];
}

/**
 * Store-side log of an `entities` upsert (params: collection, id, data, version, deleted_at,
 * updated_at — exactly the values written). Same row shape as a trigger would write.
 */
export const ENTITY_PUT_LOG_SQL = `INSERT INTO replica_log (txn, tbl, pk, op, body, meta, at)
  SELECT txn, 'entities', json_array(?, ?), 'U', ?, json_object('version', ?, 'deleted_at', ?, 'updated_at', ?), ${NOW}
  FROM replica_state WHERE id = 1`;

export function replicaCapturesCollection(collection: string): boolean {
  return !(REPLICA_EXCLUDED_COLLECTIONS as readonly string[]).includes(collection);
}

function hasTable(db: DatabaseSync, name: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

function dropTriggers(db: DatabaseSync): void {
  for (const spec of REPLICA_TABLES) {
    for (const op of ["ai", "au", "ad"] as const) db.exec(`DROP TRIGGER IF EXISTS ${triggerName(spec.name, op)}`);
  }
}

function highSeq(db: DatabaseSync): number {
  const row = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'replica_log'").get() as { seq: number } | undefined;
  return Number(row?.seq ?? 0);
}

type StateRow = {
  txn: number;
  generation: string;
  epoch: number;
  start_seq: number;
  backfill_end_seq: number;
  acked_seq: number;
};

function readState(db: DatabaseSync): StateRow | null {
  if (!hasTable(db, "replica_state")) return null;
  return (db.prepare("SELECT * FROM replica_state WHERE id = 1").get() as StateRow | undefined) ?? null;
}

/**
 * New generation: clear the log and enqueue a reference ('S') row per replicated row. 'S' rows are
 * resolved to the current row when pulled; a consumer starting a new generation needs a fresh mirror.
 * Caller holds the write transaction.
 */
function resnapshotSync(db: DatabaseSync, epoch: number): number {
  const prior = readState(db);
  db.exec("DELETE FROM replica_log");
  const start = highSeq(db);
  db.prepare(
    `INSERT OR REPLACE INTO replica_state (id, txn, generation, epoch, start_seq, backfill_end_seq, acked_seq)
     VALUES (1, ?, ?, ?, ?, ?, ?)`,
  ).run(prior?.txn ?? 1, randomBytes(8).toString("hex"), epoch, start, start, start);
  let rows = 0;
  for (const spec of REPLICA_TABLES) {
    const where = spec.name === "entities" ? `WHERE collection NOT IN (${EXCLUDED_SQL})` : "";
    const order = spec.pk.join(", ");
    rows += Number(
      db.prepare(
        `INSERT INTO replica_log (txn, tbl, pk, op, body, meta, at)
         SELECT 0, '${spec.name}', json_array(${spec.pk.join(", ")}), 'S', NULL, NULL, ${NOW} FROM ${spec.name} ${where} ORDER BY ${order}`,
      ).run().changes,
    );
  }
  db.prepare("UPDATE replica_state SET backfill_end_seq = ? WHERE id = 1").run(highSeq(db));
  return rows;
}

function inWriteTx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* already rolled back */
    }
    throw error;
  }
}

/**
 * Create log tables + (re)create triggers. A new generation (full backfill) starts when the log is
 * new or the database epoch moved (restore / promotion / factory reset). Idempotent; one transaction.
 */
export function installReplicaLog(db: DatabaseSync, epoch: number): { resnapshot: boolean; backfilled: number } {
  return inWriteTx(db, () => {
    db.exec(LOG_DDL);
    dropTriggers(db);
    for (const spec of REPLICA_TABLES) {
      if (!hasTable(db, spec.name)) continue;
      for (const sql of replicaTriggerSql(spec)) db.exec(sql);
    }
    const state = readState(db);
    if (state && Number(state.epoch) === epoch) return { resnapshot: false, backfilled: 0 };
    return { resnapshot: true, backfilled: resnapshotSync(db, epoch) };
  });
}

/** Flag off: drop triggers + log so nothing grows without a consumer. No-op if never installed. */
export function uninstallReplicaLog(db: DatabaseSync): boolean {
  if (!hasTable(db, "replica_state") && !hasTable(db, "replica_log")) return false;
  inWriteTx(db, () => {
    dropTriggers(db);
    db.exec("DROP TABLE IF EXISTS replica_log; DROP TABLE IF EXISTS replica_state;");
  });
  return true;
}

/** Called by the store right after BEGIN: next group id for the rows this transaction writes. */
export const BUMP_TXN_SQL = "UPDATE replica_state SET txn = txn + 1 WHERE id = 1";

export function replicaResnapshot(db: DatabaseSync, epoch: number): ReplicaStatus {
  inWriteTx(db, () => resnapshotSync(db, epoch));
  return replicaStatus(db, epoch) as ReplicaStatus;
}

export type ReplicaStatus = {
  generation: string;
  epoch: number;
  /** Database epoch now; differs from `epoch` after restore/reset → resnapshot needed. */
  dbEpoch: number;
  startSeq: number;
  backfillEndSeq: number;
  ackedSeq: number;
  highSeq: number;
  pendingRows: number;
};

export function replicaStatus(db: DatabaseSync, dbEpoch: number): ReplicaStatus | null {
  const state = readState(db);
  if (!state) return null;
  const pending = db.prepare("SELECT COUNT(*) AS n FROM replica_log").get() as { n: number };
  return {
    generation: state.generation,
    epoch: Number(state.epoch),
    dbEpoch,
    startSeq: Number(state.start_seq),
    backfillEndSeq: Number(state.backfill_end_seq),
    ackedSeq: Number(state.acked_seq),
    highSeq: highSeq(db),
    pendingRows: Number(pending.n),
  };
}

export type ReplicaRow = {
  seq: number;
  /** Group id; 0 = backfill row (its own group). */
  txn: number;
  table: string;
  pk: Array<string | number>;
  op: "upsert" | "delete";
  /** Full row for upsert (entities: `data` is the raw JSON text). Absent for delete (tombstone). */
  row?: Record<string, unknown>;
};

export type ReplicaBatch = {
  epoch: number;
  generation: string;
  /** Request cursor (exclusive) and the cursor to store after applying this batch. */
  afterSeq: number;
  toSeq: number;
  rows: ReplicaRow[];
  /** true = the last group continues in the next batch (a single transaction larger than maxBytes). */
  partial: boolean;
  hasMore: boolean;
  backfillEndSeq: number;
  bytes: number;
  /** Set when this cursor cannot continue: rows pruned, cursor from another file, or epoch moved. */
  gap?: "pruned" | "ahead" | "epoch";
};

export const REPLICA_MAX_BATCH_BYTES = 1_000_000;
const MAX_BATCH_ROWS = 5000;

type LogRow = { seq: number; txn: number; tbl: string; pk: string; op: string; body: string | null; meta: string | null };

function resolveCurrent(db: DatabaseSync, spec: ReplicaTableSpec, pk: Array<string | number>): Record<string, unknown> | null {
  const where = spec.pk.map((c) => `${c} = ?`).join(" AND ");
  const row = db.prepare(`SELECT ${spec.columns.join(", ")} FROM ${spec.name} WHERE ${where}`).get(...pk);
  return row ? { ...(row as Record<string, unknown>) } : null;
}

function toReplicaRow(db: DatabaseSync, log: LogRow): ReplicaRow | null {
  const spec = replicaTable(log.tbl);
  const pk = JSON.parse(log.pk) as Array<string | number>;
  const base = { seq: Number(log.seq), txn: Number(log.txn), table: log.tbl, pk };
  if (log.op === "D") return { ...base, op: "delete" };
  if (log.op === "S") {
    const row = resolveCurrent(db, spec, pk);
    return row ? { ...base, op: "upsert", row } : null; // gone since: a later 'D' carries it
  }
  if (spec.name === "entities") {
    const meta = JSON.parse(log.meta ?? "{}") as Record<string, unknown>;
    return { ...base, op: "upsert", row: { collection: pk[0], id: pk[1], data: log.body, ...meta } };
  }
  return { ...base, op: "upsert", row: JSON.parse(log.body ?? "{}") as Record<string, unknown> };
}

/**
 * Batch after `afterSeq`, at most `maxBytes` of row JSON. Batches end on a transaction boundary;
 * only a single transaction larger than `maxBytes` is split (`partial: true`). Deterministic for a
 * given cursor (log rows are immutable), so a retried request returns the same rows → idempotent.
 * Caller must run this with no write transaction open (the store awaits `settled()`).
 */
export function pullReplicaLog(
  db: DatabaseSync,
  opts: { afterSeq: number; maxBytes?: number; dbEpoch: number },
): ReplicaBatch {
  const state = readState(db);
  if (!state) throw new Error("Pencatat replika belum aktif");
  const maxBytes = Math.max(1024, Math.min(REPLICA_MAX_BATCH_BYTES, Math.floor(opts.maxBytes ?? REPLICA_MAX_BATCH_BYTES)));
  const afterSeq = Math.max(0, Math.floor(opts.afterSeq));
  const high = highSeq(db);
  const from = Math.max(afterSeq, Number(state.start_seq));
  const head = {
    epoch: Number(state.epoch),
    generation: state.generation,
    afterSeq,
    backfillEndSeq: Number(state.backfill_end_seq),
  };
  const empty = (gap: ReplicaBatch["gap"]): ReplicaBatch => ({ ...head, toSeq: afterSeq, rows: [], partial: false, hasMore: false, bytes: 0, gap });
  if (Number(state.epoch) !== opts.dbEpoch) return empty("epoch");
  if (afterSeq > high) return empty("ahead");
  if (from < Number(state.acked_seq)) return empty("pruned");

  const rows: ReplicaRow[] = [];
  let bytes = 0;
  let lastSeq = from;
  let groupStart = 0;
  let seqBeforeGroup = from;
  let prevTxn: number | null = null;
  let partial = false;
  const page = db.prepare("SELECT seq, txn, tbl, pk, op, body, meta FROM replica_log WHERE seq > ? ORDER BY seq LIMIT 256");
  let cursor = from;
  scan: for (;;) {
    const logs = page.all(cursor) as unknown as LogRow[];
    if (!logs.length) break;
    for (const log of logs) {
      cursor = Number(log.seq);
      const txn = Number(log.txn);
      const newGroup = txn === 0 || txn !== prevTxn;
      const item = toReplicaRow(db, log);
      const size = item ? Buffer.byteLength(JSON.stringify(item)) + 1 : 0;
      if (rows.length > 0 && (bytes + size > maxBytes || rows.length >= MAX_BATCH_ROWS)) {
        if (newGroup) break scan;
        if (groupStart > 0) {
          rows.length = groupStart;
          lastSeq = seqBeforeGroup;
          bytes = rows.reduce((n, r) => n + Buffer.byteLength(JSON.stringify(r)) + 1, 0);
          break scan;
        }
        partial = true;
        break scan;
      }
      if (newGroup) {
        groupStart = rows.length;
        seqBeforeGroup = lastSeq;
      }
      if (item) {
        rows.push(item);
        bytes += size;
      }
      lastSeq = Number(log.seq);
      prevTxn = txn;
    }
  }
  return { ...head, toSeq: lastSeq, rows, partial, hasMore: lastSeq < high, bytes };
}

/** Consumer confirmed everything ≤ seq is committed on its side: prune it from the master log. */
export function ackReplicaLog(db: DatabaseSync, seq: number): { pruned: number; ackedSeq: number } {
  return inWriteTx(db, () => {
    const state = readState(db);
    if (!state) throw new Error("Pencatat replika belum aktif");
    const target = Math.min(Math.max(0, Math.floor(seq)), highSeq(db));
    if (target <= Number(state.acked_seq)) return { pruned: 0, ackedSeq: Number(state.acked_seq) };
    const pruned = Number(db.prepare("DELETE FROM replica_log WHERE seq <= ?").run(target).changes);
    db.prepare("UPDATE replica_state SET acked_seq = ? WHERE id = 1").run(target);
    return { pruned, ackedSeq: target };
  });
}
