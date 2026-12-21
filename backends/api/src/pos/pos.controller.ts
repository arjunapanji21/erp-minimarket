import { BadRequestException, Body, Controller, NotFoundException, UnauthorizedException, Get, Param, Post, Put, Query, Req, Res, UseGuards } from "@nestjs/common";
import { DeviceAuthGuard, requestDevice, requestUser, type AuthedRequest } from "../devices/device-auth.guard";
import type { EntityRow } from "../database";
import { assertCollectionReadable, assertCollectionWritable } from "../access/collection-policy";
import { requestOrigin } from "../net/request-origin";
import { PosService } from "./pos.service";
import type { MissingRecordsInput } from "./missing-records";
import { BREAKDOWN_KINDS, type BreakdownBy } from "./sales-breakdown";
import { describeRejection, pushRejectLog } from "./push-reject-log";

/**
 * Run an outbox endpoint and log a rejection (`pos.push_rejected`, rate-limited) before
 * rethrowing, so a slave whose queue does not drain can be diagnosed from the master's log.
 */
async function trackPush<T>(request: AuthedRequest, kind: string, itemId: unknown, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    try {
      const device = requestDevice(request);
      const { status, reason } = describeRejection(error);
      pushRejectLog.report({
        event: "pos.push_rejected",
        deviceId: device.id,
        deviceName: device.name,
        registerCode: device.registerCode,
        kind,
        itemId: typeof itemId === "string" ? itemId : null,
        status,
        reason,
      });
    } catch {
      /* logging must never change the response */
    }
    throw error;
  }
}

/** #22: asal untuk kunci PIN; request remote wajib punya sesi login (bukan sekadar token perangkat). */
function pinOrigin(request: AuthedRequest): { remote: boolean; ip: string } {
  const origin = requestOrigin(request);
  if (origin.remote && !requestUser(request)) {
    throw new UnauthorizedException("Login diperlukan");
  }
  return { remote: origin.remote, ip: origin.clientIp };
}

/** Klien wajib mengirim id sendiri: itulah kunci idempoten yang menjamin kiriman ulang tidak menggandakan. */
export function requireClientId(value: unknown, what: string): string {
  const id = typeof value === "string" ? value.trim() : "";
  if (!id) throw new BadRequestException(`id ${what} wajib dikirim klien (kunci idempoten)`);
  return id;
}

@Controller("pos")
@UseGuards(DeviceAuthGuard)
export class PosController {
  constructor(private readonly pos: PosService) {}

  @Post("users")
  registerUser(
    @Req() request: AuthedRequest,
    @Body()
    body: {
      username: string;
      name: string;
      role: string;
      pin: string;
      currentPin?: string;
      approverUsername?: string;
      approverPin?: string;
    },
  ) {
    return this.pos.registerUser(requestDevice(request), body ?? ({} as never), requestUser(request));
  }

  @Post("pins/verify")
  async verifyPin(@Req() request: AuthedRequest, @Body() body: { username: string; pin: string }) {
    return { ok: await this.pos.verifyPin(body?.username, body?.pin, pinOrigin(request)) };
  }

  @Post("approvals/verify")
  verifyApproval(
    @Req() request: AuthedRequest,
    @Body()
    body: {
      action: string;
      targetId: string;
      approverUsername: string;
      pin: string;
      requestedByUsername: string;
      reason?: string;
    },
  ) {
    return this.pos.verifyApproval(requestDevice(request), body ?? ({} as never), pinOrigin(request));
  }

  @Post("shifts/open")
  openShift(
    @Req() request: AuthedRequest,
    @Body()
    body: { id?: string; registerCode: string; cashierUsername: string; cashierName: string; openingCash: number },
  ) {
    return trackPush(request, "shift-open", body?.id, () => {
      requireClientId(body?.id, "shift");
      return this.pos.openShift(requestDevice(request), body ?? ({} as never));
    });
  }

  @Post("shifts/:id/close")
  closeShift(
    @Req() request: AuthedRequest,
    @Param("id") id: string,
    @Body()
    body: {
      countedCash?: number | null;
      expectedCash?: number;
      variance?: number | null;
      approvalId?: string;
      closedByUsername?: string;
      forceClose?: boolean;
      forceClosePin?: string;
    },
  ) {
    return trackPush(request, "shift-close", id, () => this.pos.closeShift(requestDevice(request), id, body ?? {}));
  }

  @Post("shifts/:id/cash-movements")
  recordCashMovement(
    @Req() request: AuthedRequest,
    @Param("id") id: string,
    @Body()
    body: {
      id?: string;
      kind?: string;
      amount?: number;
      reason?: string;
      actorUsername?: string;
      at?: string;
      approvalId?: string;
      destination?: { kind?: string; accountId?: string; accountLabel?: string } | null;
    },
  ) {
    return trackPush(request, "cash-movement", body?.id, () => {
      requireClientId(body?.id, "pergerakan kas");
      return this.pos.recordCashMovement(requestDevice(request), id, body ?? {});
    });
  }

  /** Shift reconcile: comparison report against the cashier PC's snapshot. The answer is the ack. */
  @Post("shifts/:id/reconcile")
  reconcileShift(@Req() request: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return trackPush(request, "shift-reconcile", id, () => this.pos.reconcileShift(requestDevice(request), id, body));
  }

  /** PC master: recompute a stored reconcile report (read-only for business data). */
  @Post("shifts/:id/reconcile/recompute")
  recomputeShiftReconcile(@Req() request: AuthedRequest, @Param("id") id: string) {
    return this.pos.recomputeShiftReconcile(requestDevice(request), id);
  }

  @Get("shift-reconciles")
  listShiftReconciles(@Query("limit") limit?: string) {
    return this.pos.listShiftReconcileReports(limit ? Number(limit) : undefined);
  }

  @Get("shifts/:id/summary")
  shiftSummary(@Param("id") id: string) {
    return this.pos.shiftSummary(id);
  }

  @Get("shifts")
  listShifts(
    @Query("status") status?: string,
    @Query("registerCode") registerCode?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    return this.pos.listShifts({
      status,
      registerCode,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Post("sales")
  submitSale(@Req() request: AuthedRequest, @Body() body: EntityRow) {
    return trackPush(request, "sale", body?.saleNo ?? body?.id, () => {
      requireClientId(body?.id, "nota");
      return this.pos.submitSale(requestDevice(request), body ?? {});
    });
  }

  /** Arsip laporan (migrasi): tanpa potong stok — hanya PC master. */
  @Post("sales/archive")
  importArchiveSale(@Req() request: AuthedRequest, @Body() body: EntityRow) {
    return this.pos.importArchiveSale(requestDevice(request), body ?? {});
  }

  /** Batch arsip (hingga 100) — lebih cepat untuk migrasi ribuan nota. */
  @Post("sales/archive-batch")
  importArchiveSalesBatch(
    @Req() request: AuthedRequest,
    @Body() body: { sales?: EntityRow[] },
  ) {
    return this.pos.importArchiveSalesBatch(requestDevice(request), body?.sales ?? []);
  }

  @Post("sales/:id/status")
  updateSaleStatus(
    @Req() request: AuthedRequest,
    @Param("id") id: string,
    @Body()
    body: {
      status: string;
      approvalId?: string;
      refundShiftId?: string;
      offlineApproval?: { approverUsername?: string; reason?: string; approvedAt?: string };
    },
  ) {
    return trackPush(request, "sale-status", id, () =>
      this.pos.updateSaleStatus(
        requestDevice(request),
        id,
        body?.status,
        body?.approvalId,
        body?.refundShiftId,
        body?.offlineApproval ?? null,
      ),
    );
  }

  /** Retur per baris (B24): body { id, lines: [{ lineIndex, quantity }], reason, approvalId?, refundShiftId? }. */
  @Post("sales/:id/returns")
  returnSaleLines(
    @Req() request: AuthedRequest,
    @Param("id") id: string,
    @Body()
    body: {
      id?: string;
      lines?: Array<{ lineIndex?: number; quantity?: number }>;
      reason?: string;
      approvalId?: string;
      refundShiftId?: string;
      cashierUsername?: string;
      refundMethod?: string;
    },
  ) {
    return trackPush(request, "sale-return", id, () => {
      requireClientId(body?.id, "retur");
      return this.pos.returnSaleLines(requestDevice(request), id, body ?? {});
    });
  }

  @Get("returns")
  listReturns(
    @Query("saleId") saleId?: string,
    @Query("shiftId") shiftId?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    return this.pos.listReturns({ saleId, shiftId, limit: limit ? Number(limit) : undefined, offset: offset ? Number(offset) : undefined });
  }

  /** Jumlah + nominal nota non-void per register (Cek & Perbaiki). */
  @Get("sales/digest")
  salesDigest(@Query("registerCode") registerCode?: string) {
    return this.pos.salesDigest(registerCode);
  }

  /** Agregat laporan: omzet/hari + metode bayar (Phase 4 — tanpa unduh nota penuh). */
  @Get("sales/report-digest")
  salesReportDigest(@Query("from") from?: string, @Query("to") to?: string) {
    return this.pos.salesReportDigest({ from, to });
  }

  /**
   * Rincian laporan: `by=product|category|cashier|payment`. Pengelompokan kategori → grup dilakukan klien
   * dari master kategori. Total baris di `X-Total-Count`.
   */
  @Get("sales/report-breakdown")
  async salesReportBreakdown(
    @Res({ passthrough: true }) response: { setHeader(name: string, value: string): void },
    @Query("by") by?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("cashier") cashier?: string,
    @Query("paymentMethod") paymentMethod?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    const kind = (BREAKDOWN_KINDS as readonly string[]).includes(by ?? "") ? (by as BreakdownBy) : null;
    if (!kind) throw new BadRequestException("Parameter by harus product, category, cashier, atau payment");
    const result = await this.pos.salesReportBreakdown({
      by: kind,
      from,
      to,
      cashier,
      paymentMethod,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
    response.setHeader("X-Total-Count", String(result.total));
    return result;
  }

  /**
   * Terbaru dulu, berhalaman (`limit` default 500, `offset`), total di `X-Total-Count`.
   * Wave 3: `from`/`to` (hari completedAt), `memberId`, `status`, `q` (search).
   */
  @Get("sales")
  async listSales(
    @Res({ passthrough: true }) response: { setHeader(name: string, value: string): void },
    @Query("registerCode") registerCode?: string,
    @Query("shiftId") shiftId?: string,
    @Query("memberId") memberId?: string,
    @Query("status") status?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("q") q?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
    @Query("cashier") cashier?: string,
    @Query("paymentMethod") paymentMethod?: string,
  ) {
    const { rows, total } = await this.pos.listSales({
      cashier,
      paymentMethod,
      registerCode,
      shiftId,
      memberId,
      status,
      from,
      to,
      search: q,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
    response.setHeader("X-Total-Count", String(total));
    return rows;
  }

  /**
   * Cek-id read-only untuk pemulihan failover: balasan = id yang BELUM ada di master. POST hanya agar daftar
   * id bisa dikirim di body; tidak menulis apa pun. Akses sama dengan `GET /pos/sales` (perangkat terdaftar).
   */
  @Post("records/missing")
  missingRecords(@Body() body: MissingRecordsInput) {
    return this.pos.missingRecords(body);
  }

  /** Pencarian katalog (nama/sku/barcode) — pengganti salinan lokal 30k item di klien server-only. */
  @Get("catalog")
  searchCatalog(@Req() request: AuthedRequest, @Query("q") q?: string, @Query("limit") limit?: string) {
    assertCollectionReadable("inventory", requestDevice(request), requestUser(request));
    return this.pos.searchCatalog(q ?? "", limit ? Number(limit) : 40);
  }

  /** Halaman katalog dengan filter + facet (Master Item di browser server-only). */
  @Get("catalog/page")
  async catalogPage(
    @Req() request: AuthedRequest,
    @Res({ passthrough: true }) response: { setHeader(name: string, value: string): void },
    @Query("q") q?: string,
    @Query("category") category?: string,
    @Query("status") status?: string,
    @Query("stock") stock?: string,
    @Query("offset") offset?: string,
    @Query("limit") limit?: string,
    @Query("sort") sort?: string,
  ) {
    assertCollectionReadable("inventory", requestDevice(request), requestUser(request));
    const page = await this.pos.catalogPage({
      q,
      category,
      status,
      stock,
      offset: offset ? Number(offset) : 0,
      limit: limit ? Number(limit) : 25,
      sort,
    });
    response.setHeader("X-Total-Count", String(page.total));
    return page;
  }

  /** Laporan valuasi (ringkasan + halaman baris) dihitung di master. */
  @Get("valuation/report")
  async valuationReport(
    @Req() request: AuthedRequest,
    @Query("view") view?: string,
    @Query("q") q?: string,
    @Query("filter") filter?: string,
    @Query("offset") offset?: string,
    @Query("limit") limit?: string,
    @Query("sort") sort?: string,
  ) {
    assertCollectionReadable("inventory", requestDevice(request), requestUser(request));
    assertCollectionReadable("valuations", requestDevice(request), requestUser(request));
    return this.pos.valuationReport({
      view: view === "low-stock" ? "low-stock" : "valuation",
      q,
      filter,
      offset: offset ? Number(offset) : 0,
      limit: limit ? Number(limit) : 25,
      sort,
    });
  }

  /**
   * FIFO cost of back-office stock movements (SO delivery / stock count / adjustment). Applies each
   * movement once (same idempotent ledger as sync) and returns the inventory value it moved, which
   * the client journals. Same write rule as pushing `stock_movements`.
   */
  @Post("stock/fifo-apply")
  async fifoApply(@Req() request: AuthedRequest, @Body() body: { movements?: EntityRow[] }) {
    const device = requestDevice(request);
    assertCollectionWritable("stock_movements", device, requestUser(request), "insert");
    const rows = Array.isArray(body?.movements) ? body.movements.filter((r) => r && typeof r === "object") : [];
    return { results: await this.pos.fifoApplyMovements(rows, device.id) };
  }

  /** #227: pemakaian promo berkuota dihitung dari nota di master (kuota yang berlaku). */
  @Get("promos/usage")
  promoUsage(@Req() request: AuthedRequest) {
    assertCollectionReadable("promos", requestDevice(request), requestUser(request));
    return this.pos.promoUsage();
  }

  /** Ringkasan stok (total/menipis/habis + id perhatian) untuk dasbor klien server-only. */
  @Get("catalog/stats")
  stockStats(@Req() request: AuthedRequest) {
    assertCollectionReadable("inventory", requestDevice(request), requestUser(request));
    return this.pos.stockStats();
  }

  /** Scan kode tunggal; 404 bila tidak ada. */
  @Get("catalog/scan/:code")
  async scanCatalog(@Req() request: AuthedRequest, @Param("code") code: string) {
    assertCollectionReadable("inventory", requestDevice(request), requestUser(request));
    const item = await this.pos.scanCatalog(code);
    if (!item) throw new NotFoundException("Kode tidak ditemukan");
    return item;
  }

  @Get("exceptions")
  listExceptions(@Query("limit") limit?: string, @Query("offset") offset?: string) {
    return this.pos.listExceptions({
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get("settings")
  settings() {
    return this.pos.settings();
  }

  @Put("settings")
  updateSettings(@Req() request: AuthedRequest, @Body() body: Record<string, unknown>) {
    return this.pos.updateSettings(requestDevice(request), body ?? {}, requestUser(request));
  }
}
