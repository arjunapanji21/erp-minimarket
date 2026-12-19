import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { DATA_STORE, type DataStore } from "../database";
import { logEvent } from "../system/logger";
import { SystemService } from "../system/system.service";
import { applyAfterBackup, detectLegacySource, previewLegacyFile } from "./apply";
import type { LegacyApplyResult, LegacyImportMode, LegacyPreview, LegacySource } from "./types";

type Job = {
  id: string;
  phase: string;
  detail: string;
  percent: number;
  done: boolean;
  error?: string;
  result?: LegacyPreview | LegacyApplyResult;
};

@Injectable()
export class LegacyMigrationService {
  private readonly jobs = new Map<string, Job>();

  constructor(
    @Inject(DATA_STORE) private readonly db: DataStore,
    private readonly system: SystemService,
  ) {}

  assertFile(path: unknown): { filePath: string; source: LegacySource } {
    const raw = String(path ?? "").trim();
    if (!raw || !isAbsolute(raw)) throw new BadRequestException("Path file harus absolut.");
    const filePath = resolve(raw);
    if (!existsSync(filePath) || !statSync(filePath).isFile()) throw new BadRequestException("File tidak ditemukan.");
    const source = detectLegacySource(filePath);
    if (!source) throw new BadRequestException("File tidak dikenali sebagai Software Minimarket, iPOS5, atau pack LUNAKERAS.");
    return { filePath, source };
  }

  job(id: string): Job | null {
    return this.jobs.get(id) ?? null;
  }

  store(): DataStore {
    return this.db;
  }

  startPreview(path: string, sourceHint: string | undefined, kantorIds: string[] | null): { jobId: string } {
    const { filePath, source } = this.assertFile(path);
    const resolved = this.pickSource(source, sourceHint);
    const job = this.createJob();
    void this.runPreview(job, filePath, resolved, kantorIds);
    return { jobId: job.id };
  }

  startApply(input: {
    path: string;
    sourceHint?: string;
    mode: LegacyImportMode;
    kantorIds: string[] | null;
    actor: { username: string; role: string };
  }): { jobId: string } {
    const { filePath, source } = this.assertFile(input.path);
    const resolved = this.pickSource(source, input.sourceHint);
    if (resolved === "ipos5" && input.kantorIds && input.kantorIds.length === 0) {
      throw new BadRequestException("Pilih minimal satu kantor, atau semua.");
    }
    const job = this.createJob();
    void this.runApply(job, filePath, resolved, input);
    return { jobId: job.id };
  }

  private pickSource(detected: LegacySource, hint: string | undefined): LegacySource {
    if (!hint || hint === detected) return detected;
    throw new BadRequestException("Jenis sumber tidak cocok dengan isi file.");
  }

  private createJob(): Job {
    const job: Job = { id: randomUUID(), phase: "antre", detail: "Menyiapkan…", percent: 0, done: false };
    this.jobs.set(job.id, job);
    if (this.jobs.size > 12) {
      const oldest = this.jobs.keys().next().value;
      if (oldest) this.jobs.delete(oldest);
    }
    return job;
  }

  private async runPreview(job: Job, filePath: string, source: LegacySource, kantorIds: string[] | null): Promise<void> {
    const started = Date.now();
    try {
      job.result = await previewLegacyFile(this.db, filePath, source, kantorIds, (percent, detail) => {
        job.percent = percent;
        job.detail = detail;
        job.phase = "pratinjau";
      });
      job.percent = 100;
      job.detail = "Pratinjau siap";
      job.done = true;
      logEvent("info", "migration.preview", {
        source,
        items: job.result.items,
        sales: job.result.sales.docs,
        purchases: job.result.purchases.docs,
        ms: Date.now() - started,
      });
    } catch (error) {
      job.done = true;
      job.error = error instanceof Error ? error.message : "Pratinjau gagal";
      logEvent("error", "migration.preview_failed", { source, detail: job.error });
    }
  }

  private async runApply(
    job: Job,
    filePath: string,
    source: LegacySource,
    input: { mode: LegacyImportMode; kantorIds: string[] | null; actor: { username: string; role: string } },
  ): Promise<void> {
    const started = Date.now();
    try {
      job.phase = "backup";
      job.detail = "Membuat backup…";
      job.percent = 2;
      job.result = await applyAfterBackup(
        this.db,
        {
          filePath,
          source,
          mode: input.mode,
          kantorIds: input.kantorIds,
          actor: input.actor.username,
          onProgress: (percent, detail) => {
            job.percent = percent;
            job.detail = detail;
            job.phase = "impor";
          },
        },
        async () => {
          const backup = await this.system.backupNow(input.actor, "sebelum impor aplikasi lama", "pre-migration");
          return String(backup.name ?? "");
        },
      );
      job.done = true;
      const result = job.result;
      // Naikkan epoch supaya UI membuang cache lokal kosong/basi setelah reload.
      let epoch: number | null = null;
      if (this.db.bumpDbEpoch) {
        try {
          epoch = await this.db.bumpDbEpoch();
        } catch (error) {
          logEvent("warn", "migration.epoch_bump_failed", {
            source,
            detail: error instanceof Error ? error.message : String(error),
          });
        }
      }
      logEvent("info", "migration.apply", {
        source,
        itemsCreated: result.itemsCreated,
        itemsUpdated: result.itemsUpdated,
        salesArchived: result.salesArchived,
        purchasesArchived: result.purchasesArchived,
        fileHash: result.fileHash.slice(0, 12),
        epoch,
        ms: Date.now() - started,
      });
      await this.system.audit(input.actor, "legacy-import", `Impor aplikasi lama (${source}) selesai`, {
        source,
        fileHash: result.fileHash,
        importedAt: result.importedAt,
        mode: input.mode,
        itemsCreated: result.itemsCreated,
        salesArchived: result.salesArchived,
        purchasesArchived: result.purchasesArchived,
        epoch,
      });
    } catch (error) {
      job.done = true;
      job.error = error instanceof Error ? error.message : "Impor gagal";
      logEvent("error", "migration.apply_failed", { source, detail: job.error });
    }
  }
}
