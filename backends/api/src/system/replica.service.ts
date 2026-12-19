/**
 * #116 fase 1: snapshot DB master untuk replika di PC slave (failover tanpa internet).
 * Snapshot = `VACUUM INTO` (konsisten) → verifikasi → gzip → SHA-256. Satu pembuatan pada satu waktu;
 * hasil dipakai ulang MIN_INTERVAL_MS supaya beberapa slave tidak membuat master berulang kali memblok I/O.
 */
import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import { createGzip } from "node:zlib";
import { createReadStream, createWriteStream, mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { DATA_STORE, type DataStore } from "../database";
import { backupsDirOf, verifyBackupFileAsync } from "./backups";
import { logEvent } from "./logger";

export type ReplicaSnapshot = {
  file: string;
  bytes: number;
  sha256: string;
  epoch: number;
  cursor: string;
  takenAt: string;
  entities: number;
};

export const REPLICA_MIN_INTERVAL_MS = 5 * 60_000;

@Injectable()
export class ReplicaService {
  private current: ReplicaSnapshot | null = null;
  private building: Promise<ReplicaSnapshot> | null = null;

  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {}

  /** Metadata tanpa membuat snapshot baru (murah): epoch/cursor sekarang + snapshot terakhir bila ada. */
  async manifest() {
    return {
      epoch: this.db.dbEpoch ? await this.db.dbEpoch() : 0,
      cursor: String(await this.db.latestCursor()),
      latest: this.current ? { takenAt: this.current.takenAt, bytes: this.current.bytes, sha256: this.current.sha256, epoch: this.current.epoch, cursor: this.current.cursor } : null,
    };
  }

  /** Snapshot terbaru; dibuat baru bila belum ada/lebih tua dari MIN_INTERVAL_MS atau epoch berubah. */
  async snapshot(now = Date.now()): Promise<ReplicaSnapshot> {
    const epoch = this.db.dbEpoch ? await this.db.dbEpoch() : 0;
    const fresh = this.current && this.current.epoch === epoch && now - Date.parse(this.current.takenAt) < REPLICA_MIN_INTERVAL_MS;
    if (fresh) return this.current!;
    if (!this.building) {
      this.building = this.build(now).finally(() => {
        this.building = null;
      });
    }
    return this.building;
  }

  private async build(now: number): Promise<ReplicaSnapshot> {
    const dir = backupsDirOf(this.db);
    if (!dir || !this.db.snapshotTo) throw new Error("Replika tidak didukung backend ini");
    const work = join(dir, "replica-tmp");
    mkdirSync(work, { recursive: true });
    const raw = join(work, `snap-${now}.db`);
    const gz = join(work, `snap-${now}.db.gz`);
    const epoch = this.db.dbEpoch ? await this.db.dbEpoch() : 0;
    const cursor = String(await this.db.latestCursor());
    try {
      await this.db.snapshotTo(raw);
      const check = await verifyBackupFileAsync(raw);
      if (!check.ok) throw new Error(`snapshot replika tidak sehat: ${check.detail}`);
      await pipeline(createReadStream(raw), createGzip({ level: 6 }), createWriteStream(gz));
      const hash = createHash("sha256");
      await pipeline(createReadStream(gz), hash);
      const snap: ReplicaSnapshot = {
        file: gz,
        bytes: statSync(gz).size,
        sha256: hash.digest("hex"),
        epoch,
        cursor,
        takenAt: new Date(now).toISOString(),
        entities: check.entities,
      };
      const previous = this.current;
      this.current = snap;
      if (previous && previous.file !== gz) rmSync(previous.file, { force: true });
      logEvent("info", "replica.snapshot", { bytes: snap.bytes, epoch, cursor, entities: snap.entities });
      return snap;
    } catch (error) {
      rmSync(gz, { force: true });
      throw error;
    } finally {
      rmSync(raw, { force: true });
    }
  }
}
