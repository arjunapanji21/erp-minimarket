import { statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isMainThread, parentPort, workerData } from "node:worker_threads";

/**
 * Heavy SQLite work (VACUUM INTO, integrity_check) on a separate read-only connection.
 * Run through `offloadDbTask` (worker thread) so a 300 MB backup never blocks the API
 * event loop; the same functions also run inline as a fallback.
 */
export type DbTask =
  | { op: "snapshot"; source: string; target: string }
  | { op: "verify"; file: string }
  | { op: "check"; file: string; full: boolean };

export type VerifyResult = { ok: boolean; entities: number; bytes: number; detail: string };
export type CheckOutcome = { ok: boolean; detail: string[] };

function firstColumn(rows: Array<Record<string, unknown>>): string[] {
  return rows.map((r) => String(Object.values(r)[0] ?? ""));
}

function closeQuietly(db: DatabaseSync | null): void {
  try {
    db?.close();
  } catch {
    /* ignore */
  }
}

/** Consistent copy of `source` into `target`; WAL readers never block the API writer. */
export function snapshotFile(source: string, target: string): void {
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = 15000");
    db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  } finally {
    closeQuietly(db);
  }
}

/** Open a backup read-only: integrity_check must be "ok" and core tables must be readable. */
export function verifyFile(file: string): VerifyResult {
  let bytes = 0;
  try {
    bytes = statSync(file).size;
  } catch {
    return { ok: false, entities: 0, bytes: 0, detail: "file tidak ditemukan" };
  }
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const detail = firstColumn(db.prepare("PRAGMA integrity_check(20)").all() as Array<Record<string, unknown>>);
    if (!(detail.length === 1 && detail[0] === "ok")) {
      return { ok: false, entities: 0, bytes, detail: detail.join("; ").slice(0, 300) };
    }
    const entities = Number((db.prepare("SELECT COUNT(*) AS n FROM entities").get() as { n: number }).n);
    db.prepare("SELECT COUNT(*) AS n FROM sync_log").get();
    return { ok: true, entities, bytes, detail: "ok" };
  } catch (error) {
    return { ok: false, entities: 0, bytes, detail: (error instanceof Error ? error.message : String(error)).slice(0, 300) };
  } finally {
    closeQuietly(db);
  }
}

/** quick_check / integrity_check of a live database file through its own read-only connection. */
export function checkFile(file: string, full: boolean): CheckOutcome {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    db.exec("PRAGMA busy_timeout = 15000");
    const detail = firstColumn(db.prepare(full ? "PRAGMA integrity_check(50)" : "PRAGMA quick_check(50)").all() as Array<Record<string, unknown>>);
    const ok = detail.length === 1 && detail[0] === "ok";
    return { ok, detail: ok ? [] : detail };
  } catch (error) {
    return { ok: false, detail: [error instanceof Error ? error.message : String(error)] };
  } finally {
    closeQuietly(db);
  }
}

export function runDbTask(task: DbTask): unknown {
  if (task.op === "snapshot") {
    snapshotFile(task.source, task.target);
    return null;
  }
  if (task.op === "verify") return verifyFile(task.file);
  return checkFile(task.file, task.full);
}

const message = workerData as { kitDbTask?: DbTask } | null;
if (!isMainThread && parentPort && message?.kitDbTask) {
  try {
    parentPort.postMessage({ ok: true, value: runDbTask(message.kitDbTask) });
  } catch (error) {
    parentPort.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
}
