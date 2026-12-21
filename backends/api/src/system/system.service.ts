import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, openSync, readFileSync, readSync, closeSync, readdirSync, rmSync, statSync, statfsSync, writeFileSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import { arch, platform, release } from "node:os";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { businessDate } from "../business-day";
import { DATA_STORE, putAndLog, storeHealthy, type DataStore, type EntityRow } from "../database";
import { normalizeRole } from "../auth/user-sessions.service";
import { PosService, rupiah } from "../pos/pos.service";
import { STOCK_LEDGER, STOCK_MOVEMENTS } from "../inventory/stock-ledger";
import {
  backupsDirOf,
  BACKUP_FILE_RE,
  createVerifiedBackup,
  dataDirOf,
  listBackupFiles,
  pinBackups,
  readState,
  runScheduledBackups,
  stamp,
  uniqueStamp,
  verifyBackupFileAsync,
  verifyBackupFileCached,
  writeState,
  type BackupRecord,
} from "./backups";
import { acknowledgeClock, CLOCK_SKEW_ERROR_MS, CLOCK_SKEW_WARN_MS, describeSkew, recordClockSeen } from "./clock";
import { countRecentEvents, logEvent, logsDir } from "./logger";
import { redactText, redactValue } from "./redact";
import { BUNDLE_MAX_BYTES, buildFinanceSnapshot, parseSnapshotOptions, type FinanceSnapshotSummary, type SnapshotOptions } from "./finance-snapshot";
import { detectFinanceAnomalies } from "./finance-anomalies";
import { appVersion } from "./version";
import { buildZip, type ZipEntry } from "./zip";
import { checkDatabaseFile } from "./offload";
import { applyCostingRepair, planCostingRepair } from "./costing-repair";
import { applyOrphanShiftRepair, findOrphanSales } from "./orphan-shifts";
import { applyReturnDrawerRepair, planReturnDrawerRepair } from "./return-drawer-repair";
import { applyReturnEventBackfill, planReturnEventBackfill } from "./return-event-backfill";

/** Di bawah batas body 25mb; satu dokumen di atas ini tidak muat dikirim utuh. */
const SYNC_DOC_WARN_BYTES = 20 * 1024 * 1024;
const HTTP_413_WINDOW_MS = 24 * 60 * 60 * 1000;
const HEAVY_SYNC_COLLECTIONS = ["goods_receipts", "purchase_orders", "purchase_invoices", "stock_movements"] as const;

/** Role yang boleh menjalankan "Cek & Perbaiki Sistem". */
export const SYSTEM_OWNER_ROLES = new Set(["owner", "superadmin", "admin"]);
/** Rekonsiliasi di atas ambang ini wajib konfirmasi ulang PIN pemilik. */
export const RECONCILE_PIN_THRESHOLD = { items: 10, absQuantity: 50 };
/** Shift terbuka lebih lama dari ini dianggap "lupa ditutup". */
export const STALE_SHIFT_MS = 18 * 3_600_000;
const TOKEN_TTL_MS = 20 * 60_000;
/** A check run reuses a verified backup younger than this instead of writing another full copy. */
export const BACKUP_REUSE_MS = 30 * 60_000;
const LEDGER_COUNTED = new Set(["applied", "applied-by-pos", "opening-balance", "reconcile"]);

export type CheckStatus = "ok" | "warn" | "error";
export type CheckResult = {
  id: string;
  title: string;
  status: CheckStatus;
  message: string;
  /** Langkah perbaikan yang ditawarkan (UI menampilkan tombol). */
  fix?: { action: string; label: string; needsPin: boolean } | null;
  data?: Record<string, unknown>;
};

export type ReconcileLine = { itemId: string; sku: string; name: string; quantity: number; ledgerSum: number; diff: number };

function norm(v: unknown): string {
  return String(v ?? "").trim().toLowerCase();
}

async function pinMatches(user: EntityRow | null | undefined, pin: string): Promise<boolean> {
  if (!user || user.deletedAt || !/^\d{4,6}$/.test(pin ?? "")) return false;
  const key = await new Promise<Buffer>((resolve, reject) => {
    scrypt(pin, String(user.pinSalt ?? ""), 32, (error, derived) => (error ? reject(error) : resolve(derived)));
  });
  const candidate = Buffer.from(key.toString("hex"), "hex");
  const stored = Buffer.from(String(user.pinHash ?? ""), "hex");
  return candidate.length === stored.length && timingSafeEqual(candidate, stored);
}

/** Baca user POS dari file database lain (mis. backup) — read-only. */
function userFromFile(file: string, username: string): EntityRow | null {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const row = db.prepare("SELECT data FROM entities WHERE collection = 'pos_users' AND id = ? AND deleted_at IS NULL").get(username) as
      | { data: string }
      | undefined;
    return row ? (JSON.parse(row.data) as EntityRow) : null;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      /* ignore */
    }
  }
}

function tailFile(file: string, maxBytes: number): string {
  const size = statSync(file).size;
  const start = Math.max(0, size - maxBytes);
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    const text = buf.toString("utf8");
    return start > 0 ? text.slice(text.indexOf("\n") + 1) : text;
  } finally {
    closeSync(fd);
  }
}

@Injectable()
export class SystemService implements OnModuleInit, OnModuleDestroy {
  private readonly startedAt = new Date();
  private timers: NodeJS.Timeout[] = [];
  private readonly tokens = new Map<string, { username: string; role: string; expiresAt: number }>();
  private readonly offlineAttempts = new Map<string, { count: number; lockedUntil: number }>();
  private backupRunning = false;

  constructor(
    @Inject(DATA_STORE) private readonly db: DataStore,
    private readonly pos: PosService,
  ) {}

  onModuleInit(): void {
    this.loadSessions();
    const health = this.db.health?.();
    logEvent(health && !health.ok ? "error" : "info", "server.start", {
      version: appVersion(),
      node: process.version,
      db: health ? { state: health.state, detail: health.detail.slice(0, 5) } : { state: "ok" },
    });
    if (!backupsDirOf(this.db)) return;
    void this.seedPinnedBackups();
    const initial = Number(process.env.KIT_BACKUP_INITIAL_DELAY_MS ?? 60_000);
    const every = Number(process.env.KIT_BACKUP_INTERVAL_MS ?? 30 * 60_000);
    if (initial >= 0) {
      const first = setTimeout(() => void this.scheduledTick(), initial);
      first.unref();
      this.timers.push(first);
      const loop = setInterval(() => void this.scheduledTick(), Math.max(10_000, every));
      loop.unref();
      this.timers.push(loop);
    }
    const clock = setInterval(() => this.clockTick(), 5 * 60_000);
    clock.unref();
    this.timers.push(clock);
  }

  onModuleDestroy(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  clockTick(now = new Date()): void {
    if (dataDirOf(this.db)) recordClockSeen(this.db, now);
  }

  private lastPruneAt = 0;

  async scheduledTick(): Promise<void> {
    this.clockTick();
    if (!storeHealthy(this.db) || this.backupRunning) return;
    this.backupRunning = true;
    try {
      const outcomes = await runScheduledBackups(this.db);
      // #136: pangkas sync_log secara berkala (sebelumnya hanya saat backup manual).
      if (outcomes.some((o) => o.ok) && Date.now() - this.lastPruneAt > 6 * 3_600_000) {
        this.lastPruneAt = Date.now();
        await this.pruneSyncLogQuiet();
      }
    } catch (error) {
      logEvent("error", "backup.schedule_failed", { detail: error instanceof Error ? error.message : String(error) });
    } finally {
      this.backupRunning = false;
    }
  }

  /* ── otorisasi pemilik ── */

  private assertNotLocked(key: string): void {
    const state = this.offlineAttempts.get(key);
    if (state && state.lockedUntil > Date.now()) {
      throw new UnauthorizedException("PIN terkunci sementara akibat terlalu banyak percobaan. Tunggu 5 menit.");
    }
  }

  private noteFailure(key: string): void {
    const count = (this.offlineAttempts.get(key)?.count ?? 0) + 1;
    this.offlineAttempts.set(key, { count, lockedUntil: count >= 5 ? Date.now() + 5 * 60_000 : 0 });
  }

  /** File backup sehat terbaru (dipakai memverifikasi PIN saat database utama rusak). */
  async latestHealthyBackup(): Promise<string | null> {
    const dir = backupsDirOf(this.db);
    for (const f of listBackupFiles(dir)) {
      if (f.kind === "pre-restore") continue;
      const file = join(dir as string, f.name);
      if ((await verifyBackupFileCached(file)).ok) return file;
    }
    return null;
  }

  /**
   * PIN pemilik (role owner/superadmin/admin di daftar user POS). Database sehat →
   * diverifikasi di database aktif; rusak → di backup yang akan dipulihkan / backup
   * sehat terbaru (PIN pada saat backup dibuat).
   */
  async verifyOwnerPin(username: unknown, pin: unknown, againstFile?: string | null): Promise<{ username: string; role: string }> {
    const name = norm(username);
    const code = String(pin ?? "");
    if (!name || !code) throw new UnauthorizedException("Masukkan nama pengguna dan PIN pemilik");
    let user: EntityRow | null = null;
    if (storeHealthy(this.db) && !againstFile) {
      if (!(await this.pos.verifyPin(name, code))) {
        logEvent("warn", "system.pin_failed", { username: name });
        throw new UnauthorizedException("PIN pemilik salah");
      }
      user = await this.db.get("pos_users", name);
    } else {
      const file = againstFile ?? (await this.latestHealthyBackup());
      if (!file) throw new ServiceUnavailableException("Database rusak dan belum ada backup sehat untuk memverifikasi PIN");
      this.assertNotLocked(name);
      user = userFromFile(file, name);
      if (!(await pinMatches(user, code))) {
        this.noteFailure(name);
        logEvent("warn", "system.pin_failed", { username: name, offline: true });
        throw new UnauthorizedException("PIN pemilik salah");
      }
      this.offlineAttempts.delete(name);
    }
    const role = normalizeRole(user?.role ?? "");
    if (!SYSTEM_OWNER_ROLES.has(role)) {
      throw new ForbiddenException("Hanya pemilik/admin yang boleh menjalankan Cek & Perbaiki Sistem");
    }
    return { username: name, role };
  }

  /** #30: kunci peta & file = SHA-256 token; token mentah hanya ada di klien. */
  private tokenKey(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  async issueToken(username: unknown, pin: unknown): Promise<{ token: string; expiresAt: string; username: string; role: string }> {
    const who = await this.verifyOwnerPin(username, pin);
    const token = randomBytes(24).toString("base64url");
    const expiresAt = Date.now() + TOKEN_TTL_MS;
    this.tokens.set(this.tokenKey(token), { ...who, expiresAt });
    for (const [k, v] of this.tokens) if (v.expiresAt < Date.now()) this.tokens.delete(k);
    this.saveSessions();
    logEvent("info", "system.auth", { username: who.username, role: who.role });
    return { token, expiresAt: new Date(expiresAt).toISOString(), ...who };
  }

  resolveToken(token: unknown): { username: string; role: string } {
    const key = typeof token === "string" && token ? this.tokenKey(token) : "";
    const row = key ? this.tokens.get(key) : undefined;
    if (!row || row.expiresAt < Date.now()) {
      if (row) {
        this.tokens.delete(key);
        this.saveSessions();
      }
      throw new UnauthorizedException("Sesi Cek & Perbaiki Sistem berakhir — masukkan PIN pemilik lagi");
    }
    return { username: row.username, role: row.role };
  }

  /**
   * Sesi PIN disimpan di disk (bukan hanya RAM). Perbaikan aman yang menjalankan
   * ulang Nest (mis. sync GRN) tidak boleh menggugurkan sesi yang baru dibuat.
   */
  private sessionsPath(): string | null {
    const dir = dataDirOf(this.db);
    return dir ? join(dir, "system-sessions.json") : null;
  }

  private loadSessions(): void {
    const file = this.sessionsPath();
    if (!file || !existsSync(file)) return;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as Record<string, { username?: string; role?: string; expiresAt?: number }>;
      const now = Date.now();
      for (const [token, row] of Object.entries(parsed ?? {})) {
        // Format lama (token mentah) diabaikan: pemilik cukup memasukkan PIN lagi (#30).
        if (!/^[0-9a-f]{64}$/.test(token) || !row) continue;
        const role = String(row.role ?? "");
        const expiresAt = Number(row.expiresAt);
        if (!row.username || !SYSTEM_OWNER_ROLES.has(role) || !Number.isFinite(expiresAt) || expiresAt < now) continue;
        this.tokens.set(token, { username: String(row.username), role, expiresAt });
      }
    } catch (error) {
      logEvent("warn", "system.session_load_failed", { detail: error instanceof Error ? error.message : String(error) });
    }
  }

  private saveSessions(): void {
    const file = this.sessionsPath();
    if (!file) return;
    const now = Date.now();
    const out: Record<string, { username: string; role: string; expiresAt: number }> = {};
    for (const [token, row] of this.tokens) {
      if (row.expiresAt >= now) out[token] = row;
    }
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(out), { mode: 0o600 });
    } catch (error) {
      logEvent("warn", "system.session_persist_failed", { detail: error instanceof Error ? error.message : String(error) });
    }
  }

  /* ── audit (append-only) ── */

  async audit(actor: { username: string; role: string }, action: string, details: string, metadata: Record<string, unknown> = {}): Promise<void> {
    logEvent("info", `audit.${action}`, { actor: actor.username, details });
    if (!storeHealthy(this.db)) return;
    const now = new Date().toISOString();
    const row: EntityRow = {
      id: `audit-system-${randomUUID()}`,
      createdAt: now,
      updatedAt: now,
      version: 1,
      deletedAt: null,
      originDeviceId: "pos-master",
      at: now,
      actor: { name: actor.username, email: "", role: actor.role },
      action,
      module: "Settings",
      entity: "Cek & Perbaiki Sistem",
      details,
      metadata,
    };
    try {
      await putAndLog(this.db, "audit_logs", row, {
        changeId: `sys-${randomUUID()}`,
        collection: "audit_logs",
        entityId: String(row.id),
        operation: "insert",
        payload: row,
        version: 1,
        originDeviceId: "pos-master",
        changedAt: now,
      });
    } catch (error) {
      logEvent("error", "audit.write_failed", { detail: error instanceof Error ? error.message : String(error) });
    }
  }

  /* ── backup & pemulihan ── */

  /** Newest full backup written within `maxAgeMs` that still passes verification (cached by size + mtime). */
  async recentVerifiedBackup(maxAgeMs = BACKUP_REUSE_MS): Promise<BackupRecord | null> {
    const dir = backupsDirOf(this.db);
    const latest = listBackupFiles(dir).find((f) => f.kind !== "pre-restore");
    if (!dir || !latest || Date.now() - Date.parse(latest.modifiedAt) > maxAgeMs) return null;
    const check = await verifyBackupFileCached(join(dir, latest.name));
    if (!check.ok) return null;
    return { name: latest.name, kind: latest.kind, at: latest.modifiedAt, bytes: check.bytes, entities: check.entities };
  }

  async backupNow(
    actor: { username: string; role: string },
    reason = "pre-repair",
    kind: "pre-repair" | "pre-migration" = "pre-repair",
    opts: { reuseRecent?: boolean } = {},
  ): Promise<BackupRecord & { syncLogPruned: number; reused?: boolean }> {
    if (!storeHealthy(this.db)) throw new ServiceUnavailableException("Database rusak — backup baru tidak dibuat (pakai backup sehat terakhir)");
    if (opts.reuseRecent) {
      const recent = await this.recentVerifiedBackup();
      if (recent) {
        logEvent("info", "backup.reused", { name: recent.name, reason, by: actor.username });
        return { ...recent, syncLogPruned: 0, reused: true };
      }
    }
    const outcome = await createVerifiedBackup(this.db, kind, `backup_${kind}_${uniqueStamp()}.db`);
    if (!outcome.ok) throw new ServiceUnavailableException(outcome.detail);
    // Setelah backup sukses: pangkas sync_log lama (aman — backup sudah menyimpan riwayat).
    const prune = await this.pruneSyncLogQuiet();
    await this.audit(actor, "system-backup", `Backup ${reason} dibuat & diverifikasi: ${outcome.record.name}`, {
      ...outcome.record,
      syncLogPruned: prune.deleted,
    });
    return { ...outcome.record, syncLogPruned: prune.deleted };
  }

  /**
   * Pertahankan ~100k baris sync_log terbaru (perf). Cursor perangkat yang tertinggal
   * jauh akan full-hydrate (live-refresh sudah menangani).
   */
  async pruneSyncLog(actor: { username: string; role: string }, keepRows = 100_000) {
    if (!this.db.pruneSyncLog) {
      throw new BadRequestException("Pemangkasan sync_log tidak didukung backend ini");
    }
    const latest = await this.db.latestCursor();
    const keep = Math.max(10_000, Math.floor(keepRows));
    const keepMinSeq = Math.max(0, latest - keep);
    const result = await this.db.pruneSyncLog(keepMinSeq);
    await this.audit(actor, "system-prune-sync-log", `sync_log dipangkas: ${result.deleted} baris (keepSeq>=${keepMinSeq})`, {
      deleted: result.deleted,
      keepMinSeq,
      latest,
      keepRows: keep,
    });
    return { deleted: result.deleted, keepMinSeq, latest, keepRows: keep };
  }

  private async pruneSyncLogQuiet(keepRows = 100_000): Promise<{ deleted: number }> {
    if (!this.db.pruneSyncLog) return { deleted: 0 };
    try {
      const latest = await this.db.latestCursor();
      const keep = Math.max(10_000, Math.floor(keepRows));
      const keepMinSeq = Math.max(0, latest - keep);
      if (keepMinSeq <= 0) return { deleted: 0 };
      return await this.db.pruneSyncLog(keepMinSeq);
    } catch (error) {
      console.warn("[system] pruneSyncLog gagal:", error instanceof Error ? error.message : error);
      return { deleted: 0 };
    }
  }

  /**
   * Before `pre-migration` existed, pre-import backups were written as `pre-repair` and could be
   * rotated away. Pin the ones the audit log names so rotation never deletes them (runs once).
   */
  async seedPinnedBackups(): Promise<string[]> {
    if (readState(this.db).pinnedSeededAt || !this.db.query || !storeHealthy(this.db)) return [];
    try {
      const rows = await this.db.query(
        "SELECT json_extract(data, '$.metadata.name') AS name FROM entities WHERE collection = 'audit_logs' AND json_extract(data, '$.action') = 'system-backup' AND json_extract(data, '$.details') LIKE '%impor%'",
      );
      const names = rows.map((r) => String(r.name ?? "")).filter((n) => BACKUP_FILE_RE.test(n));
      pinBackups(this.db, names);
      writeState(this.db, { pinnedSeededAt: new Date().toISOString() });
      if (names.length) logEvent("info", "backup.pinned_legacy", { names });
      return names;
    } catch (error) {
      logEvent("warn", "backup.pin_seed_failed", { detail: error instanceof Error ? error.message : String(error) });
      return [];
    }
  }

  listBackups() {
    const dir = backupsDirOf(this.db);
    return { dir: dir ? basename(dir) : null, files: listBackupFiles(dir), state: readState(this.db).lastBackup ?? null };
  }

  async restore(name: unknown, username: unknown, pin: unknown) {
    const dir = backupsDirOf(this.db);
    const file = String(name ?? "");
    if (!dir || !this.db.restoreFrom) throw new BadRequestException("Pemulihan file tidak didukung backend ini");
    if (!BACKUP_FILE_RE.test(file) || file.includes("/") || file.includes("\\")) throw new BadRequestException("Nama file backup tidak valid");
    const source = join(dir, file);
    const check = await verifyBackupFileCached(source);
    if (!check.ok) throw new BadRequestException(`Backup ${file} tidak sehat (${check.detail}) — pilih backup lain`);
    const healthy = storeHealthy(this.db);
    // Konfirmasi ulang PIN (aksi berisiko) — di database aktif bila sehat, selain itu di backup tujuan.
    const actor = await this.verifyOwnerPin(username, pin, healthy ? null : source);
    const dbFile = this.db.filePath?.() as string;
    const preName = `pre_restore_${Date.now()}.db`;
    const pre = join(dir, preName);
    if (healthy && this.db.snapshotTo) {
      await this.db.snapshotTo(pre);
    } else if (existsSync(dbFile)) {
      // Database rusak: simpan salinan mentah untuk ditelusuri teknisi (bukan untuk dipulihkan).
      await copyFile(dbFile, pre);
      if (existsSync(`${dbFile}-wal`)) await copyFile(`${dbFile}-wal`, `${pre}-wal`);
    }
    const before = this.db.health?.();
    let result;
    try {
      result = await this.db.restoreFrom(source);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logEvent("error", "system.restore_failed", { from: file, preRestore: preName, detail: message, by: actor.username });
      return {
        ok: false,
        error: message,
        restoredFrom: file,
        preRestore: preName,
        health: this.db.health?.() ?? null,
        epoch: null,
        manifest: null,
      };
    }
    const after = this.db.health?.();
    if (!result.ok) {
      logEvent("error", "system.restore_failed", {
        from: file,
        preRestore: preName,
        detail: result.error,
        mismatches: result.manifest?.mismatches ?? [],
        by: actor.username,
      });
      return {
        ok: false,
        error: result.error ?? "Pemulihan gagal",
        restoredFrom: file,
        preRestore: preName,
        health: after ?? null,
        epoch: result.epoch ?? null,
        manifest: result.manifest ?? null,
      };
    }
    logEvent("warn", "system.restore", {
      from: file,
      preRestore: preName,
      before: before?.state,
      after: after?.state,
      epoch: result.epoch,
      entities: result.manifest?.restored.entities,
      by: actor.username,
    });
    await this.audit(
      actor,
      "system-restore",
      `Database dipulihkan dari backup ${file} (cadangan kondisi sebelumnya: ${preName}, epoch ${result.epoch ?? "-"}, ${result.manifest?.restored.entities ?? "?"} baris cocok dengan backup). Transaksi setelah waktu backup perlu dicek ulang.`,
      {
        from: file,
        preRestore: preName,
        entities: check.entities,
        previousState: before?.state ?? null,
        epoch: result.epoch ?? null,
        manifest: result.manifest ?? null,
      },
    );
    return {
      ok: true,
      restoredFrom: file,
      preRestore: preName,
      health: after ?? null,
      epoch: result.epoch ?? null,
      manifest: result.manifest ?? null,
    };
  }

  /**
   * Factory reset: cadangkan dulu, hapus semua entitas + sync_log (perangkat
   * tetap agar token master masih sah), naikkan epoch. Klien membersihkan
   * cache lokal dan menjalankan wizard setup ulang.
   */
  async factoryReset(username: unknown, pin: unknown, confirmPhrase: unknown) {
    const phrase = String(confirmPhrase ?? "")
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "");
    if (phrase !== "KOSONGKAN") {
      throw new BadRequestException('Ketik "KOSONGKAN" untuk mengonfirmasi pengosongan data');
    }
    if (!storeHealthy(this.db)) {
      throw new ServiceUnavailableException("Database tidak sehat — pulihkan dari backup dulu, baru kosongkan");
    }
    if (!this.db.exec || !this.db.runInTransaction) {
      throw new BadRequestException("Pengosongan data tidak didukung backend ini");
    }
    const actor = await this.verifyOwnerPin(username, pin);
    const dir = backupsDirOf(this.db);
    if (!dir || !this.db.snapshotTo) {
      throw new BadRequestException("Tidak bisa membuat cadangan sebelum pengosongan");
    }
    mkdirSync(dir, { recursive: true });
    const preName = `backup_pre-factory-reset_${uniqueStamp()}.db`;
    const prePath = join(dir, preName);
    try {
      await this.db.snapshotTo(prePath);
      const check = await verifyBackupFileAsync(prePath);
      if (!check.ok) {
        try {
          rmSync(prePath, { force: true });
        } catch {
          /* ignore */
        }
        throw new BadRequestException(`Cadangan sebelum reset gagal diverifikasi (${check.detail})`);
      }
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException(
        `Gagal mencadangkan sebelum pengosongan: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    try {
      await this.db.runInTransaction([
        { sql: "DELETE FROM entities" },
        { sql: "DELETE FROM sync_log" },
      ]);
    } catch (error) {
      logEvent("error", "system.factory_reset_failed", {
        detail: error instanceof Error ? error.message : String(error),
        by: actor.username,
        preReset: preName,
      });
      throw new BadRequestException(
        `Pengosongan gagal setelah cadangan ${preName}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const epoch = this.db.bumpDbEpoch ? await this.db.bumpDbEpoch() : null;
    this.tokens.clear();
    this.saveSessions();
    logEvent("warn", "system.factory_reset", {
      by: actor.username,
      role: actor.role,
      preReset: preName,
      epoch,
    });
    return {
      ok: true as const,
      preReset: preName,
      epoch,
      message: "Data toko dikosongkan. Cadangan kondisi sebelumnya tersimpan.",
    };
  }

  /* ── rekonsiliasi stok vs kartu stok ── */

  async reconcilePlan(): Promise<{
    lines: ReconcileLine[];
    checked: number;
    needsPin: boolean;
    totalAbs: number;
    onlyEmptyLedgers: boolean;
  }> {
    const sums = new Map<string, number>();
    let items: Array<{ id: string; sku: string; name: string; quantity: number }> = [];

    // Phase 4: agregat SQL — jangan load seluruh ledger + inventory JSON ke memori.
    if (this.db.query) {
      try {
        const statusList = [...LEDGER_COUNTED].map((s) => `'${s.replace(/'/g, "''")}'`).join(",");
        const sumRows = await this.db.query(
          `SELECT json_extract(data, '$.itemId') AS itemId,
                  SUM(CAST(json_extract(data, '$.delta') AS REAL)) AS ledgerSum
           FROM entities
           WHERE collection = ?
             AND deleted_at IS NULL
             AND COALESCE(json_extract(data, '$.status'), '') IN (${statusList})
           GROUP BY itemId`,
          [STOCK_LEDGER],
        );
        for (const row of sumRows) {
          const id = String(row.itemId ?? "").trim();
          const delta = Number(row.ledgerSum);
          if (!id || !Number.isFinite(delta)) continue;
          sums.set(id, delta);
        }
        const itemRows = await this.db.query(
          `SELECT json_extract(data, '$.id') AS id,
                  json_extract(data, '$.sku') AS sku,
                  json_extract(data, '$.name') AS name,
                  CAST(json_extract(data, '$.quantity') AS REAL) AS quantity
           FROM entities
           WHERE collection = 'inventory' AND deleted_at IS NULL`,
        );
        items = itemRows.map((row) => ({
          id: String(row.id ?? ""),
          sku: String(row.sku ?? ""),
          name: String(row.name ?? ""),
          quantity: Number(row.quantity) || 0,
        }));
      } catch {
        /* fallback JS */
      }
    }

    if (items.length === 0) {
      const allItems = await this.db.find("inventory", {});
      const ledger = await this.db.all(STOCK_LEDGER);
      for (const row of ledger) {
        if (row.deletedAt || !LEDGER_COUNTED.has(String(row.status ?? ""))) continue;
        const id = String(row.itemId ?? "");
        const delta = Number(row.delta ?? 0);
        if (!id || !Number.isFinite(delta)) continue;
        sums.set(id, (sums.get(id) ?? 0) + delta);
      }
      items = allItems.map((item) => ({
        id: String(item.id),
        sku: String(item.sku ?? ""),
        name: String(item.name ?? ""),
        quantity: Number(item.quantity ?? 0) || 0,
      }));
    }

    const lines: ReconcileLine[] = [];
    for (const item of items) {
      if (!item.id) continue;
      const qty = item.quantity;
      const sum = Math.round((sums.get(item.id) ?? 0) * 1e6) / 1e6;
      const diff = Math.round((qty - sum) * 1e6) / 1e6;
      if (Math.abs(diff) > 1e-6) {
        lines.push({
          itemId: item.id,
          sku: item.sku,
          name: item.name,
          quantity: qty,
          ledgerSum: sum,
          diff,
        });
      }
    }
    const totalAbs = lines.reduce((s, l) => s + Math.abs(l.diff), 0);
    // Kartu stok kosong total (ledgerSum=0) = data migrasi/lama — aman diisi massal
    // tanpa PIN (qty barang tidak diubah). Selisih vs riwayat yang sudah ada tetap butuh PIN.
    const onlyEmptyLedgers = lines.length > 0 && lines.every((l) => l.ledgerSum === 0);
    const needsPin = onlyEmptyLedgers
      ? false
      : lines.length > RECONCILE_PIN_THRESHOLD.items ||
        lines.some((l) => Math.abs(l.diff) > RECONCILE_PIN_THRESHOLD.absQuantity);
    return { lines, checked: items.length, needsPin, totalAbs, onlyEmptyLedgers };
  }

  /**
   * Samakan kartu stok dengan saldo: qty barang TIDAK diubah (qty master adalah
   * hasil semua transaksi yang tercatat server); selisih historis (data lama
   * sebelum kartu stok lengkap, dll.) dicatat sebagai mutasi informatif
   * `stock_reconcile` + baris ledger — dapat ditelusuri & dibalik.
   */
  async reconcileApply(actor: { username: string; role: string }, confirmPin?: unknown) {
    const plan = await this.reconcilePlan();
    if (plan.lines.length === 0) return { applied: 0, plan };
    if (plan.needsPin) {
      if (!confirmPin) {
        throw new ForbiddenException({ message: "Selisih besar — konfirmasi PIN pemilik diperlukan", code: "PIN_REQUIRED", plan });
      }
      await this.verifyOwnerPin(actor.username, confirmPin);
    }
    const ref = `REKON-${stamp()}`;
    const now = new Date().toISOString();
    for (const line of plan.lines) {
      const id = `reconcile-${line.itemId}-${Date.now().toString(36)}-${randomBytes(2).toString("hex")}`;
      const row: EntityRow = {
        id,
        createdAt: now,
        updatedAt: now,
        version: 1,
        deletedAt: null,
        originDeviceId: "pos-master",
        _kind: "movement",
        date: businessDate(now),
        type: "stock_reconcile",
        itemId: line.itemId,
        sku: line.sku,
        name: line.name,
        unit: "",
        quantity: line.diff,
        fromLocationId: "",
        toLocationId: "",
        locationId: "loc-toko",
        refNumber: ref,
        transferId: "",
        notes: `Rekonsiliasi Cek & Perbaiki Sistem oleh ${actor.username}: kartu stok ${line.ledgerSum} → saldo ${line.quantity} (qty barang tidak diubah)`,
        source: "system-check",
      };
      await putAndLog(this.db, STOCK_MOVEMENTS, row, {
        changeId: `sys-${randomUUID()}`,
        collection: STOCK_MOVEMENTS,
        entityId: id,
        operation: "insert",
        payload: row,
        version: 1,
        originDeviceId: "pos-master",
        changedAt: now,
      });
      await this.db.put(STOCK_LEDGER, {
        id,
        createdAt: now,
        updatedAt: now,
        version: 1,
        deletedAt: null,
        originDeviceId: "pos-master",
        itemId: line.itemId,
        type: "stock_reconcile",
        delta: line.diff,
        refNumber: ref,
        status: "reconcile",
        before: line.ledgerSum,
        after: line.quantity,
      });
    }
    await this.audit(actor, "system-reconcile", `Rekonsiliasi kartu stok ${plan.lines.length} barang (ref ${ref}); qty barang tidak diubah`, {
      ref,
      lines: plan.lines.slice(0, 200),
    });
    return { applied: plan.lines.length, ref, plan };
  }

  acknowledgeClock(actor: { username: string; role: string }) {
    acknowledgeClock(this.db);
    void this.audit(actor, "system-clock-ack", "Pemilik menyatakan jam PC master sudah benar");
    return { ok: true };
  }

  /** Rencana perbaikan HPP / unitCost nota / shift −modal palsu (one-click). */
  async costingPlan() {
    return planCostingRepair(this.db);
  }

  async costingApply(actor: { username: string; role: string }) {
    if (!storeHealthy(this.db)) {
      throw new ServiceUnavailableException("Database tidak sehat — perbaiki/pulihkan dulu");
    }
    const out = await applyCostingRepair(this.db);
    await this.audit(
      actor,
      "system-costing-repair",
      `HPP diisi ${out.hppFilled}, baris jual ${out.saleLinesFilled} (${out.salesTouched} nota), shift ${out.shiftsFixed.length}`,
      out,
    );
    return out;
  }

  /**
   * Retur/refund tunai lama tanpa laci: tautkan ke shift yang terbuka saat retur. Shift tertutup
   * tidak diubah (catatan penyesuaian di Pengecualian POS). Idempoten.
   */
  async repairReturnDrawer(actor: { username: string; role: string }) {
    if (!storeHealthy(this.db)) {
      throw new ServiceUnavailableException("Database tidak sehat — perbaiki/pulihkan dulu");
    }
    const drawer = await applyReturnDrawerRepair(this.db);
    // Legacy returns onto their receipts at their stored return date (local reports = master).
    const events = await applyReturnEventBackfill(this.db);
    const out = { ...drawer, returnDatesLinked: events.returns };
    await this.audit(
      actor,
      "system-return-drawer",
      `Retur tunai ditautkan ke laci ${out.linked} (shift terbuka ${out.toOpenShift}, penyesuaian shift tertutup ${out.adjustments}), belum bisa ditentukan ${out.unresolved}; ${events.returns} retur lama dicatat di tanggal returnya pada ${events.sales} nota; angka shift tertutup dan tanggal nota tidak diubah`,
      out,
    );
    return out;
  }

  /** Satu shift tertutup penanda per shiftId yang hilang. Nota tidak diubah. */
  async repairOrphanShifts(actor: { username: string; role: string }) {
    if (!storeHealthy(this.db)) {
      throw new ServiceUnavailableException("Database tidak sehat — perbaiki/pulihkan dulu");
    }
    const out = await applyOrphanShiftRepair(this.db);
    await this.audit(
      actor,
      "system-orphan-shifts",
      `Shift penanda dibuat ${out.shiftsCreated} untuk ${out.salesLinked} nota (qty dan shiftId nota tidak diubah)`,
      out,
    );
    return out;
  }

  /* ── diagnostik & cek ── */

  private disk(): { freeBytes: number; totalBytes: number } | null {
    const dir = dataDirOf(this.db);
    if (!dir) return null;
    try {
      const st = statfsSync(dir);
      return { freeBytes: Number(st.bavail) * Number(st.bsize), totalBytes: Number(st.blocks) * Number(st.bsize) };
    } catch {
      return null;
    }
  }

  async diagnostics(clientTime?: unknown) {
    const health = this.db.health?.() ?? { ok: true, state: "ok", detail: [], checkedAt: this.startedAt.toISOString() };
    const file = this.db.filePath?.() ?? null;
    const size = (f: string) => (existsSync(f) ? statSync(f).size : 0);
    const state = readState(this.db);
    const backups = listBackupFiles(backupsDirOf(this.db));
    const now = Date.now();
    const client = Date.parse(String(clientTime ?? ""));
    const counts: Record<string, number | null> = {};
    if (health.ok) {
      for (const c of ["inventory", "pos_sales", "pos_users", "stock_movements", "audit_logs", "goods_receipts"]) {
        counts[c] = await this.db.count(c).catch(() => null);
      }
      counts.openShifts = await this.db.count("pos_shifts", { status: "open" }).catch(() => null);
      counts.openExceptions = await this.db.count("pos_exceptions", { status: "open" }).catch(() => null);
      counts.syncCursor = await this.db.latestCursor().catch(() => null);
      // Rows kept = newest seq − oldest seq + 1 (pruning removes a prefix). The cursor alone keeps
      // growing after a prune, so it must not be shown as the number of rows.
      const oldest = this.db.oldestSyncSeq ? await this.db.oldestSyncSeq().catch(() => null) : null;
      counts.syncLogRows =
        counts.syncCursor == null || oldest == null ? null : oldest > 0 ? Math.max(0, counts.syncCursor - oldest + 1) : 0;
      counts.syncLogApprox = counts.syncLogRows ?? counts.syncCursor;
    }
    return {
      version: appVersion(),
      node: process.version,
      os: { platform: platform(), release: release(), arch: arch() },
      startedAt: this.startedAt.toISOString(),
      uptimeSec: Math.round(process.uptime()),
      serverTime: new Date(now).toISOString(),
      db: {
        kind: file ? "sqlite" : "memory/postgres",
        file: file ? basename(file) : null,
        bytes: file ? size(file) : null,
        walBytes: file ? size(`${file}-wal`) : null,
        health,
      },
      backups: {
        dir: backupsDirOf(this.db),
        count: backups.length,
        latest: backups.slice(0, 12),
        lastBackup: state.lastBackup ?? null,
        lastBackupError: state.lastBackupError ?? null,
        extraConfigured: Boolean(state.extraBackupDir),
        lastExtraCopy: state.lastExtraCopy ?? null,
      },
      disk: this.disk(),
      clock: {
        serverTime: new Date(now).toISOString(),
        clientTime: Number.isFinite(client) ? new Date(client).toISOString() : null,
        skewMs: Number.isFinite(client) ? now - client : null,
        jump: state.clockJump ?? null,
      },
      counts,
    };
  }

  /** Integrity check of the live database in a worker (falls back to the store connection). */
  private async integrityOffLoop(full: boolean): Promise<{ ok: boolean; detail: string[] }> {
    const file = this.db.filePath?.();
    if (file) {
      try {
        return await checkDatabaseFile(file, full);
      } catch (error) {
        logEvent("warn", "system.check_worker_failed", { detail: error instanceof Error ? error.message : String(error) });
      }
    }
    return (await this.db.integrityCheck?.(full)) ?? { ok: true, detail: [] };
  }

  async runChecks(clientTime?: unknown, full = false): Promise<{ results: CheckResult[]; diagnostics: Awaited<ReturnType<SystemService["diagnostics"]>> }> {
    const diag = await this.diagnostics(clientTime);
    const results: CheckResult[] = [];

    // 1) Integritas database.
    const integrity = storeHealthy(this.db) && this.db.integrityCheck ? await this.integrityOffLoop(full) : { ok: diag.db.health.ok, detail: diag.db.health.detail };
    results.push(
      integrity.ok
        ? { id: "db", title: "Database", status: "ok", message: full ? "Database sehat (pemeriksaan lengkap)." : "Database sehat." }
        : {
            id: "db",
            title: "Database",
            status: "error",
            // Detail teknis SQLite hanya di `data` (ikut paket support), bukan di pesan untuk pemilik toko.
            message: "Database rusak dan tidak bisa dipakai dengan aman. Pulihkan dari backup sehat terakhir — transaksi setelah jam backup perlu dicek.",
            fix: { action: "restore", label: "Pulihkan dari backup sehat", needsPin: true },
            data: { detail: integrity.detail.slice(0, 10) },
          },
    );

    // 2) Backup.
    const last = diag.backups.latest.find((b) => b.kind !== "pre-restore");
    const ageH = last ? (Date.now() - Date.parse(last.modifiedAt)) / 3_600_000 : Infinity;
    const extraFailed = diag.backups.lastExtraCopy && !diag.backups.lastExtraCopy.ok;
    results.push({
      id: "backup",
      title: "Backup",
      status: !last || ageH > 72 ? "error" : ageH > 26 || diag.backups.lastBackupError || extraFailed ? "warn" : "ok",
      message: !last
        ? "Belum ada backup sama sekali. Tekan \"Backup sekarang\"."
        : `Backup terakhir ${Math.round(ageH)} jam lalu (${last.name}).` +
          (diag.backups.lastBackupError ? ` Backup otomatis terakhir gagal: ${diag.backups.lastBackupError.detail}.` : "") +
          (extraFailed ? ` Salinan ke flashdisk/drive tambahan gagal: ${diag.backups.lastExtraCopy?.detail}.` : "") +
          (!diag.backups.extraConfigured ? " Saran: atur folder backup tambahan (flashdisk/drive lain)." : ""),
    });
    // Offer "Backup sekarang" only when the backup check is not green: a green check must not
    // trigger another full copy of the database (auto-fix runs every offered safe fix).
    const backupResult = results[results.length - 1];
    if (backupResult.status !== "ok" && storeHealthy(this.db)) {
      backupResult.fix = { action: "backup", label: "Backup sekarang", needsPin: false };
    }

    // 3) Ruang disk.
    if (diag.disk) {
      const gb = diag.disk.freeBytes / 1024 ** 3;
      results.push({
        id: "disk",
        title: "Ruang disk",
        status: gb < 0.5 ? "error" : gb < 2 ? "warn" : "ok",
        message: gb < 2 ? `Sisa ruang disk tinggal ${gb.toFixed(1)} GB — hapus file yang tidak perlu agar backup tetap berjalan.` : `Sisa ruang disk ${gb.toFixed(1)} GB.`,
      });
    }

    // 3b) Pertumbuhan sync_log (baris yang tersimpan, bukan cursor).
    const syncApprox = Number(diag.counts.syncLogRows ?? diag.counts.syncLogApprox ?? 0);
    if (Number.isFinite(syncApprox) && syncApprox > 0) {
      const over = syncApprox > 100_000;
      const dbMb = diag.db.bytes != null ? ` Database ~${(diag.db.bytes / (1024 * 1024)).toFixed(1)} MB.` : "";
      results.push({
        id: "sync_log",
        title: "Riwayat sync",
        status: syncApprox > 500_000 ? "warn" : over ? "warn" : "ok",
        message: over
          ? `Riwayat sync (~${syncApprox.toLocaleString("id-ID")} baris) sudah besar — PC bisa terasa lambat. Pangkas lewat tombol di bawah (simpan ~100 ribu terbaru).${dbMb}`
          : `Riwayat sync ~${syncApprox.toLocaleString("id-ID")} baris — masih wajar.${dbMb}`,
        data: { syncLogRows: syncApprox, syncCursor: diag.counts.syncCursor, dbBytes: diag.db.bytes },
      });
    }

    // 4) Jam.
    const skew = diag.clock.skewMs;
    const jump = diag.clock.jump;
    if (jump) {
      results.push({
        id: "clock",
        title: "Jam komputer",
        // Mundur ≥ 24 jam = tanggal bisnis/lisensi bisa salah → merah; di bawah itu kuning.
        status: jump.backwardMs >= CLOCK_SKEW_ERROR_MS ? "error" : "warn",
        message: `Jam PC master mundur ${Math.round(jump.backwardMs / 60_000)} menit dibanding sebelumnya. Perbaiki jam & tanggal Windows (otomatis). Bila jam sekarang memang sudah benar, tekan "Jam sudah benar".`,
        fix: { action: "clock-ack", label: "Jam sudah benar", needsPin: false },
      });
    } else if (skew !== null && Math.abs(skew) > CLOCK_SKEW_WARN_MS) {
      results.push({
        id: "clock",
        title: "Jam komputer",
        status: Math.abs(skew) > CLOCK_SKEW_ERROR_MS ? "error" : "warn",
        message: `Jam komputer ini ${describeSkew(skew)}. Samakan jam & tanggal Windows agar tanggal transaksi dan laporan benar.`,
      });
    } else {
      results.push({ id: "clock", title: "Jam komputer", status: "ok", message: "Jam komputer sesuai dengan PC master." });
    }

    if (storeHealthy(this.db)) {
      // 5) Stok vs kartu stok.
      const plan = await this.reconcilePlan();
      results.push(
        plan.lines.length === 0
          ? { id: "stock", title: "Stok vs kartu stok", status: "ok", message: `Saldo ${plan.checked} barang cocok dengan kartu stok.` }
          : {
              id: "stock",
              title: "Stok vs kartu stok",
              status: "warn",
              message: `${plan.lines.length} barang saldonya tidak cocok dengan riwayat kartu stok (biasanya data lama). Qty barang tidak diubah; perbaikan hanya melengkapi kartu stok.`,
              fix: { action: "reconcile", label: "Lengkapi kartu stok", needsPin: plan.needsPin },
              data: { lines: plan.lines.slice(0, 50), needsPin: plan.needsPin, total: plan.lines.length },
            },
      );

      // 6) Shift lupa ditutup.
      const open = await this.db.find("pos_shifts", { status: "open" });
      const stale = open.filter((s) => Date.now() - Date.parse(String(s.openedAt ?? s.createdAt ?? "")) > STALE_SHIFT_MS);
      results.push(
        stale.length === 0
          ? { id: "shifts", title: "Shift kasir", status: "ok", message: open.length ? `${open.length} shift sedang berjalan.` : "Tidak ada shift terbuka." }
          : {
              id: "shifts",
              title: "Shift kasir",
              status: "warn",
              message: `${stale.length} shift terbuka lebih dari 18 jam (lupa ditutup?): ${stale
                .map((s) => `${String(s.registerCode ?? "?")} / ${String(s.cashierName ?? s.cashierUsername ?? "?")}`)
                .join(", ")}. Tutup lewat POS → Tutup Shift (hitung kas dulu). Tidak ditutup otomatis karena menyangkut uang kas.`,
              data: { shifts: stale.map((s) => ({ id: s.id, registerCode: s.registerCode, openedAt: s.openedAt })) },
            },
      );

      // 7) Invarian lain.
      const problems: string[] = [];
      const orphanSales = await findOrphanSales(this.db);
      if (orphanSales.length) {
        problems.push(`${orphanSales.length.toLocaleString("id-ID")} penjualan menunjuk shift yang tidak ada`);
      }
      const skipped = await this.db.count(STOCK_LEDGER, { status: "skipped" }, { includeDeleted: true });
      if (skipped) problems.push(`${skipped} mutasi stok dilewati karena barangnya sudah dihapus`);
      const openExc = Number(diag.counts.openExceptions ?? 0);
      if (openExc) problems.push(`${openExc.toLocaleString("id-ID")} catatan "Perlu ditinjau" di menu POS → Pengecualian belum diselesaikan`);
      results.push(
        problems.length
          ? {
              id: "invariants",
              title: "Kerapian data",
              status: "warn",
              message: problems.join("; ") + ".",
              ...(orphanSales.length
                ? { fix: { action: "repair-orphan-shifts", label: "Lengkapi shift yang hilang", needsPin: false } }
                : {}),
              data: { orphanSales: orphanSales.slice(0, 20).map((s) => s.saleNo), orphanCount: orphanSales.length },
            }
          : { id: "invariants", title: "Kerapian data", status: "ok", message: "Tidak ada data yatim / catatan yang tertunda." },
      );

      // 8) HPP / unitCost / shift −modal (satu klik, tanpa skrip di PC).
      const costing = await planCostingRepair(this.db);
      const costingIssues =
        costing.fillableHpp + costing.saleLinesFillable + costing.bogusShifts.length > 0;
      results.push(
        costingIssues
          ? {
              id: "costing",
              title: "HPP & laba kotor",
              status: "warn",
              message:
                [
                  costing.fillableHpp
                    ? `${costing.fillableHpp} barang bisa diisi HPP dari saldo awal`
                    : costing.missingHpp
                      ? `${costing.missingHpp} barang masih tanpa HPP (tidak ada sumber di catatan saldo awal)`
                      : null,
                  costing.saleLinesFillable
                    ? `${costing.saleLinesFillable} baris nota bisa diisi HPP (laba kotor tidak lagi = omzet)`
                    : costing.salesWithZeroCost
                      ? `${costing.salesWithZeroCost} nota masih punya baris HPP 0`
                      : null,
                  costing.bogusShifts.length
                    ? `${costing.bogusShifts.length} tutup shift tanpa penjualan masih selisih −modal`
                    : null,
                ]
                  .filter(Boolean)
                  .join(". ") + ".",
              fix: { action: "repair-costing", label: "Isi HPP & perbaiki laba/shift", needsPin: false },
              data: costing,
            }
          : {
              id: "costing",
              title: "HPP & laba kotor",
              status: "ok",
              message: "HPP master dan unitCost nota tampak lengkap; tidak ada shift −modal palsu.",
            },
      );

      // 8b) Retur/refund tunai yang belum mengurangi laci shift mana pun (data sebelum perbaikan).
      const drawer = await planReturnDrawerRepair(this.db);
      const returnDates = await planReturnEventBackfill(this.db);
      const drawerPending =
        drawer.toOpenShift + drawer.toClosedShift + (drawer.unresolved - drawer.unresolvedReported) + returnDates.returns;
      results.push(
        drawerPending > 0
          ? {
              id: "return_drawer",
              title: "Retur & kas laci",
              status: "warn",
              message:
                [
                  drawer.candidates
                    ? `${drawer.candidates} retur/refund tunai (${rupiah(drawer.amount)}) belum mengurangi perkiraan kas laci mana pun`
                    : null,
                  drawer.toOpenShift ? `${drawer.toOpenShift} bisa ditautkan ke shift yang masih berjalan` : null,
                  drawer.toClosedShift
                    ? `${drawer.toClosedShift} milik shift yang sudah ditutup (dicatat sebagai penyesuaian untuk ditinjau, angka shift tidak diubah)`
                    : null,
                  drawer.unresolved - drawer.unresolvedReported
                    ? `${drawer.unresolved - drawer.unresolvedReported} tidak bisa ditentukan shift-nya (masuk Pengecualian POS)`
                    : null,
                  returnDates.returns
                    ? `${returnDates.returns} retur lama pada ${returnDates.sales} nota belum tercatat tanggal returnya di nota (laporan PC kasir bisa beda dengan master)`
                    : null,
                ]
                  .filter(Boolean)
                  .join("; ") + ".",
              fix: { action: "repair-return-drawer", label: "Tautkan retur ke laci shift & tanggal retur", needsPin: false },
              data: { ...drawer, returnDates, items: drawer.items.slice(0, 50) },
            }
          : {
              id: "return_drawer",
              title: "Retur & kas laci",
              status: "ok",
              message: drawer.unresolved
                ? `${drawer.unresolved} retur/refund tunai tanpa shift sudah tercatat di Pengecualian POS untuk ditinjau.`
                : "Semua retur/refund tunai sudah mengurangi laci shift yang membayar.",
            },
      );

      // 9) HTTP 413 hanya bila benar-benar terjadi, atau satu dokumen melewati batas body.
      const grCount = Number(diag.counts.goods_receipts ?? 0);
      const recent413 = countRecentEvents("http.413", HTTP_413_WINDOW_MS);
      let oversized: { collection: string; bytes: number } | null = null;
      if (this.db.maxEntityBytes) {
        for (const name of HEAVY_SYNC_COLLECTIONS) {
          const bytes = await this.db.maxEntityBytes(name).catch(() => 0);
          if (bytes > SYNC_DOC_WARN_BYTES && (!oversized || bytes > oversized.bytes)) oversized = { collection: name, bytes };
        }
      }
      if (recent413 > 0 || oversized) {
        const parts = [
          recent413 > 0 ? `${recent413.toLocaleString("id-ID")} permintaan ditolak HTTP 413 dalam 24 jam terakhir` : null,
          oversized
            ? `dokumen ${oversized.collection} berukuran ${(oversized.bytes / (1024 * 1024)).toFixed(1)} MB (batas aman 20 MB)`
            : null,
        ].filter(Boolean);
        results.push({
          id: "sync_batch",
          title: "Sync penerimaan barang",
          status: "warn",
          message: `${parts.join("; ")}. Kirim ulang koleksi besar dalam potongan kecil. Layanan tidak perlu dijalankan ulang.`,
          fix: { action: "repair-sync-batch", label: "Kirim ulang dalam potongan kecil", needsPin: false },
          data: { goodsReceipts: grCount, recent413, oversized },
        });
      } else {
        results.push({
          id: "sync_batch",
          title: "Sync penerimaan barang",
          status: "ok",
          message: grCount
            ? `${grCount.toLocaleString("id-ID")} penerimaan barang. Tidak ada HTTP 413 dalam 24 jam terakhir dan tidak ada dokumen di atas batas.`
            : "Belum ada penerimaan barang di master.",
        });
      }
    }
    return { results, diagnostics: diag };
  }

  async saveReport(actor: { username: string; role: string }, report: unknown) {
    const safe = redactValue(report) as Record<string, unknown>;
    const at = new Date().toISOString();
    writeState(this.db, { lastCheck: { at, by: actor.username, report: safe } });
    const summary = Array.isArray((safe as { steps?: unknown[] })?.steps)
      ? ((safe as { steps: Array<{ title?: string; status?: string }> }).steps.map((s) => `${s.title}: ${s.status}`).join(", "))
      : "laporan disimpan";
    await this.audit(actor, "system-check", `Cek & Perbaiki Sistem dijalankan — ${summary}`.slice(0, 900), { at });
    return { ok: true, at };
  }

  /* ── paket support ── */

  async supportBundle(
    client: unknown,
    actor: { username: string; role: string } | null,
    options: SnapshotOptions | null = null,
  ): Promise<{ file: string; zip: Buffer; entries: string[] }> {
    // Validasi opsi lebih dulu: rentang salah → 400 sebelum pekerjaan berat apa pun.
    const range = parseSnapshotOptions(options);
    const entries: ZipEntry[] = [];
    let diagnostics: unknown;
    let checks: unknown = null;
    try {
      const run = await this.runChecks((client as { clientTime?: unknown })?.clientTime);
      diagnostics = run.diagnostics;
      checks = run.results;
    } catch (error) {
      diagnostics = { error: error instanceof Error ? error.message : String(error), partial: await this.diagnostics().catch(() => null) };
    }
    const state = readState(this.db);
    const info = (client && typeof client === "object" ? client : {}) as { source?: unknown; registerCode?: unknown; appVersion?: unknown };
    const source = info.source === "kasir" ? "kasir" : "master";
    entries.push({ name: "versi.json", data: JSON.stringify({ app: appVersion(), node: process.version, os: { platform: platform(), release: release(), arch: arch() } }, null, 2) });
    entries.push({ name: "diagnostik.json", data: JSON.stringify(redactValue(diagnostics), null, 2) });
    entries.push({ name: "hasil-cek-server.json", data: JSON.stringify(redactValue(checks), null, 2) });
    entries.push({ name: "laporan-cek-terakhir.json", data: JSON.stringify(redactValue(state.lastCheck ?? null), null, 2) });
    entries.push({ name: "perangkat-ini.json", data: JSON.stringify(redactValue(client ?? null), null, 2) });
    entries.push({ name: "anomali-keuangan.json", data: JSON.stringify(await this.financeAnomaliesSafe(), null, 2) });
    entries.push({ name: "backup.json", data: JSON.stringify({ files: listBackupFiles(backupsDirOf(this.db)), lastBackup: state.lastBackup ?? null, lastBackupError: state.lastBackupError ?? null, extraConfigured: Boolean(state.extraBackupDir) }, null, 2) });
    const dir = logsDir();
    if (dir && existsSync(dir)) {
      const logs = readdirSync(dir)
        .filter((n) => /\.(log|jsonl)(\.\d+)?$/.test(n))
        .sort()
        .slice(0, 12);
      for (const name of logs) {
        try {
          entries.push({ name: `log/${name}`, data: redactText(tailFile(join(dir, name), 1024 * 1024)) });
        } catch {
          /* lewati */
        }
      }
    }
    // Snapshot keuangan (opsional): sisa jatah 50 MB setelah berkas lain; terlampaui → dipotong per koleksi.
    let snapshot: FinanceSnapshotSummary | null = null;
    let snapshotError: string | null = null;
    if (range) {
      try {
        const used = entries.reduce((sum, e) => sum + (Buffer.isBuffer(e.data) ? e.data.length : Buffer.byteLength(e.data)), 0);
        const built = await buildFinanceSnapshot(this.db, range, Math.max(0, BUNDLE_MAX_BYTES - used - 64 * 1024));
        entries.push(...built.entries);
        snapshot = built.summary;
      } catch (error) {
        snapshotError = error instanceof Error ? error.message : String(error);
        logEvent("error", "system.support_snapshot_failed", { detail: snapshotError });
      }
    }
    entries.unshift({ name: "BACA-SAYA.txt", data: this.supportReadme(actor, source, info, snapshot, snapshotError, range !== null) });
    const zip = buildZip(entries);
    const file = `paket-support_${stamp()}-${source}.zip`;
    logEvent("info", "system.support_bundle", { by: actor?.username ?? "darurat", entries: entries.length, bytes: zip.length, financeSnapshot: snapshot ? snapshot.totalRows : false });
    if (actor) await this.audit(actor, "system-support-bundle", `Paket support diekspor (${entries.length} file, ${Math.round(zip.length / 1024)} KB)`);
    if (actor && range) {
      await this.audit(
        actor,
        "system-support-snapshot",
        snapshot
          ? `Snapshot data keuangan disertakan di paket support (${snapshot.from} s/d ${snapshot.to}, ${snapshot.totalRows} baris${snapshot.truncated ? ", terpotong" : ""})`
          : `Snapshot data keuangan diminta (${range.from} s/d ${range.to}) tetapi gagal dibuat`,
        {
          from: range.from,
          to: range.to,
          rows: snapshot?.rows ?? null,
          totalRows: snapshot?.totalRows ?? 0,
          truncated: snapshot?.truncated ?? false,
          failed: snapshotError !== null,
        },
      );
    }
    return { file, zip, entries: entries.map((e) => e.name) };
  }

  private supportReadme(
    actor: { username: string } | null,
    source: "kasir" | "master",
    info: { registerCode?: unknown; appVersion?: unknown },
    snapshot: FinanceSnapshotSummary | null,
    snapshotError: string | null,
    requested: boolean,
  ): string {
    const lines = [
      "Paket support LUNAKERAS ERP",
      `Dibuat: ${new Date().toISOString()} oleh ${actor?.username ?? "darurat"}`,
      source === "kasir"
        ? `Sumber: PC KASIR (register ${String(info.registerCode ?? "-")}, versi ${String(info.appVersion ?? "-")}). perangkat-ini.json = PC kasir; diagnostik, hasil cek, backup, dan log = PC MASTER.`
        : "Sumber: PC MASTER (semua isi dari PC ini).",
      "",
      "Isi: versi, diagnostik, hasil cek, daftar backup (nama & ukuran saja), ringkasan anomali keuangan (anomali-keuangan.json: hanya jumlah, nominal total, dan ID contoh), dan log yang sudah disaring.",
    ];
    if (snapshot) {
      lines.push(
        "",
        `SNAPSHOT DATA KEUANGAN disertakan atas pilihan pengguna (tanggal transaksi ${snapshot.from} s/d ${snapshot.to}, ${snapshot.totalRows} baris): ${snapshot.files.join(", ")}.`,
        "Isi: nota POS beserta baris barangnya, retur/void, kas laci (kas masuk/keluar), shift, pengecualian POS, jurnal Buku Besar, mutasi Kas & Bank, daftar akun Kas & Bank (tanpa nama/nomor rekening), dan pengaturan POS untuk saldo kas dan stok negatif.",
        "Data pribadi DIREDAKSI: nama, telepon, alamat, email pelanggan dan anggota, nomor identitas, PIN, token, kata sandi, kunci lisensi, serta memo/alasan bebas dikosongkan; username kasir diganti kode samaran. Daftar lengkap field yang disertakan dan yang diredaksi ada di bagian header snapshot-keuangan.json.",
        snapshot.truncated
          ? `PERHATIAN: batas ukuran paket (50 MB) terlampaui; koleksi ini dipotong: ${snapshot.truncatedCollections.join(", ")}. Persempit rentang tanggal bila perlu data lengkap.`
          : "Snapshot lengkap untuk rentang tanggal tersebut (tidak ada yang dipotong).",
        "Tetap TIDAK berisi: database penuh, file backup, PIN, token perangkat, kode pairing, kunci lisensi.",
      );
    } else {
      lines.push(
        "",
        requested
          ? `Snapshot data keuangan diminta tetapi GAGAL dibuat (${snapshotError ?? "tidak diketahui"}); paket ini tidak berisi data keuangan.`
          : "Paket ini tidak berisi database, tidak berisi file backup, dan tidak berisi data keuangan (nota, jurnal, mutasi kas/bank). anomali-keuangan.json hanya ringkasan angka dan ID contoh.",
        "TIDAK berisi: PIN, token perangkat, kode pairing, kunci lisensi, email/telepon.",
      );
    }
    return lines.join("\n");
  }

  /** Ringkasan anomali keuangan yang sudah disaring; kegagalan menjadi pesan error, bukan exception. */
  private async financeAnomaliesSafe(): Promise<unknown> {
    try {
      return redactValue(await detectFinanceAnomalies(this.db));
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** POST /system/finance-anomalies — read-only; hanya ringkasan (tanpa data pribadi). */
  async financeAnomalies(actor: { username: string; role: string }): Promise<unknown> {
    const report = await detectFinanceAnomalies(this.db);
    await this.audit(
      actor,
      "system-finance-anomalies",
      `Analisa anomali keuangan dijalankan (${report.totalTemuan} temuan, tertinggi: ${report.tingkatTertinggi})`,
      { totalTemuan: report.totalTemuan, tingkatTertinggi: report.tingkatTertinggi },
    );
    return redactValue(report);
  }

  settingsView() {
    const state = readState(this.db);
    return { extraBackupDir: state.extraBackupDir ?? null };
  }

  async updateSettings(actor: { username: string; role: string }, patch: { extraBackupDir?: unknown }) {
    const raw = patch?.extraBackupDir;
    const next = raw === null || raw === "" ? null : String(raw ?? "").trim();
    if (next !== null && !/^([A-Za-z]:[\\/]|\/|\\\\)/.test(next)) throw new BadRequestException("Folder backup tambahan harus path lengkap, mis. E:\\ atau D:\\Backup");
    if (next !== null && !existsSync(next)) throw new BadRequestException("Folder tidak ditemukan — pastikan flashdisk/drive terpasang");
    writeState(this.db, { extraBackupDir: next });
    await this.audit(actor, "system-settings", next ? "Folder backup tambahan diatur" : "Folder backup tambahan dimatikan", { extraBackupDir: next ? "(diatur)" : null });
    return this.settingsView();
  }
}
