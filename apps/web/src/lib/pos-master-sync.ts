import {
  getRegisterCode,
  loadCashMovements,
  loadPosSales,
  mergePosSalesFromMaster,
  remapCashMovementsShift,
  type PosSaleRecord,
} from "@/lib/pos-sales-store"
import {
  appendShiftHistory,
  loadShiftHistory,
  peekActiveShift,
  saveActiveShift,
  upsertShiftHistory,
  type PosShiftRecord,
} from "@/lib/pos-security-store"
import {
  clearLanDeviceCredentials,
  ensureLanDeviceToken,
  isLanSlaveDevice,
  loadLanDeviceToken,
  resolveLanApiBaseUrl,
  resolveLanDeviceRole,
} from "@/lib/lan-role-store"
import { getLanStatus, LAN_RECONNECTED_EVENT, noteMasterReachable, noteMasterUnreachable, probeMaster } from "@/lib/lan-status"
import { LAN_USER_SESSION_SAVED_EVENT, lanUserSessionHeaders } from "@/lib/lan-user-session"
import { isBrowserServerOnly } from "@/lib/runtime-mode"
import { isCashierMidSale } from "@/lib/cashier-presence"
import { limitsSyncToCashierData } from "@/lib/sync-scope"
import {
  classifyOutboxFailure,
  isAutoRetryableDeadLetter,
  isRevivableRejectedDeadLetter,
} from "@/lib/pos-outbox-failure"
import { SALES_LOCAL_CAP } from "@/lib/store-sync-policy"
import { adoptedShiftTotals, normalizeStorePolicy, parseCashOutDestination, type StorePolicy } from "@/lib/pos-cash-rules"
import { queueShiftOpenFirst, remapOutboxShiftId } from "@/lib/pos-shift-recovery"
import {
  clearOutboxWaits,
  describeOutboxFailure,
  loadOutboxFailureLog,
  outboxItemWaiting,
  pruneOutboxFailureLog,
  recordOutboxFailure,
  recordOutboxSuccess,
  saveOutboxFailureLog,
  type DescribedFailure,
  type OutboxFailureEntry,
  type OutboxFailureHandling,
  type OutboxFailureLog,
} from "@/lib/pos-outbox-failure-log"
import {
  OutboxHoldTracker,
  orderOutboxForReplay,
  outboxFailureScope,
  outboxItemLabelId,
} from "@/lib/pos-outbox-replay"
import {
  applyShiftReconcileToOutbox,
  buildShiftReconcileRequest,
  isShiftClosedRejection,
  localClosingFromResult,
  markShiftReconcilePending,
  nextShiftReconcileState,
  pruneShiftReconcileStates,
  reconcileShiftIdOf,
  shiftReconcileDue,
  type ShiftReconcileResponse,
  type ShiftReconcileStates,
} from "@/lib/pos-shift-reconcile"

import {
  OutboxJournal,
  OutboxWriteError,
  migrateLegacyArrays,
} from "@/lib/pos-outbox-store"
import { browserKvStore } from "@/lib/pos-outbox-storage"
import {
  buildMissingQuery,
  chunkMissingQuery,
  describeResendCount,
  eligibleSentRecords,
  mergeMissingResults,
  planFailoverResend,
} from "@/lib/failover-resend"

/**
 * Dorongan data POS ke NestJS+SQLite (master lokal atau master jarak jauh).
 *
 * PC kasir (slave EXE): lokal tetap sumber operasional perangkat (offline-first) — penjualan dan
 * shift ditulis lokal dulu, lalu dimasukkan outbox dan didorong ke API. Kegagalan jaringan tidak
 * menggagalkan transaksi; antrean dicoba lagi pada penjualan berikutnya atau saat POS dibuka.
 *
 * PC master dan browser (ADR-013): transaksi ditulis LANGSUNG ke API lokal (`commitPosAction`) dan
 * baru dianggap selesai bila server menjawab OK — tanpa outbox. Outbox lama di master tetap
 * dikuras oleh `startPosAutoFlush` (titik rollback), tetapi master tidak menambah item baru.
 */

const OUTBOX_KEY = "starter.pos.master-outbox"
const OUTBOX_DEAD_KEY = "starter.pos.master-outbox-dead"
/** Id nota yang sudah diterima master (replay lokal tidak diantre ulang). */
const OUTBOX_ACK_KEY = "starter.pos.master-sale-acks"
/** Penanda: rekonsiliasi nota lokal → antrean sudah dijalankan sekali (migrasi ke jurnal). */
const LEGACY_RECONCILE_DONE_KEY = "starter.pos.ledger-reconciled-v3"
export const POS_OUTBOX_EVENT = "starter:pos-outbox"
/** Transaksi tersimpan di perangkat tetapi belum diterima master (status "antre"). */
export const POS_QUEUED_EVENT = "starter:pos-queued"

export type OfflineApproval = { approverUsername: string; reason: string; approvedAt: string }

export type OutboxItem = (
  | { kind: "sale"; sale: PosSaleRecord }
  | {
      kind: "sale-status"
      saleId: string
      status: "refunded" | "voided"
      approvalId?: string
      refundShiftId?: string
      /** PIN supervisor diverifikasi lokal saat master tak terjangkau (ditinjau master). */
      offlineApproval?: OfflineApproval
    }
  | {
      kind: "sale-return"
      saleId: string
      payload: {
        id: string
        lines: Array<{ lineIndex: number; quantity: number }>
        reason: string
        approvalId?: string
        refundShiftId?: string
        cashierUsername?: string
        refundMethod?: "cash" | "original" | "exchange"
      }
    }
  | {
      kind: "cash-movement"
      movement: { id: string; shiftId: string; kind: "cash-in" | "cash-out"; amount: number; reason: string; actorUsername: string; at: string; approvalId?: string; destination?: { kind: "bank"; accountId: string; accountLabel: string } }
    }
  | {
      kind: "shift-open"
      shift: { id: string; registerCode: string; cashierUsername: string; cashierName: string; openingCash: number; openedAt?: string }
    }
  | {
      kind: "shift-close"
      shiftId: string
      countedCash: number | null
      expectedCash: number
      variance: number | null
      closedByUsername?: string
      forceClose?: boolean
      forceClosePin?: string
      /** Approval selisih kas di atas toleransi toko (hanya bila toleransi diatur, r8). */
      varianceApprovalId?: string
      varianceOfflineApproval?: OfflineApproval
      /** Tutup shift saat masih ada nota yang belum sampai master. */
      ledgerIncomplete?: boolean
      /** Real close time on this PC (the master keeps it when the close arrives late). */
      closedAt?: string
    }
) & {
  enqueuedAt?: string
  /** Set when the item was re-queued from the dead letters (no second automatic revival). */
  revivedAt?: string
}

type DeadLetterItem = OutboxItem & { failedAt: string; error: string; attempts: number }

function apiUrl(): string | null {
  return resolveLanApiBaseUrl()
}

/** Master maupun slave mendorong ke API bila URL tersedia (master = loopback SQLite). */
export function posMasterEnabled(): boolean {
  return apiUrl() !== null
}

/* ── Jurnal antrean (satu entri per kunci, lihat pos-outbox-store.ts) ── */

let journalSingleton: OutboxJournal<OutboxItem> | null = null

function outboxJournal(): OutboxJournal<OutboxItem> {
  journalSingleton ??= new OutboxJournal<OutboxItem>({
    store: browserKvStore(),
    opIdOf: outboxKey,
    kindOf: (item) => item.kind,
    registerCode: () => {
      try {
        return getRegisterCode()
      } catch {
        return undefined
      }
    },
  })
  return journalSingleton
}

/** Antrean lama (satu array) disalin ke jurnal sebelum dipakai; aman diulang (opId deterministik). */
function migrateLegacyOutboxIfNeeded(): void {
  try {
    if (localStorage.getItem(OUTBOX_KEY) === null && localStorage.getItem(OUTBOX_DEAD_KEY) === null) return
    migrateLegacyArrays(outboxJournal(), browserKvStore(), { outboxKey: OUTBOX_KEY, deadKey: OUTBOX_DEAD_KEY })
  } catch {
    // Gagal menyalin: kunci lama tetap ada dan dicoba lagi pada pemanggilan berikutnya.
  }
}

/** opId item yang sudah diterima master dan masih ada di jurnal "sent" (7 hari). */
export function confirmedSaleOpIds(): Set<string> {
  try {
    return new Set(outboxJournal().listSent().map((record) => record.entry.opId))
  } catch {
    return new Set()
  }
}

/** opId item yang masih menunggu (antrean aktif) atau ditolak (dead letter): tidak boleh dipangkas dari ledger lokal. */
export function pendingOutboxOpIds(): Set<string> {
  try {
    const journal = outboxJournal()
    return new Set([...journal.listActive(), ...journal.listDead()].map((record) => record.entry.opId))
  } catch {
    return new Set()
  }
}

/** Nota ini sudah pernah diterima master (ack lama sebelum jurnal). */
export function isSaleAckedByMaster(id: string): boolean {
  return loadAckedSaleIds().has(id)
}

/** Jalankan saat boot, sebelum `startPosAutoFlush`. */
export function migrateLegacyOutbox(): void {
  migrateLegacyOutboxIfNeeded()
  // Sekali setelah pembaruan: nota lokal versi lama yang belum diakui master dimasukkan ke jurnal.
  try {
    if (posMasterEnabled() && localStorage.getItem(LEGACY_RECONCILE_DONE_KEY) !== "1") {
      reconcileLocalSalesToOutbox()
      localStorage.setItem(LEGACY_RECONCILE_DONE_KEY, "1")
    }
  } catch {
    /* dicoba lagi pada boot berikutnya */
  }
  try {
    outboxJournal().pruneSent()
  } catch {
    /* pangkas jurnal "sent" bukan hal kritis */
  }
}

function loadOutbox(): OutboxItem[] {
  try {
    migrateLegacyOutboxIfNeeded()
    return outboxJournal()
      .listActive()
      .map((record) => ({ ...record.entry.payload, enqueuedAt: record.entry.payload.enqueuedAt ?? record.entry.enqueuedAt }))
  } catch {
    return []
  }
}

function emitOutboxChanged(): void {
  try {
    window.dispatchEvent(new Event(POS_OUTBOX_EVENT))
  } catch {
    /* ignore */
  }
}

/**
 * Samakan antrean aktif dengan `items`: item baru ditambahkan, yang berubah diperbarui, dan yang hilang
 * dianggap terkirim (pindah ke jurnal "sent"). `removable` membatasi penghapusan ke item yang memang
 * dimuat pemanggil — item yang masuk dari tab lain selagi proses berjalan tidak ikut terhapus.
 */
function saveOutbox(items: OutboxItem[], removable?: ReadonlySet<string>): void {
  try {
    const journal = outboxJournal()
    const active = journal.listActive()
    const byKey = new Map(active.map((record) => [record.entry.opId, record]))
    const wanted = new Set<string>()
    for (const item of items) {
      const key = outboxKey(item)
      wanted.add(key)
      const existing = byKey.get(key)
      if (!existing) {
        journal.append(item, { enqueuedAt: item.enqueuedAt, revivedAt: item.revivedAt })
        continue
      }
      if (JSON.stringify(existing.entry.payload) !== JSON.stringify(item)) journal.update(existing, item)
    }
    for (const record of active) {
      if (wanted.has(record.entry.opId)) continue
      if (removable && !removable.has(record.entry.opId)) continue
      journal.markSent(record)
    }
    emitOutboxChanged()
  } catch (error) {
    // Penyimpanan menolak: antrean lama tetap utuh (entri baru ditulis lebih dulu, yang lama baru dihapus sesudahnya).
    if (error instanceof OutboxWriteError) emitOutboxChanged()
  }
}

/** Cache in-memory — hindari JSON.parse ack 8k id tiap reconcile (Phase 3). */
let ackedSaleCache: Set<string> | null = null

function loadAckedSaleIds(): Set<string> {
  if (ackedSaleCache) return ackedSaleCache
  try {
    const parsed = JSON.parse(localStorage.getItem(OUTBOX_ACK_KEY) ?? "[]") as unknown
    ackedSaleCache = new Set(
      Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [],
    )
  } catch {
    ackedSaleCache = new Set()
  }
  return ackedSaleCache
}

function rememberAckedSale(id: string): void {
  if (!id) return
  const ids = loadAckedSaleIds()
  if (ids.has(id)) return
  ids.add(id)
  try {
    localStorage.setItem(OUTBOX_ACK_KEY, JSON.stringify([...ids].slice(-8000)))
  } catch {
    /* ignore */
  }
}

/** Tandai banyak nota sebagai sudah ada di master dengan satu tulis (hidrasi nota dari server). */
function rememberAckedSales(ids: string[]): void {
  const acked = loadAckedSaleIds()
  let changed = false
  for (const id of ids) {
    if (!id || acked.has(id)) continue
    acked.add(id)
    changed = true
  }
  if (!changed) return
  try {
    localStorage.setItem(OUTBOX_ACK_KEY, JSON.stringify([...acked].slice(-8000)))
  } catch {
    /* ignore */
  }
}

const REPLAY_WINDOW_MS = 14 * 24 * 60 * 60 * 1000
/** Ack sebelum perbaikan ini bisa tercatat tanpa POST yang sampai ke master. */
const ACK_REPAIR_KEY = "starter.pos.ack-repair-v2"

/**
 * Nota lokal yang belum di-ack master dimasukkan lagi ke antrean.
 * Menutup kasus mati lampu: nota ada di kasir, outbox kosong / dead-letter, master baru hidup.
 * Sekali setelah pembaruan ini, ack lama tidak dipercaya — master menolak dobel untuk id yang sama.
 */
export function reconcileLocalSalesToOutbox(): number {
  if (!posMasterEnabled()) return 0
  const queued = new Set<string>()
  for (const item of loadOutbox()) {
    if (item.kind === "sale") queued.add(item.sale.id)
  }
  for (const item of loadDeadLetters()) {
    if (item.kind === "sale") queued.add(item.sale.id)
  }
  let repair = false
  try {
    repair = localStorage.getItem(ACK_REPAIR_KEY) !== "1"
  } catch {
    repair = false
  }
  const acked = repair ? new Set<string>() : loadAckedSaleIds()
  const cutoff = Date.now() - REPLAY_WINDOW_MS
  const missing = loadPosSales().filter((sale) => {
    if (!sale?.id || sale.status !== "completed") return false
    if (acked.has(sale.id) || queued.has(sale.id)) return false
    const at = Date.parse(sale.completedAt ?? "")
    return !Number.isFinite(at) || at >= cutoff
  })
  if (missing.length > 0) {
    const next = orderOutboxForReplay([
      ...loadOutbox(),
      ...missing.map((sale) => ({ kind: "sale" as const, sale })),
    ])
    saveOutbox(next)
  }
  if (repair) {
    try {
      localStorage.setItem(OUTBOX_ACK_KEY, "[]")
      localStorage.setItem(ACK_REPAIR_KEY, "1")
      ackedSaleCache = new Set()
    } catch {
      /* coba lagi tick berikutnya */
    }
  }
  return missing.length
}

function loadDeadLetters(): DeadLetterItem[] {
  try {
    migrateLegacyOutboxIfNeeded()
    return outboxJournal()
      .listDead()
      .map(({ entry }) => ({
        ...entry.payload,
        failedAt: entry.failedAt ?? entry.enqueuedAt,
        error: entry.error ?? "",
        attempts: entry.attempts ?? 1,
      }))
  } catch {
    return []
  }
}

/** Samakan dead letter dengan `items` (yang tidak ada lagi dihapus — sudah dikembalikan ke antrean atau dibersihkan). */
function saveDeadLetters(items: DeadLetterItem[]): void {
  try {
    // Jangan buang penjualan gagal diam-diam (B18, #253 A10): semua disimpan (desktop = SQLite lokal),
    // jumlahnya tampil di Pengaturan LAN dan owner diperingatkan bila menumpuk.
    const journal = outboxJournal()
    const current = journal.listDead()
    const keep = new Set(items.map((item) => outboxKey(item)))
    for (const record of current) if (!keep.has(record.entry.opId)) journal.remove(record)
    const have = new Set(current.map((record) => record.entry.opId))
    for (const item of items) {
      if (have.has(outboxKey(item))) continue
      const { failedAt, error, attempts: _attempts, ...payload } = item
      const record = journal.append(payload as OutboxItem)
      journal.markDead(record, error, failedAt)
    }
    emitOutboxChanged()
  } catch {
    /* ignore */
  }
}

function pushDeadLetter(item: OutboxItem, error: string): void {
  try {
    const journal = outboxJournal()
    const active = journal.findActive(outboxKey(item))
    if (active) journal.markDead(active, error)
    else journal.markDead(journal.append(item), error)
    emitOutboxChanged()
  } catch {
    /* ignore */
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function authHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "content-type": "application/json" }
  const token = (await ensureLanDeviceToken()) ?? loadLanDeviceToken()
  if (token) headers["x-device-token"] = token
  Object.assign(headers, lanUserSessionHeaders())
  return headers
}

/** Error HTTP dari master; `body` = JSON respons (bila ada) untuk penanganan konflik terstruktur. */
export class MasterHttpError extends Error {
  readonly status: number
  readonly body: unknown
  constructor(message: string, status: number, body: unknown) {
    super(message)
    this.status = status
    this.body = body
  }
}

function outboxKey(item: OutboxItem): string {
  if (item.kind === "sale") return `sale:${item.sale.id}`
  if (item.kind === "sale-status") return `status:${item.saleId}:${item.status}`
  if (item.kind === "sale-return") return `return:${item.saleId}:${item.payload.id}`
  if (item.kind === "cash-movement") return `cash:${item.movement.id}`
  if (item.kind === "shift-open") return `open:${item.shift.id}`
  return `close:${item.shiftId}`
}

/**
 * One outbox POST must not hang the flush forever (the `flushing` flag would stay set and the
 * queue would never move). Every outbox endpoint is idempotent by id on the master, so a retry
 * after a timeout cannot create a duplicate.
 */
const OUTBOX_POST_TIMEOUT_MS = 45_000

async function post(path: string, body: unknown, timeoutMs: number = OUTBOX_POST_TIMEOUT_MS): Promise<unknown> {
  const base = apiUrl()
  if (!base) throw new Error("API master tidak tersedia")
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  let res: Response
  try {
    res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify(body),
      signal: ctrl.signal,
    })
  } catch (error) {
    if (ctrl.signal.aborted) {
      const timeout = new Error(`Master tidak menjawab ${path} dalam ${timeoutMs / 1000} detik (timeout)`)
      timeout.name = "TimeoutError"
      throw timeout
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
  if (!res.ok) {
    let parsed: unknown = null
    try {
      parsed = await res.json()
    } catch {
      /* body bukan JSON */
    }
    const detail =
      parsed && typeof parsed === "object" && typeof (parsed as { message?: unknown }).message === "string"
        ? (parsed as { message: string }).message
        : ""
    throw new MasterHttpError(
      detail ? `HTTP ${res.status} ${detail}` : `Master menolak ${path}: HTTP ${res.status}`,
      res.status,
      parsed,
    )
  }
  try {
    return await res.json()
  } catch {
    return null
  }
}

/* ── Konflik shift register (storage perangkat direset saat shift master masih terbuka) ── */

export type MasterShiftSnapshot = {
  id: string
  registerCode: string
  cashierUsername: string
  cashierName: string
  openingCash: number
  openedAt: string
}

export type MasterShiftSummary = {
  shift: MasterShiftSnapshot
  expectedCash: number
  cashSales: number
  cashRefunds: number
  cashIn: number
  cashOut: number
  transactionCount: number
}

export const POS_SHIFT_CONFLICT_KEY = "starter.pos.shift-conflict"
export const POS_SHIFT_REMAP_EVENT = "starter:pos-shift-remap"

export type ShiftConflict = { localShiftId: string; activeShift: MasterShiftSnapshot; at: string }

function coerceShiftSnapshot(raw: unknown): MasterShiftSnapshot | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== "string" || !r.id) return null
  return {
    id: r.id,
    registerCode: String(r.registerCode ?? ""),
    cashierUsername: String(r.cashierUsername ?? ""),
    cashierName: String(r.cashierName ?? r.cashierUsername ?? ""),
    openingCash: Number(r.openingCash ?? 0) || 0,
    openedAt: String(r.openedAt ?? new Date().toISOString()),
  }
}

/** Shift aktif master dari body 409 `REGISTER_SHIFT_OPEN`, atau null. */
export function registerShiftConflict(error: unknown): MasterShiftSnapshot | null {
  if (!(error instanceof MasterHttpError) || error.status !== 409) return null
  const body = error.body as Record<string, unknown> | null
  if (!body || body.code !== "REGISTER_SHIFT_OPEN") return null
  return coerceShiftSnapshot(body.activeShift)
}

function sameUser(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

export function loadShiftConflict(): ShiftConflict | null {
  try {
    const raw = localStorage.getItem(POS_SHIFT_CONFLICT_KEY)
    return raw ? (JSON.parse(raw) as ShiftConflict) : null
  } catch {
    return null
  }
}

function saveShiftConflict(value: ShiftConflict | null): void {
  try {
    if (value) localStorage.setItem(POS_SHIFT_CONFLICT_KEY, JSON.stringify(value))
    else localStorage.removeItem(POS_SHIFT_CONFLICT_KEY)
  } catch {
    /* ignore */
  }
}

/* ── Shift opened on this PC must reach the master as OPEN at the first sync ── */

export const POS_SHIFT_OPEN_ACKS_KEY = "starter.pos.shift-open-acks"

function loadShiftOpenAcks(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(POS_SHIFT_OPEN_ACKS_KEY) ?? "[]") as unknown
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

function rememberShiftOpenAck(id: string): void {
  try {
    const ids = loadShiftOpenAcks().filter((x) => x !== id)
    localStorage.setItem(POS_SHIFT_OPEN_ACKS_KEY, JSON.stringify([id, ...ids].slice(0, 50)))
  } catch {
    /* ignore */
  }
}

/**
 * The active shift of this PC was never acknowledged as open by the master (opened offline, or its
 * open item was lost): queue its open BEFORE its first receipt / cash / close, so the master sees a
 * hanging shift (and never has to invent one from a receipt). Skipped when the master already lists
 * it as open, or cannot be reached.
 */
async function ensureActiveShiftAnnounced(): Promise<void> {
  // Safety net for remote clients: a shift that is open here but unknown to the master is announced
  // through the outbox (normally `ensureShiftOpenOnMaster` already did before the first receipt).
  if (!isLanSlaveDevice()) return
  const active = peekActiveShift()
  if (!active?.id || loadShiftOpenAcks().includes(active.id)) return
  const queue = loadOutbox()
  if (queue.some((item) => item.kind === "shift-open" && item.shift.id === active.id)) return
  const open = await fetchOpenShiftIds()
  if (!open) return
  if (open.has(active.id)) {
    rememberShiftOpenAck(active.id)
    return
  }
  const next = queueShiftOpenFirst(loadOutbox(), {
    kind: "shift-open",
    shift: {
      id: active.id,
      registerCode: getRegisterCode(),
      cashierUsername: active.cashierUsername,
      cashierName: active.cashierName,
      openingCash: active.openingCash,
      openedAt: active.openedAt,
    },
    enqueuedAt: new Date().toISOString(),
  })
  saveOutbox(next)
}

/* ── Shift reconcile (shift closed on the master while this PC still had data for it) ── */

export const POS_SHIFT_RECONCILE_KEY = "starter.pos.shift-reconcile"
export const POS_SHIFT_RECONCILED_EVENT = "starter:pos-shift-reconciled"

export function loadShiftReconcileStates(): ShiftReconcileStates {
  try {
    const parsed = JSON.parse(localStorage.getItem(POS_SHIFT_RECONCILE_KEY) ?? "{}") as unknown
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as ShiftReconcileStates) : {}
  } catch {
    return {}
  }
}

function saveShiftReconcileStates(states: ShiftReconcileStates): void {
  try {
    localStorage.setItem(POS_SHIFT_RECONCILE_KEY, JSON.stringify(pruneShiftReconcileStates(states, Date.now())))
  } catch {
    /* ignore */
  }
}

/** Bangun record shift lokal dari ringkasan master (dipakai saat melanjutkan shift). */
export function shiftRecordFromMaster(
  summary: MasterShiftSummary,
  base?: Partial<PosShiftRecord>,
): PosShiftRecord {
  const totals = adoptedShiftTotals(summary, loadCashMovements(), summary.shift.id)
  return {
    virtual: false,
    ...base,
    id: summary.shift.id,
    cashierUsername: summary.shift.cashierUsername,
    cashierName: summary.shift.cashierName,
    openedAt: summary.shift.openedAt,
    openingCash: summary.shift.openingCash,
    ...totals,
  }
}

async function adoptRemappedShiftLocally(from: string, to: MasterShiftSnapshot): Promise<void> {
  remapCashMovementsShift(from, to.id)
  const active = peekActiveShift()
  if (!active || (active.id !== from && active.id !== to.id)) return
  try {
    const summary = await fetchShiftSummary(to)
    saveActiveShift(shiftRecordFromMaster(summary, active))
  } catch {
    // Master terputus lagi: minimal ganti id agar transaksi berikutnya menempel ke shift master.
    saveActiveShift({ ...active, id: to.id, openingCash: to.openingCash, openedAt: to.openedAt })
  }
}

function emitShiftRemap(from: string, to: MasterShiftSnapshot): void {
  try {
    window.dispatchEvent(new CustomEvent(POS_SHIFT_REMAP_EVENT, { detail: { from, to } }))
  } catch {
    /* ignore */
  }
}

/** Kembalikan item dead-letter milik shift lokal yatim ke antrean (dengan shiftId master). */
function reviveDeadLettersForShift(from: string, to: string): OutboxItem[] {
  const dead = loadDeadLetters()
  const revive: OutboxItem[] = []
  const keep: DeadLetterItem[] = []
  for (const entry of dead) {
    const { failedAt: _f, error: _e, attempts: _a, ...item } = entry
    const probe = [item as OutboxItem]
    if (remapOutboxShiftId(probe, from, to) > 0) revive.push(probe[0])
    else keep.push(entry)
  }
  if (revive.length) saveDeadLetters(keep)
  return revive.reverse()
}

async function getJson<T>(path: string, timeoutMs = 3_000): Promise<T> {
  const base = apiUrl()
  if (!base) throw new Error("API master tidak dikonfigurasi")
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`${base}${path}`, { headers: await authHeaders(), signal: ctrl.signal })
    if (!res.ok) throw new MasterHttpError(`Master menolak ${path}: HTTP ${res.status}`, res.status, null)
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Shift terbuka di master untuk register ini (dicek sebelum membuka shift baru).
 * `unreachable` bila master tidak bisa dihubungi — klien boleh lanjut offline.
 */
export async function fetchMasterOpenShift(
  registerCode: string,
): Promise<{ status: "none" } | { status: "open"; summary: MasterShiftSummary } | { status: "unreachable" }> {
  if (!posMasterEnabled()) return { status: "unreachable" }
  try {
    const rows = await getJson<unknown[]>(
      `/pos/shifts?status=open&registerCode=${encodeURIComponent(registerCode)}&limit=1`,
    )
    const snap = Array.isArray(rows) ? coerceShiftSnapshot(rows[0]) : null
    if (!snap) return { status: "none" }
    return { status: "open", summary: await fetchShiftSummary(snap) }
  } catch {
    return { status: "unreachable" }
  }
}

async function fetchShiftSummary(snap: MasterShiftSnapshot): Promise<MasterShiftSummary> {
  const summary = await getJson<Record<string, unknown>>(`/pos/shifts/${encodeURIComponent(snap.id)}/summary`)
  return {
    shift: coerceShiftSnapshot(summary.shift) ?? snap,
    expectedCash: Number(summary.expectedCash ?? 0) || 0,
    cashSales: Number(summary.cashSales ?? 0) || 0,
    cashRefunds: Number(summary.cashRefunds ?? 0) || 0,
    cashIn: Number(summary.cashIn ?? 0) || 0,
    cashOut: Number(summary.cashOut ?? 0) || 0,
    transactionCount: Number(summary.transactionCount ?? 0) || 0,
  }
}

let flushing = false

/** The POS outbox is being sent / a shift reconcile is running (read by the update installer). */
export function isPosOutboxFlushing(): boolean {
  return flushing
}

/** Dorong outbox ke master. Mengembalikan sisa antrean (0 = semua terkirim). */
/** Exception POS dari master (stok kurang, selisih kas, review penjualan) — E16. */
export type MasterPosException = {
  id: string
  type: string
  createdAt: string
  status?: string
  deviceId?: string
  registerCode?: string | null
  cashierUsername?: string | null
  shiftId?: string | null
  saleId?: string | null
  saleNo?: string | null
  name?: string | null
  shortBy?: number
  /** stock-shortage: true = recorded as negative stock; false = stopped at 0, HPP estimated (B5). */
  recordedNegative?: boolean
  variance?: number
  tolerance?: number
  message?: string
}

export type MasterClosedShift = {
  id: string
  registerCode?: string
  cashierUsername?: string
  cashierName?: string
  openedAt?: string
  closedAt?: string
  openingCash?: number
  variance?: number | null
  expectedCash?: number
  countedCash?: number | null
  serverCashSales?: number
  serverCashRefunds?: number
  serverCashIn?: number
  serverCashOut?: number
  /** Rincian setor/transfer ke rekening (sudah termasuk di serverCashOut). */
  serverCashOutTransfers?: { accountId: string; label: string; amount: number }[]
  transactionCount?: number
  closedByUsername?: string
  forceClose?: boolean
  status?: string
  ledgerIncomplete?: boolean
}

/** Data pengecualian lintas register dari master; `null` bila master tak terjangkau. */
export async function fetchMasterExceptionData(): Promise<{
  exceptions: MasterPosException[]
  closedShifts: MasterClosedShift[]
} | null> {
  if (!posMasterEnabled()) return null
  try {
    const [exceptions, closedShifts] = await Promise.all([
      getJson<MasterPosException[]>("/pos/exceptions?limit=500"),
      getJson<MasterClosedShift[]>("/pos/shifts?status=closed&limit=200"),
    ])
    return {
      exceptions: Array.isArray(exceptions) ? exceptions : [],
      closedShifts: Array.isArray(closedShifts) ? closedShifts : [],
    }
  } catch {
    return null
  }
}

/** Riwayat shift tertutup (+ opsional terbuka) dari master untuk halaman owner. */
export async function fetchMasterShiftLedger(limit = 300): Promise<{
  closed: MasterClosedShift[]
  open: MasterClosedShift[]
} | null> {
  if (!posMasterEnabled()) return null
  try {
    const [closed, open] = await Promise.all([
      getJson<MasterClosedShift[]>(`/pos/shifts?status=closed&limit=${limit}`, 8_000),
      getJson<MasterClosedShift[]>(`/pos/shifts?status=open&limit=100`, 5_000),
    ])
    return {
      closed: Array.isArray(closed) ? closed : [],
      open: Array.isArray(open) ? open : [],
    }
  } catch {
    return null
  }
}

export type SaveStorePolicyResult =
  | { status: "ok"; policy: StorePolicy }
  | { status: "rejected"; message: string }
  | { status: "unreachable" }

/**
 * Simpan "Kebijakan & Keamanan Toko" ke master (r8). Server hanya menerima dari PC master
 * dengan sesi owner/admin, mencatat audit, lalu slave membacanya lewat GET /pos/settings.
 */
export async function saveStorePolicyOnMaster(patch: Partial<StorePolicy>): Promise<SaveStorePolicyResult> {
  const base = apiUrl()
  if (!base) return { status: "unreachable" }
  let res: Response
  try {
    res = await fetch(`${base}/pos/settings`, { method: "PUT", headers: await authHeaders(), body: JSON.stringify(patch) })
  } catch {
    return { status: "unreachable" }
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    let message = text.slice(0, 200) || `HTTP ${res.status}`
    try {
      const parsed = JSON.parse(text) as { message?: unknown }
      if (typeof parsed.message === "string") message = parsed.message
    } catch {
      /* teks biasa */
    }
    return { status: "rejected", message }
  }
  const policy = normalizeStorePolicy(await res.json())
  cacheStorePolicy(policy)
  return { status: "ok", policy }
}

/** Id shift yang masih terbuka di master; null bila master tak terjangkau. */
export async function fetchOpenShiftIds(): Promise<Set<string> | null> {
  if (!posMasterEnabled()) return null
  try {
    const rows = await getJson<Array<{ id?: unknown }>>("/pos/shifts?status=open&limit=500")
    return new Set((Array.isArray(rows) ? rows : []).map((r) => String(r?.id ?? "")).filter(Boolean))
  } catch {
    return null
  }
}

export type FlushPosOutboxOptions = {
  /**
   * Batas item diproses per panggilan (sisanya dijadwalkan ulang).
   * Default 20 — mencegah UI freeze saat dead-letter besar.
   */
  maxItems?: number
  /**
   * Tunda hydrate penjualan + live-refresh ke background (default true).
   * Itulah penyebab utama freeze setelah "Kirim ulang dead letter".
   */
  deferPostSync?: boolean
  /** Manual sync: retry held items now instead of waiting for their per-item retry time. */
  force?: boolean
}

function blockerFromState(log: OutboxFailureLog, key: string, handling: OutboxFailureHandling): (OutboxFailureEntry & { key: string }) | null {
  const state = log.items[key]
  if (!state) return null
  return {
    key,
    at: state.lastAt,
    kind: state.kind,
    itemId: state.itemId,
    reason: state.reason,
    status: state.status,
    message: state.message,
    attempts: state.attempts,
    handling,
  }
}

/** Result of sending one item: `already-open` = the master already had this shift (treated as sent). */
export type SendPosItemOutcome = "sent" | "already-open"

/**
 * POST one POS item to the master (every endpoint is idempotent by id). Shared by the outbox flush
 * and by the direct-write path of master / browser. Throws on failure; a 409 "sudah ada di master"
 * on shift-open is not a failure (`already-open`). Any other shift-open conflict is rethrown so the
 * caller can read it with `registerShiftConflict`.
 */
export async function sendPosItem(
  item: OutboxItem,
  opts?: { timeoutMs?: number },
): Promise<SendPosItemOutcome> {
  const timeoutMs = opts?.timeoutMs ?? OUTBOX_POST_TIMEOUT_MS
  if (item.kind === "sale") {
    await post("/pos/sales", item.sale, timeoutMs)
    rememberAckedSale(item.sale.id)
  } else if (item.kind === "sale-status") {
    await post(
      `/pos/sales/${encodeURIComponent(item.saleId)}/status`,
      {
        status: item.status,
        ...(item.approvalId ? { approvalId: item.approvalId } : {}),
        ...(item.refundShiftId ? { refundShiftId: item.refundShiftId } : {}),
        ...(item.offlineApproval ? { offlineApproval: item.offlineApproval } : {}),
      },
      timeoutMs,
    )
  } else if (item.kind === "sale-return") {
    await post(`/pos/sales/${encodeURIComponent(item.saleId)}/returns`, item.payload, timeoutMs)
  } else if (item.kind === "cash-movement") {
    await post(`/pos/shifts/${encodeURIComponent(item.movement.shiftId)}/cash-movements`, item.movement, timeoutMs)
  } else if (item.kind === "shift-open") {
    try {
      await post("/pos/shifts/open", item.shift, timeoutMs)
      rememberShiftOpenAck(item.shift.id)
      const conflict = loadShiftConflict()
      if (conflict?.localShiftId === item.shift.id) saveShiftConflict(null)
    } catch (error) {
      // The master already has this shift (opened / auto-created elsewhere): nothing to send.
      if (error instanceof MasterHttpError && error.status === 409 && /sudah ada di master/i.test(error.message)) {
        rememberShiftOpenAck(item.shift.id)
        return "already-open"
      }
      throw error
    }
  } else {
    await post(
      `/pos/shifts/${encodeURIComponent(item.shiftId)}/close`,
      {
        countedCash: item.countedCash,
        expectedCash: item.expectedCash,
        variance: item.variance,
        closedByUsername: item.closedByUsername,
        forceClose: item.forceClose,
        forceClosePin: item.forceClosePin,
        ...(item.varianceApprovalId ? { varianceApprovalId: item.varianceApprovalId } : {}),
        ...(item.varianceOfflineApproval ? { varianceOfflineApproval: item.varianceOfflineApproval } : {}),
        ...(item.ledgerIncomplete ? { ledgerIncomplete: true } : {}),
        ...(item.closedAt ? { closedAt: item.closedAt } : {}),
      },
      timeoutMs,
    )
  }
  return "sent"
}

let flushPromise: Promise<number> | null = null

/** Kirim antrean ke master. Pemanggil serentak tidak menggandakan kerja (yang kedua langsung kembali). */
export function flushPosOutbox(opts?: FlushPosOutboxOptions): Promise<number> {
  if (flushPromise) return Promise.resolve(loadOutbox().length)
  const run = flushPosOutboxBody(opts).finally(() => {
    if (flushPromise === run) flushPromise = null
  })
  flushPromise = run
  return run
}

async function flushPosOutboxBody(opts?: FlushPosOutboxOptions): Promise<number> {
  if (!posMasterEnabled() || flushing) return loadOutbox().length
  flushing = true
  let networkFailed = false
  let inventoryTouched = false
  const maxItems = Math.max(1, opts?.maxItems ?? 20)
  const deferPostSync = opts?.deferPostSync !== false
  try {
    const { yieldToUi, scheduleBackgroundTask } = await import("@/lib/heavy-work")
    await ensureLanDeviceToken()
    const queue = orderOutboxForReplay(loadOutbox())
    const startedKeys = new Set(queue.map(outboxKey))
    const remaining: OutboxItem[] = []
    const remaps: Array<{ from: string; to: MasterShiftSnapshot }> = []
    let blocked = false
    let unreachable = false
    let hitLimit = false
    let processed = 0
    let sent = 0
    // Why items do not drain: per-item retry state + capped history (device-local, diagnostics).
    let failureLog = opts?.force ? clearOutboxWaits(loadOutboxFailureLog()) : loadOutboxFailureLog()
    let blocker: (OutboxFailureEntry & { key: string }) | null = null
    const holds = new OutboxHoldTracker()
    let reconcileStates = loadShiftReconcileStates()
    let reconcileDue = false
    const noteFailure = (item: OutboxItem, failure: DescribedFailure, handling: OutboxFailureHandling) => {
      const key = outboxKey(item)
      failureLog = recordOutboxFailure(failureLog, {
        key,
        kind: item.kind,
        itemId: outboxItemLabelId(item),
        failure,
        handling,
        now: Date.now(),
      }).log
      if (!blocker && handling !== "dead") blocker = { ...failureLog.entries[0], key }
    }
    for (let qi = 0; qi < queue.length; qi++) {
      if (processed >= maxItems) {
        remaining.push(...queue.slice(qi))
        hitLimit = true
        break
      }
      const item = queue[qi]
      if (blocked) {
        remaining.push(item)
        continue
      }
      const itemKey = outboxKey(item)
      // Held earlier (per-item retry time) or depends on an item held in this flush: keep it in
      // the outbox untouched and let independent items behind it continue.
      const dependent = holds.mustWait(item)
      if (dependent || outboxItemWaiting(failureLog, itemKey, Date.now())) {
        remaining.push(item)
        holds.hold(item)
        // A close that must wait keeps the next shift behind it (see outboxFailureScope).
        if (dependent && item.kind === "shift-close") blocked = true
        blocker ??= blockerFromState(failureLog, itemKey, blocked ? "blocked" : "held")
        continue
      }
      try {
        let outcome: SendPosItemOutcome
        try {
          outcome = await sendPosItem(item)
        } catch (error) {
          if (item.kind !== "shift-open") throw error
          const active = registerShiftConflict(error)
          if (!active) throw error
          if (sameUser(active.cashierUsername, item.shift.cashierUsername)) {
            // Laci & kasir yang sama: lanjutkan shift master, jangan buat shift yatim.
            const pendingIndex = qi
            remapOutboxShiftId(queue.slice(pendingIndex + 1), item.shift.id, active.id)
            remapOutboxShiftId(remaining, item.shift.id, active.id)
            queue.push(...reviveDeadLettersForShift(item.shift.id, active.id))
            saveShiftConflict(null)
            remaps.push({ from: item.shift.id, to: active })
            processed += 1
            await yieldToUi()
            continue
          }
          // Shift kasir lain masih terbuka di master: tahan antrean (jangan dead-letter)
          // sampai supervisor menutupnya; POS menampilkan peringatan.
          saveShiftConflict({ localShiftId: item.shift.id, activeShift: active, at: new Date().toISOString() })
          noteFailure(item, describeOutboxFailure(error), "blocked")
          blocked = true
          remaining.push(item)
          emitOutboxChanged()
          processed += 1
          await yieldToUi()
          continue
        }
        if (outcome === "already-open") {
          failureLog = recordOutboxSuccess(failureLog, itemKey, Date.now())
          processed += 1
          await yieldToUi()
          continue
        }
        if (item.kind === "sale" || item.kind === "sale-status" || item.kind === "sale-return") {
          inventoryTouched = true
        }
        failureLog = recordOutboxSuccess(failureLog, itemKey, Date.now())
        sent += 1
      } catch (error) {
        const failure = classifyOutboxFailure(error)
        const described = describeOutboxFailure(error)
        if (failure === "device-revoked") {
          noteFailure(item, { ...described, reason: "device-revoked" }, "blocked")
          // Token dicabut / invalid — jangan dead-letter; wajib pair ulang.
          clearLanDeviceCredentials()
          blocked = true
          remaining.push(item)
          try {
            window.dispatchEvent(
              new CustomEvent(POS_OUTBOX_EVENT, { detail: { reason: "re-pair" } }),
            )
          } catch {
            /* ignore */
          }
          processed += 1
          await yieldToUi()
          continue
        }
        if (failure === "login-required") {
          noteFailure(item, { ...described, reason: "login-required" }, "blocked")
          // Sesi login hilang/habis: perangkat tetap dikenal master — jangan dicabut dan jangan dead-letter.
          blocked = true
          remaining.push(item)
          emitOutboxChanged()
          processed += 1
          await yieldToUi()
          continue
        }
        if (failure === "pin-locked") {
          noteFailure(item, { ...described, reason: "pin-locked" }, "blocked")
          // PIN supervisor terkunci sementara: tahan antrean, jangan unpair / dead-letter (#253 A5).
          blocked = true
          remaining.push(item)
          emitOutboxChanged()
          processed += 1
          await yieldToUi()
          continue
        }
        if (failure === "permanent") {
          noteFailure(item, described, "dead")
          pushDeadLetter(item, errorText(error))
          // Skip item bermasalah — jangan blok seluruh antrean.
          processed += 1
          await yieldToUi()
          continue
        }
        // Transient. Only a network/timeout failure means "master unreachable"; an HTTP answer
        // (409, 5xx, closed shift …) holds this item (and its dependents) and lets the rest go,
        // except shift open/close which must keep their place (outboxFailureScope).
        // The master already closed this shift: compare it (report only; the item stays queued).
        if (isShiftClosedRejection(item.kind, { status: described.status, message: errorText(error) })) {
          reconcileStates = markShiftReconcilePending(reconcileStates, reconcileShiftIdOf(item), {
            reason: described.message,
            now: new Date().toISOString(),
          })
          reconcileDue = true
        }
        const scope = outboxFailureScope(item.kind, described.reason)
        noteFailure(item, described, scope)
        remaining.push(item)
        if (scope === "held") {
          holds.hold(item)
        } else {
          blocked = true
          if (scope === "network") {
            networkFailed = true
            unreachable = described.reason === "network"
          }
        }
      }
      processed += 1
      // Lepas main thread antar item — JSON besar + fetch beruntun membekukan WebView.
      await yieldToUi()
    }
    // Nota yang masuk ke antrean SELAMA flush tidak boleh tertimpa save ini.
    const arrivedDuring = loadOutbox().filter((item) => !startedKeys.has(outboxKey(item)))
    const kept = new Set<string>()
    const merged: OutboxItem[] = []
    for (const item of [...remaining, ...arrivedDuring]) {
      const key = outboxKey(item)
      if (kept.has(key)) continue
      kept.add(key)
      merged.push(item)
    }
    const nextOutbox = orderOutboxForReplay(merged)
    // Hanya item yang dimuat flush ini boleh dianggap terkirim; item dari tab lain tetap di jurnal.
    saveOutbox(nextOutbox, startedKeys)
    if (reconcileDue) {
      saveShiftReconcileStates(reconcileStates)
      scheduleBackgroundTask("pos-shift-reconcile", () => runDueShiftReconciles())
    }
    if (queue.length > 0) {
      failureLog = pruneOutboxFailureLog(failureLog, new Set(nextOutbox.map(outboxKey)))
      failureLog = {
        ...failureLog,
        lastFlush: { at: new Date().toISOString(), sent, held: holds.held, pending: nextOutbox.length, blocker },
      }
      saveOutboxFailureLog(failureLog)
    }
    for (const remap of remaps) {
      await adoptRemappedShiftLocally(remap.from, remap.to)
      emitShiftRemap(remap.from, remap.to)
      await yieldToUi()
    }
    lastFlushNetworkFailed = networkFailed
    lastFlushMoreDue = hitLimit && !blocked && !networkFailed
    // "Offline" only when the request did not reach the master; a rejection is shown as such.
    if (queue.length > 0) {
      if (unreachable) noteMasterUnreachable()
      else noteMasterReachable()
    }
    // Sisanya diproses tick berikutnya agar React sempat paint (item tertahan menunggu jadwalnya).
    if ((lastFlushMoreDue || arrivedDuring.length > 0) && !blocked && !networkFailed) {
      scheduleAutoFlush(0)
    }
    // SoT stok + hydrate penjualan: background — jangan await di jalur klik UI.
    if (inventoryTouched && !networkFailed) {
      const runLive = async () => {
        try {
          const { refreshLiveCollections } = await import("@/lib/live-refresh")
          await refreshLiveCollections()
        } catch {
          /* best-effort */
        }
      }
      if (deferPostSync) {
        scheduleBackgroundTask("pos-outbox-live-refresh", runLive)
      } else {
        await runLive()
      }
    }
    if (!networkFailed && !limitsSyncToCashierData()) {
      const runHydrate = async () => {
        try {
          await hydratePosSalesFromMaster()
        } catch {
          /* best-effort */
        }
      }
      if (deferPostSync) {
        scheduleBackgroundTask("pos-outbox-hydrate-sales", runHydrate)
      } else {
        await runHydrate()
      }
    }
    return remaining.length
  } finally {
    flushing = false
  }
}

let lastReconcileScanAt = 0
const RECONCILE_SCAN_MS = 5 * 60_000

/** Local copy of a shift (open or closed on this PC), or null when this PC has none. */
function localShiftForReconcile(shiftId: string) {
  const active = peekActiveShift()
  if (active?.id === shiftId) return { id: active.id, openingCash: active.openingCash, openedAt: active.openedAt, closing: null }
  const entry = loadShiftHistory().find((row) => row.id === shiftId)
  if (!entry) return null
  return {
    id: entry.id,
    openingCash: entry.openingCash,
    openedAt: entry.openedAt,
    closing: { closedAt: entry.closedAt, countedCash: entry.countedCash, variance: entry.variance, expectedCash: entry.expectedCash },
  }
}

/** Apply the master's answer (ack). Only an equal shift changes anything on this PC. */
function applyShiftReconcileLocally(shiftId: string, result: ShiftReconcileResponse): void {
  const out = applyShiftReconcileToOutbox(loadOutbox(), result)
  if (out.delivered.length) saveOutbox(out.items)
  const dead = applyShiftReconcileToOutbox(loadDeadLetters(), result)
  if (dead.delivered.length) saveDeadLetters(dead.items)
  for (const item of [...out.delivered, ...dead.delivered]) {
    if (item.kind === "sale") rememberAckedSale(item.sale.id)
  }
  const closing = localClosingFromResult(result)
  if (closing) {
    const active = peekActiveShift()
    if (active?.id === shiftId) {
      appendShiftHistory({ ...active, ...closing })
      saveActiveShift(null)
    } else {
      const entry = loadShiftHistory().find((row) => row.id === shiftId)
      if (entry) upsertShiftHistory([{ ...entry, ...closing }])
    }
  }
  saveShiftReconcileStates(nextShiftReconcileState(loadShiftReconcileStates(), shiftId, result, new Date().toISOString()))
  emitOutboxChanged()
  try {
    window.dispatchEvent(
      new CustomEvent(POS_SHIFT_RECONCILED_EVENT, { detail: { shiftId, decision: result.decision, status: result.status, rule: result.rule } }),
    )
  } catch {
    /* ignore */
  }
}

/** One comparison round trip. Returns false when it could not run now (retried later). */
async function reconcileShiftWithMaster(shiftId: string): Promise<boolean> {
  const shift = localShiftForReconcile(shiftId)
  if (!shift) return false
  const body = buildShiftReconcileRequest({
    shift,
    registerCode: getRegisterCode(),
    localSales: loadPosSales(),
    localMovements: loadCashMovements(),
    outbox: [...loadOutbox(), ...loadDeadLetters()],
  })
  let raw: unknown
  try {
    raw = await post(`/pos/shifts/${encodeURIComponent(shiftId)}/reconcile`, body)
  } catch (error) {
    const states = loadShiftReconcileStates()
    const prev = states[shiftId]
    const now = new Date().toISOString()
    if (error instanceof MasterHttpError && error.status === 404) {
      // Older master without the endpoint, or the master does not know this shift yet.
      if (prev) {
        saveShiftReconcileStates({ ...states, [shiftId]: { ...prev, status: /Cannot POST/i.test(error.message) ? "unsupported" : prev.status, lastRunAt: now } })
      }
      return false
    }
    if (prev) saveShiftReconcileStates({ ...states, [shiftId]: { ...prev, lastRunAt: now } })
    throw error
  }
  const result = raw as ShiftReconcileResponse | null
  if (!result || typeof result !== "object" || typeof result.status !== "string") return false
  applyShiftReconcileLocally(shiftId, result)
  return true
}

/**
 * Background job: compare shifts flagged by a 409 and, every few minutes, shifts this PC still holds
 * (open locally / queued items) that the master already closed. Never during a sale or a flush; it
 * changes nothing unless both sides are equal, so the cashier is never blocked.
 */
async function runDueShiftReconciles(): Promise<void> {
  if (!posMasterEnabled() || flushing || isCashierMidSale()) return
  const nowMs = Date.now()
  const candidates = new Set(shiftReconcileDue(loadShiftReconcileStates(), nowMs))
  if (isLanSlaveDevice() && nowMs - lastReconcileScanAt > RECONCILE_SCAN_MS) {
    lastReconcileScanAt = nowMs
    const local = new Set<string>()
    const active = peekActiveShift()
    if (active && !active.virtual) local.add(active.id)
    for (const item of loadOutbox()) {
      const id = reconcileShiftIdOf(item)
      if (id) local.add(id)
    }
    if (local.size) {
      const open = await fetchOpenShiftIds()
      if (open) for (const id of local) if (!open.has(id)) candidates.add(id)
    }
  }
  if (candidates.size === 0) return
  flushing = true
  try {
    for (const shiftId of [...candidates].slice(0, 3)) {
      if (isCashierMidSale()) break
      try {
        await reconcileShiftWithMaster(shiftId)
      } catch {
        break // master unreachable / refused: retried on a later tick
      }
    }
  } finally {
    flushing = false
  }
}

export type ShiftReconcileReportItem = {
  kind: "sale" | "cash-movement"
  id: string
  label: string
  cashEffect: number
  at: string
  source: "both" | "slave-only" | "master-only"
  late: boolean
  conflict: boolean
}

/** Stored, read-only comparison of one shift (master `GET /pos/shift-reconciles`). */
export type ShiftReconcileReportRow = {
  id: string
  shiftId: string
  registerCode?: string | null
  cashierUsername?: string | null
  status: "resolved" | "needs-review"
  rule: string
  computedAt: string
  report: {
    state: "tutup" | "gantung"
    countedFrom: "master" | "slave" | null
    openingCash: number
    countedCash: number | null
    expectedAtClose: number
    expectedFull: number
    varianceAtClose: number | null
    varianceFull: number | null
    gapVsComplete: number
    causes: ShiftReconcileReportItem[]
  }
}

export async function fetchShiftReconcileReports(): Promise<ShiftReconcileReportRow[] | null> {
  if (!posMasterEnabled()) return null
  try {
    const rows = await getJson<ShiftReconcileReportRow[]>("/pos/shift-reconciles?limit=100", 5_000)
    return Array.isArray(rows) ? rows : []
  } catch {
    return null
  }
}

/** PC master: recompute one report from current data (idempotent; never changes the shift). */
export async function recomputeShiftReconcileOnMaster(shiftId: string): Promise<boolean> {
  try {
    await post(`/pos/shifts/${encodeURIComponent(shiftId)}/reconcile/recompute`, {})
    return true
  } catch {
    return false
  }
}

/** Manual trigger (diagnostics / "Sync sekarang"). */
export async function runShiftReconcileNow(): Promise<void> {
  lastReconcileScanAt = 0
  await runDueShiftReconciles()
}

let autoFlushStarted = false
let autoFlushTimer: ReturnType<typeof setTimeout> | null = null
let autoFlushDelay = 5_000
let lastFlushNetworkFailed = false
/** The last flush stopped at `maxItems` with more items due now. */
let lastFlushMoreDue = false

let lastRecentSalesHydrateAt = 0
let lastFullSalesHydrateAt = 0

/** Master/admin: halaman terbaru tiap menit, ledger lebih lebar tiap 10 menit. */
function pullRemoteSalesIfNeeded(): void {
  if (isCashierMidSale()) return
  if (isLanSlaveDevice() && limitsSyncToCashierData()) return
  const now = Date.now()
  const full = now - lastFullSalesHydrateAt > 10 * 60_000
  if (!full && now - lastRecentSalesHydrateAt < 60_000) return
  if (full) lastFullSalesHydrateAt = now
  else lastRecentSalesHydrateAt = now
  void import("@/lib/heavy-work").then(({ scheduleBackgroundTask }) => {
    scheduleBackgroundTask("remote-sales-hydrate", async () => {
      if (isCashierMidSale()) return
      await hydratePosSalesFromMaster(full ? undefined : { limit: 300 })
    })
  })
}

function scheduleAutoFlush(ms: number): void {
  if (autoFlushTimer) clearTimeout(autoFlushTimer)
  autoFlushTimer = setTimeout(() => void autoFlushTick(), ms)
}

async function autoFlushTick(): Promise<void> {
  if (!posMasterEnabled()) {
    scheduleAutoFlush(30_000)
    return
  }
  if (isLanSlaveDevice() && getLanStatus() !== "online") {
    await probeMaster()
  }
  // `reconcileLocalSalesToOutbox` tidak lagi periodik: transaksi baru ditulis-dulu ke jurnal (write-ahead),
  // jadi tidak ada nota lokal yang perlu "ditemukan" ulang. Hanya dijalankan sekali saat migrasi.
  // Auto: hanya dead letter yang bukan penolakan permanen (#253 A4). Penolakan 4xx
  // (mis. PIN force-close salah) tetap terlihat dan menunggu "Sync sekarang".
  if (loadDeadLetters().some(isAutoRetryableDeadLetter) && getLanStatus() !== "offline") {
    try {
      await requeuePosDeadLetters({ quiet: true, flush: false, onlyAutoRetryable: true })
    } catch {
      /* lanjut flush biasa */
    }
  }
  // 403 yang mungkin sudah diterima master (mis. kasir dipasangkan ulang): kirim ulang sekali saja.
  if (loadDeadLetters().some(isRevivableRejectedDeadLetter) && getLanStatus() !== "offline") {
    try {
      await requeuePosDeadLetters({ quiet: true, flush: false, onlyRevivableRejected: true })
    } catch {
      /* lanjut flush biasa */
    }
  }
  // FIFO journals of SO delivery / stock count / adjustment waiting for the master's cost.
  if (getLanStatus() !== "offline") {
    void import("@/lib/fifo-cost-client")
      .then((m) => (m.pendingFifoJournalCount() > 0 ? m.flushFifoJournals() : null))
      .catch(() => undefined)
  }
  // Shift closed on the master while this PC still holds data for it: compare in the background.
  if (getLanStatus() !== "offline") {
    try {
      await runDueShiftReconciles()
    } catch {
      /* retried next tick */
    }
  }
  if (getLanStatus() !== "offline") {
    try {
      await ensureActiveShiftAnnounced()
    } catch {
      /* retried next tick */
    }
  }
  const pending = loadOutbox().length
  if (pending === 0) {
    // Master (dan admin di slave) menarik nota kasir lain walau antrean lokal kosong.
    void pullRemoteSalesIfNeeded()
    if (isLanSlaveDevice() && getLanStatus() !== "online") await probeMaster()
    autoFlushDelay = 5_000
    scheduleAutoFlush(getLanStatus() === "offline" ? 10_000 : 30_000)
    return
  }
  const remaining = await flushPosOutbox({ maxItems: 20, deferPostSync: true })
  // Backoff hanya saat master tak terjangkau. Antrean besar (seharian offline) dikuras segera.
  if (lastFlushNetworkFailed) {
    autoFlushDelay = Math.min(Math.max(autoFlushDelay, 5_000) * 2, 60_000)
  } else if (remaining === 0) {
    autoFlushDelay = 5_000
  } else if (lastFlushMoreDue) {
    autoFlushDelay = 0
  } else {
    // Held items wait for their own retry time; poll the queue calmly.
    autoFlushDelay = 15_000
  }
  scheduleAutoFlush(autoFlushDelay)
}

/**
 * FIFO cost of back-office stock movements, computed and applied once by the master
 * (`POST /pos/stock/fifo-apply`). Throws when the master is unreachable or refuses.
 */
export async function applyFifoMovementsOnMaster(
  movements: Array<{ id: string } & Record<string, unknown>>,
): Promise<Array<{ id: string; status: string; value: number | null; deficitCorrection: number }>> {
  const base = apiUrl()
  if (!base) throw new Error("API master tidak tersedia")
  const rows = movements.map((m) => ({ ...m, _kind: "movement" }))
  const res = await fetch(`${base}/pos/stock/fifo-apply`, {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify({ movements: rows }),
  })
  if (!res.ok) throw new MasterHttpError(`Master menolak /pos/stock/fifo-apply: HTTP ${res.status}`, res.status, null)
  const body = (await res.json()) as {
    results?: Array<{ id?: unknown; status?: unknown; value?: unknown; deficitCorrection?: unknown }>
  }
  return (Array.isArray(body.results) ? body.results : []).map((r) => ({
    id: String(r.id ?? ""),
    status: String(r.status ?? ""),
    value: r.value === null || r.value === undefined ? null : Number(r.value),
    // B4: older masters do not send it → 0 (no correction known).
    deficitCorrection: Number(r.deficitCorrection) || 0,
  }))
}

/**
 * Kirim ulang outbox otomatis (N03): saat online/reconnect, dan berkala dengan
 * backoff — tidak lagi menunggu POS dibuka atau tombol "coba lagi".
 */
export function startPosAutoFlush(): void {
  if (autoFlushStarted || typeof window === "undefined") return
  autoFlushStarted = true
  const now = () => {
    autoFlushDelay = 5_000
    scheduleAutoFlush(0)
  }
  window.addEventListener("online", now)
  window.addEventListener(LAN_RECONNECTED_EVENT, now)
  window.addEventListener(LAN_USER_SESSION_SAVED_EVENT, now)
  window.addEventListener("focus", now)
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") now()
  })
  scheduleAutoFlush(0)
}

function coerceReturnEvents(raw: unknown[]): NonNullable<PosSaleRecord["returnEvents"]> {
  return raw
    .filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === "object" && typeof (e as { at?: unknown }).at === "string")
    .map((e) => ({
      id: String(e.id ?? ""),
      at: String(e.at),
      amount: Number(e.amount ?? 0) || 0,
      lines: (Array.isArray(e.lines) ? (e.lines as Array<Record<string, unknown>>) : []).map((l) => ({
        lineIndex: Number(l.lineIndex),
        quantity: Number(l.quantity ?? 0) || 0,
        amount: Number(l.amount ?? 0) || 0,
        ...(Number.isFinite(Number(l.cost)) ? { cost: Number(l.cost) } : {}),
      })),
    }))
}

export function coercePosSale(raw: Record<string, unknown>): PosSaleRecord | null {
  if (!raw || typeof raw.id !== "string" || typeof raw.saleNo !== "string") return null
  return {
    id: raw.id,
    saleNo: raw.saleNo,
    registerCode: String(raw.registerCode ?? "RLOC"),
    shiftId: (raw.shiftId as string | null) ?? null,
    cashierUsername: String(raw.cashierUsername ?? ""),
    cashierName: String(raw.cashierName ?? ""),
    completedAt: String(raw.completedAt ?? raw.serverReceivedAt ?? new Date().toISOString()),
    lines: Array.isArray(raw.lines) ? (raw.lines as PosSaleRecord["lines"]) : [],
    itemCount: Number(raw.itemCount ?? 0),
    subtotal: Number(raw.subtotal ?? 0),
    discount: Number(raw.discount ?? 0),
    tax: Number(raw.tax ?? 0),
    total: Number(raw.total ?? 0),
    paymentMethod: String(raw.paymentMethod ?? "cash"),
    tendered: Number(raw.tendered ?? 0),
    ...(raw.returnMode === "lines"
      ? {
          returnMode: "lines" as const,
          returnedQuantities: Array.isArray(raw.returnedQuantities) ? (raw.returnedQuantities as number[]).map(Number) : [],
          returnedAmount: Number(raw.returnedAmount ?? 0),
          ...(Array.isArray(raw.returnEvents) ? { returnEvents: coerceReturnEvents(raw.returnEvents) } : {}),
        }
      : {}),
    ...(typeof raw.exchangeReturnId === "string" && raw.exchangeReturnId
      ? {
          exchangeReturnId: raw.exchangeReturnId,
          exchangeFromSaleNo: typeof raw.exchangeFromSaleNo === "string" ? raw.exchangeFromSaleNo : null,
          exchangeCredit: Number(raw.exchangeCredit ?? 0) || 0,
        }
      : {}),
    ...(Array.isArray(raw.reviewReasons) && raw.reviewReasons.length
      ? { reviewReasons: (raw.reviewReasons as unknown[]).map(String) }
      : {}),
    ...(Array.isArray(raw.fifoCorrections) && raw.fifoCorrections.length
      ? {
          fifoCorrections: (raw.fifoCorrections as Array<Record<string, unknown>>)
            .filter((c) => c && typeof c.key === "string" && Number.isFinite(Number(c.amount)))
            .map((c) => ({
              key: String(c.key),
              amount: Number(c.amount),
              ...(typeof c.date === "string" ? { date: c.date } : {}),
            })),
        }
      : {}),
    change: Number(raw.change ?? 0),
    paymentReference: (raw.paymentReference as string | null) ?? null,
    paymentAccountId: (raw.paymentAccountId as string | null | undefined) ?? null,
    status: (raw.status as PosSaleRecord["status"]) || "completed",
    ...(typeof raw.statusUpdatedAt === "string" ? { statusUpdatedAt: raw.statusUpdatedAt } : {}),
    ...(typeof raw.updatedAt === "string" ? { updatedAt: raw.updatedAt } : {}),
    promoId: (raw.promoId as string | null | undefined) ?? null,
    promoCode: (raw.promoCode as string | null | undefined) ?? null,
    promoName: (raw.promoName as string | null | undefined) ?? null,
    promoDiscount: Number(raw.promoDiscount ?? 0) || undefined,
    memberId: (raw.memberId as string | null | undefined) ?? null,
    memberName: (raw.memberName as string | null | undefined) ?? null,
    memberCode: (raw.memberCode as string | null | undefined) ?? null,
    memberTier: (raw.memberTier as string | null | undefined) ?? null,
    pointsEarned: Number(raw.pointsEarned ?? 0) || undefined,
    pointsRedeemed: Number(raw.pointsRedeemed ?? 0) || undefined,
    pointsRedeemValue: Number(raw.pointsRedeemValue ?? 0) || undefined,
    issuedVoucherCode: (raw.issuedVoucherCode as string | null | undefined) ?? null,
    issuedVoucherExpiresAt: (raw.issuedVoucherExpiresAt as string | null | undefined) ?? null,
    ...(raw.memberEffect &&
    typeof raw.memberEffect === "object" &&
    (raw.memberEffect as Record<string, unknown>).applied === true &&
    typeof (raw.memberEffect as Record<string, unknown>).memberId === "string"
      ? { memberEffect: raw.memberEffect as NonNullable<PosSaleRecord["memberEffect"]> }
      : {}),
  }
}

/** Satu halaman riwayat penjualan dari master (terbaru dulu) + total di master. */
export async function fetchPosSalesPage(input: {
  limit: number
  offset: number
  registerCode?: string
  shiftId?: string
  memberId?: string
  status?: string
  /** YYYY-MM-DD pada completedAt. */
  from?: string
  to?: string
  q?: string
}): Promise<{ rows: PosSaleRecord[]; total: number } | null> {
  const base = apiUrl()
  if (!base) return null
  const params = new URLSearchParams()
  params.set("limit", String(input.limit))
  params.set("offset", String(Math.max(0, input.offset)))
  if (input.registerCode) params.set("registerCode", input.registerCode)
  if (input.shiftId) params.set("shiftId", input.shiftId)
  if (input.memberId) params.set("memberId", input.memberId)
  if (input.status) params.set("status", input.status)
  if (input.from) params.set("from", input.from.slice(0, 10))
  if (input.to) params.set("to", input.to.slice(0, 10))
  if (input.q?.trim()) params.set("q", input.q.trim())
  try {
    const res = await fetch(`${base}/pos/sales?${params.toString()}`, {
      headers: await authHeaders(),
    })
    if (!res.ok) return null
    const raw = (await res.json()) as Record<string, unknown>[]
    if (!Array.isArray(raw)) return null
    const rows = raw.map(coercePosSale).filter((s): s is PosSaleRecord => Boolean(s))
    const total = Number(res.headers.get("x-total-count"))
    return { rows, total: Number.isFinite(total) ? total : input.offset + rows.length }
  } catch {
    return null
  }
}

/** Ledger lokal menyimpan 500 nota terbaru; riwayat lama dibuka per halaman dari master (B31). */
export const POS_SALES_HYDRATE_LIMIT = SALES_LOCAL_CAP

/**
 * Batas nota yang di-reconcile ke GL/kas setelah hydrate (Phase 3).
 * Index posted O(1) membuat skip cepat; window membatasi kasus cold index.
 */
const FINANCE_RECONCILE_WINDOW = 800

/** Master: posting Kas & Bank + GL untuk nota yang belum punya jurnal (idempotent). */
async function reconcileHydratedSalesToFinance(sales: PosSaleRecord[]): Promise<void> {
  if (typeof window === "undefined" || isLanSlaveDevice()) return
  try {
    const {
      reconcileMasterPosSalesToFinanceAsync,
      reconcileMasterPosCashMovementsToFinanceAsync,
    } = await import("@/lib/pos-finance-bridge")
    if (sales.length > 0) {
      const windowed =
        sales.length <= FINANCE_RECONCILE_WINDOW
          ? sales
          : [...sales]
              .sort((a, b) =>
                String(b.completedAt ?? "").localeCompare(String(a.completedAt ?? "")),
              )
              .slice(0, FINANCE_RECONCILE_WINDOW)
      await reconcileMasterPosSalesToFinanceAsync(windowed, { chunkSize: 40 })
    }
    // Kas masuk/keluar laci dari slave → Nest pos_cash_movements → Kas & Bank master.
    const { hydrateCollection } = await import("@/lib/collection-bridge")
    // Tanpa limit: kas in/out historis slave harus ikut (idempotent via needle).
    const rows = await hydrateCollection("pos_cash_movements")
    if (rows && rows.length > 0) {
      const movements = rows.map((row) => ({
        id: String(row.id ?? ""),
        shiftId: String(row.shiftId ?? ""),
        kind: String(row.kind ?? ""),
        amount: Number(row.amount) || 0,
        reason: String(row.reason ?? ""),
        at: row.at != null ? String(row.at) : undefined,
        destination: parseCashOutDestination(row.destination),
      }))
      await reconcileMasterPosCashMovementsToFinanceAsync(movements, { chunkSize: 40 })
    }
    // Audit: closed-shift cash count differences → drawer in Kas & Bank + Beban Selisih Kas.
    const shifts = await hydrateCollection("pos_shifts")
    if (shifts && shifts.length > 0) {
      const { reconcilePosShiftVarianceToLedger } = await import("@/lib/pos-finance-bridge")
      for (const shift of shifts) reconcilePosShiftVarianceToLedger(shift)
    }
  } catch {
    // finance bridge optional — jangan gagalkan hydrate penjualan
  }
}

/** Tarik penjualan terbaru dari Nest agar dashboard/slave melihat omzet toko. */
export async function hydratePosSalesFromMaster(opts?: { limit?: number }): Promise<number> {
  // Klien jarak jauh tidak menyalin riwayat nota: nota dibaca langsung dari master (`fetchPosSalesPage`).
  if (isLanSlaveDevice()) return 0
  const base = apiUrl()
  const cap = Math.max(1, opts?.limit ?? POS_SALES_HYDRATE_LIMIT)
  if (!base) {
    await reconcileHydratedSalesToFinance(loadPosSales())
    return 0
  }
  try {
    await ensureLanDeviceToken()
    const { yieldToUi } = await import("@/lib/heavy-work")
    const PAGE = 500
    const sales: PosSaleRecord[] = []
    for (let offset = 0; offset < cap; offset += PAGE) {
      const page = await fetchPosSalesPage({
        limit: Math.min(PAGE, cap - offset),
        offset,
      })
      if (!page || page.rows.length === 0) break
      sales.push(...page.rows)
      if (page.rows.length < PAGE || sales.length >= page.total) break
      await yieldToUi()
    }
    if (sales.length === 0) {
      await reconcileHydratedSalesToFinance(loadPosSales())
      return 0
    }
    const merged = mergePosSalesFromMaster(sales)
    // Every receipt the master listed is already on the master: never re-send another cashier's
    // receipts from `reconcileLocalSalesToOutbox` (S5).
    rememberAckedSales(sales.map((sale) => sale.id))
    // Slave tidak menulis ledger keuangan; master merekonsiliasi setelah merge.
    await reconcileHydratedSalesToFinance(merged)
    return sales.length
  } catch {
    await reconcileHydratedSalesToFinance(loadPosSales())
    return 0
  }
}

/** Total nota di Nest (header X-Total-Count). */
export async function fetchPosSalesTotalFromMaster(): Promise<number | null> {
  // #171: callers fire this together on dashboard load; share one request (lazy import avoids a module cycle).
  const { shareRead } = await import("@/lib/collection-bridge")
  return shareRead("pos-sales-total", async () => {
    const page = await fetchPosSalesPage({ limit: 1, offset: 0 })
    return page ? page.total : null
  })
}

/**
 * Publikasikan nota arsip/laporan ke Nest **tanpa** potong stok (POST /pos/sales/archive).
 * Dipakai setelah migrasi historis dan tombol “Publikasikan data laporan” di master.
 */
export async function publishArchiveSalesToMaster(
  sales: PosSaleRecord[],
  opts?: { onProgress?: (done: number, total: number) => void },
): Promise<{ ok: number; failed: number }> {
  const base = apiUrl()
  if (!base || isLanSlaveDevice()) return { ok: 0, failed: 0 }
  await ensureLanDeviceToken()
  let ok = 0
  let failed = 0
  const total = sales.length
  const BATCH = 50
  for (let i = 0; i < sales.length; i += BATCH) {
    const chunk = sales.slice(i, i + BATCH).map((sale) => ({
      ...sale,
      archive: true,
      stockEffect: "none",
    }))
    try {
      const res = await fetch(`${base}/pos/sales/archive-batch`, {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ sales: chunk }),
      })
      if (res.ok) {
        const body = (await res.json()) as { ok?: number; failed?: number }
        ok += Number(body.ok) || chunk.length
        failed += Number(body.failed) || 0
      } else {
        // Server lama tanpa batch → fallback satu-satu.
        for (const sale of chunk) {
          try {
            await post("/pos/sales/archive", sale)
            ok += 1
          } catch {
            failed += 1
          }
        }
      }
    } catch {
      for (const sale of chunk) {
        try {
          await post("/pos/sales/archive", sale)
          ok += 1
        } catch {
          failed += 1
        }
      }
    }
    opts?.onProgress?.(Math.min(i + chunk.length, total), total)
    await new Promise<void>((r) => setTimeout(r, 0))
  }
  return { ok, failed }
}

/** Nota migrasi / register MIG yang perlu masuk Nest untuk laporan slave. */
export function listLocalArchiveSalesForPublish(): PosSaleRecord[] {
  return loadPosSales().filter(
    (s) =>
      s.status === "completed" &&
      (s.registerCode === "MIG" ||
        s.id.startsWith("sale_mig_") ||
        Boolean((s as { archive?: boolean }).archive)),
  )
}

/* ── Penulisan transaksi POS ──
 * PC master: langsung ke API lokal dan baru dianggap selesai bila server menjawab OK (tanpa antrean).
 * Klien jarak jauh (PC kasir slave & browser): tulis-dulu ke jurnal antrean di perangkat (write-ahead),
 * kirim segera, tunggu OK sampai WRITE_AHEAD_WAIT_MS; bila master tidak menjawab, transaksi tetap aman di
 * antrean dan dikirim otomatis berurutan saat master terhubung lagi. */

/** Semua klien menyimpan transaksi lewat `commitPosAction` (PC master langsung, klien jarak jauh lewat antrean). */
export function posWritesDirect(): boolean {
  return posMasterEnabled()
}

/** PC master menulis langsung tanpa antrean; klien jarak jauh memakai write-ahead. */
function writesStraightToServer(): boolean {
  return resolveLanDeviceRole() === "master" && !isBrowserServerOnly()
}

/** Batas tunggu OK dari master sebelum transaksi berstatus "antre" (kasir tidak boleh menunggu lebih lama). */
export const WRITE_AHEAD_WAIT_MS = 5_000

/** A direct write must answer quickly: the cashier is waiting at the counter. */
export const DIRECT_WRITE_TIMEOUT_MS = 10_000

const DIRECT_WRITE_LABEL: Record<OutboxItem["kind"], string> = {
  sale: "Penjualan",
  "sale-status": "Perubahan status nota",
  "sale-return": "Retur",
  "cash-movement": "Kas masuk/keluar",
  "shift-open": "Pembukaan shift",
  "shift-close": "Penutupan shift",
}

/** A direct write that did not reach / was refused by the server; nothing was stored. */
export class PosWriteError extends Error {
  /**
   * `unreachable` = no answer (network / timeout); `rejected` = the server answered with an error;
   * `storage` = this device could not store the item (full / unavailable) — the sale is NOT safe.
   */
  readonly kind: "unreachable" | "rejected" | "storage"
  readonly status: number | null
  readonly itemKind: OutboxItem["kind"]
  readonly original: unknown
  constructor(kind: "unreachable" | "rejected" | "storage", message: string, itemKind: OutboxItem["kind"], status: number | null, original: unknown) {
    super(message)
    this.name = "PosWriteError"
    this.kind = kind
    this.status = status
    this.itemKind = itemKind
    this.original = original
  }
}

function serverRejectionDetail(error: MasterHttpError): string {
  const body = error.body as { message?: unknown } | null
  if (body && typeof body === "object") {
    const m = body.message
    if (typeof m === "string" && m.trim()) return m.trim()
    if (Array.isArray(m)) {
      const joined = m.filter((x): x is string => typeof x === "string").join("; ")
      if (joined) return joined
    }
  }
  return error.message.replace(/^HTTP \d+\s*/, "").trim() || `HTTP ${error.status}`
}

function toPosWriteError(item: OutboxItem, error: unknown): PosWriteError {
  const label = DIRECT_WRITE_LABEL[item.kind]
  if (error instanceof MasterHttpError) {
    noteMasterReachable()
    return new PosWriteError(
      "rejected",
      `${label} BELUM tersimpan — ditolak server: ${serverRejectionDetail(error)}`,
      item.kind,
      error.status,
      error,
    )
  }
  noteMasterUnreachable()
  return new PosWriteError(
    "unreachable",
    `${label} BELUM tersimpan — server toko tidak terjangkau atau tidak menjawab. Periksa koneksi/aplikasi server, lalu coba lagi.`,
    item.kind,
    null,
    error,
  )
}

let directRefreshPending = false

/** Refresh the read mirror (stock, receipts) in the background after a direct write (what the flush did for the outbox). */
function scheduleDirectWriteRefresh(item: OutboxItem): void {
  if (directRefreshPending) return
  directRefreshPending = true
  const touchesStock = item.kind === "sale" || item.kind === "sale-status" || item.kind === "sale-return"
  void import("@/lib/heavy-work")
    .then(({ scheduleBackgroundTask }) => {
      scheduleBackgroundTask("pos-direct-refresh", async () => {
        directRefreshPending = false
        if (touchesStock) {
          try {
            const { refreshLiveCollections } = await import("@/lib/live-refresh")
            await refreshLiveCollections()
          } catch {
            /* best-effort */
          }
        }
        if (!limitsSyncToCashierData()) {
          try {
            await hydratePosSalesFromMaster({ limit: 50 })
          } catch {
            /* best-effort */
          }
        }
      })
    })
    .catch(() => {
      directRefreshPending = false
    })
}

let storagePersistAsked = false

/** Minta browser tidak menghapus data situs ini sembarangan (antrean transaksi ada di sana). */
function requestPersistentStorage(): void {
  if (storagePersistAsked) return
  storagePersistAsked = true
  try {
    const storage = (globalThis as { navigator?: { storage?: { persist?: () => Promise<boolean> } } }).navigator?.storage
    void storage?.persist?.().catch(() => undefined)
  } catch {
    /* tidak didukung */
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function failureStatusFromText(text: string): number | null {
  const m = /\bHTTP\s+(\d{3})\b/i.exec(text)
  return m ? Number(m[1]) : null
}

/**
 * Kirim antrean sampai item `opId` keluar dari antrean aktif atau batas tunggu habis.
 * "sent" = master menerima; "queued" = tetap di antrean (dikirim otomatis nanti);
 * ditolak permanen oleh server → dilempar `PosWriteError` (item dikeluarkan dari antrean, keranjang tetap).
 */
async function drainUntil(item: OutboxItem, opId: string, waitMs: number): Promise<"sent" | "queued"> {
  const journal = outboxJournal()
  if (getLanStatus() === "offline") {
    scheduleAutoFlush(0)
    return "queued"
  }
  const deadline = Date.now() + waitMs
  const work = (async () => {
    for (let round = 0; round < 3 && journal.findActive(opId); round += 1) {
      // Flush lain sedang berjalan: tunggu selesai, lalu jalankan lagi (item baru mungkin belum terbaca olehnya).
      if (flushPromise) await flushPromise.catch(() => undefined)
      else await flushPosOutbox({ maxItems: 50, deferPostSync: true })
      if (lastFlushNetworkFailed) return
    }
  })()
  await Promise.race([work, sleep(Math.max(0, deadline - Date.now()))])
  if (!journal.findActive(opId)) {
    const dead = journal.findDead(opId)
    if (dead) {
      const text = dead.entry.error ?? ""
      journal.remove(dead)
      emitOutboxChanged()
      const label = DIRECT_WRITE_LABEL[item.kind]
      const status = failureStatusFromText(text)
      throw new PosWriteError(
        "rejected",
        `${label} BELUM tersimpan — ditolak server: ${text.replace(/^HTTP \d+\s*/, "").trim() || "ditolak"}`,
        item.kind,
        status,
        new MasterHttpError(text || "ditolak", status ?? 400, { message: text }),
      )
    }
    return "sent"
  }
  scheduleAutoFlush(getLanStatus() === "offline" ? 5_000 : 2_000)
  try {
    window.dispatchEvent(new CustomEvent(POS_QUEUED_EVENT, { detail: { kind: item.kind, opId } }))
  } catch {
    /* ignore */
  }
  return "queued"
}

/** Write-ahead untuk klien jarak jauh: simpan → kirim segera → tunggu OK sebentar → bila tidak, antre. */
async function commitWriteAhead(item: OutboxItem): Promise<SendPosItemOutcome | "queued"> {
  let opId: string
  try {
    const record = outboxJournal().append({ ...item, enqueuedAt: item.enqueuedAt ?? new Date().toISOString() })
    opId = record.entry.opId
  } catch (error) {
    if (error instanceof OutboxWriteError) {
      throw new PosWriteError(
        "storage",
        `${DIRECT_WRITE_LABEL[item.kind]} BELUM tersimpan — penyimpanan perangkat penuh atau tidak bisa ditulis. Kosongkan ruang penyimpanan, lalu coba lagi.`,
        item.kind,
        null,
        error,
      )
    }
    throw error
  }
  emitOutboxChanged()
  requestPersistentStorage()
  const outcome = await drainUntil(item, opId, WRITE_AHEAD_WAIT_MS)
  if (outcome === "sent") {
    noteMasterReachable()
    scheduleDirectWriteRefresh(item)
    return "sent"
  }
  return "queued"
}

/**
 * Commit one POS action.
 * - PC master: POST straight to the API and wait for the server OK (10 s). Throws `PosWriteError`
 *   (nothing stored; the caller must keep the cart and apply NO local effects).
 *   Idempotent by client id, so the same item may be retried after a timeout.
 * - Remote client (slave EXE / browser): write-ahead to the device journal, send right away, wait up
 *   to 5 s for the OK; otherwise `queued` (kept safe, sent automatically in order). Throws
 *   `PosWriteError` when the server refuses it for good (4xx) or this device cannot store it.
 */
export async function commitPosAction(item: OutboxItem): Promise<SendPosItemOutcome | "queued"> {
  if (!posMasterEnabled()) {
    enqueue(item)
    return "queued"
  }
  // Tutup paksa memakai PIN: PIN tidak boleh mengendap di penyimpanan perangkat, jadi dikirim langsung.
  const carriesPin = item.kind === "shift-close" && Boolean(item.forceClosePin)
  if (!writesStraightToServer() && !carriesPin) return commitWriteAhead(item)
  let outcome: SendPosItemOutcome
  try {
    await ensureLanDeviceToken()
    outcome = await sendPosItem(item, { timeoutMs: DIRECT_WRITE_TIMEOUT_MS })
  } catch (error) {
    throw toPosWriteError(item, error)
  }
  noteMasterReachable()
  scheduleDirectWriteRefresh(item)
  return outcome
}

type ShiftCloseInput = Parameters<typeof pushShiftCloseToMaster>[0]

/** Direct mode counterpart of `pushShiftCloseToMaster` (throws `PosWriteError`; the close time is taken now). */
export async function commitShiftClose(input: ShiftCloseInput): Promise<SendPosItemOutcome | "queued"> {
  return commitPosAction({ kind: "shift-close", closedAt: new Date().toISOString(), ...input })
}

/** The master no longer has this shift open (unknown or already closed): a local close has nothing left to send. */
export function isShiftGoneOnMaster(error: unknown): boolean {
  if (!(error instanceof PosWriteError) || error.kind !== "rejected") return false
  return error.status === 404 || (error.status === 409 && /sudah tertutup/i.test(error.message))
}

/**
 * Before the pay dialog (direct mode): is the server answering? True = continue.
 * Skips the probe when the last contact was fine.
 */
export async function preflightDirectWrite(): Promise<boolean> {
  // Klien jarak jauh boleh menjual walau master putus (transaksi masuk antrean).
  if (!posMasterEnabled() || !writesStraightToServer()) return true
  if (getLanStatus() === "online") return true
  return probeMaster()
}

const shiftAnnounceInFlight = new Map<string, Promise<void>>()

/** True when this PC already knows the master has this shift open (acknowledged open). */
export function isShiftOpenAcked(shiftId: string): boolean {
  return loadShiftOpenAcks().includes(shiftId)
}

/**
 * Direct mode: make sure the master has the shift before a receipt / cash movement / close that
 * refers to it (an auto-opened shift is only local until now). Idempotent; throws `PosWriteError`
 * (a 409 `REGISTER_SHIFT_OPEN` keeps its body: read it with `registerShiftConflict(error.original)`).
 */
export async function ensureShiftOpenOnMaster(shift: Extract<OutboxItem, { kind: "shift-open" }>["shift"]): Promise<void> {
  if (!posWritesDirect() || isShiftOpenAcked(shift.id)) return
  // Klien jarak jauh: pembukaan shift yang sudah menunggu di antrean tidak diumumkan (dan ditunggu) dua kali.
  if (!writesStraightToServer() && outboxJournal().findActive(`open:${shift.id}`)) return
  let run = shiftAnnounceInFlight.get(shift.id)
  if (!run) {
    run = commitPosAction({ kind: "shift-open", shift })
      .then(() => undefined)
      .finally(() => {
        shiftAnnounceInFlight.delete(shift.id)
      })
    shiftAnnounceInFlight.set(shift.id, run)
  }
  await run
}

/** Masukkan item ke antrean (tanpa menunggu). Melempar `OutboxWriteError` bila perangkat tidak bisa menyimpannya. */
export function enqueuePosItem(item: OutboxItem): void {
  if (!posMasterEnabled()) return
  outboxJournal().append({ ...item, enqueuedAt: item.enqueuedAt ?? new Date().toISOString() })
  emitOutboxChanged()
  requestPersistentStorage()
  // #69 browser-server-only: flush segera (bukan antrean diam-diam seperti slave EXE).
  if (isBrowserServerOnly()) {
    void flushPosOutbox({ maxItems: 50, deferPostSync: true })
    return
  }
  // Batch kecil + hydrate deferred — jangan bekukan UI kasir setelah tiap nota.
  void flushPosOutbox({ maxItems: 5, deferPostSync: true })
}

function enqueue(item: OutboxItem): void {
  try {
    enqueuePosItem(item)
  } catch (error) {
    // Penyimpanan penuh: jangan diam-diam (transaksi ini belum aman). Pemanggil yang butuh kepastian memakai `commitPosAction`.
    console.error("[pos-outbox] gagal menyimpan item antrean:", error)
    try {
      window.dispatchEvent(new CustomEvent(POS_OUTBOX_EVENT, { detail: { reason: "storage-full" } }))
    } catch {
      /* ignore */
    }
  }
}

export function posOutboxTiming(): { pending: number; dead: number; enqueuedTimes: string[] } {
  const items = loadOutbox()
  return {
    pending: items.length,
    dead: loadDeadLetters().length,
    enqueuedTimes: items.map((item) => item.enqueuedAt || (item.kind === "sale" ? item.sale.completedAt : "")),
  }
}

/** Ringkasan nota master untuk satu register (Cek & Perbaiki). */
export async function fetchSalesDigest(
  registerCode: string,
): Promise<{ count: number; nominal: number; partial: boolean } | null> {
  const base = apiUrl()
  if (!base || !registerCode) return null
  try {
    const res = await fetch(`${base}/pos/sales/digest?registerCode=${encodeURIComponent(registerCode)}`, {
      headers: await authHeaders(),
    })
    if (!res.ok) return null
    const body = (await res.json()) as { count?: unknown; nominal?: unknown; partial?: unknown }
    return {
      count: Number(body.count) || 0,
      nominal: Number(body.nominal) || 0,
      partial: Boolean(body.partial),
    }
  } catch {
    return null
  }
}

export type SalesReportDigest = {
  transactions: number
  revenue: number
  /** HPP agregat dari unitCost baris nota (0 bila server lama / belum ada HPP). */
  cogs: number
  /** Total qty terjual (0 bila server lama). */
  itemsSold: number
  /** Nota dengan member (0 bila server lama). */
  memberTx: number
  byDay: Array<{ day: string; transactions: number; revenue: number }>
  byPayment: Array<{ paymentMethod: string; transactions: number; revenue: number }>
  source: "sql" | "scan"
  /** Server memotong pemindaian (periode sangat besar): angka bisa kurang dari sebenarnya. */
  partial: boolean
}

/** Normalisasi respons `/pos/sales/report-digest`; server lama tanpa HPP/item tetap terbaca. */
export function coerceSalesReportDigest(body: Partial<SalesReportDigest>): SalesReportDigest {
  return {
    transactions: Number(body.transactions) || 0,
    revenue: Number(body.revenue) || 0,
    cogs: Math.max(0, Number(body.cogs) || 0),
    itemsSold: Math.max(0, Number(body.itemsSold) || 0),
    memberTx: Math.max(0, Number(body.memberTx) || 0),
    byDay: Array.isArray(body.byDay)
      ? body.byDay.map((r) => ({
          day: String(r.day ?? "").slice(0, 10),
          transactions: Number(r.transactions) || 0,
          revenue: Number(r.revenue) || 0,
        }))
      : [],
    byPayment: Array.isArray(body.byPayment)
      ? body.byPayment.map((r) => ({
          paymentMethod: String(r.paymentMethod ?? "—"),
          transactions: Number(r.transactions) || 0,
          revenue: Number(r.revenue) || 0,
        }))
      : [],
    source: body.source === "scan" ? "scan" : "sql",
    partial: body.partial === true,
  }
}

/** Agregat laporan penjualan dari Nest (Phase 4) — tanpa unduh nota penuh. */
export async function fetchSalesReportDigest(input?: {
  from?: string
  to?: string
}): Promise<SalesReportDigest | null> {
  const base = apiUrl()
  if (!base) return null
  const params = new URLSearchParams()
  if (input?.from) params.set("from", input.from.slice(0, 10))
  if (input?.to) params.set("to", input.to.slice(0, 10))
  const qs = params.toString()
  try {
    const res = await fetch(`${base}/pos/sales/report-digest${qs ? `?${qs}` : ""}`, {
      headers: await authHeaders(),
    })
    if (!res.ok) return null
    return coerceSalesReportDigest((await res.json()) as Partial<SalesReportDigest>)
  } catch {
    return null
  }
}

export type MasterApprovalResult =
  | { status: "master"; approvalId: string; approverUsername: string }
  | { status: "disabled" }
  | { status: "rejected"; message: string }
  | { status: "unreachable" }

/**
 * Minta approval supervisor ke master. Hasil dibedakan agar pemanggil bisa
 * memutuskan: master menolak (berhenti) vs master tak terjangkau (jatuh ke
 * verifikasi lokal sebagai approval offline yang ditandai di audit).
 */
export async function verifyApprovalOnMaster(input: {
  action: string
  targetId: string
  approverUsername: string
  pin: string
  requestedByUsername: string
  reason?: string
  /** Wajib approval server walau di PC master (mis. kas keluar besar, E08). */
  requireServer?: boolean
}): Promise<MasterApprovalResult> {
  const { requireServer, ...payload } = input
  // Approval jarak jauh hanya relevan untuk slave; master verifikasi lokal.
  if (!requireServer && !isLanSlaveDevice() && resolveLanDeviceRole() === "master") {
    return { status: "disabled" }
  }
  const base = apiUrl()
  if (!base) return { status: "disabled" }
  let res: Response
  try {
    res = await fetch(`${base}/pos/approvals/verify`, {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify(payload),
    })
  } catch {
    return { status: "unreachable" }
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    return { status: "rejected", message: text.slice(0, 200) || `HTTP ${res.status}` }
  }
  const data = (await res.json()) as { approvalId: string; approverUsername: string }
  return { status: "master", approvalId: data.approvalId, approverUsername: data.approverUsername }
}

export type RegisterUserResult =
  | { status: "ok" }
  | { status: "rejected"; message: string }
  | { status: "unreachable" }

/**
 * Daftarkan/perbarui user POS (termasuk PIN) di master.
 * Slave hanya boleh mendaftarkan kasir baru, atau mengganti PIN dengan PIN lama
 * (`currentPin`) — role lain diatur di PC master (B10).
 */
export async function registerUserOnMaster(input: {
  username: string
  name: string
  role: string
  pin: string
  currentPin?: string
  /** Slave: user/PIN baru wajib sesi manager+ atau PIN supervisor (temuan r7). */
  approverUsername?: string
  approverPin?: string
}): Promise<RegisterUserResult> {
  const base = apiUrl()
  if (!base) return { status: "unreachable" }

  const { getSafeFetch } = await import("@starter/client-sdk")
  const {
    clearLanDeviceCredentials,
    ensureLanDeviceToken,
    isLanSlaveDevice,
    repairMasterDeviceToken,
  } = await import("@/lib/lan-role-store")

  async function postOnce(): Promise<Response> {
    return getSafeFetch()(`${base}/pos/users`, {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify(input),
    })
  }

  try {
    let res = await postOnce()
    // Master desktop: token basi (sidecar DB baru) → pair ulang sekali lalu coba lagi.
    if (res.status === 401 && !isLanSlaveDevice()) {
      clearLanDeviceCredentials()
      const repaired = (await repairMasterDeviceToken()) ?? (await ensureLanDeviceToken({ forceValidate: true }))
      if (repaired) res = await postOnce()
    }
    if (res.ok) return { status: "ok" }
    let message = `HTTP ${res.status}`
    try {
      const body = (await res.json()) as { message?: string | string[] }
      if (typeof body.message === "string") message = body.message
      else if (Array.isArray(body.message)) message = body.message.join(", ")
    } catch {
      /* ignore */
    }
    if (res.status >= 500) return { status: "unreachable" }
    if (res.status === 401) {
      return {
        status: "rejected",
        message:
          message.includes("Token") || message.includes("token")
            ? `${message} — buka Pengaturan → Peran LAN → Pasang ulang ke sidecar.`
            : message,
      }
    }
    return { status: "rejected", message }
  } catch {
    return { status: "unreachable" }
  }
}

export function pushSaleToMaster(sale: PosSaleRecord): void {
  enqueue({ kind: "sale", sale })
}

export function pushSaleStatusToMaster(
  saleId: string,
  status: "refunded" | "voided",
  approvalId?: string,
  refundShiftId?: string,
  offlineApproval?: OfflineApproval,
): void {
  enqueue({ kind: "sale-status", saleId, status, approvalId, refundShiftId, offlineApproval })
}

/** Retur per baris ke master (idempoten per payload.id). */
export function pushSaleReturnToMaster(
  saleId: string,
  payload: Extract<OutboxItem, { kind: "sale-return" }>["payload"],
): void {
  enqueue({ kind: "sale-return", saleId, payload })
}

export function pushShiftOpenToMaster(shift: Extract<OutboxItem, { kind: "shift-open" }>["shift"]): void {
  enqueue({ kind: "shift-open", shift })
}

/** Kas masuk/keluar → master, agar expected cash tutup shift resmi ikut menghitungnya. */
export function pushCashMovementToMaster(
  movement: Extract<OutboxItem, { kind: "cash-movement" }>["movement"],
): void {
  enqueue({ kind: "cash-movement", movement })
}

export function pushShiftCloseToMaster(input: {
  shiftId: string
  countedCash: number | null
  expectedCash: number
  variance: number | null
  closedByUsername?: string
  forceClose?: boolean
  forceClosePin?: string
  varianceApprovalId?: string
  varianceOfflineApproval?: OfflineApproval
  ledgerIncomplete?: boolean
}): void {
  enqueue({ kind: "shift-close", closedAt: new Date().toISOString(), ...input })
}

/* ── Pemulihan failover: kirim ulang item "sent" yang belum ada di master baru ── */

export type FailoverResendCheck = {
  /** Item sent dalam retensi yang diperiksa ke master. */
  checked: number
  /** Item sent lebih tua dari retensi (tidak diperiksa). */
  skippedOld: number
  /** Jumlah item yang belum ada di master. */
  missing: number
  /** Ringkasan, mis. "3 nota, 1 retur". */
  summary: string
  /** Kunci idempoten item yang akan dikirim (dipakai `runFailoverResend`). */
  opIds: string[]
}

/**
 * Hanya baca: tanya master id mana dari jurnal "sent" (≤ 7 hari) yang belum ada. Tidak mengubah jurnal.
 * Melempar bila master tidak terjangkau (jangan menganggap "tidak ada yang hilang").
 */
export async function checkFailoverResend(now: number = Date.now()): Promise<FailoverResendCheck> {
  if (!isLanSlaveDevice() || !posMasterEnabled()) throw new Error("Hanya untuk PC kasir slave / browser")
  const sent = outboxJournal().listSent()
  const eligible = eligibleSentRecords(sent, now)
  const results: unknown[] = []
  for (const chunk of chunkMissingQuery(buildMissingQuery(eligible))) {
    results.push(await post("/pos/records/missing", chunk, DIRECT_WRITE_TIMEOUT_MS))
  }
  const plan = planFailoverResend(sent, mergeMissingResults(results as Array<Record<string, unknown> | null>), now)
  return {
    checked: plan.checked,
    skippedOld: plan.skippedOld,
    missing: plan.toResend.length,
    summary: describeResendCount(plan.toResend),
    opIds: plan.toResend.map((record) => record.entry.opId),
  }
}

export type FailoverResendResult = {
  requeued: number
  /** Sudah diterima master (kembali ke jurnal sent). */
  delivered: number
  /** Masih di antrean (master putus / menunggu). Dikirim otomatis nanti. */
  waiting: number
  /** Ditolak master (masuk dead letter, tetap tersimpan). */
  rejected: number
}

/**
 * Kembalikan item hasil `checkFailoverResend` ke antrean aktif (tulis-dulu, jurnal sent baru dilepas setelah
 * entri antrean terverifikasi) lalu kirim lewat jalur antrean biasa: server idempoten per id (yang sudah ada diabaikan).
 */
export async function runFailoverResend(opIds: string[]): Promise<FailoverResendResult> {
  if (!isLanSlaveDevice() || !posMasterEnabled()) throw new Error("Hanya untuk PC kasir slave / browser")
  const journal = outboxJournal()
  const wanted = new Set(opIds)
  let requeued = 0
  for (const record of journal.listSent()) {
    if (!wanted.has(record.entry.opId)) continue
    journal.requeueSent(record)
    requeued += 1
  }
  if (requeued > 0) {
    emitOutboxChanged()
    requestPersistentStorage()
  }
  const rounds = 8 + Math.ceil(requeued / 50)
  for (let round = 0; round < rounds && journal.listActive().some((r) => wanted.has(r.entry.opId)); round += 1) {
    if (flushPromise) await flushPromise.catch(() => undefined)
    else await flushPosOutbox({ maxItems: 50, deferPostSync: true })
    if (lastFlushNetworkFailed) break
    await sleep(200)
  }
  emitOutboxChanged()
  const active = journal.listActive().filter((r) => wanted.has(r.entry.opId)).length
  const rejected = journal.listDead().filter((r) => wanted.has(r.entry.opId)).length
  const delivered = journal.listSent().filter((r) => wanted.has(r.entry.opId)).length
  return { requeued, delivered, waiting: active, rejected }
}

export function posOutboxPendingCount(): number {
  return loadOutbox().length
}

export function posOutboxDeadCount(): number {
  return loadDeadLetters().length
}

/** Dead letter yang masih akan dicoba ulang otomatis (bukan penolakan permanen). */
export function posOutboxAutoRetryableDeadCount(): number {
  return loadDeadLetters().filter(isAutoRetryableDeadLetter).length
}

/** Penolakan 403 yang belum pernah dikirim ulang (akan dicoba sekali otomatis). */
export function posOutboxRevivableRejectedCount(): number {
  return loadDeadLetters().filter(isRevivableRejectedDeadLetter).length
}

/** Penolakan permanen terbaru untuk ditampilkan ke kasir/owner (#253 A4). */
export function posOutboxLatestRejection(): { count: number; error: string; failedAt: string } | null {
  const rejected = loadDeadLetters().filter((entry) => !isAutoRetryableDeadLetter(entry))
  if (rejected.length === 0) return null
  return { count: rejected.length, error: rejected[0].error, failedAt: rejected[0].failedAt }
}

export function clearPosOutboxDeadLetters(): void {
  saveDeadLetters([])
}

export function retryPosOutboxFlush(): void {
  void flushPosOutbox({ maxItems: 20, deferPostSync: true })
}

/**
 * Masukkan kembali item dead-letter ke antrean lalu flush bertahap di background.
 * Mengembalikan jumlah item yang di-requeue (bukan yang sudah selesai terkirim).
 */
export async function requeuePosDeadLetters(opts?: {
  /** Jangan tampilkan heavy-work toast (dipakai unified Sync). */
  quiet?: boolean
  /** Default true — flush setelah requeue. */
  flush?: boolean
  /** Jalur otomatis: lewati penolakan permanen (tetap di dead-letter untuk ditinjau). */
  onlyAutoRetryable?: boolean
  /** Hanya penolakan 403 yang belum pernah dikirim ulang (sekali, lihat isRevivableRejectedDeadLetter). */
  onlyRevivableRejected?: boolean
}): Promise<number> {
  const all = loadDeadLetters()
  const pick = opts?.onlyAutoRetryable
    ? isAutoRetryableDeadLetter
    : opts?.onlyRevivableRejected
      ? isRevivableRejectedDeadLetter
      : null
  const dead = pick ? all.filter(pick) : all
  if (dead.length === 0) return 0
  const kept = pick ? all.filter((entry) => !pick(entry)) : []
  const revivedAt = new Date().toISOString()
  const items: OutboxItem[] = dead.map(
    ({ failedAt: _f, error: _e, attempts: _a, ...item }) => ({ ...item, revivedAt }) as OutboxItem,
  )
  saveOutbox([...loadOutbox(), ...items.reverse()])
  saveDeadLetters(kept)
  emitOutboxChanged()
  const shouldFlush = opts?.flush !== false
  if (!shouldFlush) return items.length

  const quiet = opts?.quiet === true
  const { startHeavyWork, endHeavyWork, yieldToUi } = await import(
    "@/lib/heavy-work"
  )
  const workId = quiet
    ? ""
    : startHeavyWork({
        title: "Kirim ulang outbox POS",
        detail: `${items.length} item — proses di latar belakang`,
        percent: 0,
      })
  try {
    await yieldToUi()
    // Batch kecil + post-sync deferred → UI tetap bisa diklik.
    await flushPosOutbox({ maxItems: 8, deferPostSync: true })
    if (!quiet && workId) {
      endHeavyWork(workId, {
        ok: true,
        title: "Outbox diproses",
        detail: "Sisa antrean dilanjutkan otomatis di background.",
      })
    }
  } catch (error) {
    if (!quiet && workId) {
      endHeavyWork(workId, {
        ok: false,
        title: "Flush outbox gagal",
        detail: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return items.length
}


const CASH_LIMITS_KEY = "starter.pos.cash-limits"
export const STORE_POLICY_EVENT = "starter:store-policy"

function cacheStorePolicy(policy: StorePolicy): void {
  try {
    localStorage.setItem(CASH_LIMITS_KEY, JSON.stringify(policy))
    window.dispatchEvent(new Event(STORE_POLICY_EVENT))
  } catch {
    /* ignore */
  }
}

/** Kebijakan toko (r8) dari master; cache lokal → default longgar bila belum pernah terbaca. */
export function loadCachedStorePolicy(): StorePolicy {
  try {
    const raw = localStorage.getItem(CASH_LIMITS_KEY)
    if (raw) return normalizeStorePolicy(JSON.parse(raw))
  } catch {
    /* ignore */
  }
  return normalizeStorePolicy(null)
}

export async function refreshStorePolicy(): Promise<StorePolicy> {
  const base = apiUrl()
  if (!base) return loadCachedStorePolicy()
  try {
    const res = await fetch(`${base}/pos/settings`, { headers: await authHeaders() })
    if (!res.ok) return loadCachedStorePolicy()
    const policy = normalizeStorePolicy(await res.json())
    const before = localStorage.getItem(CASH_LIMITS_KEY)
    if (before !== JSON.stringify(policy)) cacheStorePolicy(policy)
    return policy
  } catch {
    return loadCachedStorePolicy()
  }
}

export const loadCachedCashLimits = loadCachedStorePolicy
export const refreshCashLimits = refreshStorePolicy
