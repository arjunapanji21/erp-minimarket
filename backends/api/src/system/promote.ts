/**
 * #116 fase 2: promosi replika slave menjadi master baru (failover).
 * Dipanggil sekali saat sidecar boot bila Rust menyetel KIT_PROMOTE_SNAPSHOT. Urutan aman:
 *   1. verifikasi SHA-256 → gunzip ke berkas sementara → integrity_check;
 *   2. database aktif lama (bila ada) DIPINDAH, bukan dihapus;
 *   3. berkas baru dipasang, epoch dinaikkan, dan epoch master lama diberi jendela grace
 *      supaya antrean slave lain (dibuat sebelum failover) tetap bisa masuk, idempoten per changeId/saleId.
 * Gagal di langkah mana pun → database aktif tidak berubah.
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { verifyBackupFile } from "./backups";
import type { EpochGrace } from "./db-epoch";
import { logEvent } from "./logger";

export const PROMOTE_GRACE_MS = 72 * 60 * 60_000;

export type PromoteResult =
  | { ok: true; fromEpoch: number; toEpoch: number; retiredTo: string | null; grace: EpochGrace }
  | { ok: false; reason: string };

async function sha256Of(file: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

export async function promoteFromSnapshot(opts: {
  snapshotGz: string;
  expectedSha256: string;
  dbFile: string;
  now?: number;
}): Promise<PromoteResult> {
  const now = opts.now ?? Date.now();
  const tmp = `${opts.dbFile}.promote-tmp`;
  try {
    if (!existsSync(opts.snapshotGz)) return { ok: false, reason: "snapshot tidak ditemukan" };
    if ((await sha256Of(opts.snapshotGz)) !== opts.expectedSha256.toLowerCase()) {
      return { ok: false, reason: "SHA-256 snapshot tidak cocok" };
    }
    rmSync(tmp, { force: true });
    await pipeline(createReadStream(opts.snapshotGz), createGunzip(), createWriteStream(tmp));
    const check = verifyBackupFile(tmp);
    if (!check.ok) {
      rmSync(tmp, { force: true });
      return { ok: false, reason: `snapshot tidak sehat: ${check.detail}` };
    }

    const db = new DatabaseSync(tmp);
    let fromEpoch = 1;
    let toEpoch = 2;
    let grace: EpochGrace;
    try {
      const row = db.prepare("SELECT value FROM store_meta WHERE key = 'db_epoch'").get() as { value: string } | undefined;
      fromEpoch = Math.max(1, Number(row?.value ?? 1) || 1);
      toEpoch = fromEpoch + 1;
      grace = { fromEpoch, toEpoch, until: now + PROMOTE_GRACE_MS };
      db.exec("BEGIN");
      db.prepare("INSERT INTO store_meta (key, value) VALUES ('db_epoch', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(toEpoch));
      db.prepare("INSERT INTO store_meta (key, value) VALUES ('epoch_grace', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(grace));
      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* tidak ada transaksi */ }
      throw error;
    } finally {
      db.close();
    }

    let retiredTo: string | null = null;
    if (existsSync(opts.dbFile)) {
      retiredTo = `${opts.dbFile}.pre-promote-${now}`;
      renameSync(opts.dbFile, retiredTo);
      for (const ext of ["-wal", "-shm"]) if (existsSync(opts.dbFile + ext)) renameSync(opts.dbFile + ext, retiredTo + ext);
    }
    renameSync(tmp, opts.dbFile);
    // Konfirmasi untuk Rust: penanda promosi tidak boleh dipakai lagi (jangan menimpa DB hidup saat boot berikutnya).
    writeFileSync(`${opts.snapshotGz}.promoted`, String(now));
    logEvent("warn", "replica.promoted", { fromEpoch, toEpoch });
    return { ok: true, fromEpoch, toEpoch, retiredTo, grace };
  } catch (error) {
    rmSync(tmp, { force: true });
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/** Hook boot: jalankan promosi bila diminta lewat env; hasilnya dilog, tidak melempar. */
export async function promoteFromEnvIfRequested(env: NodeJS.ProcessEnv = process.env): Promise<PromoteResult | null> {
  const snapshotGz = env.KIT_PROMOTE_SNAPSHOT?.trim();
  if (!snapshotGz) return null;
  const dbFile = env.DATABASE_FILE?.trim();
  const sha = env.KIT_PROMOTE_SHA256?.trim();
  if (!dbFile || !sha) {
    logEvent("error", "replica.promote.failed", { reason: "DATABASE_FILE/KIT_PROMOTE_SHA256 kosong" });
    return { ok: false, reason: "konfigurasi promosi tidak lengkap" };
  }
  const result = await promoteFromSnapshot({ snapshotGz, expectedSha256: sha, dbFile });
  if (!result.ok) logEvent("error", "replica.promote.failed", { reason: result.reason });
  return result;
}
