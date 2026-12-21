import { BadRequestException, Body, Controller, ForbiddenException, Get, Headers, HttpCode, Post, Put, Query, Req, Res, UseGuards } from "@nestjs/common";
import { requestOrigin } from "../net/request-origin";
import { DeviceAuthGuard, isLocalMasterRequest, type AuthedRequest } from "../devices/device-auth.guard";
import { SystemService } from "./system.service";
import { OffsiteBackupService } from "./offsite-backup.service";
import { ReplicaService } from "./replica.service";
import { DevicesService } from "../devices/devices.service";
import { createReadStream } from "node:fs";

type OwnerBody = { ownerUsername?: string; ownerPin?: string };
/** `includeFinanceSnapshot` (default false), `dateFrom`/`dateTo` YYYY-MM-DD: snapshot data keuangan tanpa data pribadi. */
type SupportBundleBody = { client?: unknown; includeFinanceSnapshot?: unknown; dateFrom?: unknown; dateTo?: unknown };
type ZipResponse = { setHeader(name: string, value: string): void; status(code: number): ZipResponse; send(body: Buffer): void };

/**
 * R10 "Cek & Perbaiki Sistem" — dari Pengaturan (PC master maupun kasir yang terhubung).
 * Wajib token perangkat + sesi pemilik (`x-system-token`, didapat dari PIN pemilik).
 */
@Controller("system")
@UseGuards(DeviceAuthGuard)
export class SystemController {
  constructor(
    private readonly system: SystemService,
    private readonly offsite: OffsiteBackupService,
  ) {}

  @Post("auth")
  @HttpCode(200)
  auth(@Body() body: OwnerBody) {
    return this.system.issueToken(body?.ownerUsername, body?.ownerPin);
  }

  @Post("check")
  @HttpCode(200)
  async check(@Headers("x-system-token") token: string, @Body() body: { clientTime?: string; full?: boolean }) {
    this.system.resolveToken(token);
    return this.system.runChecks(body?.clientTime, Boolean(body?.full));
  }

  @Get("diagnostics")
  diagnostics(@Headers("x-system-token") token: string, @Query("clientTime") clientTime?: string) {
    this.system.resolveToken(token);
    return this.system.diagnostics(clientTime);
  }

  @Post("backup")
  @HttpCode(200)
  backup(@Headers("x-system-token") token: string, @Body() body: { reason?: string; reuseRecent?: boolean }) {
    return this.system.backupNow(this.system.resolveToken(token), String(body?.reason ?? "sebelum perbaikan").slice(0, 60), "pre-repair", {
      reuseRecent: body?.reuseRecent === true,
    });
  }

  @Get("backups")
  backups(@Headers("x-system-token") token: string) {
    this.system.resolveToken(token);
    return this.system.listBackups();
  }

  @Post("reconcile")
  @HttpCode(200)
  async reconcile(@Headers("x-system-token") token: string, @Body() body: { apply?: boolean; ownerPin?: string }) {
    const actor = this.system.resolveToken(token);
    if (!body?.apply) return this.system.reconcilePlan();
    return this.system.reconcileApply(actor, body.ownerPin);
  }

  /** Pangkas sync_log lama (default simpan 100k baris terbaru). */
  @Post("prune-sync-log")
  @HttpCode(200)
  pruneSyncLog(@Headers("x-system-token") token: string, @Body() body: { keepRows?: number }) {
    const actor = this.system.resolveToken(token);
    return this.system.pruneSyncLog(actor, body?.keepRows);
  }

  @Post("clock/ack")
  @HttpCode(200)
  clockAck(@Headers("x-system-token") token: string) {
    return this.system.acknowledgeClock(this.system.resolveToken(token));
  }

  /** Shift tertutup penanda untuk nota yang menunjuk shift yang tidak ada. */
  @Post("repair-orphan-shifts")
  @HttpCode(200)
  repairOrphanShifts(@Headers("x-system-token") token: string) {
    return this.system.repairOrphanShifts(this.system.resolveToken(token));
  }

  /** One-click: isi HPP kosong, unitCost nota 0, shift −modal palsu. */
  @Post("repair-costing")
  @HttpCode(200)
  repairCosting(@Headers("x-system-token") token: string) {
    return this.system.costingApply(this.system.resolveToken(token));
  }

  /** One-click: retur/refund tunai lama tanpa laci → shift yang terbuka saat retur (idempoten). */
  @Post("repair-return-drawer")
  @HttpCode(200)
  repairReturnDrawer(@Headers("x-system-token") token: string) {
    return this.system.repairReturnDrawer(this.system.resolveToken(token));
  }

  @Post("report")
  @HttpCode(200)
  report(@Headers("x-system-token") token: string, @Body() body: { report?: unknown }) {
    return this.system.saveReport(this.system.resolveToken(token), body?.report ?? null);
  }

  /** Analisa anomali keuangan (read-only, hanya ringkasan). Sesi pemilik wajib, sama seperti paket support. */
  @Post("finance-anomalies")
  @HttpCode(200)
  financeAnomalies(@Headers("x-system-token") token: string) {
    return this.system.financeAnomalies(this.system.resolveToken(token));
  }

  @Post("support-bundle")
  @HttpCode(200)
  async supportBundle(@Headers("x-system-token") token: string, @Body() body: SupportBundleBody, @Res() res: ZipResponse) {
    const actor = this.system.resolveToken(token);
    const out = await this.system.supportBundle(body?.client ?? null, actor, body);
    res.setHeader("content-type", "application/zip");
    res.setHeader("content-disposition", `attachment; filename="${out.file}"`);
    res.setHeader("x-bundle-entries", out.entries.join(","));
    res.status(200).send(out.zip);
  }

  @Get("settings")
  settings(@Headers("x-system-token") token: string) {
    this.system.resolveToken(token);
    return this.system.settingsView();
  }

  @Put("settings")
  updateSettings(@Headers("x-system-token") token: string, @Body() body: { extraBackupDir?: string | null }) {
    return this.system.updateSettings(this.system.resolveToken(token), body ?? {});
  }

  /** #114: daftar backup offsite di S3 (hanya baca; butuh token sesi). */
  @Get("offsite/backups")
  async offsiteBackups(@Headers("x-system-token") token: string) {
    this.system.resolveToken(token);
    return this.wrapOffsite(() => this.offsite.listRemote());
  }

  /** #114: unduh+dekripsi backup S3 ke folder backup lokal. Pemasangan tetap lewat POST /system/restore + PIN. */
  @Post("offsite/fetch")
  @HttpCode(200)
  async offsiteFetch(@Headers("x-system-token") token: string, @Body() body: { key?: string }) {
    this.system.resolveToken(token);
    return this.wrapOffsite(() => this.offsite.fetchRemote(body?.key));
  }

  private async wrapOffsite<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : "Gagal mengakses backup offsite");
    }
  }

  /** Factory reset: wajib token sesi + PIN pemilik + frasa KOSONGKAN. */
  @Post("factory-reset")
  @HttpCode(200)
  factoryReset(
    @Headers("x-system-token") token: string,
    @Body() body: OwnerBody & { confirmPhrase?: string },
  ) {
    const actor = this.system.resolveToken(token);
    return this.system.factoryReset(actor.username, body?.ownerPin, body?.confirmPhrase);
  }

  /**
   * Restore non-darurat dari daftar backup: wajib token sesi + PIN pemilik diketik ulang.
   * Boleh diakses lewat akses online (tunnel). Jalur darurat tetap di /system/emergency/restore (loopback saja).
   */
  @Post("restore")
  @HttpCode(200)
  restore(@Headers("x-system-token") token: string, @Body() body: { name?: string } & OwnerBody) {
    const actor = this.system.resolveToken(token);
    return this.system.restore(body?.name, actor.username, body?.ownerPin);
  }
}

function assertLoopback(req: unknown): void {
  if (!isLocalMasterRequest(req as AuthedRequest)) {
    throw new ForbiddenException("Menu darurat hanya bisa dipakai langsung di PC master");
  }
}

/**
 * R10 jalur darurat (layar login / layar error) — hanya dari PC master sendiri (loopback),
 * tanpa token perangkat sehingga tetap berfungsi saat database rusak. PIN pemilik
 * diverifikasi di database aktif, atau di backup sehat bila database rusak.
 */
@Controller("system/emergency")
export class SystemEmergencyController {
  constructor(private readonly system: SystemService) {}

  @Get("status")
  async status(@Req() req: unknown, @Query("clientTime") clientTime?: string) {
    assertLoopback(req);
    const d = await this.system.diagnostics(clientTime);
    return {
      version: d.version,
      serverTime: d.serverTime,
      db: { state: d.db.health.state, ok: d.db.health.ok },
      backups: d.backups.latest,
      clock: d.clock,
      counts: d.counts,
    };
  }

  @Get("diagnostics")
  async diagnostics(@Req() req: unknown, @Headers("x-system-token") token: string, @Query("clientTime") clientTime?: string) {
    assertLoopback(req);
    this.system.resolveToken(token);
    return this.system.diagnostics(clientTime);
  }

  @Post("auth")
  @HttpCode(200)
  auth(@Req() req: unknown, @Body() body: OwnerBody) {
    assertLoopback(req);
    return this.system.issueToken(body?.ownerUsername, body?.ownerPin);
  }

  @Post("check")
  @HttpCode(200)
  check(@Req() req: unknown, @Headers("x-system-token") token: string, @Body() body: { clientTime?: string; full?: boolean }) {
    assertLoopback(req);
    this.system.resolveToken(token);
    return this.system.runChecks(body?.clientTime, Boolean(body?.full));
  }

  @Get("backups")
  backups(@Req() req: unknown, @Headers("x-system-token") token: string) {
    assertLoopback(req);
    this.system.resolveToken(token);
    return this.system.listBackups();
  }

  @Post("backup")
  @HttpCode(200)
  backup(@Req() req: unknown, @Headers("x-system-token") token: string, @Body() body: { reuseRecent?: boolean }) {
    assertLoopback(req);
    return this.system.backupNow(this.system.resolveToken(token), "darurat", "pre-repair", { reuseRecent: body?.reuseRecent === true });
  }

  /** Aksi berisiko: wajib token sesi + PIN pemilik diketik ulang. */
  @Post("restore")
  @HttpCode(200)
  restore(@Req() req: unknown, @Headers("x-system-token") token: string, @Body() body: { name?: string } & OwnerBody) {
    assertLoopback(req);
    const actor = this.system.resolveToken(token);
    return this.system.restore(body?.name, actor.username, body?.ownerPin);
  }

  /** Factory reset (PC master / loopback): PIN + frasa KOSONGKAN. */
  @Post("factory-reset")
  @HttpCode(200)
  factoryReset(
    @Req() req: unknown,
    @Headers("x-system-token") token: string,
    @Body() body: OwnerBody & { confirmPhrase?: string },
  ) {
    assertLoopback(req);
    const actor = this.system.resolveToken(token);
    return this.system.factoryReset(actor.username, body?.ownerPin, body?.confirmPhrase);
  }

  @Post("reconcile")
  @HttpCode(200)
  async reconcile(@Req() req: unknown, @Headers("x-system-token") token: string, @Body() body: { apply?: boolean; ownerPin?: string }) {
    assertLoopback(req);
    const actor = this.system.resolveToken(token);
    if (!body?.apply) return this.system.reconcilePlan();
    return this.system.reconcileApply(actor, body.ownerPin);
  }

  @Post("prune-sync-log")
  @HttpCode(200)
  pruneSyncLog(@Req() req: unknown, @Headers("x-system-token") token: string, @Body() body: { keepRows?: number }) {
    assertLoopback(req);
    const actor = this.system.resolveToken(token);
    return this.system.pruneSyncLog(actor, body?.keepRows);
  }

  @Post("clock/ack")
  @HttpCode(200)
  clockAck(@Req() req: unknown, @Headers("x-system-token") token: string) {
    assertLoopback(req);
    return this.system.acknowledgeClock(this.system.resolveToken(token));
  }

  @Post("repair-orphan-shifts")
  @HttpCode(200)
  repairOrphanShifts(@Req() req: unknown, @Headers("x-system-token") token: string) {
    assertLoopback(req);
    return this.system.repairOrphanShifts(this.system.resolveToken(token));
  }

  @Post("repair-costing")
  @HttpCode(200)
  repairCosting(@Req() req: unknown, @Headers("x-system-token") token: string) {
    assertLoopback(req);
    return this.system.costingApply(this.system.resolveToken(token));
  }

  @Post("repair-return-drawer")
  @HttpCode(200)
  repairReturnDrawer(@Req() req: unknown, @Headers("x-system-token") token: string) {
    assertLoopback(req);
    return this.system.repairReturnDrawer(this.system.resolveToken(token));
  }

  @Get("settings")
  settings(@Req() req: unknown, @Headers("x-system-token") token: string) {
    assertLoopback(req);
    this.system.resolveToken(token);
    return this.system.settingsView();
  }

  @Put("settings")
  updateSettings(@Req() req: unknown, @Headers("x-system-token") token: string, @Body() body: { extraBackupDir?: string | null }) {
    assertLoopback(req);
    return this.system.updateSettings(this.system.resolveToken(token), body ?? {});
  }

  @Post("report")
  @HttpCode(200)
  report(@Req() req: unknown, @Headers("x-system-token") token: string, @Body() body: { report?: unknown }) {
    assertLoopback(req);
    return this.system.saveReport(this.system.resolveToken(token), body?.report ?? null);
  }

  @Post("finance-anomalies")
  @HttpCode(200)
  financeAnomalies(@Req() req: unknown, @Headers("x-system-token") token: string) {
    assertLoopback(req);
    return this.system.financeAnomalies(this.system.resolveToken(token));
  }

  @Post("support-bundle")
  @HttpCode(200)
  async supportBundle(@Req() req: unknown, @Headers("x-system-token") token: string, @Body() body: SupportBundleBody, @Res() res: ZipResponse) {
    assertLoopback(req);
    const actor = this.system.resolveToken(token);
    const out = await this.system.supportBundle(body?.client ?? null, actor, body);
    res.setHeader("content-type", "application/zip");
    res.setHeader("content-disposition", `attachment; filename="${out.file}"`);
    res.setHeader("x-bundle-entries", out.entries.join(","));
    res.status(200).send(out.zip);
  }
}

type StreamResponse = { setHeader(name: string, value: string | number): void; status(code: number): StreamResponse };

/**
 * #116: replika DB untuk slave. Token perangkat wajib; hanya LAN (ditolak dari tunnel lewat
 * DENY_PREFIXES `/system/replica`). Isi = seluruh database → hanya perangkat terpasang yang sudah dipercaya.
 */
@Controller("system/replica")
@UseGuards(DeviceAuthGuard)
export class ReplicaController {
  constructor(
    private readonly replica: ReplicaService,
    private readonly devices: DevicesService,
  ) {}

  /** Snapshot = seluruh database: hanya perangkat yang ditandai "replika" oleh manager di master. */
  private async assertReplicaDevice(req: unknown): Promise<void> {
    const device = (req as AuthedRequest).device;
    if (!device || !(await this.devices.isReplica(device.id))) {
      throw new ForbiddenException("Perangkat ini belum ditandai sebagai replika failover");
    }
  }

  @Get("manifest")
  async manifest(@Req() req: unknown) {
    assertLanOnly(req);
    await this.assertReplicaDevice(req);
    return this.replica.manifest();
  }

  @Get("snapshot")
  async snapshot(@Req() req: unknown, @Res() res: StreamResponse & NodeJS.WritableStream) {
    assertLanOnly(req);
    await this.assertReplicaDevice(req);
    let snap;
    try {
      snap = await this.replica.snapshot();
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : "Snapshot replika gagal");
    }
    res.status(200);
    res.setHeader("content-type", "application/gzip");
    res.setHeader("content-length", snap.bytes);
    res.setHeader("x-snapshot-sha256", snap.sha256);
    res.setHeader("x-db-epoch", snap.epoch);
    res.setHeader("x-sync-cursor", snap.cursor);
    res.setHeader("x-snapshot-at", snap.takenAt);
    createReadStream(snap.file).pipe(res);
  }
}

function assertLanOnly(req: unknown): void {
  if (requestOrigin(req as AuthedRequest).remote) throw new ForbiddenException("Replika hanya tersedia di LAN");
}
