/**
 * Backup database penuh ke S3 (offsite). Dijadwalkan 06:00 & 18:00 WIB; bila PC master
 * tidak punya jangkauan ke S3 saat jadwal, upload dilakukan begitu tersambung (catch-up).
 *
 * Alur satu upload: snapshot konsisten (VACUUM INTO) → verifikasi integritas →
 * gzip+AES-256-GCM → upload multipart → cek ukuran objek di S3 → catat sukses → retensi.
 *
 * Konfigurasi lewat env (nilai rahasia tidak pernah dicetak ke log):
 *   OFFSITE_BACKUP_ENABLED=1
 *   OFFSITE_S3_ENDPOINT, OFFSITE_S3_REGION, OFFSITE_S3_BUCKET
 *   OFFSITE_S3_ACCESS_KEY_ID, OFFSITE_S3_SECRET_ACCESS_KEY, OFFSITE_S3_FORCE_PATH_STYLE=1
 *   OFFSITE_BACKUP_PASSPHRASE   (kunci enkripsi — simpan di tempat terpisah)
 *   OFFSITE_BACKUP_PREFIX       (default erp-minimarket)
 *   OFFSITE_OUTLET_SLUG         (default toko)
 *   OFFSITE_RETENTION_DAYS      (default 30)
 */
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { DeleteObjectsCommand, HeadBucketCommand, HeadObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_STORE, type DataStore } from "../database";
import { backupsDirOf, verifyBackupFile } from "./backups";
import { encryptBackupFile } from "./offsite-crypto";
import {
  OFFSITE_RETENTION_DAYS_DEFAULT,
  expiredOffsiteKeys,
  isOffsiteUploadDue,
  offsiteObjectKey,
  OFFSITE_KEY_RE,
  slugForKey,
} from "./offsite-policy";
import { fetchRemoteBackup, listRemoteBackups, type RemoteBackup } from "./offsite-restore";
import { logEvent } from "./logger";

export type OffsiteConfig = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  passphrase: string;
  prefix: string;
  outletSlug: string;
  retentionDays: number;
};

export type OffsiteState = { lastSuccessAt: string | null; lastKey: string | null; lastBytes: number | null };

const TICK_MS = 5 * 60_000;
const REACH_TIMEOUT_MS = 15_000;
const FAILURE_COOLDOWN_MS = 30 * 60_000;

function truthy(v: string | undefined): boolean {
  return ["1", "true", "yes", "on"].includes(String(v || "").trim().toLowerCase());
}

/** Null = fitur nonaktif. Error = diaktifkan tapi konfigurasi tidak lengkap. */
export function loadOffsiteConfig(
  env: NodeJS.ProcessEnv = process.env,
): { enabled: false } | { enabled: true; config: OffsiteConfig } | { enabled: "invalid"; missing: string[] } {
  if (!truthy(env.OFFSITE_BACKUP_ENABLED)) return { enabled: false };
  const required = [
    "OFFSITE_S3_ENDPOINT",
    "OFFSITE_S3_REGION",
    "OFFSITE_S3_BUCKET",
    "OFFSITE_S3_ACCESS_KEY_ID",
    "OFFSITE_S3_SECRET_ACCESS_KEY",
    "OFFSITE_BACKUP_PASSPHRASE",
  ];
  const missing = required.filter((k) => !String(env[k] || "").trim());
  if (missing.length) return { enabled: "invalid", missing };
  const retention = Number(env.OFFSITE_RETENTION_DAYS ?? OFFSITE_RETENTION_DAYS_DEFAULT);
  return {
    enabled: true,
    config: {
      endpoint: String(env.OFFSITE_S3_ENDPOINT).trim(),
      region: String(env.OFFSITE_S3_REGION).trim(),
      bucket: String(env.OFFSITE_S3_BUCKET).trim(),
      accessKeyId: String(env.OFFSITE_S3_ACCESS_KEY_ID).trim(),
      secretAccessKey: String(env.OFFSITE_S3_SECRET_ACCESS_KEY).trim(),
      forcePathStyle: truthy(env.OFFSITE_S3_FORCE_PATH_STYLE),
      passphrase: String(env.OFFSITE_BACKUP_PASSPHRASE),
      prefix: String(env.OFFSITE_BACKUP_PREFIX || "erp-minimarket").trim(),
      outletSlug: slugForKey(String(env.OFFSITE_OUTLET_SLUG || "toko")),
      retentionDays: Number.isFinite(retention) && retention > 0 ? Math.floor(retention) : OFFSITE_RETENTION_DAYS_DEFAULT,
    },
  };
}

@Injectable()
export class OffsiteBackupService implements OnModuleInit, OnModuleDestroy {
  private timers: NodeJS.Timeout[] = [];
  private running = false;
  private retryNotBefore = 0;
  private readonly config: OffsiteConfig | null;
  private readonly s3: S3Client | null;

  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {
    const loaded = loadOffsiteConfig();
    if (loaded.enabled === "invalid") {
      logEvent("error", "offsite-backup.config-invalid", { missing: loaded.missing });
      this.config = null;
      this.s3 = null;
      return;
    }
    // Backup offsite tidak boleh menghalangi aplikasi: konfigurasi/klien S3 yang bermasalah → fitur mati, aplikasi jalan.
    let config: OffsiteConfig | null = loaded.enabled === true ? loaded.config : null;
    let s3: S3Client | null = null;
    if (config) {
      try {
        s3 = new S3Client({
          endpoint: config.endpoint,
          region: config.region,
          forcePathStyle: config.forcePathStyle,
          credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
        });
      } catch (error) {
        logEvent("error", "offsite-backup.init-failed", { reason: error instanceof Error ? error.message : String(error) });
        config = null;
      }
    }
    this.config = config;
    this.s3 = s3;
  }

  onModuleInit(): void {
    if (!this.config || !this.s3) return;
    const safeTick = () => void this.tick().catch((error) => logEvent("error", "offsite-backup.tick-crashed", { reason: error instanceof Error ? error.message : String(error) }));
    const first = setTimeout(safeTick, 30_000);
    first.unref();
    const loop = setInterval(safeTick, TICK_MS);
    loop.unref();
    this.timers.push(first, loop);
    logEvent("info", "offsite-backup.enabled", { bucket: this.config.bucket, prefix: this.config.prefix, outlet: this.config.outletSlug });
  }

  onModuleDestroy(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  /** Dipanggil berkala. Aman dipanggil berulang: hanya jalan bila jadwal jatuh tempo. */
  async tick(now = new Date()): Promise<"skipped" | "not-due" | "offline" | "uploaded" | "failed"> {
    if (!this.config || this.running) return "skipped";
    // Setelah gagal, jangan ulang tiap 5 menit (snapshot + enkripsi memakai CPU/disk PC kasir).
    if (now.getTime() < this.retryNotBefore) return "skipped";
    const state = this.readState();
    if (!isOffsiteUploadDue(now, state.lastSuccessAt)) return "not-due";
    this.running = true;
    try {
      const outcome = await this.runUpload(now);
      if (outcome === "failed") this.retryNotBefore = now.getTime() + FAILURE_COOLDOWN_MS;
      return outcome;
    } catch (error) {
      logEvent("error", "offsite-backup.failed", { reason: error instanceof Error ? error.message : String(error) });
      this.retryNotBefore = now.getTime() + FAILURE_COOLDOWN_MS;
      return "failed";
    } finally {
      this.running = false;
    }
  }

  private async runUpload(now: Date): Promise<"offline" | "uploaded" | "failed"> {
    const cfg = this.config!;
    const s3 = this.s3!;
    const dir = backupsDirOf(this.db);
    if (!dir || !this.db.snapshotTo) {
      logEvent("error", "offsite-backup.unsupported", { reason: "store tanpa snapshot file" });
      return "failed";
    }
    try {
      await s3.send(new HeadBucketCommand({ Bucket: cfg.bucket }), { abortSignal: AbortSignal.timeout(REACH_TIMEOUT_MS) });
    } catch (error) {
      logEvent("info", "offsite-backup.offline", { reason: errorName(error) });
      return "offline";
    }

    const work = join(dir, "offsite-tmp");
    mkdirSync(work, { recursive: true });
    const stamp = `${Date.now()}`;
    const snap = join(work, `snap-${stamp}.db`);
    const enc = join(work, `snap-${stamp}.db.gz.enc`);
    try {
      await this.db.snapshotTo(snap);
      const verified = verifyBackupFile(snap);
      if (!verified.ok) throw new Error(`verifikasi snapshot gagal: ${verified.detail}`);

      await encryptBackupFile(snap, enc, cfg.passphrase);
      const key = offsiteObjectKey(cfg.prefix, cfg.outletSlug, now);
      const bytes = statSync(enc).size;

      await new Upload({
        client: s3,
        params: {
          Bucket: cfg.bucket,
          Key: key,
          Body: createReadStream(enc),
          ContentType: "application/octet-stream",
          Metadata: { format: "lkbk1-gzip-aesgcm", sourcebytes: String(statSync(snap).size) },
        },
        queueSize: 3,
        partSize: 16 * 1024 * 1024,
      }).done();

      const head = await s3.send(new HeadObjectCommand({ Bucket: cfg.bucket, Key: key }));
      if (head.ContentLength !== bytes) throw new Error(`ukuran objek tidak cocok (lokal ${bytes}, S3 ${head.ContentLength})`);

      this.writeState({ lastSuccessAt: now.toISOString(), lastKey: key, lastBytes: bytes });
      logEvent("info", "offsite-backup.uploaded", { key, bytes });

      const removed = await this.applyRetention(now);
      if (removed) logEvent("info", "offsite-backup.retention", { removed });
      return "uploaded";
    } catch (error) {
      logEvent("error", "offsite-backup.failed", { reason: error instanceof Error ? error.message : String(error) });
      return "failed";
    } finally {
      rmSync(snap, { force: true });
      rmSync(enc, { force: true });
    }
  }

  /** Hapus objek backup kita yang lebih tua dari masa retensi. Mengembalikan jumlah yang dihapus. */
  async applyRetention(now = new Date()): Promise<number> {
    const cfg = this.config!;
    const s3 = this.s3!;
    const prefix = `${cfg.prefix}/${cfg.outletSlug}/`;
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const page = await s3.send(new ListObjectsV2Command({ Bucket: cfg.bucket, Prefix: prefix, ContinuationToken: token }));
      for (const o of page.Contents ?? []) if (o.Key && OFFSITE_KEY_RE.test(o.Key.split("/").pop() ?? "")) keys.push(o.Key);
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);

    const expired = expiredOffsiteKeys(keys, now, cfg.retentionDays);
    for (let i = 0; i < expired.length; i += 1000) {
      await s3.send(
        new DeleteObjectsCommand({
          Bucket: cfg.bucket,
          Delete: { Objects: expired.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true },
        }),
      );
    }
    return expired.length;
  }

  /** #114: daftar backup di S3 (terbaru dulu). */
  async listRemote(): Promise<RemoteBackup[]> {
    if (!this.config || !this.s3) throw new Error("Backup offsite belum diaktifkan di PC ini");
    return listRemoteBackups(this.s3, this.config);
  }

  /** #114: unduh+dekripsi+verifikasi ke folder backup; hasilnya dipasang lewat POST /system/restore. */
  async fetchRemote(key: unknown): Promise<{ name: string }> {
    if (!this.config || !this.s3) throw new Error("Backup offsite belum diaktifkan di PC ini");
    const dir = backupsDirOf(this.db);
    if (!dir) throw new Error("Folder backup tidak tersedia");
    const name = await fetchRemoteBackup(this.s3, this.config, key as string, dir);
    logEvent("info", "offsite-backup.fetched", { key, name });
    return { name };
  }

  private stateFile(): string | null {
    const dir = backupsDirOf(this.db);
    return dir ? join(dir, "offsite-state.json") : null;
  }

  readState(): OffsiteState {
    const file = this.stateFile();
    const empty: OffsiteState = { lastSuccessAt: null, lastKey: null, lastBytes: null };
    if (!file || !existsSync(file)) return empty;
    try {
      return { ...empty, ...JSON.parse(readFileSync(file, "utf8")) };
    } catch {
      return empty;
    }
  }

  private writeState(state: OffsiteState): void {
    const file = this.stateFile();
    if (file) writeFileSync(file, JSON.stringify(state, null, 2));
  }
}

function errorName(error: unknown): string {
  if (error && typeof error === "object" && "name" in error) return String((error as { name: unknown }).name);
  return "unknown";
}
