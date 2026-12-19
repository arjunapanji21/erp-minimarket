/**
 * Backup snapshot + verification run in a worker thread: the API event loop keeps ticking
 * (so /health and POS requests answer) while a large database is copied and checked, and a
 * verified backup is remembered on disk so a restart does not re-run integrity_check.
 */
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const dir = mkdtempSync(join(tmpdir(), "backup-offload-"));
process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(dir, "kit.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const backups = require("../dist/system/backups.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => {
  if (ok) {
    passed += 1;
    console.log(`  ok  ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}`, d ?? "");
  }
};

/** Largest gap between 5 ms timer ticks while `fn` runs = how long the event loop was blocked. */
async function maxLoopGap(fn: () => Promise<unknown>): Promise<number> {
  let last = performance.now();
  let worst = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    worst = Math.max(worst, now - last);
    last = now;
  }, 5);
  try {
    await fn();
  } finally {
    clearInterval(timer);
  }
  return worst;
}

const db = await createDataStore();
const ROWS = 150_000;
await db.exec(
  `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${ROWS})
   INSERT INTO entities(collection, id, data, version, updated_at, deleted_at)
   SELECT 'bulk', 'row-' || i, json_object('id', 'row-' || i, 'pad', hex(randomblob(160))), 1, '2026-12-17T00:00:00Z', NULL FROM n`,
);

// Baseline: the old inline VACUUM INTO on the API connection blocks for its whole duration.
const inline = join(dir, "inline.db");
const raw = new DatabaseSync(process.env.DATABASE_FILE);
const t0 = performance.now();
raw.exec(`VACUUM INTO '${inline}'`);
const inlineMs = performance.now() - t0;
raw.close();
rmSync(inline, { force: true });

const target = join(dir, "backups", "backup_pre-repair_20261217-090000-000.db");
const snapGap = await maxLoopGap(() => db.snapshotTo(target));
check("snapshot dibuat", existsSync(target));
const budget = Math.max(150, inlineMs / 3);
check(`snapshot tidak memblok event loop (gap ${snapGap.toFixed(0)} ms, inline ${inlineMs.toFixed(0)} ms)`, snapGap < budget, { snapGap, inlineMs });

let verify: { ok: boolean; entities: number } = { ok: false, entities: 0 };
const verifyGap = await maxLoopGap(async () => {
  verify = await backups.verifyBackupFileAsync(target);
});
check("verifikasi di worker lolos & jumlah baris benar", verify.ok && verify.entities >= ROWS, verify);
check(`verifikasi tidak memblok event loop (gap ${verifyGap.toFixed(0)} ms)`, verifyGap < budget, { verifyGap, inlineMs });

// Disk cache: after verification the result survives a restart (no integrity_check again).
const cached = await backups.verifyBackupFileCached(target);
const cacheFile = join(dir, "backups", ".verified.json");
const disk = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : {};
check("hasil verifikasi disimpan di disk (ukuran + mtime)", cached.ok && disk["backup_pre-repair_20261217-090000-000.db"]?.entities === verify.entities, disk);
check("cache disk tidak terdeteksi sebagai file backup", backups.listBackupFiles(join(dir, "backups")).every((f: { name: string }) => f.name.endsWith(".db")));

// A broken worker target still reports failure instead of throwing.
const missing = await backups.verifyBackupFileAsync(join(dir, "tidak-ada.db"));
check("file hilang → verifikasi gagal dengan pesan", !missing.ok, missing);

rmSync(dir, { recursive: true, force: true });
console.log(`\nbackup-offload: ${passed} lulus, ${failures.length} gagal`);
if (failures.length) process.exit(1);
