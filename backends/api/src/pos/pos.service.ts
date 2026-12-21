import { formatListSort, parseListSort } from "../list-sort";
import { businessDate, businessDayKey, saleDaySql } from "../business-day";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { CATALOG_SORT_FIELDS, DATA_STORE, inTransaction, putAndLog, type DataStore, type EntityRow, type WhereClause } from "../database";
import type { AuthedDevice } from "../devices/device-auth.guard";
import { isManagerUser, type AuthedUser } from "../auth/user-sessions.service";
import { DEVICE_META, DevicesService } from "../devices/devices.service";
import { STOCK_LEDGER, STOCK_MOVEMENTS, stockDeltaOf } from "../inventory/stock-ledger";
import {
  FIFO_COLLECTION,
  drawsValue,
  fifoRowFields,
  fifoRowId,
  fifoStateFromRow,
  issueFifo,
  latestCost,
  receiveFifo,
  restoreFifo,
  roundMoney,
  scaleDraws,
  seedFifoState,
  trueUpFifo,
  type FifoDraw,
  type FifoState,
} from "../inventory/fifo";
import { buildValuationReport, type ValuationReportQuery } from "./valuation-report";
import { decideIncomingNote } from "./sale-conflict";
import { SHIFT_NEEDS_COUNT, clientEventTime, isUncountedAutoShift, presentShift } from "./shift-status";
import {
  SHIFT_RECONCILES,
  coerceReconcileRequest,
  recomputeShiftReconcile,
  runShiftReconcile,
  type ReconcilePort,
  type ShiftReconcileResult,
} from "./shift-reconcile-runner";
import { isCashRefund, pickDrawerShift } from "./refund-drawer";
import { applyReturnDeductions, collectReturnDeductions } from "./return-day";
import {
  applySaleToMemberOnMaster,
  reverseFullSaleOnMaster,
  reverseReturnOnMaster,
  upsertIssuedVoucherOnMaster,
} from "./member-effects";
import { findMissingRecords, type MissingRecordsInput, type MissingRecordsResult } from "./missing-records";
import {
  posLedgerPostingEnabled,
  postCashMovementToLedger,
  postSaleToLedger,
  postShiftVarianceToLedger,
} from "../finance/pos-ledger-poster";
import { salesBreakdown, type BreakdownBy, type BreakdownResult } from "./sales-breakdown";
import { LAN_PIN_STEPS_MS, PIN_LOCKED_CODE, PinLockout, REMOTE_PIN_STEPS_MS, type PinOrigin } from "./pin-lockout";
import {
  ALL_POS_ROLES,
  isApproverRole,
  nearlyEqual,
  resolveUnit,
  matchesRecentPrice,
  roundTo,
  saleLineUnitCost,
} from "./pos-rules";

/**
 * POS master service: penegakan server-side untuk topologi LAN master–slave.
 * - PIN user disimpan sebagai hash scrypt + salt (tidak pernah plaintext).
 * - Role ditegakkan di server: slave hanya boleh mendaftarkan kasir baru dan
 *   mengganti PIN dengan PIN lama; tidak ada self-approval (B10).
 * - Approval supervisor: sekali pakai, terikat aksi+target.
 * - Shift: satu shift terbuka per register; register terikat perangkat (B16/B26);
 *   tutup shift hanya oleh pemilik di perangkatnya atau force-close ber-approval,
 *   kas diharapkan dihitung server (B14).
 * - Penjualan: wajib shift terbuka; qty/satuan/harga/total divalidasi terhadap
 *   Item Master; stok tidak negatif kecuali diizinkan (B15/B16/B19).
 * - Void/refund: slave wajib approval master; status final (B13).
 * Semua tulis pos_* tercatat di sync_log (B20).
 */

const USERS = "pos_users";
const SHIFTS = "pos_shifts";
const SALES = "pos_sales";
const APPROVALS = "pos_approvals";
const EXCEPTIONS = "pos_exceptions";
const CASH_MOVEMENTS = "pos_cash_movements";
/** Retur per baris (B24): satu dokumen per transaksi retur, `shiftId` = laci yang membayar. */
const RETURNS = "pos_returns";
const SETTINGS = "pos_server_settings";
/** Koleksi Item Master yang di-dual-write dari web (`starter.inventory`). */
const INVENTORY = "inventory";

const APPROVAL_TTL_MS = 60_000;
const MAX_PIN_ATTEMPTS = 5;
/** Plafon kegagalan PIN per username dari SEMUA IP remote (penyerang yang berganti IP). */
const MAX_REMOTE_PIN_FAILS_PER_USER = 30;
/** Penjualan dianggap "tertunda/offline" bila tiba > 2 menit setelah selesai. */
const OFFLINE_GRACE_MS = 2 * 60_000;
/** Approval dipakai belakangan (harga/diskon di keranjang) maksimal 12 jam. */
const LATE_APPROVAL_MAX_AGE_MS = 12 * 60 * 60_000;
/** Approval void/refund/force-close yang dikirim lewat outbox. */
const ACTION_APPROVAL_MAX_AGE_MS = 15 * 60_000;

/**
 * Kebijakan & Keamanan Toko (r8): aturan bisnis default LONGGAR (null/false) agar mudah
 * diadopsi; owner/admin mengaktifkan mode ketat dari PC master dan server menegakkannya.
 * Jaminan keamanan/integritas (ACL peran, token, ledger stok, audit, validasi nominal) TIDAK
 * termasuk di sini — selalu aktif.
 */
type ServerSettings = {
  allowNegativeStock: boolean;
  currencyFractionDigits: number;
  /** null = tidak perlu PIN; angka = kas keluar di atas nominal ini wajib PIN supervisor (E08). */
  cashOutApprovalThreshold: number | null;
  /** null = tanpa batas kebijakan (tetap dibatasi HARD_MAX_CASH_MOVEMENT); angka = batas satu pergerakan. */
  cashMovementMax: number | null;
  /** null = selisih hanya dicatat (Z-report); angka = di atas toleransi wajib PIN + exception/Inbox (E16). */
  cashVarianceTolerance: number | null;
  /** false = kas keluar > isi laci hanya peringatan; true = ditolak server. */
  blockCashOutOverDrawer: boolean;
  /** true = void hanya di register & shift asal yang masih berjalan (setelah tutup wajib Refund/Retur). */
  voidStrictOrigin: boolean;
  /** true = void/refund/retur dari kasir wajib approval supervisor diverifikasi master. */
  requireApprovalVoidRefund: boolean;
  /**
   * Rekening bank yang boleh dipilih kasir sebagai tujuan "setor/transfer" pada kas keluar.
   * Hanya diatur owner/admin; kasir tidak bisa mengetik rekening bebas.
   */
  cashOutTransferAccounts: CashOutTransferAccount[];
};

export type CashOutTransferAccount = { accountId: string; label: string };

const MAX_TRANSFER_ACCOUNTS = 20;

/** Daftar rekening setoran dari baris pengaturan: buang entri rusak, dedup per accountId. */
export function parseTransferAccounts(raw: unknown): CashOutTransferAccount[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: CashOutTransferAccount[] = [];
  for (const item of raw) {
    const accountId = String((item as { accountId?: unknown } | null)?.accountId ?? "").trim();
    if (!accountId || accountId.length > 100 || seen.has(accountId)) continue;
    const label = String((item as { label?: unknown } | null)?.label ?? "").trim().slice(0, 80) || accountId;
    seen.add(accountId);
    out.push({ accountId, label });
    if (out.length >= MAX_TRANSFER_ACCOUNTS) break;
  }
  return out;
}

/** Revisi skema kebijakan: baris tanpa revisi berasal dari default ketat lama (commit sebelum r8). */
export const STORE_POLICY_REVISION = 2;
/** Nilai seed lama yang otomatis ditulis klien (bukan pilihan user) → dikembalikan ke unset. */
const LEGACY_SEEDED_VARIANCE_TOLERANCE = 5_000;
/** Validasi dasar (selalu aktif): satu pergerakan kas di atas ini mustahil untuk minimarket (salah ketik). */
export const HARD_MAX_CASH_MOVEMENT = 1_000_000_000;

/** "Rp 1.250.000" — pesan error/exception untuk pengguna (bukan angka mentah). */
export function rupiah(value: number): string {
  const n = Math.round(Number(value) || 0);
  const abs = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${n < 0 ? "-" : ""}Rp ${abs}`;
}

/** Field shift yang aman dikirim ke perangkat lain. */
export function publicShift(raw: EntityRow): Record<string, unknown> {
  const row = presentShift(raw);
  return {
    id: row.id,
    registerCode: row.registerCode,
    deviceId: row.deviceId,
    cashierUsername: row.cashierUsername,
    cashierName: row.cashierName,
    openingCash: Number(row.openingCash ?? 0) || 0,
    openedAt: row.openedAt,
    status: row.status,
  };
}

/** Ambang kebijakan opsional: null/""/tidak valid = belum diatur (aturan nonaktif). */
function optionalAmount(value: unknown, positiveOnly = false): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || (positiveOnly && n === 0)) return null;
  return n;
}

/** #137: scrypt async (thread pool libuv) — tidak memblok event loop kasir lain. */
function hashPin(pin: string, salt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    scrypt(pin, salt, 32, (error, key) => (error ? reject(error) : resolve(key.toString("hex"))));
  });
}

/** Batas halaman API (B31): default per endpoint, maksimum 5000. */
export function pageLimit(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(5000, Math.floor(n));
}

function norm(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function baseFields(originDeviceId = "pos-master"): EntityRow {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
    version: 1,
    deletedAt: null,
    originDeviceId,
  };
}

/** Lokasi penjualan (rak toko) — sama dengan DEFAULT_STOCK_LOCATIONS[0] di inventory/stock-locations. */
const DEFAULT_STORE_LOCATION_ID = "loc-toko";
/** R10: transaksi bercap waktu > 10 menit di depan jam master ditandai (jam kasir salah). */
const CLOCK_AHEAD_REVIEW_MS = 10 * 60_000;

type SaleLine = Record<string, unknown> & {
  productId?: string;
  sku?: string;
  name?: string;
  quantity?: number;
  unit?: string;
  baseQuantity?: number;
  unitPrice?: number;
  lineTotal?: number;
  stockDeducted?: number;
  inventoryId?: string;
};

/**
 * Sale line costed from its FIFO draws: `unitCost` (per sale unit) × quantity = the actual cost of
 * the layers drawn, so the POS COGS journal equals the inventory value that left the layers.
 *
 * B5: quantity NOT drawn from stock (shortage while negative stock is not allowed) is costed
 * explicitly at the last known FIFO cost and marked (`costSource: "last-known"`, estimated qty /
 * value), so the line never posts without HPP. No layer is touched for it (stock was not cut).
 */
function withFifoCost(
  line: SaleLine,
  deducted: number,
  draws: FifoDraw[],
  estimate?: { baseQty: number; unitCost: number },
): SaleLine {
  const qty = Number(line.quantity ?? 0) || 0;
  const drawn = drawsValue(draws);
  const estQty = estimate && estimate.baseQty > 0 ? estimate.baseQty : 0;
  const estValue = estQty > 0 ? Math.round(estQty * Math.max(0, estimate!.unitCost) * 100) / 100 : 0;
  const cost = Math.round((drawn + estValue) * 100) / 100;
  return {
    ...line,
    stockDeducted: deducted,
    unitCost: qty > 0 ? Math.round((cost / qty) * 1e6) / 1e6 : 0,
    costTotal: cost,
    costDraws: draws,
    ...(estQty > 0
      ? {
          costSource: draws.length > 0 ? "fifo+last-known" : "last-known",
          costEstimatedBaseQty: estQty,
          costEstimatedUnitCost: Math.max(0, estimate!.unitCost),
          costEstimatedValue: estValue,
        }
      : {}),
  };
}

/** One B4 correction recorded on a sale: `[FIFO-MINUS <saleNo> <key>]` is posted once per key. */
export type SaleFifoCorrection = { key: string; amount: number; date: string };

/**
 * B4 edge case: a void / refund / return whose units filled another sale's negative stock records
 * the re-costing on the sale (`fifoCorrections`), so the master's finance reconcile posts it as a
 * NEW journal (actual cost of the returned units − cost booked for the negative units).
 */
function withFifoCorrection(sale: EntityRow, key: string, amount: number, at: string): void {
  const value = Math.round(amount * 100) / 100;
  if (Math.abs(value) < 0.005) return;
  const prior = Array.isArray(sale.fifoCorrections) ? (sale.fifoCorrections as SaleFifoCorrection[]) : [];
  sale.fifoCorrections = [...prior.filter((c) => c?.key !== key), { key, amount: value, date: businessDate(at) }];
}

@Injectable()
export class PosService {
  private readonly pinLan = new PinLockout({ maxFails: MAX_PIN_ATTEMPTS, stepsMs: LAN_PIN_STEPS_MS });
  private readonly pinRemote = new PinLockout({ maxFails: MAX_PIN_ATTEMPTS, stepsMs: REMOTE_PIN_STEPS_MS });
  private readonly pinRemoteUser = new PinLockout({ maxFails: MAX_REMOTE_PIN_FAILS_PER_USER, stepsMs: [15 * 60_000, 3_600_000] });
  /** Serialisasi mutasi stok/penjualan agar dua slave tidak saling menimpa qty. */
  /**
   * Antrian terpisah (perf Fase lanjutan):
   * - stockQueue: penjualan / retur / void / mutasi stok (SoT qty)
   * - registerQueue: buka shift / kas masuk-keluar
   * Tutup shift memakai keduanya agar tidak menutup sebelum penjualan in-flight selesai.
   */
  private stockQueue: Promise<unknown> = Promise.resolve();
  private registerQueue: Promise<unknown> = Promise.resolve();
  /** #253 A1: marks the async call chain that currently holds the stock queue (re-entrant). */
  private readonly stockScope = new AsyncLocalStorage<true>();

  constructor(
    @Inject(DATA_STORE) private readonly db: DataStore,
    private readonly devices: DevicesService,
  ) {}

  /** Katalog inventory untuk kasir tanpa salinan lokal penuh: kode tepat dulu, lalu teks bebas. */
  searchCatalog(term: string, limit = 40) {
    return this.db.searchCatalog("inventory", term ?? "", limit);
  }

  /** Daftar berhalaman + facet untuk halaman Master Item klien server-only. */
  async catalogPage(opts: { q?: string; category?: string; status?: string; stock?: string; offset?: number; limit?: number; sort?: string }) {
    const list = (v?: string) => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    const sort = parseListSort(opts.sort, CATALOG_SORT_FIELDS);
    const page = await this.db.catalogPage("inventory", {
      q: opts.q ?? "",
      categories: list(opts.category),
      statuses: list(opts.status),
      stocks: list(opts.stock),
      offset: opts.offset ?? 0,
      limit: opts.limit ?? 25,
      sort,
    });
    // Echo: lets the client tell this master (sorts) from an older one (ignores `sort`).
    return { ...page, sort: formatListSort(sort) };
  }

  /** Laporan valuasi dihitung di master: ringkasan penuh + satu halaman baris. */
  private valuationCache: { key: string; result: ReturnType<typeof buildValuationReport> } | null = null;

  async valuationReport(query: ValuationReportQuery) {
    const rev = this.db.collectionRevision
      ? `${this.db.collectionRevision("inventory")}:${this.db.collectionRevision("valuations")}`
      : null;
    const key = rev === null ? null : `${rev}|${JSON.stringify(query)}`;
    if (key !== null && this.valuationCache?.key === key) return this.valuationCache.result;
    const [rows, unitCosts] = await Promise.all([this.db.inventoryValuationRows("inventory"), this.stockUnitCosts()]);
    const result = buildValuationReport(rows, (row) => unitCosts(row), query);
    // Same revision pair + same query = same answer; any write to either collection changes the key (#170).
    if (key !== null && rev === `${this.db.collectionRevision!("inventory")}:${this.db.collectionRevision!("valuations")}`) {
      this.valuationCache = { key, result };
    }
    return result;
  }

  /**
   * #227: promo usage counted from completed sales on the master (the authoritative quota,
   * see #197) for promos that have a usage limit. Clients merge it into their local counter.
   */
  async promoUsage(): Promise<{ usage: Record<string, number> }> {
    const usage: Record<string, number> = {};
    const promos = await this.db.find("promos", {});
    for (const promo of promos) {
      const limit = Math.floor(Number(promo.usageLimit ?? 0) || 0);
      if (limit <= 0 || promo.deletedAt) continue;
      const id = String(promo.id);
      usage[id] = await this.db.count(SALES, { promoId: id, status: "completed" }, { includeDeleted: false });
    }
    return { usage };
  }

  async stockStats() {
    const stats = await this.db.inventoryStockStats("inventory", 24);
    const attention: Array<Record<string, unknown>> = [];
    for (const id of stats.attentionIds) {
      const row = await this.db.get("inventory", id);
      if (row) attention.push(row);
    }
    return { ...stats, attention };
  }

  /** Scan satu kode (sku / barcode / barcode satuan konversi): satu item atau null. */
  async scanCatalog(code: string) {
    const rows = await this.db.searchCatalog("inventory", code ?? "", 5);
    const up = String(code ?? "").trim().toUpperCase();
    const exact = rows.find((r) => {
      if (String(r.sku ?? "").toUpperCase() === up || String(r.barcode ?? "").toUpperCase() === up) return true;
      const conv = Array.isArray(r.conversions) ? (r.conversions as Array<{ barcode?: unknown }>) : [];
      return conv.some((c) => typeof c?.barcode === "string" && c.barcode.toUpperCase() === up);
    });
    return exact ?? null;
  }

  private enqueue<T>(queue: "stock" | "register", fn: () => Promise<T>): Promise<T> {
    const prev = queue === "stock" ? this.stockQueue : this.registerQueue;
    const run = prev.then(fn, fn);
    if (queue === "stock") this.stockQueue = run.catch(() => undefined);
    else this.registerQueue = run.catch(() => undefined);
    return run;
  }

  private exclusiveStock<T>(fn: () => Promise<T>): Promise<T> {
    // Re-entrant: a chain that already holds the stock queue (e.g. sync push) runs nested stock work inline.
    if (this.stockScope.getStore()) return fn();
    return this.enqueue("stock", () => this.stockScope.run(true, fn));
  }

  /**
   * #253 A1: hold the stock queue around `fn`. Callers that open a DB transaction and apply stock
   * effects inside it must take this lock FIRST (lock order: stock queue -> transaction, same as
   * submitSale/void/return). Taking the transaction first and then waiting for the queue deadlocks
   * against a stock task that is waiting for that transaction to settle.
   */
  withStockLock<T>(fn: () => Promise<T>): Promise<T> {
    return this.exclusiveStock(fn);
  }

  private exclusiveRegister<T>(fn: () => Promise<T>): Promise<T> {
    return this.enqueue("register", fn);
  }

  /** Serialisasi penuh (stok lalu register) — tutup shift / jalur warisan. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.exclusiveStock(() => this.exclusiveRegister(fn));
  }

  /**
   * Stock value per base unit for the valuation report: the FIFO layers' actual cost (value ÷ qty).
   * Items never touched since FIFO started are valued at the recorded cost, which is exactly the
   * opening layer they will get on their first movement.
   */
  private async stockUnitCosts(): Promise<(item: EntityRow) => number> {
    const fifo = new Map<string, number>();
    const recorded = new Map<string, number>();
    for (const row of await this.db.find(FIFO_COLLECTION, {})) {
      if (row.deletedAt) continue;
      const itemId = String(row.itemId ?? "");
      if (!itemId) continue;
      if (row._kind === "fifo") {
        const qty = Number(row.qty) || 0;
        const value = Number(row.value) || 0;
        if (qty > 0) fifo.set(itemId, value / qty);
        else if (Number(row.lastCost) > 0) fifo.set(itemId, Number(row.lastCost));
      } else if (row._kind === "cost") {
        const n = Number(row.unitCost);
        if (Number.isFinite(n) && n > 0) recorded.set(itemId, n);
      }
    }
    const legacy = await this.runningCosts();
    return (item) => {
      const id = String(item.id ?? "");
      return fifo.get(id) ?? recorded.get(id) ?? this.baseCostFor(legacy, item);
    };
  }

  /**
   * B3: cost per base unit for sale lines that carry no `unitCost` (archive import, report
   * fallback). Reads BOTH formats: per-item rows `valuations/vc_<itemId>` (current, preferred)
   * and the legacy single row `valuation_current.costs` (by id or SKU). Cached per call.
   */
  private async lineCostResolver(): Promise<(ref: { id?: string; sku?: string }) => Promise<number>> {
    const legacy = await this.runningCosts();
    const cache = new Map<string, number>();
    return async (ref) => {
      const id = String(ref.id ?? "").trim();
      const sku = String(ref.sku ?? "").trim();
      const key = `${id}\u0000${sku}`;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      let cost = 0;
      if (id) {
        const row = await this.db.get(FIFO_COLLECTION, `vc_${id}`);
        const n = Number(row?.unitCost);
        if (row && !row.deletedAt && Number.isFinite(n) && n > 0) cost = n;
      }
      if (!(cost > 0)) cost = this.baseCostFor(legacy, { id, sku } as EntityRow);
      cache.set(key, cost);
      return cost;
    };
  }

  /** Legacy format: one row `valuation_current` with `costs` per id/SKU (per base unit). */
  private async runningCosts(): Promise<Record<string, number>> {
    const row = await this.db.get("valuations", "valuation_current");
    const raw = row && typeof row.costs === "object" && row.costs ? (row.costs as Record<string, unknown>) : {};
    const costs: Record<string, number> = {};
    for (const [key, value] of Object.entries(raw)) {
      const n = Number(value);
      if (Number.isFinite(n) && n > 0) costs[key] = n;
    }
    return costs;
  }

  /**
   * Cost already recorded for an item (Item Master HPP / import / moving-average helper), per base
   * unit. Used ONLY to seed the opening FIFO layer of legacy stock and as the last-resort surplus
   * cost when an item has no receipt history (never for COGS of stock that has layers).
   */
  private async recordedCost(item: EntityRow): Promise<number> {
    const id = String(item.id ?? "");
    const row = id ? await this.db.get(FIFO_COLLECTION, `vc_${id}`) : null;
    const n = Number(row?.unitCost);
    if (row && !row.deletedAt && Number.isFinite(n) && n > 0) return n;
    return this.baseCostFor(await this.runningCosts(), item);
  }

  /**
   * FIFO layers of an item, aligned with the master quantity before the operation. Missing →
   * seeded from the current stock at the recorded cost (legacy stock, no history rewritten).
   */
  private async fifoLoad(item: EntityRow, qtyBefore: number, at: string): Promise<FifoState> {
    const itemId = String(item.id ?? "");
    const stored = fifoStateFromRow(await this.db.get(FIFO_COLLECTION, fifoRowId(itemId)));
    const recorded = stored ? 0 : await this.recordedCost(item);
    // The opening layer is older than any receipt (consumed first).
    if (!stored) return seedFifoState({ itemId, quantity: qtyBefore, recordedCost: recorded, at: "0000-00-00" });
    return trueUpFifo(stored, qtyBefore, at, stored.lastCost > 0 ? stored.lastCost : await this.recordedCost(item));
  }

  private async fifoSave(itemId: string, state: FifoState, deviceId: string): Promise<void> {
    const id = fifoRowId(itemId);
    const prior = await this.db.get(FIFO_COLLECTION, id);
    const now = new Date().toISOString();
    await this.save(
      FIFO_COLLECTION,
      {
        ...(prior ?? {}),
        id,
        ...fifoRowFields(itemId, state),
        createdAt: typeof prior?.createdAt === "string" ? prior.createdAt : now,
        updatedAt: now,
        version: Number(prior?.version ?? 0) + 1,
        deletedAt: null,
        originDeviceId: deviceId,
      },
      prior ? "update" : "insert",
      deviceId,
    );
  }

  /**
   * Apply one stock effect to the item's FIFO layers. Returns the signed inventory value
   * (+ in, − out) and, for issues, the draws (kept so a return restores the same cost).
   */
  private async fifoApplyEffect(input: {
    item: EntityRow;
    qtyBefore: number;
    delta: number;
    type: string;
    movementId: string;
    ref: string;
    source: string;
    at: string;
    /** Per base unit; purchase receipts only. `undefined` = not sent (old client). */
    unitCost?: number;
    deviceId: string;
  }): Promise<{ value: number; draws: FifoDraw[]; deficitCorrection: number }> {
    const itemId = String(input.item.id ?? "");
    if (!itemId || !input.delta) return { value: 0, draws: [], deficitCorrection: 0 };
    let state = await this.fifoLoad(input.item, input.qtyBefore, input.at);
    let value = 0;
    let draws: FifoDraw[] = [];
    let deficitCorrection = 0;
    if (input.delta > 0) {
      const purchase = input.type === "purchase_in";
      const cost =
        purchase && input.unitCost !== undefined && Number.isFinite(input.unitCost) && input.unitCost >= 0
          ? input.unitCost
          : // Count surplus / adjustment + / production output (and GR rows of an old client without
            // unitCost): latest purchase cost, else last known, else recorded cost.
            latestCost(state, await this.recordedCost(input.item));
      const res = receiveFifo(state, {
        id: input.movementId,
        qty: input.delta,
        unitCost: cost,
        at: input.at,
        ref: input.ref,
        source: input.source,
        origin: purchase ? "purchase" : "surplus",
      });
      state = res.state;
      value = res.value;
      // B4: a purchase that fills negative stock re-costs those units at its actual cost.
      if (purchase) deficitCorrection = res.deficitCorrection;
    } else {
      const res = issueFifo(state, -input.delta, input.type === "purchase_out" ? { preferSource: input.source } : {});
      state = res.state;
      draws = res.draws;
      value = -res.cost;
    }
    await this.fifoSave(itemId, state, input.deviceId);
    return { value: roundMoney(value), draws, deficitCorrection: roundMoney(deficitCorrection) };
  }

  /**
   * B5: last known FIFO cost per base unit (latest purchase layer, else last receipt cost, else the
   * cost the opening layer would be seeded with) — the same cost negative stock is booked at.
   * Read-only: no layer is touched.
   */
  private async fifoLastKnownCost(item: EntityRow, qtyBefore: number, at: string): Promise<number> {
    if (!String(item.id ?? "")) return 0;
    return latestCost(await this.fifoLoad(item, qtyBefore, at));
  }

  /**
   * Put a sale's drawn units back (void / return) at their original cost. `deficitCorrection`:
   * B4 edge case — the returned units filled ANOTHER sale's negative stock (see `restoreFifo`).
   */
  private async fifoRestore(
    item: EntityRow,
    qtyBefore: number,
    draws: FifoDraw[],
    deviceId: string,
  ): Promise<{ value: number; deficitCorrection: number }> {
    const itemId = String(item.id ?? "");
    if (!itemId || draws.length === 0) return { value: 0, deficitCorrection: 0 };
    const state = await this.fifoLoad(item, qtyBefore, new Date().toISOString());
    const res = restoreFifo(state, draws);
    await this.fifoSave(itemId, res.state, deviceId);
    return { value: res.value, deficitCorrection: res.deficitCorrection };
  }

  /**
   * Draws to put back for a sale line being returned. FIFO lines carry `costDraws`; legacy lines
   * (sold before FIFO) come back as one layer at the cost their COGS was booked with, so the GL
   * reversal (qty × unitCost) and the layer value stay equal.
   */
  private lineRestoreDraws(line: SaleLine, fraction: number, baseQty: number, saleRef: string): FifoDraw[] {
    const stored = Array.isArray(line.costDraws) ? (line.costDraws as FifoDraw[]) : null;
    if (stored && stored.length > 0) return scaleDraws(stored, fraction);
    const sold = Number(line.quantity ?? 0) || 0;
    const deducted = Number(line.stockDeducted ?? line.baseQuantity ?? sold) || 0;
    const unitCost = Number(line.unitCost) || 0;
    if (!(baseQty > 0) || !(deducted > 0)) return [];
    const perBase = (unitCost * sold) / deducted;
    return [
      {
        id: `legacy-${saleRef}`,
        qty: baseQty,
        unitCost: perBase,
        at: new Date().toISOString(),
        ref: saleRef,
        source: "",
        origin: "return",
        seq: 0,
      },
    ];
  }

  private baseCostFor(costs: Record<string, number>, item: EntityRow): number {
    const id = String(item.id ?? "");
    if (id && costs[id] > 0) return costs[id];
    const sku = String(item.sku ?? "").trim();
    if (!sku) return 0;
    return costs[sku] || costs[sku.toUpperCase()] || 0;
  }

  /** put + sync_log agar perubahan pos_* ikut tersebar (B20). */
  private async save(
    collection: string,
    row: EntityRow,
    operation: "insert" | "update" | "delete",
    deviceId = "pos-master",
  ): Promise<void> {
    await putAndLog(this.db, collection, row, {
      changeId: `pos-${randomUUID()}`,
      collection,
      entityId: String(row.id),
      operation,
      payload: row,
      version: Number(row.version ?? 1),
      originDeviceId: deviceId,
      changedAt: String(row.updatedAt ?? new Date().toISOString()),
    });
  }

  async settings(): Promise<ServerSettings> {
    const row = (await this.db.get(SETTINGS, "default")) ?? {};
    const envNeg = process.env.ALLOW_NEGATIVE_STOCK === "true";
    const digits = Number(row.currencyFractionDigits);
    // Migrasi idempoten: baris lama (tanpa revisi) yang hanya berisi seed toleransi Rp 5.000
    // dibaca sebagai "belum diatur"; begitu owner menyimpan kebijakan, revisi ditulis.
    const legacyRow = Number(row.policyRevision ?? 0) < STORE_POLICY_REVISION;
    return {
      // E09: barang fisik yang terjual tetap dipotong penuh (stok boleh minus) agar
      // selisih terlihat; master bisa mematikannya (stok berhenti di 0 + exception).
      allowNegativeStock:
        typeof row.allowNegativeStock === "boolean"
          ? row.allowNegativeStock
          : envNeg || process.env.ALLOW_NEGATIVE_STOCK !== "false",
      currencyFractionDigits: Number.isFinite(digits) ? Math.max(0, Math.min(4, digits)) : 0,
      cashOutApprovalThreshold: optionalAmount(row.cashOutApprovalThreshold),
      cashMovementMax: optionalAmount(row.cashMovementMax, true),
      cashVarianceTolerance:
        legacyRow && Number(row.cashVarianceTolerance) === LEGACY_SEEDED_VARIANCE_TOLERANCE
          ? null
          : optionalAmount(row.cashVarianceTolerance),
      blockCashOutOverDrawer: row.blockCashOutOverDrawer === true,
      voidStrictOrigin: row.voidStrictOrigin === true,
      requireApprovalVoidRefund: row.requireApprovalVoidRefund === true,
      cashOutTransferAccounts: parseTransferAccounts(row.cashOutTransferAccounts),
    };
  }

  /* ── Users / PIN / approvals ─────────────────────────────────────── */

  async registerUser(
    device: AuthedDevice,
    input: {
      username: string;
      name: string;
      role: string;
      pin: string;
      currentPin?: string;
      approverUsername?: string;
      approverPin?: string;
    },
    sessionUser: AuthedUser | null = null,
  ): Promise<{ username: string; name: string; role: string }> {
    const username = norm(input.username);
    if (!username || !/^\d{4,6}$/.test(input.pin ?? "")) {
      throw new BadRequestException("username wajib dan PIN harus 4–6 digit");
    }
    let role = norm(input.role) || "cashier";
    if (!ALL_POS_ROLES.has(role)) {
      throw new BadRequestException(`Role "${role}" tidak dikenal`);
    }
    const existing = await this.db.get(USERS, username);
    const live = existing && !existing.deletedAt ? existing : null;
    if (device.role === "master") {
      // P1 #15: token master saja tidak boleh membuat owner/admin atau ganti PIN orang lain.
      if (isManagerUser(sessionUser)) {
        /* ok — owner/admin/manager di PC master */
      } else if (live && input.currentPin && (await this.verifyPin(username, String(input.currentPin)))) {
        role = norm(live.role) || "cashier";
      } else {
        throw new ForbiddenException(
          "Mendaftarkan/mengubah user POS di PC master memerlukan login owner/admin/manager (atau PIN lama untuk ganti PIN sendiri)",
        );
      }
    } else {
      // Temuan r7: perangkat kasir tidak boleh membuat user/PIN baru tanpa otorisasi.
      // Boleh bila: sesi owner/admin/manager, PIN supervisor diverifikasi master,
      // atau kasir yang login mengatur PIN akunnya sendiri (akun sudah ada di master).
      const authorizedBy = await this.slaveUserAdminAuthorization(sessionUser, username, input);
      if (live) {
        // Ganti PIN: PIN lama user itu sendiri, atau reset oleh manager/supervisor; role tidak berubah.
        const selfChange = Boolean(input.currentPin) && (await this.verifyPin(username, String(input.currentPin)));
        const resetByManager = (authorizedBy === "manager-session" || authorizedBy === "approver-pin") && !isApproverRole(live.role);
        if (!selfChange && !resetByManager) {
          throw new ForbiddenException(
            "Mengubah PIN pengguna yang sudah terdaftar dari perangkat kasir memerlukan PIN lama pengguna tersebut (atau lakukan di PC master)",
          );
        }
        role = norm(live.role) || "cashier";
      } else {
        if (!authorizedBy) {
          throw new ForbiddenException(
            "Mendaftarkan user/PIN baru di perangkat kasir memerlukan login owner/admin/manager atau PIN manager. Kasir memakai akun yang sudah dibuat di PC master.",
          );
        }
        if (role !== "cashier") {
          throw new ForbiddenException(
            `Perangkat kasir hanya bisa mendaftarkan pengguna baru ber-role cashier. Role "${role}" didaftarkan di PC master.`,
          );
        }
      }
    }
    const salt = randomBytes(16).toString("hex");
    const now = new Date().toISOString();
    const user: EntityRow = {
      ...baseFields(device.id),
      ...(live ? { createdAt: live.createdAt, version: Number(live.version ?? 1) + 1 } : {}),
      id: username,
      username,
      name: input.name?.trim() || (live?.name as string | undefined) || username,
      role,
      pinSalt: salt,
      pinHash: await hashPin(input.pin, salt),
      updatedAt: now,
    };
    await this.save(USERS, user, live ? "update" : "insert", device.id);
    this.pinLan.reset(username);
    return { username, name: user.name as string, role };
  }

  /** Siapa yang mengotorisasi pendaftaran user/PIN dari slave (null = tidak ada). */
  private async slaveUserAdminAuthorization(
    user: AuthedUser | null,
    username: string,
    input: { approverUsername?: string; approverPin?: string },
  ): Promise<"manager-session" | "approver-pin" | "self-account" | null> {
    if (isManagerUser(user)) return "manager-session";
    const approverName = norm(input.approverUsername ?? "");
    if (approverName && input.approverPin) {
      const approver = await this.db.get(USERS, approverName);
      if (
        approver &&
        !approver.deletedAt &&
        isApproverRole(approver.role) &&
        (await this.verifyPin(approverName, String(input.approverPin)))
      ) {
        return "approver-pin";
      }
      throw new ForbiddenException("PIN penyetuju tidak valid atau bukan supervisor/manager");
    }
    if (user) {
      const account = await this.db.get("auth_accounts", user.accountId);
      if (account && !account.deletedAt) {
        const names = [account.username, account.email].map((v) => norm(String(v ?? ""))).filter(Boolean);
        if (names.includes(username)) return "self-account";
      }
    }
    return null;
  }

  /**
   * Verifikasi PIN (#22). Tanpa `origin` (jalur internal/LAN lama) kunci per username.
   * Request remote: kunci per (username, IP) + plafon per username dari semua IP remote;
   * kegagalan remote TIDAK mengunci PIN yang dipakai di LAN. Username tak dikenal dan
   * format PIN salah dihitung sebagai kegagalan juga (tanpa membedakan waktu respons).
   */
  async verifyPin(username: string, pin: string, origin?: PinOrigin): Promise<boolean> {
    const key = norm(username);
    const remote = origin?.remote === true;
    const ipKey = `${key}|${origin?.ip ?? "?"}`;
    const locked = remote
      ? Math.max(this.pinRemote.remainingMs(ipKey), this.pinRemoteUser.remainingMs(key))
      : this.pinLan.remainingMs(key);
    if (locked > 0) {
      // 429 + code, never 401: cashier PCs treat 401 as a revoked device token and unpair (#253 A5).
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: "Too Many Requests",
          code: PIN_LOCKED_CODE,
          message: "PIN terkunci sementara akibat terlalu banyak percobaan",
          retryAfterSec: Math.ceil(locked / 1000),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const user = await this.db.get(USERS, key);
    const valid = Boolean(user && !user.deletedAt && /^\d{4,6}$/.test(pin ?? ""));
    // Selalu hitung hash agar waktu respons tidak membocorkan keberadaan username.
    const candidate = Buffer.from(await hashPin(valid ? pin : "000000", String(user?.pinSalt ?? "")), "hex");
    const stored = Buffer.from(String(user?.pinHash ?? ""), "hex");
    const ok = valid && candidate.length === stored.length && timingSafeEqual(candidate, stored);
    if (!ok) {
      if (remote) {
        this.pinRemote.fail(ipKey);
        this.pinRemoteUser.fail(key);
      } else {
        this.pinLan.fail(key);
      }
      return false;
    }
    if (remote) this.pinRemote.reset(ipKey);
    else this.pinLan.reset(key);
    return true;
  }

  async verifyApproval(
    device: AuthedDevice,
    input: {
      action: string;
      targetId: string;
      approverUsername: string;
      pin: string;
      requestedByUsername: string;
      reason?: string;
    },
    origin?: PinOrigin,
  ): Promise<{ approvalId: string; approverUsername: string; expiresAt: string }> {
    const approverName = norm(input.approverUsername);
    const requester = norm(input.requestedByUsername);
    if (!input.action || !input.targetId) {
      throw new BadRequestException("action dan targetId wajib");
    }
    if (!requester) throw new BadRequestException("requestedByUsername wajib");
    // Kas keluar: supervisor/owner boleh mengotorisasi kas keluarnya sendiri
    // dengan PIN-nya (PIN = otorisasi). Aksi lain tetap tanpa self-approval (B10).
    if (approverName === requester && input.action !== "cashOut") {
      throw new ForbiddenException("Tidak boleh menyetujui aksi sendiri — minta supervisor lain");
    }
    const approver = await this.db.get(USERS, approverName);
    if (!approver || approver.deletedAt) {
      throw new NotFoundException("Penyetuju tidak terdaftar di master");
    }
    if (!isApproverRole(approver.role)) {
      throw new UnauthorizedException("Pengguna ini tidak berhak menyetujui aksi POS");
    }
    const ok = await this.verifyPin(approverName, input.pin, origin);
    if (!ok) throw new UnauthorizedException("PIN penyetuju tidak valid");
    const approval: EntityRow = {
      ...baseFields(device.id),
      action: input.action,
      targetId: input.targetId,
      approverUsername: approver.username,
      requestedByUsername: requester,
      requestedByDeviceId: device.id,
      reason: input.reason ?? "",
      expiresAt: new Date(Date.now() + APPROVAL_TTL_MS).toISOString(),
      consumedAt: null,
    };
    await this.save(APPROVALS, approval, "insert", device.id);
    return {
      approvalId: approval.id as string,
      approverUsername: approver.username as string,
      expiresAt: approval.expiresAt as string,
    };
  }

  /**
   * Validasi approval tanpa menulis (P2 #25): dipakai saat memvalidasi payload
   * penjualan sebelum commit, agar total/baris yang gagal tidak menghabiskan approval.
   */
  async validateApproval(
    approvalId: string,
    actions: string | string[],
    targetId: string,
    maxAgeMs?: number,
    saleId?: string,
  ): Promise<EntityRow> {
    const allowed = Array.isArray(actions) ? actions : [actions];
    const approval = await this.db.get(APPROVALS, approvalId);
    if (!approval) throw new NotFoundException("Approval tidak ditemukan di master");
    if (approval.consumedAt) {
      // Replay nota yang sama: approval sudah terikat ke saleId ini → OK.
      if (saleId && String(approval.consumedBySaleId ?? "") === saleId) return approval;
      throw new ConflictException("Approval sudah pernah digunakan");
    }
    const deadline = maxAgeMs
      ? Date.parse(String(approval.createdAt)) + maxAgeMs
      : Date.parse(String(approval.expiresAt));
    if (!Number.isFinite(deadline) || deadline < Date.now()) {
      // 410, bukan 401: klien membaca 401 sebagai token perangkat dicabut.
      throw new GoneException("Approval sudah kedaluwarsa");
    }
    if (!allowed.includes(String(approval.action)) || approval.targetId !== targetId) {
      throw new BadRequestException("Approval tidak cocok dengan aksi/target ini");
    }
    return approval;
  }

  /** Konsumsi approval tepat sekali; gagal bila kedaluwarsa/sudah dipakai/tidak cocok. */
  async consumeApproval(
    approvalId: string,
    actions: string | string[],
    targetId: string,
    maxAgeMs?: number,
    saleId?: string,
  ): Promise<EntityRow> {
    const approval = await this.validateApproval(approvalId, actions, targetId, maxAgeMs, saleId);
    if (approval.consumedAt) return approval; // replay terikat saleId
    const now = new Date().toISOString();
    const consumed = {
      ...approval,
      consumedAt: now,
      ...(saleId ? { consumedBySaleId: saleId } : {}),
      version: Number(approval.version ?? 1) + 1,
      updatedAt: now,
    };
    await this.save(APPROVALS, consumed, "update");
    return consumed;
  }

  /* ── Register binding ───────────────────────────────────────────── */

  /**
   * Register milik perangkat: kode dari master saat pairing; perangkat lama
   * tanpa kode mengklaim register pada pemakaian pertama. Master bebas.
   */
  private async assertRegisterForDevice(device: AuthedDevice, registerCode: string): Promise<void> {
    if (device.role === "master") return;
    if (device.registerCode) {
      if (device.registerCode !== registerCode) {
        throw new ForbiddenException(
          `Register ${registerCode} bukan milik perangkat ini (register perangkat: ${device.registerCode})`,
        );
      }
      return;
    }
    const metas = await this.db.all(DEVICE_META);
    const owner = metas.find((m) => m.registerCode === registerCode && m.id !== device.id);
    if (owner) {
      throw new ForbiddenException(`Register ${registerCode} sudah dipakai perangkat lain`);
    }
    await this.devices.setMeta(device.id, { registerCode, role: "slave" });
    device.registerCode = registerCode;
  }

  /**
   * Shift ownership for slave writes (sale/cash/refund/return). A slave that was re-paired gets a
   * new deviceId but the same register; its queued sales still point at shifts owned by the old
   * deviceId. Those are taken over when the register matches and the old owner is gone (revoked /
   * deleted) or was explicitly replaced by this device. An owner that is still active keeps its
   * shift. Callers must have run `assertRegisterForDevice` for `registerCode` first.
   */
  private async assertShiftOwnership(
    device: AuthedDevice,
    shift: EntityRow,
    registerCode: string,
    message: string,
  ): Promise<EntityRow> {
    const ownerId = typeof shift.deviceId === "string" ? shift.deviceId : "";
    if (device.role === "master" || !ownerId || ownerId === device.id) return shift;
    const shiftRegister = String(shift.registerCode ?? "");
    if (!registerCode || shiftRegister !== registerCode || device.registerCode !== registerCode) {
      throw new ForbiddenException(message);
    }
    const ownerActive = (await this.db.listDevices()).some((d) => d.id === ownerId && !d.revoked_at);
    const ownerMeta = await this.db.get(DEVICE_META, ownerId);
    if (ownerActive && ownerMeta?.replacedBy !== device.id) throw new ForbiddenException(message);
    const now = new Date().toISOString();
    const previous = Array.isArray(shift.previousDeviceIds) ? shift.previousDeviceIds.map(String) : [];
    const updated: EntityRow = {
      ...shift,
      deviceId: device.id,
      previousDeviceIds: previous.includes(ownerId) ? previous : [...previous, ownerId],
      takenOverAt: now,
      version: Number(shift.version ?? 1) + 1,
      updatedAt: now,
    };
    await this.save(SHIFTS, updated, "update", device.id);
    await this.save(
      "audit_logs",
      {
        ...baseFields(device.id),
        id: `audit-shift-takeover-${randomUUID()}`,
        at: now,
        actor: { name: String(device.name ?? "Perangkat kasir"), email: "", role: "device" },
        action: "shift-takeover",
        module: "POS",
        entity: `Shift ${String(shift.id)}`,
        details: `Shift register ${registerCode} diambil alih perangkat ${device.id} dari perangkat lama ${ownerId} (${ownerActive ? "diganti lewat pairing ulang" : "sudah dicabut/dihapus"})`,
        metadata: { shiftId: shift.id, registerCode, fromDeviceId: ownerId, toDeviceId: device.id, ownerActive },
      },
      "insert",
      device.id,
    );
    return updated;
  }

  /* ── Shifts ─────────────────────────────────────────────────────── */

  async openShift(
    device: AuthedDevice,
    input: {
      id?: string;
      registerCode: string;
      cashierUsername: string;
      cashierName: string;
      openingCash: number;
      /** Real open time on the cashier PC (shift opened offline, sent later). */
      openedAt?: string;
    },
  ): Promise<EntityRow> {
    const registerCode = String(input.registerCode ?? "").trim();
    if (!registerCode) throw new BadRequestException("registerCode wajib");
    if (!norm(input.cashierUsername)) throw new BadRequestException("cashierUsername wajib");
    const openingCash = Number(input.openingCash ?? 0);
    if (!Number.isFinite(openingCash) || openingCash < 0) {
      throw new BadRequestException("Modal awal tidak valid");
    }
    return this.exclusiveRegister(async () => {
      const clientOpenedAt = clientEventTime(input.openedAt, Date.now());
      if (input.id) {
        const same = await this.db.get(SHIFTS, input.id);
        // A shift the master auto-created from this cashier's offline receipt: the real open
        // arrives now → take the cashier's opening cash / time (and open it if the register is free).
        if (same && same.deviceId === device.id && same.registerCode === registerCode && isUncountedAutoShift(same)) {
          const [other] = await this.db.find(SHIFTS, { registerCode, status: "open" }, { limit: 1 });
          const now = new Date().toISOString();
          const upgraded: EntityRow = {
            ...same,
            openingCash,
            openedAt: clientOpenedAt ?? same.openedAt,
            cashierUsername: norm(input.cashierUsername) || same.cashierUsername,
            cashierName: input.cashierName || same.cashierName,
            ...(other ? {} : { status: "open", closedAt: null, closedByDeviceId: null, closedByUsername: null, needsCount: false }),
            openReceivedAt: now,
            version: Number(same.version ?? 1) + 1,
            updatedAt: now,
          };
          await this.save(SHIFTS, upgraded, "update", device.id);
          return upgraded;
        }
        // Idempoten untuk retry outbox.
        if (same && same.deviceId === device.id && same.registerCode === registerCode) return same;
        if (same) throw new ConflictException(`Shift ${input.id} sudah ada di master`);
      }
      await this.assertRegisterForDevice(device, registerCode);
      const [active] = await this.db.find(SHIFTS, { registerCode, status: "open" }, { limit: 1 });
      if (active) {
        // Body terstruktur agar klien bisa melanjutkan shift master (storage
        // perangkat direset) alih-alih membuat shift lokal yatim.
        throw new ConflictException({
          statusCode: 409,
          code: "REGISTER_SHIFT_OPEN",
          message: `Register ${registerCode} masih mempunyai shift terbuka (${String(active.id)})`,
          activeShift: publicShift(active),
        });
      }
      const shift: EntityRow = {
        ...baseFields(device.id),
        ...(input.id ? { id: input.id } : {}),
        registerCode,
        deviceId: device.id,
        cashierUsername: norm(input.cashierUsername),
        cashierName: input.cashierName,
        openingCash,
        status: "open",
        openedAt: clientOpenedAt ?? new Date().toISOString(),
        ...(clientOpenedAt ? { openReceivedAt: new Date().toISOString() } : {}),
      };
      await this.save(SHIFTS, shift, "insert", device.id);
      return shift;
    });
  }

  /** Kas yang diharapkan menurut data master (B14/B24). */
  private async serverExpectedCash(shift: EntityRow): Promise<{
    expectedCash: number;
    cashSales: number;
    cashRefunds: number;
    cashIn: number;
    cashOut: number;
    /** Rincian kas keluar yang disetor ke rekening (sudah termasuk di cashOut; hanya untuk laporan). */
    cashOutTransfers: Array<{ accountId: string; label: string; amount: number }>;
  }> {
    const id = String(shift.id);
    // Hanya penjualan shift ini + refund yang dibayar dari laci ini (terindeks, B31).
    const own = await this.db.find(SALES, { shiftId: id }, { includeDeleted: false });
    const refundedHere = await this.db.find(SALES, { refundedInShiftId: id }, { includeDeleted: false });
    const seen = new Set<string>();
    const sales = [...own, ...refundedHere].filter((row) => {
      const key = String(row.id);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    let cashSales = 0;
    let cashRefunds = 0;
    for (const sale of sales) {
      if (sale.deletedAt) continue;
      const total = Number(sale.total ?? 0) || 0;
      const paidCash = String(sale.paymentMethod ?? "cash") === "cash";
      // Nota yang diretur per baris tetap dihitung penuh sebagai penjualan;
      // uang retur dikurangkan lewat dokumen pos_returns di bawah (B24).
      const viaReturns = sale.returnMode === "lines";
      if (paidCash && sale.shiftId === id && (sale.status === "completed" || viaReturns)) cashSales += total;
      // Refund/void penuh yang dibayar TUNAI dari laci shift ini (E12).
      if (!viaReturns && sale.refundedInShiftId === id && (sale.status === "refunded" || sale.status === "voided")) {
        const refundCash = isCashRefund(sale.refundMethod, paidCash);
        // Penjualan tunai shift ini yang di-void sudah tidak dihitung di cashSales.
        if (refundCash && !(paidCash && sale.shiftId === id)) cashRefunds += total;
      }
    }
    for (const ret of await this.db.find(RETURNS, { shiftId: id })) {
      if (ret.deletedAt) continue;
      const paidCash = String(ret.paymentMethod ?? "cash") === "cash";
      if (isCashRefund(ret.refundMethod, paidCash)) cashRefunds += Number(ret.amount ?? 0) || 0;
    }
    let cashIn = 0;
    let cashOut = 0;
    const transfers = new Map<string, { accountId: string; label: string; amount: number }>();
    for (const m of await this.db.find(CASH_MOVEMENTS, { shiftId: id })) {
      const amount = Number(m.amount ?? 0) || 0;
      if (m.kind === "cash-in") cashIn += amount;
      else if (m.kind === "cash-out") {
        cashOut += amount;
        const dest = m.destination as { accountId?: unknown; accountLabel?: unknown } | null | undefined;
        const accountId = String(dest?.accountId ?? "");
        if (accountId && !m.deletedAt) {
          const row = transfers.get(accountId) ?? { accountId, label: String(dest?.accountLabel ?? accountId), amount: 0 };
          row.amount += amount;
          transfers.set(accountId, row);
        }
      }
    }
    const opening = Number(shift.openingCash ?? 0) || 0;
    return {
      expectedCash: opening + cashSales - cashRefunds + cashIn - cashOut,
      cashSales,
      cashRefunds,
      cashIn,
      cashOut,
      cashOutTransfers: [...transfers.values()],
    };
  }

  /**
   * Kas masuk/keluar laci (bukan penjualan) — dicatat di master agar expected
   * cash tutup shift memperhitungkannya. Hanya pemilik shift di perangkatnya.
   */
  async recordCashMovement(
    device: AuthedDevice,
    shiftId: string,
    input: {
      id?: string;
      kind?: string;
      amount?: number;
      reason?: string;
      actorUsername?: string;
      at?: string;
      approvalId?: string;
      /** Kas keluar yang disetor/ditransfer ke rekening bank pemilik (bukan beban). */
      destination?: { kind?: string; accountId?: string; accountLabel?: string } | null;
    },
  ): Promise<EntityRow> {
    return this.exclusiveRegister(async () => {
      const id = String(input?.id ?? "").trim();
      if (!id) throw new BadRequestException("id pergerakan kas wajib");
      const existing = await this.db.get(CASH_MOVEMENTS, id);
      if (existing) {
        // Dedup by id: the same movement sent again writes nothing.
        const same =
          (existing.shiftId === shiftId || existing.localShiftId === shiftId) &&
          existing.deviceId === device.id &&
          String(existing.kind) === String(input.kind ?? "") &&
          Math.abs((Number(existing.amount) || 0) - (Number(input.amount) || 0)) < 0.005 &&
          String((existing.destination as { accountId?: unknown } | null | undefined)?.accountId ?? "") ===
            String(input.destination?.accountId ?? "").trim();
        if (same) return existing;
        // Same id, different content: never overwrite; record the conflict once for review.
        const excId = `exc-conflict-cash-${id}`;
        if (!(await this.db.get(EXCEPTIONS, excId))) {
          await this.save(
            EXCEPTIONS,
            this.exception(device, "late-item-conflict", {
              id: excId,
              movementId: id,
              shiftId: existing.shiftId ?? null,
              incomingShiftId: shiftId,
              existing: { shiftId: existing.shiftId, kind: existing.kind, amount: existing.amount, deviceId: existing.deviceId },
              incoming: { shiftId, kind: input.kind ?? null, amount: input.amount ?? null, deviceId: device.id },
              message: `Kas ${id} dikirim lagi dengan isi berbeda — data master tidak ditimpa, perlu ditinjau`,
            }),
            "insert",
            device.id,
          );
        }
        throw new ConflictException(`Id pergerakan kas ${id} sudah dipakai dengan isi berbeda`);
      }
      const kind = String(input.kind ?? "");
      if (kind !== "cash-in" && kind !== "cash-out") {
        throw new BadRequestException("kind harus cash-in atau cash-out");
      }
      const amount = Number(input.amount);
      if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException("Nominal tidak valid");
      const reason = String(input.reason ?? "").trim();
      if (!reason) throw new BadRequestException("Alasan wajib diisi");
      // Setor/transfer ke rekening: hanya kas keluar, dan hanya rekening yang diizinkan owner/admin.
      let destination: { kind: "bank"; accountId: string; accountLabel: string } | null = null;
      if (input.destination !== undefined && input.destination !== null) {
        if (kind !== "cash-out") throw new BadRequestException("Tujuan rekening hanya untuk kas keluar");
        if (String(input.destination.kind ?? "") !== "bank") {
          throw new BadRequestException("Tujuan kas keluar harus berupa rekening bank");
        }
        const accountId = String(input.destination.accountId ?? "").trim();
        const allowed = (await this.settings()).cashOutTransferAccounts.find((a) => a.accountId === accountId);
        if (!accountId || !allowed) {
          throw new BadRequestException(
            "Rekening tujuan tidak ada di daftar yang diizinkan. Minta pemilik mengatur rekening setoran di Pengaturan POS.",
          );
        }
        // Label resmi dari daftar pemilik, bukan dari kiriman kasir.
        destination = { kind: "bank", accountId, accountLabel: allowed.label };
      }
      const { shift, linkedFrom } = await this.resolveLocalShift(device, shiftId, {
        registerCode: device.registerCode ?? null,
        cashierUsername: input.actorUsername,
        at: input.at,
      });
      if (!shift) throw new NotFoundException("Shift tidak ditemukan");
      const masterShiftId = String(shift.id);
      // Late cash movement (shift already closed / auto-created): accepted on ITS OWN shift, flagged;
      // the shift row (count, stored figures) is not touched.
      const late = shift.status !== "open";
      await this.assertShiftOwnership(device, shift, String(device.registerCode ?? ""), "Shift milik perangkat lain");
      const settings = await this.settings();
      const digits = settings.currencyFractionDigits;
      const rounded = roundTo(amount, digits);
      // E08: batas wajar + kas keluar tidak boleh melebihi isi laci + PIN di atas ambang.
      if (rounded > HARD_MAX_CASH_MOVEMENT) {
        throw new BadRequestException(`Nominal ${rupiah(rounded)} tidak wajar untuk satu pergerakan kas`);
      }
      if (settings.cashMovementMax !== null && rounded > settings.cashMovementMax) {
        throw new UnprocessableEntityException(
          `Nominal ${rupiah(rounded)} melebihi batas satu pergerakan kas (${rupiah(settings.cashMovementMax)}). Pecah/setor lewat prosedur bank atau ubah batas di PC master.`,
        );
      }
      let approverUsername: string | null = null;
      let overDrawer = false;
      if (kind === "cash-out") {
        const drawer = await this.serverExpectedCash(shift);
        overDrawer = rounded > drawer.expectedCash + 1e-9;
        if (settings.blockCashOutOverDrawer && rounded > drawer.expectedCash + 1e-9) {
          throw new UnprocessableEntityException(
            `Kas keluar ${rupiah(rounded)} melebihi perkiraan isi laci (${rupiah(roundTo(drawer.expectedCash, digits))})`,
          );
        }
        if (settings.cashOutApprovalThreshold !== null && rounded > settings.cashOutApprovalThreshold) {
          if (!input.approvalId) {
            throw new ForbiddenException(
              `Kas keluar di atas ${rupiah(settings.cashOutApprovalThreshold)} wajib PIN supervisor/owner (diverifikasi master)`,
            );
          }
          // Tanpa bypass PC master: approval wajib ada, sekali pakai, untuk movement ini.
          const approval = await this.consumeApproval(input.approvalId, ["cashOut"], id, ACTION_APPROVAL_MAX_AGE_MS);
          approverUsername = String(approval.approverUsername ?? "") || null;
        }
      }
      const movement: EntityRow = {
        id,
        shiftId: masterShiftId,
        registerCode: shift.registerCode ?? null,
        kind,
        amount: rounded,
        reason: reason.slice(0, 200),
        approvalId: approverUsername ? input.approvalId : null,
        approverUsername,
        ...(destination ? { destination } : {}),
        // Mode longgar: kas keluar melebihi perkiraan isi laci dicatat sebagai tanda tinjau.
        ...(overDrawer ? { overDrawer: true } : {}),
        ...(late
          ? { late: true, lateAfterShiftClose: true, originShiftId: masterShiftId, shiftClosedAt: shift.closedAt ?? null, reviewRequired: true }
          : {}),
        // Cashier-PC shift id that is the same shift as this master shift (linked, not duplicated).
        ...(linkedFrom ? { late: true, localShiftId: linkedFrom, originShiftId: masterShiftId, reviewRequired: true } : {}),
        actorUsername: norm(input.actorUsername) || String(shift.cashierUsername ?? ""),
        at: typeof input.at === "string" ? input.at : new Date().toISOString(),
        deviceId: device.id,
        serverReceivedAt: new Date().toISOString(),
        version: 1,
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      };
      const persistMovement = async (): Promise<void> => {
        await this.save(CASH_MOVEMENTS, movement, "insert", device.id);
        if (late) {
          await this.save(
            EXCEPTIONS,
            this.exception(device, "late-cash-movement", {
              id: `exc-late-cash-${id}`,
              movementId: id,
              shiftId: masterShiftId,
              registerCode: shift.registerCode ?? null,
              message: `Kas ${kind === "cash-in" ? "masuk" : "keluar"} ${id} (${rupiah(rounded)}) diterima terlambat setelah shift ${masterShiftId} ditutup — tetap di shift asal, hitungan kas shift tidak diubah`,
            }),
            "insert",
            device.id,
          );
        }
        await this.postToLedger(device, "cash-movement", id, movement);
      };
      // Sakelar mati: jalur lama persis (tanpa transaksi baru). Menyala: gerakan kas + jurnal satu transaksi.
      if (posLedgerPostingEnabled()) await inTransaction(this.db, persistMovement);
      else await persistMovement();
      return movement;
    });
  }

  async closeShift(
    device: AuthedDevice,
    id: string,
    input: {
      countedCash?: number | null;
      expectedCash?: number;
      variance?: number | null;
      approvalId?: string;
      closedByUsername?: string;
      forceClose?: boolean;
      forceClosePin?: string;
      /** Approval selisih kas di atas toleransi (mode ketat, E16). */
      varianceApprovalId?: string;
      varianceOfflineApproval?: { approverUsername?: unknown; reason?: unknown; approvedAt?: unknown } | null;
      /** Nota shift belum seluruhnya sampai saat tutup (pengecualian antrean). */
      ledgerIncomplete?: boolean;
      /** Real close time on the cashier PC (close sent later from the outbox). */
      closedAt?: string;
    },
  ): Promise<EntityRow> {
    return this.exclusive(async () => {
      // A cashier-PC shift id linked to a master shift closes that shift (same physical drawer).
      const { shift } = await this.resolveLocalShift(device, id, { registerCode: device.registerCode ?? null });
      if (!shift) throw new NotFoundException("Shift tidak ditemukan");
      id = String(shift.id);
      // An auto-created shift (from an offline receipt) was never counted: the cashier's close counts it.
      if (shift.status !== "open" && !isUncountedAutoShift(shift)) {
        // Idempoten untuk retry outbox dari perangkat yang sama.
        if (shift.closedByDeviceId === device.id) return shift;
        throw new ConflictException("Shift sudah tertutup");
      }
      const owner = norm(shift.cashierUsername);
      const closer = norm(input.closedByUsername);
      if (!closer) throw new BadRequestException("closedByUsername wajib");
      const sameDevice =
        device.role === "master" || !shift.deviceId || shift.deviceId === device.id;
      const takeover = closer !== owner || !sameDevice;
      if (takeover) {
        if (!input.forceClose) {
          throw new ConflictException(
            `Shift milik ${String(shift.cashierUsername)} hanya bisa ditutup oleh pemiliknya di perangkatnya (atau force-close dengan approval supervisor)`,
          );
        }
        if (input.approvalId) {
          await this.consumeApproval(
            input.approvalId,
            ["close-shift", "closeShift", "forceCloseShift"],
            id,
            ACTION_APPROVAL_MAX_AGE_MS,
          );
        } else if (input.forceClosePin && sameDevice) {
          const actor = await this.db.get(USERS, closer);
          if (!actor) throw new ForbiddenException("Akun force-close tidak terdaftar di master");
          if (!isApproverRole(actor.role)) {
            throw new ForbiddenException("Hanya supervisor yang dapat force-close shift");
          }
          const ok = await this.verifyPin(closer, input.forceClosePin);
          if (!ok) throw new ForbiddenException("PIN force-close tidak valid");
        } else {
          throw new ForbiddenException(
            "Force-close shift kasir/perangkat lain memerlukan approvalId supervisor dari master",
          );
        }
      } else if (input.approvalId) {
        await this.consumeApproval(
          input.approvalId,
          ["close-shift", "closeShift", "forceCloseShift"],
          id,
          ACTION_APPROVAL_MAX_AGE_MS,
        );
      }
      const counted =
        input.countedCash === null || input.countedCash === undefined
          ? null
          : Number(input.countedCash);
      if (counted !== null && (!Number.isFinite(counted) || counted < 0)) {
        throw new BadRequestException("Kas terhitung tidak valid");
      }
      const server = await this.serverExpectedCash(shift);
      // Cegah selisih palsu −modal: hitungan 0 padahal tidak ada jual/kas in-out (hanya modal).
      if (
        counted === 0 &&
        server.cashSales === 0 &&
        server.cashRefunds === 0 &&
        server.cashIn === 0 &&
        server.cashOut === 0 &&
        server.expectedCash > 0
      ) {
        throw new BadRequestException(
          `Hitungan kas 0 tidak valid: belum ada transaksi tunai, ekspektasi masih modal ${rupiah(server.expectedCash)}. Isi hitungan laci (= modal) atau catat kas keluar jika modal sudah disetor.`,
        );
      }
      const tolerance = (await this.settings()).cashVarianceTolerance;
      const serverVariance = counted === null ? null : counted - server.expectedCash;
      const clientVariance =
        input.variance === null || input.variance === undefined ? null : Number(input.variance);
      const over = (v: number | null) => tolerance !== null && v !== null && Math.abs(v) > tolerance + 1e-9;
      let varianceReview: { reviewReasons: string[]; exceptions: EntityRow[] } = { reviewReasons: [], exceptions: [] };
      if (over(serverVariance) && device.role !== "master") {
        const closerRow = await this.db.get(USERS, closer);
        const closerIsApprover = Boolean(closerRow && !closerRow.deletedAt && isApproverRole(closerRow.role));
        if (!closerIsApprover) {
          // Ditegakkan bila klien sendiri melihat selisih di atas toleransi (UI wajib minta PIN).
          // Bila hanya angka server yang melewati toleransi (beda perhitungan), shift tetap ditutup
          // agar tidak tertahan di antrean, tetapi ditandai "tanpa approval" di exception.
          varianceReview = await this.resolveActionApproval(device, {
            approvalId: input.varianceApprovalId,
            offlineApproval: input.varianceOfflineApproval,
            actions: ["closeShiftVariance", "closeShift"],
            targetId: id,
            allowOffline: true,
            required: over(clientVariance),
            forbiddenMessage: `Selisih kas di atas toleransi ${rupiah(tolerance ?? 0)} wajib PIN supervisor/manager (diverifikasi master)`,
          });
        }
      }
      const now = new Date().toISOString();
      // A close that waited in the outbox keeps the cashier's real close time (not the sync time).
      const clientClosedAt = clientEventTime(input.closedAt, Date.now(), shift.openedAt);
      const delayed = clientClosedAt !== null && Date.now() - Date.parse(clientClosedAt) > OFFLINE_GRACE_MS;
      const closed: EntityRow = {
        ...shift,
        status: "closed",
        closedAt: delayed ? clientClosedAt : now,
        serverClosedAt: now,
        needsCount: false,
        countedCash: counted,
        // Angka kas resmi dihitung server; versi klien disimpan terpisah untuk audit.
        expectedCash: server.expectedCash,
        variance: counted === null ? null : counted - server.expectedCash,
        serverCashSales: server.cashSales,
        serverCashRefunds: server.cashRefunds,
        serverCashIn: server.cashIn,
        serverCashOut: server.cashOut,
        // Rincian setor/transfer ke rekening (sudah termasuk di serverCashOut); hanya untuk laporan.
        ...(server.cashOutTransfers.length > 0 ? { serverCashOutTransfers: server.cashOutTransfers } : {}),
        clientExpectedCash: Number.isFinite(Number(input.expectedCash))
          ? Number(input.expectedCash)
          : null,
        clientVariance:
          input.variance === null || input.variance === undefined ? null : Number(input.variance),
        closedByUsername: closer,
        closedByDeviceId: device.id,
        ledgerIncomplete: input.ledgerIncomplete === true,
        forceClose: takeover,
        version: Number(shift.version ?? 1) + 1,
        updatedAt: now,
      };
      // #180: shift tertutup dan exception selisih kas tersimpan atomik.
      await inTransaction(this.db, async () => {
        await this.save(SHIFTS, closed, "update", device.id);
        await this.postToLedger(device, "shift-variance", id, closed);
        const variance = closed.variance as number | null;
        for (const exc of varianceReview.exceptions) await this.save(EXCEPTIONS, exc, "insert", device.id);
        // Toleransi belum diatur (default) → selisih cukup tercatat di shift/Z-report, tanpa exception.
        if (tolerance !== null && variance !== null && Math.abs(variance) > tolerance) {
          // E16: selisih besar wajib muncul di Pengecualian POS / Inbox Persetujuan.
          await this.save(
            EXCEPTIONS,
            this.exception(device, "cash-variance", {
              id: `exc-variance-${id}`,
              shiftId: id,
              registerCode: shift.registerCode ?? null,
              cashierUsername: shift.cashierUsername ?? null,
              closedByUsername: closer,
              expectedCash: server.expectedCash,
              countedCash: counted,
              variance,
              tolerance,
              approved: Boolean(input.varianceApprovalId || input.varianceOfflineApproval || varianceReview.reviewReasons.length),
              message: `Selisih kas ${rupiah(variance)} (toleransi ${rupiah(tolerance)}) saat tutup shift ${String(shift.registerCode ?? id)}`,
            }),
            "insert",
            device.id,
          );
        }
      });
      return closed;
    });
  }

  /** Ringkasan shift menurut master (untuk melanjutkan shift setelah storage direset). */
  async shiftSummary(id: string): Promise<Record<string, unknown>> {
    const shift = await this.db.get(SHIFTS, id);
    if (!shift || shift.deletedAt) throw new NotFoundException("Shift tidak ditemukan");
    const cash = await this.serverExpectedCash(shift);
    const sales = await this.db.find(SALES, { shiftId: id }, { includeDeleted: false });
    return {
      shift: publicShift(shift),
      ...cash,
      transactionCount: sales.filter((row) => row.status === "completed" || row.returnMode === "lines").length,
    };
  }

  async listShifts(filter: {
    status?: string;
    registerCode?: string;
    limit?: number;
    offset?: number;
  }): Promise<EntityRow[]> {
    const where: WhereClause = {};
    if (filter.status) where.status = filter.status;
    if (filter.registerCode) where.registerCode = filter.registerCode;
    const opts = { includeDeleted: true, order: "desc" as const, limit: pageLimit(filter.limit, 200), offset: filter.offset };
    const rows = await this.db.find(SHIFTS, where, opts);
    // Uncounted auto shifts are listed with the closed ones (history) but read as "needs-count".
    if (filter.status === "closed" && !filter.offset) {
      const pending = await this.db.find(SHIFTS, { ...where, status: SHIFT_NEEDS_COUNT }, { ...opts, offset: undefined });
      rows.push(...pending);
    }
    const presented = rows.map(presentShift);
    // An uncounted auto shift next to an open shift of the same cashier + register is most likely
    // the same shift recorded twice (e.g. after a failed close): flag it for review, never merge data.
    if (presented.some((row) => row.status === SHIFT_NEEDS_COUNT)) {
      const open = await this.db.find(SHIFTS, { status: "open" });
      for (const row of presented) {
        if (row.status !== SHIFT_NEEDS_COUNT) continue;
        const twin = open.find(
          (o) => o.id !== row.id && o.registerCode === row.registerCode && norm(o.cashierUsername) === norm(row.cashierUsername),
        );
        if (twin) row.possibleDuplicateOf = twin.id;
      }
    }
    return presented;
  }

  /* ── Sales ──────────────────────────────────────────────────────── */

  private async findInventoryItem(line: SaleLine): Promise<EntityRow | null> {
    const productId = typeof line.productId === "string" ? line.productId.trim() : "";
    if (productId) {
      const byId = await this.db.get(INVENTORY, productId);
      if (byId && !byId.deletedAt) return byId;
    }
    // Jalur cepat terindeks (B31): sku / barcode persis. Item lama dengan sku
    // berbeda kapitalisasi jatuh ke pemindaian penuh (jarang).
    const sku = typeof line.sku === "string" ? line.sku.trim() : "";
    for (const candidate of [sku, productId].filter(Boolean)) {
      const [bySku] = await this.db.find(INVENTORY, { sku: candidate }, { limit: 1 });
      if (bySku) return bySku;
      const [byBarcode] = await this.db.find(INVENTORY, { barcode: candidate }, { limit: 1 });
      if (byBarcode) return byBarcode;
    }
    // #169: sku/nama tanpa peduli huruf lewat indeks (sebelumnya pindai LIKE ~180 ms/baris di dalam kunci stok).
    if (this.db.lookupCaseInsensitive) {
      if (sku) {
        const hit = await this.db.lookupCaseInsensitive(INVENTORY, "sku", sku);
        if (hit) return hit;
      }
      if (productId) {
        const hit = await this.db.lookupCaseInsensitive(INVENTORY, "sku", productId);
        if (hit) return hit;
      }
      const lineName = typeof line.name === "string" ? line.name.trim() : "";
      return lineName && !sku ? await this.db.lookupCaseInsensitive(INVENTORY, "name", lineName) : null;
    }
    // Fallback terbatas (perf): jangan `db.all` seluruh katalog — cari via LIKE JSON
    // (terindeks kasar) lalu cocokkan sku/nama di hasil kecil.
    const searchHint = (sku || (typeof line.name === "string" ? line.name.trim() : "")).slice(0, 64);
    if (!searchHint) return null;
    const candidates = await this.db.find(INVENTORY, {}, { search: searchHint, limit: 80 });
    if (sku) {
      const upper = sku.toUpperCase();
      const bySku = candidates.find((row) => String(row.sku ?? "").trim().toUpperCase() === upper);
      if (bySku) return bySku;
      if (productId) {
        const byIdAsSku = candidates.find(
          (row) => String(row.sku ?? "").trim().toUpperCase() === productId.toUpperCase(),
        );
        if (byIdAsSku) return byIdAsSku;
      }
    }
    const name = typeof line.name === "string" ? line.name.trim().toLowerCase() : "";
    if (name) {
      return candidates.find((row) => String(row.name ?? "").trim().toLowerCase() === name) ?? null;
    }
    return null;
  }

  /**
   * Shift reconcile requested by a cashier PC (owner rules, sync/shift-reconcile.ts). Read-only for
   * business data: it stores the comparison report, audits it and flags differences for review.
   */
  async reconcileShift(device: AuthedDevice, shiftId: string, body: unknown): Promise<ShiftReconcileResult> {
    const request = coerceReconcileRequest(body);
    return inTransaction(this.db, () => runShiftReconcile(this.reconcilePort(device), shiftId, request));
  }

  /** PC master: recompute a stored report from current data (idempotent). */
  async recomputeShiftReconcile(device: AuthedDevice, shiftId: string): Promise<ShiftReconcileResult> {
    if (device.role !== "master") throw new ForbiddenException("Hitung ulang rekonsiliasi hanya dari PC master");
    return inTransaction(this.db, () => recomputeShiftReconcile(this.reconcilePort(device), shiftId));
  }

  /** Stored reconcile reports (read-only), newest first. */
  async listShiftReconcileReports(limit?: number): Promise<EntityRow[]> {
    const rows = await this.db.all(SHIFT_RECONCILES);
    return rows
      .filter((row) => !row.deletedAt)
      .sort((a, b) => String(b.computedAt ?? "").localeCompare(String(a.computedAt ?? "")))
      .slice(0, pageLimit(limit, 200))
      .map(({ slaveSnapshot: _snapshot, ...row }) => row);
  }

  private reconcilePort(device: AuthedDevice): ReconcilePort {
    return {
      db: this.db,
      device,
      save: (collection, row, op) => this.save(collection, row, op, device.id),
      exception: (type, detail) => this.exception(device, type, detail),
      now: () => new Date().toISOString(),
    };
  }

  /** Open / not-final auto shifts of a register (small set), optionally all registers. */
  private async liveShifts(registerCode: string | null): Promise<EntityRow[]> {
    const where: WhereClause = registerCode ? { registerCode } : {};
    const rows = [
      ...(await this.db.find(SHIFTS, { ...where, status: "open" })),
      ...(await this.db.find(SHIFTS, { ...where, status: SHIFT_NEEDS_COUNT })),
      ...(await this.db.find(SHIFTS, { ...where, status: "closed", offlineReplay: true })).filter(isUncountedAutoShift),
    ];
    return rows.filter((row) => !row.deletedAt);
  }

  /** Master shift that already stands for this cashier-PC shift id (linked earlier). */
  private async findLinkedShift(registerCode: string | null, localShiftId: string): Promise<EntityRow | null> {
    const rows = await this.liveShifts(registerCode);
    return rows.find((row) => Array.isArray(row.aliasShiftIds) && row.aliasShiftIds.map(String).includes(localShiftId)) ?? null;
  }

  /**
   * The shift this cashier already has on this register for the same period: an OPEN shift opened
   * before the receipt, else a not-final auto shift of the same business day. Only shifts this
   * device may write to (own shift, or any shift for the PC master).
   */
  private async findSameCashierShift(
    device: AuthedDevice,
    registerCode: string,
    cashierUsername: string,
    atIso: string,
    excludeId?: string,
  ): Promise<EntityRow | null> {
    const cashier = norm(cashierUsername);
    if (!cashier) return null;
    const at = Date.parse(atIso);
    const rows = (await this.liveShifts(registerCode)).filter(
      (row) =>
        String(row.id) !== excludeId &&
        norm(row.cashierUsername) === cashier &&
        (device.role === "master" || row.deviceId === device.id),
    );
    const open = rows
      .filter((row) => row.status === "open" && (!Number.isFinite(at) || Date.parse(String(row.openedAt ?? "")) <= at + 10 * 60_000))
      .sort((a, b) => String(b.openedAt ?? "").localeCompare(String(a.openedAt ?? "")));
    if (open[0]) return open[0];
    const day = businessDate(Number.isFinite(at) ? new Date(at).toISOString() : new Date().toISOString());
    return rows.find((row) => row.status !== "open" && businessDate(String(row.openedAt ?? "")) === day) ?? null;
  }

  /** Remember that a cashier-PC shift id is the same shift as `target` (no second record). */
  private async linkShiftAlias(device: AuthedDevice, target: EntityRow, localShiftId: string): Promise<EntityRow> {
    const aliases = Array.isArray(target.aliasShiftIds) ? target.aliasShiftIds.map(String) : [];
    if (aliases.includes(localShiftId)) return target;
    const now = new Date().toISOString();
    const updated: EntityRow = { ...target, aliasShiftIds: [...aliases, localShiftId], version: Number(target.version ?? 1) + 1, updatedAt: now };
    await this.save(SHIFTS, updated, "update", device.id);
    return updated;
  }

  /** Shift id from a cashier PC → the master shift (direct, linked alias, or same cashier + register). */
  private async resolveLocalShift(
    device: AuthedDevice,
    shiftId: string,
    hint: { registerCode: string | null; cashierUsername?: unknown; at?: unknown },
  ): Promise<{ shift: EntityRow | null; linkedFrom: string | null }> {
    const direct = await this.db.get(SHIFTS, shiftId);
    if (direct && !direct.deletedAt) return { shift: direct, linkedFrom: null };
    const linked = await this.findLinkedShift(hint.registerCode, shiftId);
    if (linked) return { shift: linked, linkedFrom: shiftId };
    if (!hint.registerCode) return { shift: null, linkedFrom: null };
    const same = await this.findSameCashierShift(
      device,
      hint.registerCode,
      String(hint.cashierUsername ?? ""),
      typeof hint.at === "string" ? hint.at : new Date().toISOString(),
    );
    if (!same) return { shift: null, linkedFrom: null };
    return { shift: await this.linkShiftAlias(device, same, shiftId), linkedFrom: shiftId };
  }

  /**
   * Shift untuk nota, termasuk replay offline (master mati seharian).
   * Nota yang sudah dibayar tidak ditolak hanya karena shift sudah ditutup
   * atau belum sempat terkirim — itu yang membuat transaksi kemarin hilang.
   */
  private async resolveShiftForSale(
    device: AuthedDevice,
    sale: EntityRow,
  ): Promise<{ shift: EntityRow; lateOffline: boolean; autoShift?: boolean; linkedFrom?: string | null }> {
    const shiftId = typeof sale.shiftId === "string" ? sale.shiftId.trim() : "";
    const registerCode = String(sale.registerCode ?? "").trim();
    if (!shiftId) throw new BadRequestException("Penjualan wajib terikat shift (shiftId)");
    if (!registerCode) throw new BadRequestException("registerCode wajib");
    await this.assertRegisterForDevice(device, registerCode);
    const completedAt = Date.parse(String(sale.completedAt ?? ""));
    // A cashier-PC shift id the master does not know may be the SAME shift as one the master already
    // has (e.g. a close that failed, then the PC started a new local shift): link, never duplicate.
    const resolved = await this.resolveLocalShift(device, shiftId, {
      registerCode,
      cashierUsername: sale.cashierUsername,
      at: sale.completedAt,
    });
    let shift = resolved.shift;
    let linkedFrom = resolved.linkedFrom;
    // An uncounted auto shift (possible duplicate) gives way to the cashier's open shift.
    if (shift && !linkedFrom && isUncountedAutoShift(shift)) {
      const open = await this.findSameCashierShift(device, registerCode, String(sale.cashierUsername ?? ""), String(sale.completedAt ?? ""), String(shift.id));
      if (open && open.status === "open") {
        shift = await this.linkShiftAlias(device, open, shiftId);
        linkedFrom = shiftId;
      }
    }
    if (!shift) {
      // One shift per cashier shift id (= register + cashier + period on the cashier PC); a resend
      // finds it by id. Not closed and not counted: it waits for the cashier's open / close.
      const openedAt = Number.isFinite(completedAt) ? new Date(completedAt).toISOString() : new Date().toISOString();
      const cashierDevice = device.role === "master" && typeof sale.deviceId === "string" && sale.deviceId ? sale.deviceId : device.id;
      shift = {
        ...baseFields(cashierDevice),
        id: shiftId,
        registerCode,
        deviceId: cashierDevice,
        cashierUsername: norm(sale.cashierUsername) || "kasir",
        cashierName: String(sale.cashierName ?? sale.cashierUsername ?? "Kasir"),
        openingCash: 0,
        status: SHIFT_NEEDS_COUNT,
        needsCount: true,
        openedAt,
        closedAt: null,
        offlineReplay: true,
        createdFromSaleId: typeof sale.id === "string" ? sale.id : null,
        note: "Dibuat otomatis dari nota offline — shift belum ada di master saat sinkron; perlu hitung kas",
      };
      await this.save(SHIFTS, shift, "insert", device.id);
      return { shift, lateOffline: false, autoShift: true };
    }
    if (String(shift.registerCode ?? "") !== registerCode) {
      throw new BadRequestException("registerCode tidak cocok dengan shift");
    }
    shift = await this.assertShiftOwnership(device, shift, registerCode, "Shift ini milik perangkat lain");
    if (shift.status === "open") return { shift, lateOffline: false, linkedFrom };
    // Auto-created, not counted yet: not a closed shift.
    if (isUncountedAutoShift(shift)) return { shift, lateOffline: false, linkedFrom };
    // Nota sudah dibayar di kasir. Shift yang keburu tertutup (close terkirim
    // lebih dulu, atau replay keesokan hari) tidak boleh 409 — itu yang
    // menahan satu hari penuh di slave dan membuat laporan master kosong.
    return { shift, lateOffline: true, linkedFrom };
  }

  /**
   * Approval aksi void/refund/retur yang tiba lewat outbox.
   * - approvalId master yang lewat 15 menit karena outbox tertahan (LAN/master
   *   mati) tetap diterima bila ≤12 jam, belum dipakai & cocok → ditandai review.
   * - Void dari kasir saat master tak terjangkau (PIN supervisor diverifikasi
   *   lokal, `offlineApproval`) → diterima + exception untuk ditinjau master,
   *   sama seperti diskon manual offline. Tidak lagi berakhir di antrean gagal.
   * Mengembalikan alasan review (kosong = approval master normal).
   */
  /**
   * Selama shift asal masih berjalan, koreksi nota (void/refund/retur) hanya dari register asal
   * agar laci & Z-report kasir itu konsisten. Setelah shift asal ditutup → boleh dari register mana pun.
   */
  private async assertOriginRegisterWhileOpen(
    device: AuthedDevice,
    sale: EntityRow,
    label: string,
  ): Promise<EntityRow | null> {
    const origin = typeof sale.shiftId === "string" ? await this.db.get(SHIFTS, sale.shiftId) : null;
    if (
      origin?.status === "open" &&
      device.role !== "master" &&
      sale.deviceId &&
      sale.deviceId !== device.id &&
      // Same register after a re-pair (new deviceId) is still the origin register.
      !(device.registerCode && String(sale.registerCode ?? "") === device.registerCode)
    ) {
      throw new ForbiddenException(
        `${label} nota ${String(sale.saleNo ?? "")} hanya di register asal (${String(sale.registerCode ?? "-")}) selama shift asal masih berjalan — bisa dari register mana pun setelah shift itu ditutup`,
      );
    }
    return origin ?? null;
  }

  /**
   * Drawer (shift) that pays a refund / void / line return: the shift open on the paying PC at
   * return time. The money already left the cashier's drawer, so a correction that reaches the
   * master late is never rejected because of its drawer (that dead-lettered it, leaving omzet and
   * expected cash unchanged): it stays on the requested shift even if that shift was closed
   * meanwhile (`late`, stored shift figures untouched), or falls back to the shift open on this PC.
   */
  private async resolveRefundDrawer(
    device: AuthedDevice,
    sale: EntityRow,
    requestedShiftId: string | undefined,
    label: string,
  ): Promise<{ shiftId: string | null; late: boolean; requestedShiftId: string | null }> {
    const requested = typeof requestedShiftId === "string" && requestedShiftId.trim() ? requestedShiftId.trim() : null;
    if (requested) {
      // Same shift matching as receipts: direct id, or a cashier-PC id already linked to a master shift.
      const { shift: target } = await this.resolveLocalShift(device, requested, { registerCode: device.registerCode ?? null });
      if (target) {
        await this.assertShiftOwnership(device, target, String(device.registerCode ?? ""), `Shift tujuan ${label} milik perangkat lain`);
        const late = target.status !== "open" && !isUncountedAutoShift(target);
        return { shiftId: String(target.id), late, requestedShiftId: requested };
      }
    } else if (typeof sale.shiftId === "string") {
      const own = await this.db.get(SHIFTS, sale.shiftId);
      if (own?.status === "open") return { shiftId: sale.shiftId, late: false, requestedShiftId: null };
    }
    // Requested shift unknown to the master, or no drawer sent: the shift open on this PC now.
    const open = await this.db.find(SHIFTS, { status: "open" });
    const { shift } = pickDrawerShift(open, {
      deviceId: device.id,
      at: new Date().toISOString(),
      registerCode: device.registerCode ?? null,
    });
    return { shiftId: shift ? String(shift.id) : null, late: false, requestedShiftId: requested };
  }

  /** Cash refund on a closed drawer or on no drawer: shown on Pengecualian POS (shift figures untouched). */
  private refundDrawerException(
    device: AuthedDevice,
    input: { id: string; saleId: string; saleNo: unknown; amount: number; label: string; returnId?: string },
    drawer: { shiftId: string | null; late: boolean; requestedShiftId: string | null },
  ): EntityRow {
    const target = drawer.shiftId ?? drawer.requestedShiftId;
    const message = drawer.shiftId
      ? `${input.label} tunai ${rupiah(input.amount)} nota ${String(input.saleNo ?? input.saleId)} diterima setelah shift ${drawer.shiftId} ditutup — dicatat di shift itu, hitungan kas tersimpan tidak diubah; perkiraan kas shift seharusnya berkurang ${rupiah(input.amount)}`
      : `${input.label} tunai ${rupiah(input.amount)} nota ${String(input.saleNo ?? input.saleId)} tanpa shift terbuka${target ? ` (shift ${target} tidak dikenal master)` : ""} — uang keluar laci belum tercatat di shift mana pun`;
    return this.exception(device, drawer.shiftId ? "refund-late-drawer" : "refund-no-drawer", {
      id: input.id,
      saleId: input.saleId,
      saleNo: input.saleNo ?? null,
      ...(input.returnId ? { returnId: input.returnId } : {}),
      shiftId: drawer.shiftId,
      requestedShiftId: drawer.requestedShiftId,
      amount: input.amount,
      message,
    });
  }

  private async resolveActionApproval(
    device: AuthedDevice,
    input: {
      approvalId?: string;
      offlineApproval?: { approverUsername?: unknown; reason?: unknown; approvedAt?: unknown } | null;
      actions: string[];
      targetId: string;
      allowOffline: boolean;
      forbiddenMessage: string;
      /** false = kebijakan tidak mewajibkan approval (mode longgar); approval yang dikirim tetap diverifikasi. */
      required?: boolean;
    },
  ): Promise<{ reviewReasons: string[]; exceptions: EntityRow[] }> {
    if (input.required === false && !input.approvalId && !input.offlineApproval) {
      return { reviewReasons: [], exceptions: [] };
    }
    if (input.approvalId) {
      try {
        await this.consumeApproval(input.approvalId, input.actions, input.targetId, ACTION_APPROVAL_MAX_AGE_MS);
        return { reviewReasons: [], exceptions: [] };
      } catch (error) {
        if (!(error instanceof GoneException)) throw error;
        await this.consumeApproval(input.approvalId, input.actions, input.targetId, LATE_APPROVAL_MAX_AGE_MS);
        return {
          reviewReasons: ["approval-master-terlambat-sync"],
          exceptions: [
            this.exception(device, "approval-late-sync", { targetId: input.targetId, approvalId: input.approvalId }),
          ],
        };
      }
    }
    if (device.role === "master") return { reviewReasons: [], exceptions: [] };
    const offline = input.offlineApproval;
    if (input.allowOffline && offline && typeof offline === "object") {
      const approverName = norm(String(offline.approverUsername ?? ""));
      const approver = approverName ? await this.db.get(USERS, approverName) : null;
      if (!approver || approver.deletedAt || !isApproverRole(approver.role)) {
        throw new ForbiddenException("Penyetuju offline tidak terdaftar sebagai supervisor di master");
      }
      return {
        reviewReasons: ["approval-offline-lokal"],
        exceptions: [
          this.exception(device, "action-offline-unverified", {
            targetId: input.targetId,
            actions: input.actions,
            approverUsername: approver.username,
            reason: String(offline.reason ?? ""),
            approvedAt: typeof offline.approvedAt === "string" ? offline.approvedAt : null,
          }),
        ],
      };
    }
    throw new ForbiddenException(input.forbiddenMessage);
  }

  private exception(
    device: AuthedDevice,
    type: string,
    detail: EntityRow,
  ): EntityRow {
    return {
      ...baseFields(device.id),
      type,
      deviceId: device.id,
      status: "open",
      ...detail,
    };
  }

  /**
   * Server-side Kas & Bank + Buku Besar posting (ADR-018 langkah 2). Sakelar `POS_SERVER_LEDGER_POSTING`
   * default MATI → langsung kembali tanpa membaca/menulis apa pun. Dipanggil di dalam transaksi
   * peristiwa POS-nya; error I/O membatalkan transaksi itu, sedangkan error konfigurasi akun hanya
   * mencatat exception `finance-posting-pending` (nota yang sudah dibayar tidak pernah ditolak).
   */
  private async postToLedger(
    device: AuthedDevice,
    event: "sale" | "cash-movement" | "shift-variance",
    ref: string,
    row: EntityRow,
  ): Promise<void> {
    if (!posLedgerPostingEnabled()) return;
    const deps = {
      db: this.db,
      save: (collection: string, entity: EntityRow, op: "insert" | "update") => this.save(collection, entity, op, device.id),
      originDeviceId: device.id,
      digits: (await this.settings()).currencyFractionDigits,
    };
    const outcome =
      event === "sale"
        ? await postSaleToLedger(deps, row)
        : event === "cash-movement"
          ? await postCashMovementToLedger(deps, row)
          : await postShiftVarianceToLedger(deps, row);
    if (outcome.errors.length === 0) return;
    const id = `exc-finance-posting-${event}-${ref}`;
    const prior = await this.db.get(EXCEPTIONS, id);
    const detail = {
      id,
      event,
      ref,
      errors: outcome.errors,
      message: `Posting Kas & Bank/Buku Besar ${event} ${ref} tertunda: ${outcome.errors.join("; ")}`,
    };
    if (prior) {
      await this.save(
        EXCEPTIONS,
        { ...prior, ...detail, status: "open", version: Number(prior.version ?? 1) + 1, updatedAt: new Date().toISOString() },
        "update",
        device.id,
      );
      return;
    }
    await this.save(EXCEPTIONS, this.exception(device, "finance-posting-pending", detail), "insert", device.id);
  }

  async submitSale(device: AuthedDevice, sale: EntityRow & { approvalId?: string }): Promise<EntityRow> {
    return this.exclusiveStock(() => this.submitSaleLocked(device, sale));
  }

  private async submitSaleLocked(device: AuthedDevice, sale: EntityRow): Promise<EntityRow> {
    if (!sale || !sale.registerCode || !sale.saleNo) {
      throw new BadRequestException("registerCode dan saleNo wajib");
    }
    const id = typeof sale.id === "string" && sale.id.trim() ? sale.id.trim() : randomUUID();
    const existingById = await this.db.get(SALES, id);
    const registerOf = String(sale.registerCode);
    const existingByNo = existingById
      ? null
      : ((
          await this.db.find(
            SALES,
            { registerCode: registerOf, saleNo: String(sale.saleNo) },
            { includeDeleted: true, limit: 1 },
          )
        )[0] ?? null);
    // Id atau struk yang sama sudah di master → jangan timpa (konflik). Nota baru tetap masuk.
    const decision = decideIncomingNote(existingById, existingByNo, sale);
    if (decision === "keep-existing") {
      const kept = (existingById ?? existingByNo) as EntityRow;
      // Dedup by id: same receipt → nothing written. Different content → keep the master's row
      // and record the conflict once for review (never overwrite).
      const differs =
        existingById &&
        (![String(existingById.shiftId ?? ""), String(existingById.localShiftId ?? "")].includes(String(sale.shiftId ?? "")) ||
          Math.abs((Number(existingById.total) || 0) - (Number(sale.total) || 0)) >= 0.005);
      if (differs && !(await this.db.get(EXCEPTIONS, `exc-conflict-sale-${id}`))) {
        await this.save(
          EXCEPTIONS,
          this.exception(device, "late-item-conflict", {
            id: `exc-conflict-sale-${id}`,
            saleId: id,
            saleNo: existingById.saleNo ?? sale.saleNo ?? null,
            shiftId: existingById.shiftId ?? null,
            incomingShiftId: sale.shiftId ?? null,
            existing: { shiftId: existingById.shiftId, total: existingById.total },
            incoming: { shiftId: sale.shiftId ?? null, total: sale.total ?? null, deviceId: device.id },
            message: `Nota ${String(existingById.saleNo ?? id)} dikirim lagi dengan isi berbeda — data master tidak ditimpa, perlu ditinjau`,
          }),
          "insert",
          device.id,
        );
      }
      return kept;
    }
    const status = (sale.status as string) || "completed";
    if (status !== "completed") {
      throw new BadRequestException(
        "Penjualan baru harus berstatus completed; void/refund lewat /pos/sales/:id/status",
      );
    }
    // Nomor struk ganda (mis. urutan lokal ter-reset setelah reinstall) TIDAK boleh
    // membuat transaksi yang sudah dibayar hilang ke dead-letter (B18): terima dengan
    // nomor bersufiks, simpan nomor asli, dan tandai untuk ditinjau.
    const isTaken = async (saleNo: string) =>
      (await this.db.count(SALES, { registerCode: registerOf, saleNo }, { includeDeleted: true })) > 0;
    let duplicateOf: string | null = null;
    if (decision === "accept-renumbered") {
      duplicateOf = String(sale.saleNo);
      const tag = id.replace(/[^A-Za-z0-9]/g, "").slice(-4).toUpperCase() || "X";
      let candidate = `${duplicateOf}-D${tag}`;
      for (let n = 2; await isTaken(candidate); n += 1) candidate = `${duplicateOf}-D${tag}${n}`;
      sale = { ...sale, saleNo: candidate, originalSaleNo: duplicateOf };
    }
    const resolvedShift = await this.resolveShiftForSale(device, sale);
    const shift = resolvedShift.shift;
    const settings = await this.settings();
    const digits = settings.currencyFractionDigits;
    const rawLines = Array.isArray(sale.lines) ? (sale.lines as SaleLine[]) : [];
    if (rawLines.length === 0) throw new BadRequestException("Penjualan tanpa baris item");

    const now = Date.now();
    const completedAt = Date.parse(String(sale.completedAt ?? ""));
    const delayed = Number.isFinite(completedAt) && now - completedAt > OFFLINE_GRACE_MS;
    const reviewReasons: string[] = [];
    const exceptions: EntityRow[] = [];
    if (resolvedShift.linkedFrom) {
      // Offline receipt of a cashier-PC shift that is the same as this master shift: late + reference.
      reviewReasons.push(`nota-ditautkan-ke-shift-terbuka:${resolvedShift.linkedFrom}`);
      const excId = `exc-linked-${resolvedShift.linkedFrom}`;
      if (!(await this.db.get(EXCEPTIONS, excId))) {
        exceptions.push(
          this.exception(device, "offline-sale-linked", {
            id: excId,
            saleId: id,
            saleNo: sale.saleNo,
            shiftId: shift.id,
            localShiftId: resolvedShift.linkedFrom,
            registerCode: sale.registerCode ?? null,
            message: `Nota offline dari shift kasir ${resolvedShift.linkedFrom} ditautkan ke shift ${String(shift.id)} (kasir + register + periode sama) — tidak dibuat shift baru`,
          }),
        );
      }
    }
    if (resolvedShift.autoShift) {
      exceptions.push(
        this.exception(device, "auto-shift-needs-count", {
          id: `exc-auto-shift-${String(shift.id)}`,
          shiftId: shift.id,
          registerCode: sale.registerCode ?? null,
          cashierUsername: shift.cashierUsername ?? null,
          message: `Shift ${String(shift.id)} dibuat otomatis dari nota offline (kas awal belum diketahui) — perlu hitung kas, bukan dianggap tutup`,
        }),
      );
    }
    if (resolvedShift.lateOffline) {
      reviewReasons.push("nota-offline-shift-sudah-tutup");
      exceptions.push(
        this.exception(device, "offline-sale-after-shift-close", {
          saleId: id,
          saleNo: sale.saleNo,
          shiftId: shift.id,
          registerCode: sale.registerCode ?? null,
          completedAt: String(sale.completedAt ?? ""),
          message:
            "Nota ini terjadi saat PC master mati dan baru masuk setelah shift ditutup. Penjualan tetap dicatat.",
        }),
      );
    }
    // R10: jam kasir jauh di depan master → tanggal bisnis transaksi bisa salah; tandai untuk ditinjau.
    const aheadMs = Number.isFinite(completedAt) ? completedAt - now : 0;
    if (aheadMs > CLOCK_AHEAD_REVIEW_MS) {
      reviewReasons.push("jam-kasir-maju");
      exceptions.push(
        this.exception(device, "clock-skew", {
          saleId: id,
          saleNo: sale.saleNo,
          registerCode: sale.registerCode ?? null,
          deviceTime: String(sale.completedAt ?? ""),
          masterTime: new Date(now).toISOString(),
          aheadMinutes: Math.round(aheadMs / 60_000),
          message: `Jam perangkat kasir ${Math.round(aheadMs / 60_000)} menit lebih cepat dari PC master saat transaksi ${String(sale.saleNo)}`,
        }),
      );
    }
    if (duplicateOf) {
      reviewReasons.push(`nomor-struk-ganda:${duplicateOf}`);
      exceptions.push(
        this.exception(device, "duplicate-sale-no", {
          saleId: id,
          originalSaleNo: duplicateOf,
          assignedSaleNo: sale.saleNo,
        }),
      );
    }

    type Checked = { line: SaleLine; item: EntityRow; baseQty: number };
    type PendingApproval = { approvalId: string; actions: string[]; targetId: string };
    const checked: Checked[] = [];
    /** P2 #25: kumpulkan dulu; konsumsi setelah seluruh payload valid. */
    const pendingApprovals: PendingApproval[] = [];
    let subtotal = 0;
    let itemCount = 0;
    for (const raw of rawLines) {
      if (!raw || typeof raw !== "object") throw new BadRequestException("Baris penjualan tidak valid");
      const qty = Number(raw.quantity);
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new BadRequestException(`Qty tidak valid untuk ${String(raw.name ?? raw.sku ?? "item")}`);
      }
      const item = await this.findInventoryItem(raw);
      if (!item) {
        throw new UnprocessableEntityException(
          `Item ${String(raw.name ?? raw.sku ?? raw.productId ?? "?")} tidak dikenal di Item Master`,
        );
      }
      const unit = resolveUnit(item, raw.unit);
      if (!unit) {
        throw new BadRequestException(
          `Satuan "${String(raw.unit)}" tidak terdaftar untuk ${String(item.name ?? item.id)}`,
        );
      }
      const unitPrice = Number(raw.unitPrice ?? raw.price);
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new BadRequestException(`Harga tidak valid untuk ${String(item.name)}`);
      }
      const expectedLineTotal = qty * unitPrice;
      const clientLineTotal = raw.lineTotal === undefined ? expectedLineTotal : Number(raw.lineTotal);
      if (!Number.isFinite(clientLineTotal) || !nearlyEqual(clientLineTotal, expectedLineTotal)) {
        throw new UnprocessableEntityException(
          `Total baris ${String(item.name)} tidak sama dengan qty × harga`,
        );
      }
      const masterPrice = unit.unitPrice;
      if (unitPrice < masterPrice - 0.5) {
        const override =
          raw.priceOverride && typeof raw.priceOverride === "object"
            ? (raw.priceOverride as Record<string, unknown>)
            : null;
        const approvalId = typeof override?.approvalId === "string" ? override.approvalId : "";
        if (approvalId) {
          const targetId = `${String(raw.productId ?? "")}::${String(raw.unit ?? "")}`;
          try {
            await this.validateApproval(
              approvalId,
              ["manualDiscount", "priceOverride"],
              targetId,
              LATE_APPROVAL_MAX_AGE_MS,
              id,
            );
            pendingApprovals.push({
              approvalId,
              actions: ["manualDiscount", "priceOverride"],
              targetId,
            });
          } catch (error) {
            throw new UnprocessableEntityException(
              `Approval override harga ${String(item.name)} tidak valid: ${error instanceof Error ? error.message : "?"}`,
            );
          }
        } else if (override) {
          reviewReasons.push(`override-harga-tanpa-approval-master:${String(item.id)}`);
          exceptions.push(
            this.exception(device, "price-override-unverified", {
              saleId: id,
              productId: item.id,
              unit: unit.unit,
              unitPrice,
              masterPrice,
              approvalSource: override.source ?? null,
              approverUsername: override.approverUsername ?? null,
            }),
          );
        } else if (matchesRecentPrice(item, raw.unit, unitPrice, completedAt) !== null) {
          // Cache harga slave basi (harga baru saja diubah di master): nota sudah dibayar,
          // terima + tandai untuk ditinjau, jangan 422 (dead letter = nota hilang).
          reviewReasons.push(`harga-lama-cache-slave:${String(item.id)}`);
          exceptions.push(
            this.exception(device, "price-stale-cache", {
              saleId: id,
              productId: item.id,
              unit: unit.unit,
              unitPrice,
              masterPrice,
              previousPrice: matchesRecentPrice(item, raw.unit, unitPrice, completedAt),
            }),
          );
        } else {
          // Pelanggan sudah bayar. 422 memasukkan nota ke dead-letter dan
          // laporan master tetap 0 untuk hari itu (harga slave basi > 30 menit).
          reviewReasons.push(
            delayed
              ? `harga-di-bawah-master-offline:${String(item.id)}`
              : `harga-di-bawah-master:${String(item.id)}`,
          );
          exceptions.push(
            this.exception(device, delayed ? "price-below-master-offline" : "price-below-master", {
              saleId: id,
              productId: item.id,
              unit: unit.unit,
              unitPrice,
              masterPrice,
            }),
          );
        }
      }
      const baseQty = qty * unit.factor;
      subtotal += expectedLineTotal;
      itemCount += qty;
      checked.push({
        item,
        baseQty,
        line: {
          ...raw,
          inventoryId: String(item.id),
          unit: unit.unit,
          quantity: qty,
          // Qty dasar dihitung server dari konversi master (abaikan klaim klien).
          baseQuantity: baseQty,
          unitPrice,
          // FIFO cost is set below when the stock is drawn; client/average costs are ignored.
          unitCost: 0,
          lineTotal: roundTo(expectedLineTotal, Math.max(digits, 2)),
          masterUnitPrice: masterPrice,
        },
      });
    }

    subtotal = roundTo(subtotal, Math.max(digits, 2));
    const discount = Number(sale.discount ?? 0) || 0;
    if (discount < 0 || discount > subtotal + 0.5) {
      throw new UnprocessableEntityException("Diskon tidak valid (negatif atau melebihi subtotal)");
    }
    const promoDiscount = Math.max(0, Number(sale.promoDiscount ?? 0) || 0);
    const pointsValue = Math.max(0, Number(sale.pointsRedeemValue ?? 0) || 0);
    const manualDiscount = discount - promoDiscount - pointsValue;
    // #186: promo / points discounts bypass manual-discount approval, so the master must at least
    // confirm they refer to a real promo and member; otherwise flag the sale for review.
    if (promoDiscount > 0.5) {
      const promoId = typeof sale.promoId === "string" ? sale.promoId.trim() : "";
      const promo = promoId ? await this.db.get("promos", promoId) : null;
      if (!promo || promo.deletedAt || promo.active === false) {
        reviewReasons.push("promo-tidak-terverifikasi");
        exceptions.push(this.exception(device, "promo-unverified", { saleId: id, promoId: promoId || null, amount: promoDiscount }));
      } else {
        // #197: `usedCount` is a per-device counter that loses increments across devices, so the
        // quota is enforced from the sales themselves (voided/refunded sales release their use).
        const limit = Math.floor(Number(promo.usageLimit ?? 0) || 0);
        if (limit > 0) {
          const used = await this.db.count(SALES, { promoId, status: "completed" }, { includeDeleted: false });
          // A retry of the same sale must not count itself.
          const self = await this.db.get(SALES, id);
          const others = self && self.promoId === promoId && String(self.status ?? "completed") === "completed" ? used - 1 : used;
          if (others >= limit) {
            reviewReasons.push("promo-kuota-terlampaui");
            exceptions.push(this.exception(device, "promo-quota-exceeded", { saleId: id, promoId, usageLimit: limit, used: others, amount: promoDiscount }));
          }
        }
      }
    }
    if (pointsValue > 0.5) {
      const memberId = typeof sale.memberId === "string" ? sale.memberId.trim() : "";
      const member = memberId ? await this.db.get("members", memberId) : null;
      const redeemed = Number(sale.pointsRedeemed ?? 0) || 0;
      if (!member || member.deletedAt || !(redeemed > 0)) {
        reviewReasons.push("poin-tidak-terverifikasi");
        exceptions.push(this.exception(device, "points-unverified", { saleId: id, memberId: memberId || null, pointsRedeemed: redeemed, amount: pointsValue }));
      }
    }
    if (manualDiscount > 0.5) {
      const marker =
        sale.discountApproval && typeof sale.discountApproval === "object"
          ? (sale.discountApproval as Record<string, unknown>)
          : null;
      const approvalId = typeof marker?.approvalId === "string" ? marker.approvalId : "";
      if (approvalId) {
        const targetId = String(marker?.targetId ?? sale.shiftId ?? "");
        try {
          await this.validateApproval(
            approvalId,
            ["manualDiscount"],
            targetId,
            LATE_APPROVAL_MAX_AGE_MS,
            id,
          );
          pendingApprovals.push({ approvalId, actions: ["manualDiscount"], targetId });
        } catch (error) {
          throw new UnprocessableEntityException(
            `Approval diskon manual tidak valid: ${error instanceof Error ? error.message : "?"}`,
          );
        }
      } else {
        reviewReasons.push("diskon-manual-tanpa-approval-master");
        exceptions.push(
          this.exception(device, "manual-discount-unverified", {
            saleId: id,
            amount: manualDiscount,
            approvalSource: marker?.source ?? null,
            approverUsername: marker?.approverUsername ?? null,
          }),
        );
      }
    }
    const taxable = Math.max(0, subtotal - discount);
    const tax = Number(sale.tax ?? 0) || 0;
    if (tax < 0 || tax > taxable + 0.5) {
      throw new UnprocessableEntityException("Pajak tidak valid");
    }
    const computedTotal = taxable + tax;
    const clientTotal = Number(sale.total);
    if (!Number.isFinite(clientTotal) || !nearlyEqual(clientTotal, computedTotal)) {
      throw new UnprocessableEntityException(
        `Total (${String(sale.total)}) tidak sesuai perhitungan server (${roundTo(computedTotal, digits)})`,
      );
    }
    const total = roundTo(computedTotal, digits);
    const paymentMethod = String(sale.paymentMethod ?? "cash");
    let tendered = Number(sale.tendered ?? total);
    if (!Number.isFinite(tendered)) tendered = total;
    if (paymentMethod === "cash" && tendered + 0.5 < total) {
      throw new UnprocessableEntityException("Uang diterima kurang dari total");
    }
    const change = paymentMethod === "cash" ? roundTo(Math.max(0, tendered - total), digits) : 0;

    // P2 #25: konsumsi approval hanya setelah seluruh payload lolos (terikat saleId).
    for (const pending of pendingApprovals) {
      await this.consumeApproval(
        pending.approvalId,
        pending.actions,
        pending.targetId,
        LATE_APPROVAL_MAX_AGE_MS,
        id,
      );
    }

    // Potong stok (SoT master). Tanpa izin stok negatif: berhenti di 0 dan catat selisih.
    // Klaim ledger pending sebelum writeStock agar retry setelah gagal simpan nota
    // tidak memotong stok dua kali (#21).
    // #126: seluruh potong stok + movement + nota + exception dalam SATU transaksi (satu fsync, atomik).
    const saleDay = businessDate(typeof sale.completedAt === "string" ? sale.completedAt : new Date().toISOString());
    return inTransaction(this.db, async () => {
      const finalLines: SaleLine[] = [];
      for (const { line, item, baseQty } of checked) {
        const movementId = `pos-${id}-${finalLines.length}`;
        const priorLedger = await this.db.get(STOCK_LEDGER, movementId);
        const priorMovement = priorLedger ? null : await this.db.get(STOCK_MOVEMENTS, movementId);
        if (priorLedger || priorMovement) {
          const deducted = priorMovement
            ? Number(priorMovement.quantity ?? 0) || 0
            : Math.abs(Number(priorLedger!.delta ?? 0)) || 0;
          if (
            priorLedger &&
            (priorLedger.status === "pending" || priorLedger.status === "pending-pos") &&
            deducted > 0
          ) {
            const fresh = (await this.db.get(INVENTORY, String(item.id))) ?? item;
            const before = Number(priorLedger.before ?? fresh.quantity ?? 0) || 0;
            const after = Number(priorLedger.after ?? before - deducted);
            const current = Number(fresh.quantity ?? 0) || 0;
            if (current === before) await this.writeStock(fresh, after, device.id);
            const fifo = await this.fifoApplyEffect({
              item: fresh,
              qtyBefore: before,
              delta: -deducted,
              type: "sales_out",
              movementId,
              ref: String(sale.saleNo ?? id),
              source: id,
              at: saleDay,
              deviceId: device.id,
            });
            await this.postPosMovement(device.id, {
              id: movementId,
              type: "sales_out",
              item: fresh,
              quantity: deducted,
              before,
              after,
              unit: String(line.baseUnit ?? fresh.unit ?? "pcs"),
              refNumber: String(sale.saleNo ?? id),
              at: typeof sale.completedAt === "string" ? sale.completedAt : undefined,
              notes: `Penjualan POS ${String(sale.saleNo ?? id)} (${String(sale.cashierUsername ?? "-")})`,
            });
            finalLines.push(withFifoCost(line, deducted, fifo.draws));
            continue;
          }
          // Stock already drawn by an earlier attempt whose cost is not known: no layer is consumed
          // again; COGS stays 0 and the sale is flagged so the owner can check it.
          const knownDraws = Array.isArray(priorLedger?.fifoDraws) ? (priorLedger!.fifoDraws as FifoDraw[]) : [];
          if (knownDraws.length === 0 && deducted > 0) reviewReasons.push(`hpp-fifo-tidak-diketahui:${String(item.id)}`);
          finalLines.push(withFifoCost(line, deducted, knownDraws));
          continue;
        }

        const fresh = (await this.db.get(INVENTORY, String(item.id))) ?? item;
        const current = Number(fresh.quantity ?? 0) || 0;
        let deducted = baseQty;
        let nextQty = current - baseQty;
        let shortBaseQty = 0;
        if (nextQty < 0) {
          // E09: stok sistem kurang dari yang terjual — selalu jadi exception untuk ditinjau.
          if (!settings.allowNegativeStock) {
            deducted = Math.max(0, current);
            nextQty = current - deducted;
            shortBaseQty = baseQty - deducted;
          }
          reviewReasons.push(`stok-kurang:${String(item.id)}`);
          exceptions.push(
            this.exception(device, "stock-shortage", {
              saleId: id,
              saleNo: sale.saleNo ?? null,
              productId: item.id,
              name: item.name ?? null,
              requestedBaseQty: baseQty,
              availableBaseQty: Math.max(0, current),
              shortBy: baseQty - Math.max(0, current),
              recordedNegative: nextQty < 0,
            }),
          );
        }
        if (deducted > 0 || nextQty !== current) {
          const now = new Date().toISOString();
          await this.db.put(STOCK_LEDGER, {
            id: movementId,
            createdAt: now,
            updatedAt: now,
            version: 1,
            deletedAt: null,
            originDeviceId: device.id,
            itemId: String(fresh.id),
            type: "sales_out",
            delta: -deducted,
            refNumber: String(sale.saleNo ?? id),
            status: "pending-pos",
            before: current,
            after: nextQty,
          });
          await this.writeStock(fresh, nextQty, device.id);
        }
        // FIFO: the units drawn are costed at their layers' actual purchase cost.
        const fifo =
          deducted !== 0
            ? await this.fifoApplyEffect({
                item: fresh,
                qtyBefore: current,
                delta: -deducted,
                type: "sales_out",
                movementId,
                ref: String(sale.saleNo ?? id),
                source: id,
                at: saleDay,
                deviceId: device.id,
              })
            : { value: 0, draws: [] as FifoDraw[] };
        if (deducted > 0) {
          // E10: penjualan tercatat di kartu stok (sudah diterapkan → tandai di ledger).
          await this.postPosMovement(device.id, {
            id: movementId,
            type: "sales_out",
            item: fresh,
            quantity: deducted,
            before: current,
            after: nextQty,
            unit: String(line.baseUnit ?? fresh.unit ?? "pcs"),
            refNumber: String(sale.saleNo ?? id),
            at: typeof sale.completedAt === "string" ? sale.completedAt : undefined,
            notes: `Penjualan POS ${String(sale.saleNo ?? id)} (${String(sale.cashierUsername ?? "-")})`,
          });
        }
        if (shortBaseQty > 0) {
          // B5: the shortfall left no layer; cost it at the last known FIFO cost and flag it.
          const estimateCost = await this.fifoLastKnownCost(fresh, nextQty, saleDay);
          reviewReasons.push(`hpp-estimasi:${String(item.id)}`);
          if (!(estimateCost > 0)) reviewReasons.push(`hpp-tidak-diketahui:${String(item.id)}`);
          finalLines.push(withFifoCost(line, deducted, fifo.draws, { baseQty: shortBaseQty, unitCost: estimateCost }));
          continue;
        }
        finalLines.push(withFifoCost(line, deducted, fifo.draws));
      }

      const stored: EntityRow = {
        ...baseFields(device.id),
        ...sale,
        id,
        lines: finalLines,
        subtotal,
        discount: roundTo(discount, Math.max(digits, 2)),
        tax: roundTo(tax, Math.max(digits, 2)),
        total,
        tendered,
        change,
        itemCount,
        shiftId: shift.id,
        deviceId: device.id,
        originDeviceId: device.id,
        status: "completed",
        // Line unitCost = FIFO actual cost (owner policy); the client reconciles COGS from it.
        costMethod: "fifo",
        serverReceivedAt: new Date().toISOString(),
        reviewRequired: reviewReasons.length > 0,
        reviewReasons,
        // Late receipt: stays on its own shift, flagged with the origin shift.
        ...(resolvedShift.lateOffline
          ? { late: true, lateAfterShiftClose: true, originShiftId: shift.id, shiftClosedAt: shift.closedAt ?? null }
          : {}),
        ...(resolvedShift.linkedFrom ? { late: true, localShiftId: resolvedShift.linkedFrom, originShiftId: shift.id } : {}),
      };
      delete (stored as Record<string, unknown>).approvalId;
      // Klien jarak jauh tidak lagi menulis member/voucher sendiri: master menerapkannya dari payload nota,
      // sekali per nota (kiriman ulang berhenti di dedup di atas). PC master mengurus efek notanya lewat UI-nya.
      const voucherPromo = (stored as Record<string, unknown>).issuedVoucherPromo;
      delete (stored as Record<string, unknown>).issuedVoucherPromo;
      if (device.role !== "master") {
        const at = new Date().toISOString();
        const saveRow = (collection: string, row: EntityRow, op: "insert" | "update") => this.save(collection, row, op, device.id);
        const effect = await applySaleToMemberOnMaster(this.db, saveRow, stored, at);
        if (effect) stored.memberEffect = effect;
        await upsertIssuedVoucherOnMaster(this.db, saveRow, voucherPromo, baseFields(device.id), at);
      }
      await this.save(SALES, stored, "insert", device.id);
      for (const ex of exceptions) await this.save(EXCEPTIONS, ex, "insert", device.id);
      await this.postToLedger(device, "sale", String(stored.saleNo ?? id), stored);
      return stored;
    });
  }

  /**
   * Impor arsip penjualan (migrasi / laporan) ke Nest **tanpa** potong stok dan
   * tanpa shift terbuka. Hanya perangkat master — agar slave bisa hydrate omzet
   * sama dengan master tanpa double-cut inventory.
   */
  async importArchiveSale(device: AuthedDevice, sale: EntityRow): Promise<EntityRow> {
    if (device.role !== "master") {
      throw new ForbiddenException("Impor arsip penjualan hanya dari PC master");
    }
    if (!sale || !sale.saleNo) {
      throw new BadRequestException("saleNo wajib");
    }
    const id = typeof sale.id === "string" && sale.id.trim() ? sale.id.trim() : randomUUID();
    const existingById = await this.db.get(SALES, id);
    if (existingById) return existingById;
    const registerCode = String(sale.registerCode ?? "MIG").trim() || "MIG";
    const saleNo = String(sale.saleNo);
    const dup = await this.db.find(SALES, { registerCode, saleNo }, { includeDeleted: true, limit: 1 });
    if (dup.length > 0) return dup[0];

    const rawLines = Array.isArray(sale.lines) ? (sale.lines as SaleLine[]) : [];
    if (rawLines.length === 0) throw new BadRequestException("Penjualan tanpa baris item");
    const settings = await this.settings();
    const digits = settings.currencyFractionDigits;
    const lineCost = await this.lineCostResolver();
    const finalLines: SaleLine[] = [];
    let subtotal = 0;
    let itemCount = 0;
    for (const raw of rawLines) {
      if (!raw || typeof raw !== "object") continue;
      const qty = Number(raw.quantity);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const unitPrice = Number(raw.unitPrice ?? raw.price) || 0;
      const lineTotal =
        Number.isFinite(Number(raw.lineTotal)) && Number(raw.lineTotal) >= 0
          ? Number(raw.lineTotal)
          : qty * unitPrice;
      const item = await this.findInventoryItem(raw);
      const inventoryId = item
        ? String(item.id)
        : raw.inventoryId != null
          ? String(raw.inventoryId)
          : raw.productId != null
            ? String(raw.productId)
            : undefined
      const unitName = String(raw.unit ?? item?.unit ?? "pcs");
      const factor = item ? (resolveUnit(item, unitName)?.factor ?? 1) : 1;
      finalLines.push({
        ...raw,
        ...(inventoryId ? { inventoryId } : {}),
        quantity: qty,
        unit: unitName,
        baseQuantity: Number(raw.baseQuantity) || qty,
        unitPrice,
        unitCost: saleLineUnitCost(
          raw.unitCost,
          item ? await lineCost({ id: String(item.id ?? ""), sku: String(item.sku ?? "") }) : 0,
          factor,
        ),
        lineTotal: roundTo(lineTotal, Math.max(digits, 2)),
        stockDeducted: 0,
      });
      subtotal += lineTotal;
      itemCount += qty;
    }
    if (finalLines.length === 0) throw new BadRequestException("Tidak ada baris valid");
    subtotal = roundTo(subtotal, Math.max(digits, 2));
    const discount = Math.max(0, Number(sale.discount ?? 0) || 0);
    const tax = Math.max(0, Number(sale.tax ?? 0) || 0);
    const total =
      Number.isFinite(Number(sale.total)) && Number(sale.total) >= 0
        ? roundTo(Number(sale.total), digits)
        : roundTo(Math.max(0, subtotal - discount) + tax, digits);
    const tendered = Math.max(0, Number(sale.tendered ?? total) || total);
    const change = Math.max(0, Number(sale.change ?? 0) || 0);

    const stored: EntityRow = {
      ...baseFields(device.id),
      ...sale,
      id,
      registerCode,
      saleNo,
      lines: finalLines,
      subtotal,
      discount: roundTo(discount, Math.max(digits, 2)),
      tax: roundTo(tax, Math.max(digits, 2)),
      total,
      tendered,
      change,
      itemCount,
      shiftId: typeof sale.shiftId === "string" ? sale.shiftId : null,
      deviceId: device.id,
      originDeviceId: device.id,
      status: "completed",
      archive: true,
      stockEffect: "none",
      serverReceivedAt: new Date().toISOString(),
      reviewRequired: true,
      reviewReasons: ["migration-archive"],
    };
    delete (stored as Record<string, unknown>).approvalId;
    await this.save(SALES, stored, "insert", device.id);
    return stored;
  }

  /** Batch impor arsip (maks 100) — idempoten per id/saleNo. */
  async importArchiveSalesBatch(
    device: AuthedDevice,
    sales: EntityRow[],
  ): Promise<{ ok: number; failed: number; errors: string[] }> {
    if (device.role !== "master") {
      throw new ForbiddenException("Impor arsip penjualan hanya dari PC master");
    }
    const list = Array.isArray(sales) ? sales.slice(0, 100) : [];
    let ok = 0;
    let failed = 0;
    const errors: string[] = [];
    for (const sale of list) {
      try {
        await this.importArchiveSale(device, sale ?? {});
        ok += 1;
      } catch (error) {
        failed += 1;
        if (errors.length < 8) {
          errors.push(error instanceof Error ? error.message : String(error));
        }
      }
    }
    return { ok, failed, errors };
  }

  /**
   * E06: terapkan baris `stock_movements` BARU (GR/penyesuaian/opname/produksi/
   * pengiriman SO) sebagai delta ke qty Item Master. Tepat sekali per id mutasi
   * (`_stock_ledger`), diserialkan dengan penjualan POS (antrian yang sama).
   * Item belum ada di master → dilewati: item baru dibuat dengan qty lokal klien.
   */
  async applyStockMovement(
    row: EntityRow,
    deviceId: string,
  ): Promise<{ applied: boolean; reason?: string; quantity?: number }> {
    const effect = stockDeltaOf(row);
    if (!effect) return { applied: false, reason: "no-stock-effect" };
    const movementId = String(row.id ?? "");
    if (!movementId) return { applied: false, reason: "no-id" };
    return this.exclusiveStock(async () => {
      const existingLedger = await this.db.get(STOCK_LEDGER, movementId);
      const now = new Date().toISOString();
      // Sudah selesai / dilewati / dicatat POS → jangan sentuh stok lagi.
      if (
        existingLedger &&
        existingLedger.status !== "pending" &&
        existingLedger.status !== "pending-pos"
      ) {
        return { applied: false, reason: "already-applied" };
      }
      const item = await this.db.get(INVENTORY, effect.itemId);
      const baseLedger: EntityRow = {
        id: movementId,
        createdAt: typeof existingLedger?.createdAt === "string" ? existingLedger.createdAt : now,
        updatedAt: now,
        version: 1,
        deletedAt: null,
        originDeviceId: deviceId,
        itemId: effect.itemId,
        type: effect.type,
        delta: effect.delta,
        refNumber: row.refNumber ?? null,
      };
      if (!item || item.deletedAt) {
        await this.db.put(STOCK_LEDGER, { ...baseLedger, status: "skipped", reason: "item-not-found" });
        return { applied: false, reason: "item-not-found" };
      }
      // Klaim idempoten dulu (pending), baru tulis stok, lalu applied — agar retry
      // setelah crash tidak meng-ACK tanpa efek (#23) dan tidak memotong dua kali.
      const before =
        existingLedger && Number.isFinite(Number(existingLedger.before))
          ? Number(existingLedger.before)
          : Number(item.quantity ?? 0) || 0;
      const after =
        existingLedger && Number.isFinite(Number(existingLedger.after))
          ? Number(existingLedger.after)
          : before + effect.delta;
      if (!existingLedger) {
        await this.db.put(STOCK_LEDGER, { ...baseLedger, status: "pending", before, after });
      }
      const current = Number(item.quantity ?? 0) || 0;
      if (current === before) {
        await this.writeStock(item, after, deviceId);
      } else if (current !== after) {
        // Stok sudah berubah di luar mutasi ini — jangan dobel-apply.
        await this.db.put(STOCK_LEDGER, {
          ...baseLedger,
          status: "skipped",
          reason: "stock-diverged",
          before,
          after,
          observed: current,
        });
        // #188: make the unapplied movement visible in POS exceptions (once per movement) so the
        // owner can adjust stock; it cannot be re-applied safely because we do not know whether
        // the earlier attempt already wrote the stock.
        const excId = `exc-stock-diverged-${movementId}`;
        if (!(await this.db.get(EXCEPTIONS, excId))) {
          await this.save(
            EXCEPTIONS,
            this.exception({ id: deviceId } as AuthedDevice, "stock-diverged", {
              id: excId,
              movementId,
              itemId: effect.itemId,
              movementType: effect.type,
              delta: effect.delta,
              expectedBefore: before,
              expectedAfter: after,
              observed: current,
              refNumber: row.refNumber ?? null,
              message: `Mutasi stok ${String(row.refNumber ?? movementId)} tidak diterapkan: stok berubah sebelum mutasi selesai (diharapkan ${before} atau ${after}, kini ${current}). Cek dan sesuaikan stok ${String(row.name ?? effect.itemId)}.`,
            }),
            "insert",
            deviceId,
          );
        }
        return { applied: false, reason: "stock-diverged", quantity: current };
      }
      // FIFO layers move with the stock; the layer write and the "applied" mark are atomic so a
      // retry never consumes/adds a layer twice (a crash before this point leaves status pending).
      await inTransaction(this.db, async () => {
        const unitCostRaw = row.unitCost;
        const fifo = await this.fifoApplyEffect({
          item,
          qtyBefore: before,
          delta: effect.delta,
          type: effect.type,
          movementId,
          ref: String(row.refNumber ?? ""),
          source: String(row.transferId ?? ""),
          at: String(row.date ?? "").slice(0, 10) || businessDate(now),
          unitCost: unitCostRaw === undefined || unitCostRaw === null || unitCostRaw === "" ? undefined : Number(unitCostRaw),
          deviceId,
        });
        await this.db.put(STOCK_LEDGER, {
          ...baseLedger,
          status: "applied",
          before,
          after,
          fifoValue: fifo.value,
          ...(fifo.draws.length > 0 ? { fifoDraws: fifo.draws } : {}),
          ...(fifo.deficitCorrection !== 0 ? { fifoDeficitCorrection: fifo.deficitCorrection } : {}),
        });
      });
      return { applied: true, quantity: after };
    });
  }

  /**
   * FIFO cost of back-office stock movements (SO delivery, stock count, manual adjustment): the
   * client sends the movement rows it just recorded; each is applied exactly once (same ledger as
   * the sync push, whichever arrives first) and the signed inventory value it moved is returned.
   * `value` null = applied before FIFO existed (no cost recorded).
   */
  async fifoApplyMovements(
    rows: EntityRow[],
    deviceId: string,
  ): Promise<Array<{ id: string; status: string; value: number | null; deficitCorrection: number }>> {
    const out: Array<{ id: string; status: string; value: number | null; deficitCorrection: number }> = [];
    for (const row of rows.slice(0, 500)) {
      const id = String(row?.id ?? "");
      if (!id) continue;
      const result = await this.applyStockMovement({ ...row, _kind: "movement" }, deviceId);
      const ledger = await this.db.get(STOCK_LEDGER, id);
      const status = result.applied ? "applied" : String(result.reason ?? ledger?.status ?? "unknown");
      const raw = ledger?.fifoValue;
      const value =
        ledger && (ledger.status === "applied" || ledger.status === "applied-by-pos") && raw !== undefined && raw !== null
          ? Number(raw) || 0
          : ledger && ledger.status === "skipped"
            ? 0
            : result.reason === "no-stock-effect"
              ? 0
              : null;
      // B4: correction for units that filled negative stock (0 when none / not applied here).
      const deficitCorrection = Number(ledger?.fifoDeficitCorrection) || 0;
      out.push({ id, status, value, deficitCorrection });
    }
    return out;
  }

  /**
   * E10: baris `stock_movements` untuk mutasi stok POS. Qty sudah diubah oleh
   * POS, jadi id-nya langsung dicatat di `_stock_ledger` (tidak diterapkan dua kali
   * saat baris ini kembali lewat sync klien).
   */
  private async postPosMovement(
    deviceId: string,
    input: {
      id: string;
      type: "sales_out" | "sales_return_in";
      item: EntityRow;
      quantity: number;
      before: number;
      after: number;
      unit: string;
      refNumber: string;
      notes: string;
      /** Waktu kejadian (mis. completedAt penjualan offline) untuk tanggal bisnis. */
      at?: string;
    },
  ): Promise<void> {
    const now = new Date().toISOString();
    const out = input.type === "sales_out";
    const finalizeLedger = async () => {
      const prior = await this.db.get(STOCK_LEDGER, input.id);
      await this.db.put(STOCK_LEDGER, {
        id: input.id,
        createdAt: typeof prior?.createdAt === "string" ? prior.createdAt : now,
        updatedAt: now,
        version: 1,
        deletedAt: null,
        originDeviceId: deviceId,
        itemId: String(input.item.id),
        type: input.type,
        delta: out ? -input.quantity : input.quantity,
        refNumber: input.refNumber,
        status: "applied-by-pos",
        before: input.before,
        after: input.after,
      });
    };
    if (await this.db.get(STOCK_MOVEMENTS, input.id)) {
      // Resume: movement sudah ada tapi ledger masih pending.
      await finalizeLedger();
      return;
    }
    const row: EntityRow = {
      ...baseFields(deviceId),
      id: input.id,
      _kind: "movement",
      date: businessDate(input.at ?? now),
      type: input.type,
      itemId: String(input.item.id),
      sku: String(input.item.sku ?? ""),
      name: String(input.item.name ?? ""),
      unit: input.unit,
      quantity: input.quantity,
      fromLocationId: out ? DEFAULT_STORE_LOCATION_ID : "",
      toLocationId: out ? "" : DEFAULT_STORE_LOCATION_ID,
      locationId: DEFAULT_STORE_LOCATION_ID,
      refNumber: input.refNumber,
      transferId: "",
      notes: input.notes,
      source: "pos",
    };
    await this.save(STOCK_MOVEMENTS, row, "insert", deviceId);
    await finalizeLedger();
  }

  /**
   * R9-04: item baru yang dibuat dengan qty awal (input manual/impor) dicatat sebagai
   * mutasi informatif `opening_balance` agar kartu stok bisa ditelusuri dari nol.
   * Tidak mengubah qty (tidak ada di DIRECTION) dan idempoten per item (id tetap).
   */
  async recordOpeningBalance(item: EntityRow, deviceId: string): Promise<boolean> {
    const itemId = String(item?.id ?? "").trim();
    const quantity = Number(item?.quantity ?? 0);
    if (!itemId || !Number.isFinite(quantity) || quantity === 0 || item.deletedAt) return false;
    const id = `opening-${itemId}`;
    return this.exclusiveStock(async () => {
      if (await this.db.get(STOCK_MOVEMENTS, id)) return false;
      const now = new Date().toISOString();
      const row: EntityRow = {
        ...baseFields(deviceId),
        id,
        _kind: "movement",
        date: businessDate(now),
        type: "opening_balance",
        itemId,
        sku: String(item.sku ?? ""),
        name: String(item.name ?? ""),
        unit: String(item.unit ?? ""),
        quantity,
        fromLocationId: "",
        toLocationId: DEFAULT_STORE_LOCATION_ID,
        locationId: DEFAULT_STORE_LOCATION_ID,
        refNumber: "SALDO-AWAL",
        transferId: "",
        notes: "Saldo awal saat item dibuat",
        source: "opening",
      };
      await this.save(STOCK_MOVEMENTS, row, "insert", deviceId);
      await this.db.put(STOCK_LEDGER, {
        id,
        createdAt: now,
        updatedAt: now,
        version: 1,
        deletedAt: null,
        originDeviceId: deviceId,
        itemId,
        type: "opening_balance",
        delta: quantity,
        refNumber: "SALDO-AWAL",
        status: "opening-balance",
        before: 0,
        after: quantity,
      });
      return true;
    });
  }

  private async writeStock(item: EntityRow, nextQty: number, deviceId: string): Promise<void> {
    const updated: EntityRow = {
      ...item,
      quantity: nextQty,
      status:
        item.status === "archived"
          ? "archived"
          : nextQty <= 0
          ? "out_of_stock"
          : nextQty <= Number(item.lowStockThreshold ?? 0)
            ? "low_stock"
            : "in_stock",
      version: Number(item.version ?? 1) + 1,
      updatedAt: new Date().toISOString(),
    };
    await this.save(INVENTORY, updated, "update", deviceId);
  }

  async updateSaleStatus(
    device: AuthedDevice,
    id: string,
    status: string,
    approvalId?: string,
    refundShiftId?: string,
    offlineApproval?: { approverUsername?: unknown; reason?: unknown; approvedAt?: unknown } | null,
  ): Promise<EntityRow> {
    return this.exclusiveStock(async () => {
      if (status !== "refunded" && status !== "voided") {
        throw new BadRequestException("Status hanya bisa diubah menjadi voided atau refunded");
      }
      const sale = await this.db.get(SALES, id);
      if (!sale) throw new NotFoundException("Penjualan tidak ditemukan di master");
      const prevStatus = String(sale.status ?? "completed");
      if (prevStatus !== "completed") {
        if (prevStatus === status) return sale;
        throw new ConflictException(`Penjualan sudah ${prevStatus} — status final`);
      }
      if (sale.returnMode === "lines") {
        throw new ConflictException(
          "Nota ini sudah diretur sebagian — retur sisa baris lewat menu Retur (bukan refund/void penuh)",
        );
      }
      const policy = await this.settings();
      // r8: selama shift asal berjalan, void/refund hanya dari register asal (selalu).
      const origin = await this.assertOriginRegisterWhileOpen(device, sale, status === "voided" ? "Void" : "Refund");
      if (status === "voided" && policy.voidStrictOrigin && (!origin || origin.status !== "open")) {
        // Mode ketat (E11): void hanya untuk nota pada shift asal yang masih berjalan.
        throw new ConflictException("Void hanya untuk nota pada shift yang masih berjalan — gunakan Refund/Retur");
      }
      const review = await this.resolveActionApproval(device, {
        approvalId,
        offlineApproval,
        actions: ["refundSale", "voidSale"],
        targetId: id,
        allowOffline: status === "voided",
        required: policy.requireApprovalVoidRefund,
        forbiddenMessage: "Void/refund dari perangkat kasir wajib approval supervisor yang diverifikasi master",
      });
      // Refund dari shift lain dicatat ke laci shift aktif (B24).
      const drawer = await this.resolveRefundDrawer(device, sale, refundShiftId, "refund");
      const refundedInShiftId = drawer.shiftId;
      const paidCash = String(sale.paymentMethod ?? "cash") === "cash";
      // Own-shift void of a cash sale nets to zero in that drawer; any other cash refund leaves a drawer.
      const cashOut = isCashRefund(sale.refundMethod, paidCash) && !(paidCash && refundedInShiftId === sale.shiftId);
      if (cashOut && (drawer.late || !drawer.shiftId)) {
        review.exceptions.push(
          this.refundDrawerException(
            device,
            { id: `exc-refund-drawer-${id}`, saleId: id, saleNo: sale.saleNo, amount: Number(sale.total ?? 0) || 0, label: status === "voided" ? "Void" : "Refund" },
            drawer,
          ),
        );
      }
      const now = new Date().toISOString();
      const updated: EntityRow = {
        ...sale,
        status,
        statusUpdatedAt: now,
        statusUpdatedByDeviceId: device.id,
        refundedInShiftId,
        ...(review.reviewReasons.length
          ? {
              reviewRequired: true,
              reviewReasons: [
                ...(Array.isArray(sale.reviewReasons) ? (sale.reviewReasons as string[]) : []),
                ...review.reviewReasons,
              ],
            }
          : {}),
        version: Number(sale.version ?? 1) + 1,
        updatedAt: now,
      };
      // #180: nota, exception dan stok berubah atomik — crash di tengah tidak meninggalkan void setengah jalan.
      await inTransaction(this.db, async () => {
        for (const ex of review.exceptions) await this.save(EXCEPTIONS, ex, "insert", device.id);
        // Kembalikan stok sebesar yang benar-benar dipotong.
        const lines = Array.isArray(sale.lines) ? (sale.lines as SaleLine[]) : [];
        let deficitCorrection = 0;
        for (const [index, line] of lines.entries()) {
          const back = Number(line.stockDeducted ?? line.baseQuantity ?? 0);
          if (!(back > 0)) continue;
          const item = line.inventoryId
            ? await this.db.get(INVENTORY, String(line.inventoryId))
            : await this.findInventoryItem(line);
          if (!item) continue;
          const before = Number(item.quantity ?? 0) || 0;
          await this.writeStock(item, before + back, device.id);
          // FIFO: the drawn units return to their original layers at their original cost.
          const restored = await this.fifoRestore(
            item,
            before,
            this.lineRestoreDraws(line, 1, back, String(sale.saleNo ?? id)),
            device.id,
          );
          deficitCorrection += restored.deficitCorrection;
          await this.postPosMovement(device.id, {
            id: `pos-${id}-${status}-${index}`,
            type: "sales_return_in",
            item,
            quantity: back,
            before,
            after: before + back,
            unit: String(line.baseUnit ?? item.unit ?? "pcs"),
            refNumber: String(sale.saleNo ?? id),
            notes: `${status === "voided" ? "Void" : "Refund"} POS ${String(sale.saleNo ?? id)}`,
          });
        }
        withFifoCorrection(updated, status, deficitCorrection, now);
        // Poin member / voucher yang diterapkan master dari nota ini dibalik (sekali).
        const reversedEffect = await reverseFullSaleOnMaster(
          this.db,
          (collection, row, op) => this.save(collection, row, op, device.id),
          sale,
          now,
        );
        if (reversedEffect) updated.memberEffect = reversedEffect;
        await this.save(SALES, updated, "update", device.id);
        await this.postToLedger(device, "sale", String(updated.saleNo ?? id), updated);
      });
      return updated;
    });
  }

  /**
   * Retur per baris (B24). Qty per baris dibatasi (terjual − sudah diretur);
   * stok dikembalikan proporsional terhadap stok yang benar-benar dipotong;
   * uang retur = harga baris × (total/subtotal) agar diskon & pajak ikut
   * proporsional; retur terakhir menutup sisa total (tanpa selisih pembulatan).
   * Idempoten per `id` retur (retry outbox).
   */
  async returnSaleLines(
    device: AuthedDevice,
    saleId: string,
    input: {
      id?: string;
      lines?: Array<{ lineIndex?: number; quantity?: number }>;
      reason?: string;
      approvalId?: string;
      refundShiftId?: string;
      cashierUsername?: string;
      /** "cash" = dibayar tunai dari laci; "original" = kembali ke kartu/QR asal (E12). */
      refundMethod?: string;
    },
  ): Promise<{ sale: EntityRow; return: EntityRow }> {
    return this.exclusiveStock(async () => {
      const returnId = typeof input?.id === "string" && input.id.trim() ? input.id.trim() : randomUUID();
      const existing = await this.db.get(RETURNS, returnId);
      if (existing) {
        if (existing.saleId !== saleId) throw new ConflictException(`Id retur ${returnId} sudah dipakai`);
        const current = await this.db.get(SALES, saleId);
        return { sale: current ?? {}, return: existing };
      }
      const sale = await this.db.get(SALES, saleId);
      if (!sale || sale.deletedAt) throw new NotFoundException("Penjualan tidak ditemukan di master");
      const status = String(sale.status ?? "completed");
      if (status !== "completed") {
        throw new ConflictException(`Penjualan sudah ${status} — tidak bisa diretur`);
      }
      const saleLines = Array.isArray(sale.lines) ? (sale.lines as SaleLine[]) : [];
      const requested = Array.isArray(input?.lines) ? input.lines : [];
      if (requested.length === 0) throw new BadRequestException("Pilih minimal satu baris untuk diretur");
      const returned: number[] = saleLines.map((_, i) =>
        Number((Array.isArray(sale.returnedQuantities) ? sale.returnedQuantities : [])[i] ?? 0) || 0,
      );
      const qtyByLine = new Map<number, number>();
      for (const req of requested) {
        const idx = Number(req?.lineIndex);
        const qty = Number(req?.quantity);
        if (!Number.isInteger(idx) || idx < 0 || idx >= saleLines.length) {
          throw new BadRequestException(`Baris ${String(req?.lineIndex)} tidak ada di nota ini`);
        }
        if (!Number.isFinite(qty) || qty <= 0) throw new BadRequestException("Qty retur harus > 0");
        qtyByLine.set(idx, (qtyByLine.get(idx) ?? 0) + qty);
      }
      for (const [idx, qty] of qtyByLine) {
        const sold = Number(saleLines[idx].quantity ?? 0) || 0;
        const remaining = sold - returned[idx];
        if (qty > remaining + 1e-9) {
          throw new UnprocessableEntityException(
            `Qty retur ${String(saleLines[idx].name ?? saleLines[idx].sku ?? idx)} (${qty}) melebihi sisa yang bisa diretur (${remaining})`,
          );
        }
      }
      const policy = await this.settings();
      await this.assertOriginRegisterWhileOpen(device, sale, "Retur");
      const review = await this.resolveActionApproval(device, {
        approvalId: input.approvalId,
        actions: ["refundSale", "returnSale"],
        targetId: saleId,
        allowOffline: false,
        required: policy.requireApprovalVoidRefund,
        forbiddenMessage: "Retur dari perangkat kasir wajib approval supervisor yang diverifikasi master",
      });
      // Laci yang membayar: shift yang terbuka di PC pembayar saat retur (lihat resolveRefundDrawer).
      const drawer = await this.resolveRefundDrawer(device, sale, input.refundShiftId, "retur");
      const refundShiftId = drawer.shiftId;
      const digits = (await this.settings()).currencyFractionDigits;
      const subtotal = Number(sale.subtotal ?? 0) || 0;
      const total = Number(sale.total ?? 0) || 0;
      const ratio = subtotal > 0 ? total / subtotal : 0;
      // #180: stok, dokumen retur dan nota disimpan atomik; retry setelah crash memproses ulang dari awal.
      return inTransaction(this.db, async () => {
        const nextReturned = [...returned];
        const docLines: EntityRow[] = [];
        let amount = 0;
        let deficitCorrection = 0;
        for (const [idx, qty] of qtyByLine) {
          const line = saleLines[idx];
          const sold = Number(line.quantity ?? 0) || 0;
          const deducted = Number(line.stockDeducted ?? line.baseQuantity ?? sold) || 0;
          const before = returned[idx];
          const after = before + qty;
          nextReturned[idx] = after;
          // Stok kumulatif yang kembali = deducted × (diretur/terjual) → tidak pernah > deducted.
          const restore = sold > 0 ? (deducted * after) / sold - (deducted * before) / sold : 0;
          const unitPrice = Number(line.unitPrice ?? 0) || 0;
          const lineAmount = unitPrice * qty * ratio;
          amount += lineAmount;
          // Returned slice of the line, so the GL reversal (qty × unitCost) is fully explained:
          // the FIFO draws go back to the layers; the estimated part (B5) never left a layer.
          const fraction = sold > 0 ? qty / sold : 0;
          const restoreDraws = this.lineRestoreDraws(line, fraction, restore, String(sale.saleNo ?? saleId));
          const estimatedValue = Number(line.costEstimatedValue) || 0;
          docLines.push({
            lineIndex: idx,
            productId: line.productId ?? null,
            sku: line.sku ?? null,
            name: line.name ?? null,
            unit: line.unit ?? null,
            quantity: qty,
            baseQuantity: restore,
            amount: roundTo(lineAmount, digits),
            costReversed: roundTo((Number(line.unitCost) || 0) * qty, 2),
            costFifoRestored: restore > 0 ? drawsValue(restoreDraws) : 0,
            ...(estimatedValue > 0
              ? {
                  costEstimatedReversed: roundTo(estimatedValue * fraction, 2),
                  costEstimatedBaseQty: roundTo((Number(line.costEstimatedBaseQty) || 0) * fraction, 6),
                }
              : {}),
          });
          if (restore > 0) {
            const item = line.inventoryId
              ? await this.db.get(INVENTORY, String(line.inventoryId))
              : await this.findInventoryItem(line);
            if (item) {
              const beforeQty = Number(item.quantity ?? 0) || 0;
              await this.writeStock(item, beforeQty + restore, device.id);
              // FIFO: the same slice of the original draws (returned ÷ sold) goes back at its cost.
              const restored = await this.fifoRestore(item, beforeQty, restoreDraws, device.id);
              deficitCorrection += restored.deficitCorrection;
              await this.postPosMovement(device.id, {
                id: `pos-${returnId}-${idx}`,
                type: "sales_return_in",
                item,
                quantity: restore,
                before: beforeQty,
                after: beforeQty + restore,
                unit: String(line.baseUnit ?? item.unit ?? "pcs"),
                refNumber: String(sale.saleNo ?? saleId),
                notes: `Retur POS ${String(sale.saleNo ?? saleId)}`,
              });
            }
          }
        }
        const fully = saleLines.every((l, i) => nextReturned[i] + 1e-9 >= (Number(l.quantity ?? 0) || 0));
        const prevAmount = Number(sale.returnedAmount ?? 0) || 0;
        amount = fully ? roundTo(total - prevAmount, digits) : roundTo(Math.min(amount, total - prevAmount), digits);
        const now = new Date().toISOString();
        const doc: EntityRow = {
          ...baseFields(device.id),
          id: returnId,
          saleId,
          saleNo: sale.saleNo ?? null,
          registerCode: sale.registerCode ?? null,
          saleShiftId: sale.shiftId ?? null,
          shiftId: refundShiftId,
          paymentMethod: String(sale.paymentMethod ?? "cash"),
          // Nota tunai selalu dikembalikan tunai; nota non-tunai default ke metode asal.
          // "exchange" = tukar barang: the amount is credited to the new receipt (see isCashRefund).
          refundMethod:
            input.refundMethod === "exchange"
              ? "exchange"
              : String(sale.paymentMethod ?? "cash") === "cash" || input.refundMethod === "cash"
                ? "cash"
                : "original",
          lines: docLines,
          amount,
          reason: String(input.reason ?? ""),
          cashierUsername: norm(input.cashierUsername),
          approvalId: input.approvalId ?? null,
          deviceId: device.id,
          ...(Math.abs(roundTo(deficitCorrection, 2)) >= 0.005 ? { fifoDeficitCorrection: roundTo(deficitCorrection, 2) } : {}),
        };
        if (drawer.late) doc.lateAfterShiftClose = true;
        if (drawer.requestedShiftId && drawer.requestedShiftId !== refundShiftId) doc.requestedShiftId = drawer.requestedShiftId;
        await this.save(RETURNS, doc, "insert", device.id);
        if ((doc.refundMethod === "cash" || doc.refundMethod === "exchange") && amount > 0 && (drawer.late || !refundShiftId)) {
          review.exceptions.push(
            this.refundDrawerException(
              device,
              { id: `exc-refund-drawer-${returnId}`, saleId, saleNo: sale.saleNo, amount, label: "Retur", returnId },
              drawer,
            ),
          );
        }
        const updated: EntityRow = {
          ...sale,
          returnMode: "lines",
          returnedQuantities: nextReturned,
          returnedAmount: roundTo(prevAmount + amount, digits),
          returnIds: [...(Array.isArray(sale.returnIds) ? (sale.returnIds as string[]) : []), returnId],
          // Dated return log for reports on cashier/master PCs: omzet drops on the return day,
          // the receipt's own day is not rewritten (return-day.ts).
          returnEvents: [
            ...(Array.isArray(sale.returnEvents) ? (sale.returnEvents as EntityRow[]) : []),
            {
              id: returnId,
              at: doc.createdAt,
              amount,
              shiftId: refundShiftId,
              refundMethod: doc.refundMethod,
              lines: docLines.map((l) => ({
                lineIndex: l.lineIndex,
                quantity: l.quantity,
                amount: l.amount,
                cost: l.costReversed,
              })),
            },
          ],
          status: fully ? "refunded" : "completed",
          ...(fully ? { statusUpdatedAt: now, statusUpdatedByDeviceId: device.id, refundedInShiftId: refundShiftId } : {}),
          ...(review.reviewReasons.length
            ? {
                reviewRequired: true,
                reviewReasons: [
                  ...(Array.isArray(sale.reviewReasons) ? (sale.reviewReasons as string[]) : []),
                  ...review.reviewReasons,
                ],
              }
            : {}),
          version: Number(sale.version ?? 1) + 1,
          updatedAt: now,
        };
        withFifoCorrection(updated, `ret-${returnId}`, deficitCorrection, now);
        const returnedEffect = await reverseReturnOnMaster(
          this.db,
          (collection, row, op) => this.save(collection, row, op, device.id),
          sale,
          { amount, fully },
          now,
        );
        if (returnedEffect) updated.memberEffect = returnedEffect;
        await this.save(SALES, updated, "update", device.id);
        for (const ex of review.exceptions) await this.save(EXCEPTIONS, ex, "insert", device.id);
        await this.postToLedger(device, "sale", String(updated.saleNo ?? saleId), updated);
        return { sale: updated, return: doc };
      });
    });
  }

  async listReturns(filter: { saleId?: string; shiftId?: string; limit?: number; offset?: number }): Promise<EntityRow[]> {
    const where: WhereClause = {};
    if (filter.saleId) where.saleId = filter.saleId;
    if (filter.shiftId) where.shiftId = filter.shiftId;
    return this.db.find(RETURNS, where, { order: "desc", limit: pageLimit(filter.limit, 500), offset: filter.offset });
  }

  /**
   * Jumlah dan nominal nota non-void untuk satu register.
   * Dipakai Cek & Perbaiki. Prefer agregat SQL (Phase 4); fallback scan terbatas.
   */
  async salesDigest(registerCode?: string): Promise<{ count: number; nominal: number; partial: boolean }> {
    const code = registerCode?.trim() || "";
    if (this.db.query) {
      try {
        const params: Array<string | number | null> = [SALES];
        let regSql = "";
        if (code) {
          regSql = " AND json_extract(data, '$.registerCode') = ?";
          params.push(code);
        }
        const rows = await this.db.query(
          `SELECT
             COUNT(*) AS count,
             COALESCE(SUM(
               CASE WHEN COALESCE(json_extract(data, '$.status'), 'completed') = 'voided' THEN 0
                    ELSE COALESCE(CAST(json_extract(data, '$.total') AS REAL), 0)
                       - COALESCE(CAST(json_extract(data, '$.returnedAmount') AS REAL), 0)
               END
             ), 0) AS nominal
           FROM entities
           WHERE collection = ? AND deleted_at IS NULL${regSql}`,
          params,
        );
        const row = rows[0] ?? {};
        return {
          count: Number(row.count) || 0,
          nominal: Number(row.nominal) || 0,
          partial: false,
        };
      } catch {
        /* fallback scan */
      }
    }
    const where: Record<string, string> = {};
    if (code) where.registerCode = code;
    const total = await this.db.count(SALES, where, { includeDeleted: false });
    const page = 500;
    const cap = 4000;
    let nominal = 0;
    let count = 0;
    let scanned = 0;
    for (let offset = 0; offset < total && scanned < cap; offset += page) {
      const rows = await this.db.find(SALES, where, {
        includeDeleted: false,
        order: "desc",
        limit: page,
        offset,
      });
      if (rows.length === 0) break;
      for (const row of rows) {
        scanned += 1;
        if (String(row.status ?? "completed") === "voided") continue;
        count += 1;
        const amount = Number(row.total ?? 0);
        const returned = Number(row.returnedAmount ?? 0);
        if (Number.isFinite(amount)) nominal += amount - (Number.isFinite(returned) ? returned : 0);
      }
    }
    return { count, nominal, partial: scanned < total };
  }

  /**
   * Agregat laporan penjualan (Phase 4): omzet/hari + metode bayar tanpa unduh nota penuh.
   * Omzet bersih per hari = nota hari itu (selesai/di-refund belakangan; void tidak) dikurangi
   * retur/refund yang dicatat hari itu (lihat return-day.ts). Nota lama tidak ditulis ulang.
   */
  async salesReportDigest(input: {
    from?: string;
    to?: string;
  }): Promise<{
    transactions: number;
    revenue: number;
    cogs: number;
    itemsSold: number;
    memberTx: number;
    byDay: Array<{ day: string; transactions: number; revenue: number }>;
    byPayment: Array<{ paymentMethod: string; transactions: number; revenue: number }>;
    source: "sql" | "scan";
    /** true bila pemindaian mencapai batas dan hasil bisa kurang dari sebenarnya. */
    partial: boolean;
  }> {
    const from = (input.from || "2000-01-01").slice(0, 10);
    const to = (input.to || "2100-12-31").slice(0, 10);
    if (this.db.query) {
      try {
        const dayRows = await this.db.query(
          `SELECT
             ${saleDaySql("data")} AS day,
             COUNT(*) AS transactions,
             COALESCE(SUM(COALESCE(CAST(json_extract(data, '$.total') AS REAL), 0)), 0) AS revenue,
             COALESCE(SUM(
               CASE
                 WHEN NULLIF(TRIM(COALESCE(json_extract(data, '$.memberId'), '')), '') IS NOT NULL
                 THEN 1 ELSE 0
               END
             ), 0) AS memberTx
           FROM entities
           WHERE collection = ?
             AND deleted_at IS NULL
             AND COALESCE(json_extract(data, '$.status'), 'completed') <> 'voided'
             AND ${saleDaySql("data")} >= ?
             AND ${saleDaySql("data")} <= ?
           GROUP BY day
           ORDER BY day ASC`,
          [SALES, from, to],
        );
        const payRows = await this.db.query(
          `SELECT
             COALESCE(json_extract(data, '$.paymentMethod'), '—') AS paymentMethod,
             COUNT(*) AS transactions,
             COALESCE(SUM(COALESCE(CAST(json_extract(data, '$.total') AS REAL), 0)), 0) AS revenue
           FROM entities
           WHERE collection = ?
             AND deleted_at IS NULL
             AND COALESCE(json_extract(data, '$.status'), 'completed') <> 'voided'
             AND ${saleDaySql("data")} >= ?
             AND ${saleDaySql("data")} <= ?
           GROUP BY paymentMethod
           ORDER BY revenue DESC`,
          [SALES, from, to],
        );
        // HPP + qty dari baris nota — agar dasbor browser punya laba kotor & itemsSold.
        const lineAgg = await this.db.query(
          `SELECT
             COALESCE(SUM(
               CASE
                 WHEN COALESCE(CAST(json_extract(j.value, '$.quantity') AS REAL), 0) > 0
                 THEN CAST(json_extract(j.value, '$.quantity') AS REAL)
                 ELSE 0
               END
             ), 0) AS itemsSold,
             COALESCE(SUM(
               CASE
                 WHEN COALESCE(CAST(json_extract(j.value, '$.quantity') AS REAL), 0) > 0
                  AND COALESCE(CAST(json_extract(j.value, '$.unitCost') AS REAL), 0) > 0
                 THEN CAST(json_extract(j.value, '$.quantity') AS REAL)
                      * CAST(json_extract(j.value, '$.unitCost') AS REAL)
                 ELSE 0
               END
             ), 0) AS cogs
           FROM entities e, json_each(json_extract(e.data, '$.lines')) AS j
           WHERE e.collection = ?
             AND e.deleted_at IS NULL
             AND COALESCE(json_extract(e.data, '$.status'), 'completed') <> 'voided'
             AND ${saleDaySql("e.data")} >= ?
             AND ${saleDaySql("e.data")} <= ?`,
          [SALES, from, to],
        );
        const grossByDay = dayRows
          .filter((r) => typeof r.day === "string" && (r.day as string).length === 10)
          .map((r) => ({
            day: String(r.day),
            transactions: Number(r.transactions) || 0,
            revenue: Number(r.revenue) || 0,
          }));
        const grossByPayment = payRows.map((r) => ({
          paymentMethod: String(r.paymentMethod ?? "—"),
          transactions: Number(r.transactions) || 0,
          revenue: Number(r.revenue) || 0,
        }));
        const transactions = grossByDay.reduce((s, r) => s + r.transactions, 0);
        const memberTx = dayRows.reduce((s, r) => s + (Number(r.memberTx) || 0), 0);
        const grossCogs = Math.max(0, Number(lineAgg[0]?.cogs) || 0);
        const grossItems = Math.max(0, Number(lineAgg[0]?.itemsSold) || 0);
        // Nota lama tanpa unitCost → cogs SQL 0; lanjut scan + valuasi.
        if (grossCogs > 0 || transactions === 0) {
          const returns = await collectReturnDeductions(this.db, from, to);
          const net = applyReturnDeductions(
            { byDay: grossByDay, byPayment: grossByPayment, cogs: grossCogs, itemsSold: grossItems },
            returns.items,
          );
          return {
            transactions,
            revenue: net.byDay.reduce((s, r) => s + r.revenue, 0),
            cogs: Math.max(0, net.cogs),
            itemsSold: Math.max(0, net.itemsSold),
            memberTx: Math.max(0, memberTx),
            byDay: net.byDay,
            byPayment: net.byPayment,
            source: "sql",
            partial: returns.partial,
          };
        }
      } catch {
        /* fallback */
      }
    }
    // Fallback: scan berhalaman + HPP dari unitCost baris atau valuasi master.
    const lineCost = await this.lineCostResolver();
    const page = 500;
    const cap = 20_000;
    let partial = false;
    const byDayMap = new Map<string, { transactions: number; revenue: number }>();
    const byPayMap = new Map<string, { transactions: number; revenue: number }>();
    let cogs = 0;
    let itemsSold = 0;
    let memberTx = 0;
    let scanned = 0;
    for (let offset = 0; ; offset += page) {
      if (scanned >= cap) {
        partial = true;
        break;
      }
      // Hanya nota dalam rentang (hari bisnis WIB) — cap berlaku atas nota periode, bukan seluruh riwayat.
      const rows = await this.db.find(
        SALES,
        {},
        { includeDeleted: false, order: "desc", limit: page, offset, dateField: "completedAt", dateFrom: from, dateTo: to },
      );
      if (rows.length === 0) break;
      for (const row of rows) {
        scanned += 1;
        if (String(row.status ?? "completed") === "voided") continue;
        const day = businessDayKey(row.completedAt ?? row.businessDate ?? "");
        if (day.length !== 10 || day < from || day > to) continue;
        // Gross on the sale day; returns/refunds are deducted on their own day below.
        const revenue = Number(row.total) || 0;
        const dayAcc = byDayMap.get(day) ?? { transactions: 0, revenue: 0 };
        dayAcc.transactions += 1;
        dayAcc.revenue += revenue;
        byDayMap.set(day, dayAcc);
        if (String(row.memberId ?? "").trim()) memberTx += 1;
        const pay = String(row.paymentMethod ?? "—");
        const payAcc = byPayMap.get(pay) ?? { transactions: 0, revenue: 0 };
        payAcc.transactions += 1;
        payAcc.revenue += revenue;
        byPayMap.set(pay, payAcc);
        const lines = Array.isArray(row.lines) ? row.lines : [];
        for (const line of lines) {
          if (!line || typeof line !== "object") continue;
          const raw = line as {
            quantity?: unknown;
            unitCost?: unknown;
            inventoryId?: unknown;
            productId?: unknown;
            sku?: unknown;
            unit?: unknown;
            baseQuantity?: unknown;
          };
          const qty = Number(raw.quantity) || 0;
          if (!(qty > 0)) continue;
          itemsSold += qty;
          let unitCost = Number(raw.unitCost) || 0;
          if (!(unitCost > 0)) {
            const id = String(raw.inventoryId ?? raw.productId ?? "").trim();
            const sku = String(raw.sku ?? "").trim();
            const base = await lineCost({ id, sku });
            const baseQty = Number(raw.baseQuantity);
            const factor =
              Number.isFinite(baseQty) && baseQty > 0 && qty > 0 ? baseQty / qty : 1;
            unitCost = saleLineUnitCost(undefined, base, factor);
          }
          if (unitCost > 0) cogs += qty * unitCost;
        }
      }
      if (rows.length < page) break;
    }
    const returns = await collectReturnDeductions(this.db, from, to);
    const net = applyReturnDeductions(
      {
        byDay: [...byDayMap.entries()].map(([day, v]) => ({ day, ...v })),
        byPayment: [...byPayMap.entries()].map(([paymentMethod, v]) => ({ paymentMethod, ...v })),
        cogs,
        itemsSold,
      },
      returns.items,
    );
    return {
      transactions: net.byDay.reduce((s, r) => s + r.transactions, 0),
      revenue: net.byDay.reduce((s, r) => s + r.revenue, 0),
      cogs: Math.max(0, net.cogs),
      itemsSold: Math.max(0, net.itemsSold),
      memberTx: Math.max(0, memberTx),
      byDay: net.byDay,
      byPayment: net.byPayment,
      source: "scan",
      partial: partial || returns.partial,
    };
  }

  /** Rincian laporan (produk/kategori/kasir/metode bayar) dari master; retur dikurangkan pada hari retur. */
  async salesReportBreakdown(input: {
    by: BreakdownBy;
    from?: string;
    to?: string;
    cashier?: string;
    paymentMethod?: string;
    limit?: number;
    offset?: number;
  }): Promise<BreakdownResult> {
    return salesBreakdown(this.db, input);
  }

  /** Cek-id read-only (pemulihan failover): id mana yang belum ada di master. */
  async missingRecords(input: MissingRecordsInput | undefined): Promise<MissingRecordsResult> {
    return findMissingRecords(this.db, input);
  }

  /** Terbaru dulu, berhalaman (B31). Default 500 = batas cache lokal kasir. */
  async listSales(filter: {
    registerCode?: string;
    cashier?: string;
    paymentMethod?: string;
    shiftId?: string;
    memberId?: string;
    status?: string;
    from?: string;
    to?: string;
    search?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ rows: EntityRow[]; total: number }> {
    const where: WhereClause = {};
    if (filter.registerCode) where.registerCode = filter.registerCode;
    if (filter.shiftId) where.shiftId = filter.shiftId;
    if (filter.memberId) where.memberId = filter.memberId;
    if (filter.status) where.status = filter.status;
    if (filter.cashier) where.cashierUsername = filter.cashier;
    if (filter.paymentMethod) where.paymentMethod = filter.paymentMethod;
    const dateOpts =
      filter.from || filter.to
        ? {
            dateField: "completedAt",
            dateFrom: filter.from?.slice(0, 10),
            dateTo: filter.to?.slice(0, 10),
          }
        : {};
    const search = filter.search?.trim() || undefined;
    const [rows, total] = await Promise.all([
      this.db.find(SALES, where, {
        includeDeleted: true,
        order: "desc",
        limit: pageLimit(filter.limit, 500),
        offset: filter.offset,
        search,
        ...dateOpts,
      }),
      this.db.count(SALES, where, { includeDeleted: true, search, ...dateOpts }),
    ]);
    return { rows, total };
  }

  async listExceptions(filter: { limit?: number; offset?: number } = {}): Promise<EntityRow[]> {
    return this.db.find(EXCEPTIONS, {}, { order: "desc", limit: pageLimit(filter.limit, 500), offset: filter.offset });
  }

  async updateSettings(
    device: AuthedDevice,
    patch: Record<string, unknown>,
    sessionUser: AuthedUser | null = null,
  ): Promise<ServerSettings> {
    if (device.role !== "master") {
      throw new ForbiddenException("Pengaturan server POS hanya bisa diubah dari PC master");
    }
    // P1 #15: fail-closed — wajib sesi owner/admin (bukan token master saja).
    const role = String(sessionUser?.role ?? "");
    if (!sessionUser || !["owner", "superadmin", "admin"].includes(role)) {
      throw new ForbiddenException("Kebijakan toko hanya bisa diubah oleh owner/admin (login ulang di PC master)");
    }
    const existing = (await this.db.get(SETTINGS, "default")) ?? {
      ...baseFields(device.id),
      id: "default",
    };
    const before = await this.settings();
    const next: EntityRow = { ...existing };
    // Nilai lama hasil seed (sebelum r8) dibawa sebagai nilai efektif saat ini, bukan nilai mentah.
    next.cashVarianceTolerance = before.cashVarianceTolerance;
    const amountKeys = ["cashOutApprovalThreshold", "cashMovementMax", "cashVarianceTolerance"] as const;
    for (const key of amountKeys) {
      if (!(key in patch)) continue;
      const raw = patch[key];
      if (raw === null || raw === "") {
        next[key] = null; // kosong = aturan nonaktif
        continue;
      }
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0 || (key === "cashMovementMax" && n === 0) || n > HARD_MAX_CASH_MOVEMENT) {
        throw new BadRequestException(`Nilai ${key} tidak valid`);
      }
      next[key] = n;
    }
    for (const key of ["allowNegativeStock", "blockCashOutOverDrawer", "voidStrictOrigin", "requireApprovalVoidRefund"] as const) {
      if (typeof patch[key] === "boolean") next[key] = patch[key];
    }
    if ("cashOutTransferAccounts" in patch) {
      const raw = patch.cashOutTransferAccounts;
      if (!Array.isArray(raw) || raw.length > MAX_TRANSFER_ACCOUNTS) {
        throw new BadRequestException(`cashOutTransferAccounts harus daftar (maks ${MAX_TRANSFER_ACCOUNTS} rekening)`);
      }
      for (const item of raw) {
        const accountId = String((item as { accountId?: unknown } | null)?.accountId ?? "").trim();
        if (!accountId || accountId.length > 100) {
          throw new BadRequestException("Setiap rekening setoran wajib punya accountId");
        }
      }
      next.cashOutTransferAccounts = parseTransferAccounts(raw);
    }
    if (Number.isFinite(Number(patch.currencyFractionDigits))) {
      next.currencyFractionDigits = Math.max(0, Math.min(4, Number(patch.currencyFractionDigits)));
    }
    next.policyRevision = STORE_POLICY_REVISION;
    next.version = Number(existing.version ?? 1) + 1;
    next.updatedAt = new Date().toISOString();
    await this.save(SETTINGS, next, "update", device.id);
    const after = await this.settings();
    const changed = (Object.keys(after) as Array<keyof ServerSettings>).filter(
      (k) => JSON.stringify(after[k]) !== JSON.stringify(before[k]),
    );
    if (changed.length > 0) {
      // Jejak audit server (append-only) untuk setiap perubahan kebijakan.
      const actor = sessionUser ? await this.db.get("auth_accounts", sessionUser.accountId) : null;
      await this.save(
        "audit_logs",
        {
          ...baseFields(device.id),
          id: `audit-policy-${randomUUID()}`,
          at: new Date().toISOString(),
          actor: {
            name: String(actor?.name ?? "PC master"),
            email: String(actor?.email ?? ""),
            role: String(sessionUser?.role ?? "master"),
          },
          action: "settings-change",
          module: "Settings",
          entity: "Kebijakan & Keamanan Toko",
          details: `Kebijakan toko diubah: ${changed.map((k) => `${k} ${JSON.stringify(before[k])} → ${JSON.stringify(after[k])}`).join("; ")}`,
          metadata: { before, after },
        },
        "insert",
        device.id,
      );
    }
    return after;
  }
}
