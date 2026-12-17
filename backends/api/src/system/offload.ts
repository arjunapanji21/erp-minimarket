import { existsSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { runDbTask, verifyFile, type CheckOutcome, type DbTask, type VerifyResult } from "./db-worker";

const WORKER_FILE = join(__dirname, "db-worker.js");

/**
 * Run a heavy SQLite task in a worker thread so HTTP (/health, POS sales) keeps answering.
 * Falls back to running inline when the compiled worker file is missing or offload is disabled
 * (`KIT_DB_OFFLOAD=false`).
 */
export function offloadDbTask<T>(task: DbTask): Promise<T> {
  if (process.env.KIT_DB_OFFLOAD === "false" || !existsSync(WORKER_FILE)) {
    return Promise.resolve().then(() => runDbTask(task) as T);
  }
  return new Promise<T>((resolve, reject) => {
    let done = false;
    const worker = new Worker(WORKER_FILE, { workerData: { kitDbTask: task } });
    worker.once("message", (msg: { ok: boolean; value?: unknown; error?: string }) => {
      done = true;
      if (msg.ok) resolve(msg.value as T);
      else reject(new Error(msg.error ?? "db worker failed"));
    });
    worker.once("error", (error) => {
      if (done) return;
      done = true;
      reject(error);
    });
    worker.once("exit", (code) => {
      if (done) return;
      done = true;
      reject(new Error(`db worker exited (${code})`));
    });
  });
}

/** `VACUUM INTO` through a read-only connection in a worker. */
export function snapshotInWorker(source: string, target: string): Promise<void> {
  return offloadDbTask<void>({ op: "snapshot", source, target });
}

/** Backup verification off the event loop; a worker crash falls back to the inline check. */
export async function verifyBackupFileAsync(file: string): Promise<VerifyResult> {
  try {
    return await offloadDbTask<VerifyResult>({ op: "verify", file });
  } catch {
    return verifyFile(file);
  }
}

/** quick_check / integrity_check of a live database file off the event loop (rejects if the worker fails). */
export function checkDatabaseFile(file: string, full: boolean): Promise<CheckOutcome> {
  return offloadDbTask<CheckOutcome>({ op: "check", file, full });
}
