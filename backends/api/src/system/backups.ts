import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { businessDate } from "../business-day";
import type { DataStore } from "../database";
import { verifyFile, type VerifyResult } from "./db-worker";
import { logEvent } from "./logger";
import { verifyBackupFileAsync } from "./offload";

/**
 * R10: backup otomatis berotasi + terverifikasi.
 *
 * - Harian ×7 (`backup_auto-daily_YYYYMMDD.db`) dan mingguan ×4 (`backup_auto-weekly_YYYY-Www.db`),
 *   tanggal = hari bisnis WIB.
 * - Sebelum upgrade versi (`backup_pre-upgrade_<ts>_v<versi>.db`) dan sebelum perbaikan
 *   (`backup_pre-repair_<ts>.db`); pemulihan membuat `pre_restore_<ms>.db`.
 * - Backup manual (`backup_<…>.db` lain) TIDAK pernah dihapus otomatis.
 * - Sebelum impor aplikasi lama (`backup_pre-migration_<ts>.db`) TIDAK pernah dihapus otomatis:
 *   satu-satunya titik kembali sebelum impor massal. Nama di `pinnedBackups` (state) juga dilindungi.
 * - Setiap file diverifikasi (integrity_check + tabel inti terbaca) setelah ditulis;
 *   file gagal verifikasi dihapus agar tidak dipakai untuk pemulihan.
 * - Target tambahan (drive lain / flashdisk) opsional — salinan file yang sudah lolos verifikasi.
 */
export type BackupKind = "auto-daily" | "auto-weekly" | "pre-upgrade" | "pre-repair" | "pre-migration" | "pre-restore" | "manual";

/** Kinds that are rotated automatically; `manual` and `pre-migration` are kept forever. */
export type RotatedBackupKind = Exclude<BackupKind, "manual" | "pre-migration">;

export const BACKUP_KEEP: Record<RotatedBackupKind, number> = {
  "auto-daily": 7,
  "auto-weekly": 4,
  "pre-upgrade": 5,
  "pre-repair": 10,
  "pre-restore": 5,
};

export const BACKUP_FILE_RE = /^(backup_[A-Za-z0-9_.-]+|pre_restore_\d+)\.db$/;

export function backupKindOf(name: string): BackupKind | null {
  if (!BACKUP_FILE_RE.test(name)) return null;
  if (name.startsWith("pre_restore_")) return "pre-restore";
  const m = /^backup_(auto-daily|auto-weekly|pre-upgrade|pre-repair|pre-migration)_/.exec(name);
  return m ? (m[1] as BackupKind) : "manual";
}

function isRotated(kind: BackupKind | null): kind is RotatedBackupKind {
  return kind !== null && Object.hasOwn(BACKUP_KEEP, kind);
}

/**
 * Nama file yang harus dihapus agar tiap jenis hanya menyimpan N terbaru (nama terurut waktu).
 * `pinned` names are never dropped and do not count toward the per-kind quota.
 */
export function planRotation(names: string[], pinned: ReadonlySet<string> = new Set()): string[] {
  const byKind = new Map<RotatedBackupKind, string[]>();
  for (const name of names) {
    const kind = backupKindOf(name);
    if (!isRotated(kind) || pinned.has(name)) continue;
    byKind.set(kind, [...(byKind.get(kind) ?? []), name]);
  }
  const drop: string[] = [];
  for (const [kind, list] of byKind) {
    drop.push(...[...list].sort().reverse().slice(BACKUP_KEEP[kind]));
  }
  return drop.sort();
}

/** Minggu ISO (`2026-W44`) dari tanggal `YYYY-MM-DD`. */
export function isoWeekOf(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function stamp(now = new Date()): string {
  // Waktu WIB agar nama file cocok dengan jam dinding toko.
  const wib = new Date(now.getTime() + 7 * 3_600_000);
  return wib.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
}

/** Cap waktu + milidetik — nama backup "sebelum perbaikan" tidak pernah bentrok. */
export function uniqueStamp(now = new Date()): string {
  return `${stamp(now)}-${String(now.getMilliseconds()).padStart(3, "0")}`;
}

export function dailyName(now = new Date()): string {
  return `backup_auto-daily_${businessDate(now.toISOString()).replace(/-/g, "")}.db`;
}

export function weeklyName(now = new Date()): string {
  return `backup_auto-weekly_${isoWeekOf(businessDate(now.toISOString()))}.db`;
}

export type { VerifyResult };

/**
 * Open a backup read-only: integrity_check must be "ok" and core tables must be readable.
 * Synchronous (blocks the event loop on large files); request paths use `verifyBackupFileAsync`.
 */
export function verifyBackupFile(file: string): VerifyResult {
  return verifyFile(file);
}

export { verifyBackupFileAsync };

/* ── status sistem (file JSON di samping database: tetap terbaca walau DB rusak) ── */

export type BackupRecord = { name: string; kind: BackupKind; at: string; bytes: number; entities: number; extraCopy?: "ok" | "failed" | "skipped"; extraError?: string };

export type SystemState = {
  extraBackupDir?: string | null;
  lastAppVersion?: string;
  lastSeenAt?: string;
  clockJump?: { at: string; previous: string; backwardMs: number } | null;
  lastBackup?: BackupRecord | null;
  lastBackupError?: { at: string; kind: BackupKind; detail: string } | null;
  lastExtraCopy?: { at: string; ok: boolean; detail: string } | null;
  lastCheck?: Record<string, unknown> | null;
  /** Backup names that rotation must never delete (e.g. old pre-import backups named pre-repair). */
  pinnedBackups?: string[];
  /** Set once the audit log has been scanned for legacy pre-import backups. */
  pinnedSeededAt?: string;
};

export function dataDirOf(store: DataStore): string | null {
  const file = store.filePath?.() ?? null;
  return file ? dirname(file) : null;
}

/**
 * Folder backup file `.db`.
 * Prefer `KIT_BACKUPS_DIR` (diisi Tauri = `{folder instalasi}/backups`) agar
 * backup ikut drive aplikasi (mis. D:), bukan selalu di AppData di C:.
 * Fallback: `<dataDir>/backups` di samping file database.
 */
export function backupsDirOf(store: DataStore): string | null {
  const explicit = process.env.KIT_BACKUPS_DIR?.trim();
  if (explicit) {
    try {
      mkdirSync(explicit, { recursive: true });
    } catch {
      /* create best-effort; caller may still fail on write */
    }
    return explicit;
  }
  const dir = dataDirOf(store);
  return dir ? join(dir, "backups") : null;
}

function stateFile(store: DataStore): string | null {
  const dir = dataDirOf(store);
  return dir ? join(dir, "system-state.json") : null;
}

export function readState(store: DataStore): SystemState {
  const file = stateFile(store);
  if (!file || !existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as SystemState;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function writeState(store: DataStore, patch: Partial<SystemState>): SystemState {
  const file = stateFile(store);
  const next = { ...readState(store), ...patch };
  if (!file) return next;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2));
    // rename atomik: state tidak pernah setengah tertulis saat listrik padam.
    renameSync(`${file}.tmp`, file);
  } catch {
    /* best-effort */
  }
  return next;
}

export type BackupListItem = { name: string; kind: BackupKind; bytes: number; modifiedAt: string };

export function listBackupFiles(dir: string | null): BackupListItem[] {
  if (!dir || !existsSync(dir)) return [];
  const out: BackupListItem[] = [];
  for (const name of readdirSync(dir)) {
    const kind = backupKindOf(name);
    if (!kind) continue;
    try {
      const st = statSync(join(dir, name));
      out.push({ name, kind, bytes: st.size, modifiedAt: st.mtime.toISOString() });
    } catch {
      /* file hilang di tengah jalan */
    }
  }
  return out.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || b.name.localeCompare(a.name));
}

function applyRotation(dir: string, pinned: ReadonlySet<string> = new Set()): string[] {
  const drop = planRotation(listBackupFiles(dir).map((f) => f.name), pinned);
  for (const name of drop) rmSync(join(dir, name), { force: true });
  return drop;
}

/** Salin backup terverifikasi ke target tambahan (drive lain / flashdisk) + rotasi di sana. */
export function pinnedBackupsOf(store: DataStore): Set<string> {
  return new Set(readState(store).pinnedBackups ?? []);
}

/** Protect backup names from rotation (idempotent). */
export function pinBackups(store: DataStore, names: string[]): void {
  const current = pinnedBackupsOf(store);
  const fresh = names.filter((n) => BACKUP_FILE_RE.test(n) && !current.has(n));
  if (fresh.length) writeState(store, { pinnedBackups: [...current, ...fresh].sort() });
}

export async function copyToExtraTarget(store: DataStore, file: string): Promise<{ ok: boolean; detail: string } | null> {
  const extra = readState(store).extraBackupDir?.trim();
  if (!extra) return null;
  try {
    if (!existsSync(extra)) {
      return { ok: false, detail: "Folder backup tambahan tidak ditemukan (flashdisk/drive belum terpasang?)" };
    }
    const target = join(extra, "LUNAKERAS-ERP-backup");
    mkdirSync(target, { recursive: true });
    const name = file.split(/[\\/]/).pop() as string;
    await copyFile(file, join(target, `${name}.tmp`));
    const check = await verifyBackupFileAsync(join(target, `${name}.tmp`));
    if (!check.ok) {
      rmSync(join(target, `${name}.tmp`), { force: true });
      return { ok: false, detail: `Salinan di target tambahan gagal verifikasi: ${check.detail}` };
    }
    await copyFile(join(target, `${name}.tmp`), join(target, name));
    rmSync(join(target, `${name}.tmp`), { force: true });
    applyRotation(target, pinnedBackupsOf(store));
    return { ok: true, detail: target };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

const verifiedCache = new Map<string, { size: number; mtimeMs: number; result: VerifyResult }>();

/** Per-folder file remembering verified backups (size + mtime) so a restart does not re-run integrity_check. */
const VERIFY_CACHE_FILE = ".verified.json";
type DiskVerifyEntry = { size: number; mtimeMs: number; entities: number };

function readDiskVerifyCache(dir: string): Record<string, DiskVerifyEntry> {
  try {
    const parsed = JSON.parse(readFileSync(join(dir, VERIFY_CACHE_FILE), "utf8")) as Record<string, DiskVerifyEntry>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeDiskVerifyCache(dir: string, entries: Record<string, DiskVerifyEntry>): void {
  const file = join(dir, VERIFY_CACHE_FILE);
  try {
    writeFileSync(`${file}.tmp`, JSON.stringify(entries));
    renameSync(`${file}.tmp`, file);
  } catch {
    /* best-effort: worst case the next start verifies again */
  }
}

/** Remember a successful verification in memory and on disk (stale entries for removed files are dropped). */
export function rememberVerified(file: string, result: VerifyResult): void {
  if (!result.ok) return;
  let st;
  try {
    st = statSync(file);
  } catch {
    return;
  }
  verifiedCache.set(file, { size: st.size, mtimeMs: st.mtimeMs, result });
  const dir = dirname(file);
  const name = file.slice(dir.length + 1);
  const entries = readDiskVerifyCache(dir);
  for (const key of Object.keys(entries)) if (!existsSync(join(dir, key))) delete entries[key];
  entries[name] = { size: st.size, mtimeMs: st.mtimeMs, entities: result.entities };
  writeDiskVerifyCache(dir, entries);
}

function forgetVerified(file: string): void {
  verifiedCache.delete(file);
  const dir = dirname(file);
  const entries = readDiskVerifyCache(dir);
  const name = file.slice(dir.length + 1);
  if (entries[name]) {
    delete entries[name];
    writeDiskVerifyCache(dir, entries);
  }
}

/**
 * #127: backup yang sudah lolos verifikasi dan file-nya tidak berubah (ukuran + mtime) tidak
 * diverifikasi ulang — juga setelah restart (cache di disk). Verifikasi baru jalan di worker.
 */
export async function verifyBackupFileCached(file: string): Promise<VerifyResult> {
  let st;
  try {
    st = statSync(file);
  } catch {
    return verifyBackupFile(file);
  }
  const hit = verifiedCache.get(file);
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs && hit.result.ok) return hit.result;
  const dir = dirname(file);
  const disk = readDiskVerifyCache(dir)[file.slice(dir.length + 1)];
  if (disk && disk.size === st.size && disk.mtimeMs === st.mtimeMs) {
    const result: VerifyResult = { ok: true, entities: disk.entities, bytes: st.size, detail: "ok" };
    verifiedCache.set(file, { size: st.size, mtimeMs: st.mtimeMs, result });
    return result;
  }
  const result = await verifyBackupFileAsync(file);
  if (result.ok) rememberVerified(file, result);
  else forgetVerified(file);
  return result;
}

export type BackupOutcome = { ok: true; record: BackupRecord; file: string } | { ok: false; detail: string };

/** Snapshot → verifikasi → (target tambahan) → rotasi. Tidak pernah menimpa file yang ada. */
export async function createVerifiedBackup(store: DataStore, kind: Exclude<BackupKind, "manual" | "pre-restore">, name: string): Promise<BackupOutcome> {
  const dir = backupsDirOf(store);
  if (!dir || !store.snapshotTo) return { ok: false, detail: "Backend ini tidak mendukung backup file" };
  const file = join(dir, name);
  if (existsSync(file)) {
    const check = await verifyBackupFileCached(file);
    if (check.ok) {
      return { ok: true, file, record: { name, kind, at: statSync(file).mtime.toISOString(), bytes: check.bytes, entities: check.entities } };
    }
    rmSync(file, { force: true });
  }
  try {
    mkdirSync(dir, { recursive: true });
    await store.snapshotTo(file);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    writeState(store, { lastBackupError: { at: new Date().toISOString(), kind, detail } });
    logEvent("error", "backup.failed", { kind, name, detail });
    return { ok: false, detail };
  }
  const check = await verifyBackupFileAsync(file);
  if (!check.ok) {
    rmSync(file, { force: true });
    writeState(store, { lastBackupError: { at: new Date().toISOString(), kind, detail: `verifikasi gagal: ${check.detail}` } });
    logEvent("error", "backup.verify_failed", { kind, name, detail: check.detail });
    return { ok: false, detail: `Backup gagal diverifikasi: ${check.detail}` };
  }
  rememberVerified(file, check);
  const record: BackupRecord = { name, kind, at: new Date().toISOString(), bytes: check.bytes, entities: check.entities };
  const extra = await copyToExtraTarget(store, file);
  if (extra) {
    record.extraCopy = extra.ok ? "ok" : "failed";
    if (!extra.ok) record.extraError = extra.detail;
  } else record.extraCopy = "skipped";
  const dropped = applyRotation(dir, pinnedBackupsOf(store));
  writeState(store, {
    lastBackup: record,
    lastBackupError: null,
    ...(extra ? { lastExtraCopy: { at: record.at, ok: extra.ok, detail: extra.detail } } : {}),
  });
  logEvent("info", "backup.created", { kind, name, bytes: check.bytes, entities: check.entities, rotated: dropped, extra: record.extraCopy });
  return { ok: true, record, file };
}

/** Jadwal: buat backup harian/mingguan yang belum ada untuk hari bisnis ini. */
export async function runScheduledBackups(store: DataStore, now = new Date()): Promise<BackupOutcome[]> {
  const out: BackupOutcome[] = [];
  const dir = backupsDirOf(store);
  if (!dir) return out;
  const daily = dailyName(now);
  const dailyResult = await createVerifiedBackup(store, "auto-daily", daily);
  out.push(dailyResult);
  const weekly = weeklyName(now);
  if (!existsSync(join(dir, weekly))) {
    out.push(await createVerifiedBackup(store, "auto-weekly", weekly));
  }
  return out;
}

/** Sebelum versi aplikasi berubah (migrasi data saat start) → backup pre-upgrade sekali. */
export async function preUpgradeBackup(store: DataStore, version: string): Promise<BackupOutcome | null> {
  const state = readState(store);
  if (state.lastAppVersion === version) return null;
  let outcome: BackupOutcome | null = null;
  // Instalasi lama yang belum punya catatan versi tetapi sudah berisi data juga dibackup.
  const hasData = (await store.latestCursor().catch(() => 0)) > 0;
  if (state.lastAppVersion || hasData) {
    const safe = version.replace(/[^A-Za-z0-9.-]/g, "").slice(0, 20) || "x";
    outcome = await createVerifiedBackup(store, "pre-upgrade", `backup_pre-upgrade_${uniqueStamp()}_v${safe}.db`);
    if (!outcome.ok) return outcome; // jangan tandai versi baru bila backup gagal (coba lagi saat start berikut)
  }
  writeState(store, { lastAppVersion: version });
  return outcome;
}
