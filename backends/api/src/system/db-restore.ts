import { existsSync, renameSync, rmSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

/**
 * Hasil pemulihan file SQLite. `ok: false` berarti file hidup tidak diganti
 * (atau sudah dikembalikan) — pemanggil tidak boleh menampilkan sukses.
 */
export type RestoreOutcome = {
  ok: boolean;
  error?: string;
  epoch?: number;
  manifest?: RestoreManifestReport;
};

export type DbManifest = {
  entities: number;
  devices: number;
  syncLog: number;
  collections: Record<string, number>;
};

export type RestoreManifestReport = {
  ok: boolean;
  mismatches: string[];
  backup: DbManifest;
  restored: DbManifest;
};

const RETIRED_SUFFIX = ".restore-old";

export function retiredDatabasePath(dest: string): string {
  return `${dest}${RETIRED_SUFFIX}`;
}

/**
 * Ganti `dest` dengan `tmp` tanpa `rename` menimpa file yang sudah ada
 * (Windows menolak rename ke path yang masih ada). Pemanggil sudah menutup
 * koneksi. File lama dipindah ke `dest.restore-old` sampai verifikasi lolos.
 */
export function swapDatabaseFile(tmp: string, dest: string): void {
  const retired = retiredDatabasePath(dest);
  rmSync(retired, { force: true });
  if (existsSync(dest)) {
    try {
      renameSync(dest, retired);
    } catch (error) {
      // Jangan hapus `dest` bila pemindahan ke retired gagal — tanpa file
      // retired, rollback tidak mungkin dan database aktif hilang (#24).
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Gagal mengamankan database aktif sebelum diganti (${detail})`);
    }
  }
  try {
    renameSync(tmp, dest);
  } catch (error) {
    if (!existsSync(dest) && existsSync(retired)) {
      try {
        renameSync(retired, dest);
      } catch {
        /* file lama tetap di restore-old bila gagal dikembalikan */
      }
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Gagal memasang salinan backup (${detail})`);
  }
}

/** Kembalikan file yang dipindah ke `dest.restore-old` bila verifikasi gagal. */
export function rollbackSwappedDatabase(dest: string): void {
  const retired = retiredDatabasePath(dest);
  if (!existsSync(retired)) return;
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    rmSync(dest + suffix, { force: true });
  }
  if (existsSync(dest)) rmSync(dest, { force: true });
  renameSync(retired, dest);
}

export function discardRetiredDatabase(dest: string): void {
  rmSync(retiredDatabasePath(dest), { force: true });
}

export function checkIntegrity(db: DatabaseSync): { ok: boolean; detail: string } {
  const rows = db.prepare("PRAGMA integrity_check").all() as Array<Record<string, unknown>>;
  const detail = rows.map((row) => String(Object.values(row)[0] ?? ""));
  const ok = detail.length === 1 && detail[0] === "ok";
  return { ok, detail: ok ? "ok" : detail.join("; ").slice(0, 400) };
}

export function readDbManifest(db: DatabaseSync): DbManifest {
  const count = (sql: string) => Number((db.prepare(sql).get() as { n: number }).n);
  const entities = count("SELECT COUNT(*) AS n FROM entities");
  const devices = count("SELECT COUNT(*) AS n FROM devices");
  const syncLog = count("SELECT COUNT(*) AS n FROM sync_log");
  const rows = db.prepare("SELECT collection, COUNT(*) AS n FROM entities GROUP BY collection").all() as Array<{
    collection: string;
    n: number;
  }>;
  const collections: Record<string, number> = {};
  for (const row of rows) collections[String(row.collection)] = Number(row.n);
  return { entities, devices, syncLog, collections };
}

/** Bandingkan isi backup dengan database setelah dipasang. Selisih = gagal. */
export function compareDbManifests(backup: DbManifest, restored: DbManifest): RestoreManifestReport {
  const mismatches: string[] = [];
  const tables: Array<[keyof Pick<DbManifest, "entities" | "devices" | "syncLog">, string]> = [
    ["entities", "entities"],
    ["devices", "devices"],
    ["syncLog", "sync_log"],
  ];
  for (const [key, label] of tables) {
    if (backup[key] !== restored[key]) {
      mismatches.push(`${label}: backup ${backup[key]} vs database ${restored[key]}`);
    }
  }
  const names = new Set([...Object.keys(backup.collections), ...Object.keys(restored.collections)]);
  for (const name of [...names].sort()) {
    const left = backup.collections[name] ?? 0;
    const right = restored.collections[name] ?? 0;
    if (left !== right) mismatches.push(`${name}: backup ${left} vs database ${right}`);
  }
  return { ok: mismatches.length === 0, mismatches, backup, restored };
}
