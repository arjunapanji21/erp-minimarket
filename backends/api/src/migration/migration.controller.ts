import { Body, Controller, ForbiddenException, Get, Header, Param, Post, Query, Req, Res, UseGuards } from "@nestjs/common";
import { DeviceAuthGuard, isLocalMasterRequest, requestDevice, requestUser, type AuthedRequest } from "../devices/device-auth.guard";
import { isManagerUser } from "../auth/user-sessions.service";
import { SystemService } from "../system/system.service";
import { archiveDocs, archiveGrouped, archiveKind, archiveRange, archiveSummary } from "./archive-report";
import { LegacyMigrationService } from "./migration.service";
import type { LegacyImportMode } from "./types";

type CsvResponse = {
  setHeader(name: string, value: string): void;
  status(code: number): CsvResponse;
  write(chunk: string): void;
  end(): void;
};

/** #18: arsip migrasi = data back-office; perangkat kasir ter-pair tanpa sesi manager tidak boleh membacanya. */
function assertBackOffice(req: unknown): void {
  const r = req as AuthedRequest;
  if (requestDevice(r).role === "master" || isManagerUser(requestUser(r))) return;
  throw new ForbiddenException("Arsip migrasi hanya untuk PC master atau sesi owner/admin/manager");
}

function assertLoopback(req: unknown): void {
  if (!isLocalMasterRequest(req as AuthedRequest)) {
    throw new ForbiddenException("Impor file hanya bisa dijalankan di PC master.");
  }
}

function kantorIds(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return ["*"];
  const ids = raw.map((id) => String(id).trim()).filter(Boolean);
  return ids.length ? ids : ["*"];
}

@Controller("system/migration")
@UseGuards(DeviceAuthGuard)
export class LegacyMigrationController {
  constructor(
    private readonly migration: LegacyMigrationService,
    private readonly system: SystemService,
  ) {}

  @Post("preview")
  preview(@Req() req: unknown, @Body() body: { path?: string; source?: string; kantorIds?: string[] }) {
    assertLoopback(req);
    return this.migration.startPreview(String(body?.path ?? ""), body?.source, kantorIds(body?.kantorIds));
  }

  @Post("apply")
  async apply(
    @Req() req: unknown,
    @Body() body: { path?: string; source?: string; mode?: string; kantorIds?: string[]; ownerUsername?: string; ownerPin?: string },
  ) {
    assertLoopback(req);
    const actor = await this.system.verifyOwnerPin(body?.ownerUsername, body?.ownerPin);
    const mode: LegacyImportMode = body?.mode === "update" ? "update" : "skip";
    return this.migration.startApply({
      path: String(body?.path ?? ""),
      sourceHint: body?.source,
      mode,
      kantorIds: kantorIds(body?.kantorIds),
      actor,
    });
  }

  @Get("jobs/:id")
  job(@Req() req: unknown, @Param("id") id: string) {
    assertBackOffice(req);
    const row = this.migration.job(id);
    if (!row) return { id, done: true, error: "Pekerjaan tidak ditemukan.", percent: 0, detail: "", phase: "hilang" };
    return row;
  }

  @Get("archive/summary")
  summary(@Req() req: unknown, @Query("from") from?: string, @Query("to") to?: string, @Query("source") source?: string) {
    assertBackOffice(req);
    const range = archiveRange({ from, to });
    return archiveSummary(this.migration.store(), range.from, range.to, source?.trim() || undefined);
  }

  @Get("archive/items")
  items(@Req() req: unknown, @Query("kind") kind?: string, @Query("from") from?: string, @Query("to") to?: string, @Query("q") q?: string) {
    assertBackOffice(req);
    const range = archiveRange({ from, to });
    return archiveGrouped(this.migration.store(), archiveKind(kind), "item", range.from, range.to, String(q ?? ""));
  }

  @Get("archive/parties")
  parties(@Req() req: unknown, @Query("kind") kind?: string, @Query("from") from?: string, @Query("to") to?: string, @Query("q") q?: string) {
    assertBackOffice(req);
    const range = archiveRange({ from, to });
    return archiveGrouped(this.migration.store(), archiveKind(kind), "party", range.from, range.to, String(q ?? ""));
  }

  @Get("archive/docs")
  docs(
    @Req() req: unknown,
    @Query("kind") kind?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("q") q?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    assertBackOffice(req);
    const range = archiveRange({ from, to });
    const take = Math.min(200, Math.max(1, Number(limit) || 50));
    const skip = Math.max(0, Number(offset) || 0);
    return archiveDocs(this.migration.store(), archiveKind(kind), range.from, range.to, String(q ?? ""), take, skip);
  }

  @Get("archive/export.csv")
  @Header("content-type", "text/csv; charset=utf-8")
  async exportCsv(
    @Req() req: unknown,
    @Query("kind") kind: string | undefined,
    @Query("from") from: string | undefined,
    @Query("to") to: string | undefined,
    @Query("view") view: string | undefined,
    @Res() res: CsvResponse,
  ) {
    assertBackOffice(req);
    const range = archiveRange({ from, to });
    const which = archiveKind(kind);
    res.setHeader("content-disposition", `attachment; filename="arsip-${which}.csv"`);
    res.status(200);
    if (view === "items") {
      res.write("sku,nama,qty,total\n");
      const rows = await archiveGrouped(this.migration.store(), which, "item", range.from, range.to, "");
      for (const row of rows) res.write(`${csv(row.sku)},${csv(row.name)},${row.qty},${row.total}\n`);
    } else if (view === "parties") {
      res.write("nama,kode,dokumen,total\n");
      const rows = await archiveGrouped(this.migration.store(), which, "party", range.from, range.to, "");
      for (const row of rows) res.write(`${csv(row.name)},${csv(row.code)},${row.docs},${row.total}\n`);
    } else {
      res.write("tanggal,nomor,pihak,kasir,total,diskon,pajak\n");
      let offset = 0;
      for (;;) {
        const page = await archiveDocs(this.migration.store(), which, range.from, range.to, "", 500, offset);
        for (const row of page.rows) {
          res.write(`${csv(row.doc_date)},${csv(row.doc_no)},${csv(row.party_name)},${csv(row.cashier_name)},${row.total},${row.discount},${row.tax}\n`);
        }
        if (page.rows.length < 500) break;
        offset += 500;
      }
    }
    res.end();
  }
}

function csv(value: unknown): string {
  const text = String(value ?? "");
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}
