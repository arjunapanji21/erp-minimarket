/**
 * Stok opname: setiap hitungan dikirim ke master sebagai EVENT kecil (bukan seluruh sesi).
 *
 * - Event punya UUID sekali pakai, disimpan dulu di antrean tahan-restart (localStorage), lalu
 *   dikirim segera (`POST /stock-taking/:sessionId/counts`). Id yang sama dipakai di setiap
 *   percobaan; master menerapkan tiap id paling banyak sekali, jadi kirim ulang aman.
 * - Tampilan sesi = data sesi dari cache (hasil hidrasi server) + overlay antrean
 *   (`withPendingCounts`): hidrasi tidak menghapus hitungan yang belum terkirim.
 * - Gagal jaringan / master mati → tetap di antrean, dicoba lagi dengan backoff 3 → 30 dtk dan saat
 *   online / tersambung ulang / halaman terlihat. Ditolak master (409/validasi) → keluar dari
 *   antrean dengan pemberitahuan jelas. Master lama tanpa endpoint (404) → tetap di antrean +
 *   pesan "Perbarui aplikasi PC master".
 */
import { fieldHashes } from "@/lib/collection-sync-plan"
import {
  assertStockTakingWritable,
  canEditSession,
  STOCK_TAKING_MAX_LINES,
  STOCK_TAKING_STORAGE_KEY,
  type StockTakingActor,
  type StockTakingLine,
  type StockTakingSession,
} from "@/lib/stock-taking-store"
import type { InventoryItem } from "@/lib/inventory-store"

export const STOCK_COUNT_QUEUE_KEY = "starter.stock-taking.count-queue"
export const STOCK_COUNT_QUEUE_EVENT = "starter:stock-count-queue"
export const STOCK_COUNT_NOTICE_EVENT = "starter:stock-count-notice"
export const STOCK_TAKING_UPDATED_EVENT = "starter:stock-taking-updated"
/** Sama dengan batas server. */
export const STOCK_COUNT_BATCH_MAX = 200
export const STOCK_COUNT_BACKOFF_MIN_MS = 3_000
export const STOCK_COUNT_BACKOFF_MAX_MS = 30_000

export type StockCountMode = "set" | "add" | "remove"

export type StockCountItemSnapshot = { sku: string; name: string; unit: string; quantity: number }

export type StockCountEvent = {
  id: string
  sessionId: string
  itemId: string
  mode: StockCountMode
  qty?: number
  unitCost?: number
  notes?: string
  /** Wajib untuk baris baru; juga menyegarkan qty buku baris yang ada. */
  item?: StockCountItemSnapshot
  countedAt: string
  countedBy: string
}

export type StockCountNotice = {
  kind: "rejected" | "outdated-master" | "needs-login" | "session-missing"
  sessionId: string
  count: number
  message: string
}

export type StockCountSendResult = {
  applied: number
  duplicates: number
  rejected: Array<{ id: string; reason: string }>
  version: number
  updatedAt: string
  status: string
  touched?: Array<{ itemId: string; line: Record<string, unknown> | null }>
}

export class StockCountSendError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export type StockCountSender = (sessionId: string, events: StockCountEvent[]) => Promise<StockCountSendResult>
export type StockSessionFetcher = (sessionId: string) => Promise<Record<string, unknown> | null>

/* ── Id sekali pakai ─────────────────────────────────────────────── */

export function newCountEventId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (c && typeof c.randomUUID === "function") return c.randomUUID()
  // HP membuka http://192.168.x.x (bukan secure context): randomUUID tidak ada, getRandomValues ada.
  const bytes = new Uint8Array(16)
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes)
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256)
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Backoff 3 → 6 → 12 → 24 → 30 dtk (maks). */
export function countBackoffMs(attempt: number): number {
  const n = Math.max(0, Math.floor(attempt))
  return Math.min(STOCK_COUNT_BACKOFF_MAX_MS, STOCK_COUNT_BACKOFF_MIN_MS * 2 ** Math.min(n, 10))
}

/* ── Penerapan event ke baris (sama dengan server: stock-count.ts) ── */

/** Id baris baru diturunkan dari id event: klien dan server membentuk baris yang sama. */
export function lineIdForEvent(eventId: string): string {
  return `stl_${eventId.replace(/[^A-Za-z0-9]/g, "").slice(0, 24)}`
}

function finite(value: unknown): number | null {
  if (typeof value === "string" && value.trim() === "") return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** Terapkan event ke salinan baris. Mengembalikan baris baru (tidak memutasi masukan). */
export function applyCountEventToLines(lines: StockTakingLine[], event: StockCountEvent): StockTakingLine[] {
  const index = lines.findIndex((l) => l.itemId === event.itemId)
  if (event.mode === "remove") return index >= 0 ? lines.filter((_, i) => i !== index) : lines
  const qty = finite(event.qty)
  if (qty === null) return lines
  const unitCost = event.unitCost === undefined ? null : Math.max(0, finite(event.unitCost) ?? 0)
  const snapshotQty = event.item ? finite(event.item.quantity) : null
  if (index >= 0) {
    const line = lines[index]!
    const current = line.countedQty ?? 0
    const next = event.mode === "add" ? Math.max(0, current + qty) : Math.max(0, qty)
    const copy = lines.slice()
    copy[index] = {
      ...line,
      countedQty: next,
      systemQty: snapshotQty !== null ? snapshotQty : line.systemQty,
      unitCost: unitCost !== null ? unitCost : line.unitCost,
    }
    return copy
  }
  if (lines.length >= STOCK_TAKING_MAX_LINES || !event.item) return lines
  const fresh: StockTakingLine = {
    id: lineIdForEvent(event.id),
    itemId: event.itemId,
    sku: event.item.sku,
    name: event.item.name,
    unit: event.item.unit || "pcs",
    imageUrl: "",
    systemQty: snapshotQty ?? 0,
    countedQty: Math.max(0, qty),
    unitCost: unitCost ?? 0,
  }
  return [fresh, ...lines]
}

/** Sesi untuk ditampilkan: data cache + hitungan yang belum terkirim (urut seperti dicatat). */
export function withPendingCounts(
  session: StockTakingSession,
  events: readonly StockCountEvent[] = pendingCountEvents(session.id),
): StockTakingSession {
  const mine = events.filter((e) => e.sessionId === session.id)
  if (mine.length === 0) return session
  let lines = session.lines
  for (const event of mine) lines = applyCountEventToLines(lines, event)
  return { ...session, status: session.status === "draft" ? "counting" : session.status, lines }
}

/* ── Antrean tahan-restart ───────────────────────────────────────── */

function isEvent(value: unknown): value is StockCountEvent {
  if (!value || typeof value !== "object") return false
  const e = value as Record<string, unknown>
  return (
    typeof e.id === "string" && e.id !== "" && typeof e.sessionId === "string" && typeof e.itemId === "string" &&
    (e.mode === "set" || e.mode === "add" || e.mode === "remove")
  )
}

export function loadCountQueue(): StockCountEvent[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STOCK_COUNT_QUEUE_KEY) ?? "[]") as unknown
    return Array.isArray(parsed) ? parsed.filter(isEvent) : []
  } catch {
    return []
  }
}

function emit(name: string, detail?: unknown): void {
  try {
    if (typeof window === "undefined") return
    const Ctor = (globalThis as { CustomEvent?: typeof CustomEvent }).CustomEvent
    window.dispatchEvent(Ctor ? new Ctor(name, { detail }) : new Event(name))
  } catch {
    /* ignore */
  }
}

function saveCountQueue(events: StockCountEvent[]): boolean {
  try {
    if (events.length === 0) localStorage.removeItem(STOCK_COUNT_QUEUE_KEY)
    else localStorage.setItem(STOCK_COUNT_QUEUE_KEY, JSON.stringify(events))
  } catch {
    return false
  }
  emit(STOCK_COUNT_QUEUE_EVENT)
  return true
}

export function pendingCountEvents(sessionId?: string): StockCountEvent[] {
  const all = loadCountQueue()
  return sessionId ? all.filter((e) => e.sessionId === sessionId) : all
}

export function pendingCountTotal(sessionId?: string): number {
  return pendingCountEvents(sessionId).length
}

/** Simpan event ke antrean (idempoten per id). false = penyimpanan penuh. */
export function enqueueCountEvent(event: StockCountEvent): boolean {
  const queue = loadCountQueue()
  if (queue.some((e) => e.id === event.id)) return true
  return saveCountQueue([...queue, event])
}

function removeEvents(ids: ReadonlySet<string>): void {
  if (ids.size === 0) return
  saveCountQueue(loadCountQueue().filter((e) => !ids.has(e.id)))
}

/* ── Status & pemberitahuan ──────────────────────────────────────── */

export type StockCountQueueState = {
  /** Kenapa antrean tidak terkirim saat ini (null = normal / sedang mencoba). */
  blocked: "outdated-master" | "needs-login" | "offline" | null
  lastError: string | null
  nextRetryMs: number | null
}

let queueState: StockCountQueueState = { blocked: null, lastError: null, nextRetryMs: null }

export function getCountQueueState(): StockCountQueueState {
  return queueState
}

function setQueueState(next: StockCountQueueState): void {
  queueState = next
  emit(STOCK_COUNT_QUEUE_EVENT)
}

export const OUTDATED_MASTER_MESSAGE =
  "Perbarui aplikasi PC master — versi master belum mendukung kirim hitungan. Hitungan tetap tersimpan di perangkat ini."

const REASON_LABEL: Record<string, string> = {
  "line-limit": `Maksimal ${STOCK_TAKING_MAX_LINES.toLocaleString("id-ID")} baris per sesi`,
  "item-required": "Barang tidak dikenali",
  "invalid-qty": "Jumlah tidak valid",
  "invalid-mode": "Jenis hitungan tidak valid",
  "invalid-unit-cost": "Harga modal tidak valid",
  "id-required": "Hitungan tidak lengkap",
  "event-id-reused": "Hitungan ganda",
}

function notify(notice: StockCountNotice): void {
  emit(STOCK_COUNT_NOTICE_EVENT, notice)
}

/* ── Pengiriman ──────────────────────────────────────────────────── */

async function defaultSender(sessionId: string, events: StockCountEvent[]): Promise<StockCountSendResult> {
  const { resolveLanApiBaseUrl, ensureLanDeviceToken, loadLanDeviceToken } = await import("@/lib/lan-role-store")
  const { lanUserSessionHeaders } = await import("@/lib/lan-user-session")
  const base = resolveLanApiBaseUrl()
  if (!base) throw new StockCountSendError("API master tidak tersedia", 0)
  const headers: Record<string, string> = { "content-type": "application/json", ...lanUserSessionHeaders() }
  const token = (await ensureLanDeviceToken()) ?? loadLanDeviceToken()
  if (token) headers["x-device-token"] = token
  const wire = events.map(({ sessionId: _s, ...rest }) => rest)
  let res: Response
  try {
    res = await fetch(`${base}/stock-taking/${encodeURIComponent(sessionId)}/counts`, {
      method: "POST",
      headers,
      body: JSON.stringify({ events: wire }),
      signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(25_000) : undefined,
    })
  } catch (error) {
    throw new StockCountSendError(error instanceof Error ? error.message : "Master tidak terjangkau", 0)
  }
  if (!res.ok) {
    let message = `HTTP ${res.status}`
    try {
      const body = (await res.json()) as { message?: unknown }
      if (typeof body.message === "string") message = body.message
      else if (Array.isArray(body.message)) message = body.message.join(", ")
    } catch {
      /* body bukan JSON */
    }
    throw new StockCountSendError(message, res.status)
  }
  return (await res.json()) as StockCountSendResult
}

async function defaultSessionFetcher(sessionId: string): Promise<Record<string, unknown> | null> {
  const { resolveLanApiBaseUrl, ensureLanDeviceToken, loadLanDeviceToken } = await import("@/lib/lan-role-store")
  const { lanUserSessionHeaders } = await import("@/lib/lan-user-session")
  const base = resolveLanApiBaseUrl()
  if (!base) throw new Error("API master tidak tersedia")
  const headers: Record<string, string> = { ...lanUserSessionHeaders() }
  const token = (await ensureLanDeviceToken()) ?? loadLanDeviceToken()
  if (token) headers["x-device-token"] = token
  const res = await fetch(`${base}/collections/stock_taking/${encodeURIComponent(sessionId)}`, {
    headers,
    signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(20_000) : undefined,
  })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Master menolak memuat sesi: HTTP ${res.status}`)
  const row = (await res.json()) as Record<string, unknown> | null
  return row && typeof row === "object" && typeof row.id === "string" ? row : null
}

let sender: StockCountSender = defaultSender
let sessionFetcher: StockSessionFetcher = defaultSessionFetcher

/** Tes: ganti pengirim / pemuat sesi. */
export function setStockCountSender(next: StockCountSender | null): void {
  sender = next ?? defaultSender
}
export function setStockSessionFetcher(next: StockSessionFetcher | null): void {
  sessionFetcher = next ?? defaultSessionFetcher
}

/* ── Cache lokal (tanpa dorong ke master) ────────────────────────── */

type RawCache = { sessions: Array<Record<string, unknown>> }

function readRawCache(): RawCache {
  try {
    const parsed = JSON.parse(localStorage.getItem(STOCK_TAKING_STORAGE_KEY) ?? "null") as RawCache | null
    if (parsed && Array.isArray(parsed.sessions)) return parsed
  } catch {
    /* ignore */
  }
  return { sessions: [] }
}

function writeRawCache(cache: RawCache): boolean {
  try {
    localStorage.setItem(STOCK_TAKING_STORAGE_KEY, JSON.stringify(cache))
  } catch {
    return false
  }
  emit(STOCK_TAKING_UPDATED_EVENT)
  return true
}

/** Basis sync = "yang kita yakini ada di server": field ini tidak dianggap perubahan lokal. */
async function rememberBase(sessionId: string, fields: Record<string, unknown>, whole = false): Promise<void> {
  try {
    const { loadBase, saveServerBase } = await import("@/lib/collection-bridge")
    const { hashValue } = await import("@/lib/collection-sync-plan")
    const base = loadBase("stock_taking")
    if (!base) return
    if (whole) {
      base[sessionId] = fieldHashes(fields)
    } else {
      const known = { ...(base[sessionId] ?? {}) }
      for (const [key, value] of Object.entries(fields)) known[key] = hashValue(value)
      base[sessionId] = known
    }
    saveServerBase("stock_taking", base)
  } catch {
    /* best-effort: pengaman bridge tetap mencegah penimpaan lines */
  }
}

/**
 * Selaraskan cache dengan baris yang disentuh master (hasil respons) — dipanggil SEBELUM event
 * dikeluarkan dari antrean sehingga overlay tidak pernah menghitung dua kali.
 */
function reconcileCacheSync(sessionId: string, result: StockCountSendResult): Record<string, unknown> | null {
  const cache = readRawCache()
  const at = cache.sessions.findIndex((s) => s.id === sessionId)
  if (at < 0) return null
  const session = cache.sessions[at]!
  let lines = Array.isArray(session.lines) ? ([...session.lines] as Array<Record<string, unknown>>) : []
  for (const { itemId, line } of result.touched ?? []) {
    const i = lines.findIndex((l) => l.itemId === itemId)
    if (line === null) {
      if (i >= 0) lines.splice(i, 1)
    } else if (i >= 0) lines[i] = line
    else lines = [line, ...lines]
  }
  const status = typeof result.status === "string" && result.status ? result.status : session.status
  cache.sessions[at] = { ...session, lines, status }
  if (!writeRawCache(cache)) return null
  return { lines, status }
}

/** Ganti sesi di cache dengan baris dari master (dipakai sebelum posting). */
export function adoptServerSession(row: Record<string, unknown>): boolean {
  const id = String(row.id ?? "")
  if (!id) return false
  const cache = readRawCache()
  const at = cache.sessions.findIndex((s) => s.id === id)
  if (at >= 0) cache.sessions[at] = row
  else cache.sessions = [row, ...cache.sessions]
  if (!writeRawCache(cache)) return false
  void rememberBase(id, row, true)
  return true
}

/** Muat ulang satu sesi dari master ke cache. Gagal jaringan → lempar; sesi hilang → null. */
export async function refreshSessionFromMaster(sessionId: string): Promise<Record<string, unknown> | null> {
  const row = await sessionFetcher(sessionId)
  if (!row || row.deletedAt) return null
  adoptServerSession(row)
  return row
}

/* ── Flush ───────────────────────────────────────────────────────── */

export type FlushOutcome = { sent: number; dropped: number; remaining: number; blocked: StockCountQueueState["blocked"] }

let running: Promise<FlushOutcome> | null = null
let rerun = false
let attempt = 0
let timer: ReturnType<typeof setTimeout> | null = null

function clearTimer(): void {
  if (timer) clearTimeout(timer)
  timer = null
}

function scheduleFlush(delayMs: number): void {
  clearTimer()
  if (typeof setTimeout === "undefined") return
  timer = setTimeout(() => {
    timer = null
    void flushCountQueue()
  }, delayMs)
  // Jangan menahan proses Node (tes) hanya karena timer retry.
  ;(timer as { unref?: () => void }).unref?.()
}

function rejectedMessage(reasons: Array<{ reason: string }>): string {
  const labels = [...new Set(reasons.map((r) => REASON_LABEL[r.reason] ?? r.reason))]
  return `${reasons.length} hitungan ditolak master (${labels.join(", ")}) dan tidak dicatat`
}

async function runFlush(): Promise<FlushOutcome> {
  let sent = 0
  let dropped = 0
  let blocked: StockCountQueueState["blocked"] = null
  let failed = false
  const stuckSessions = new Set<string>()

  for (;;) {
    const queue = loadCountQueue()
    const next = queue.find((e) => !stuckSessions.has(e.sessionId))
    if (!next) break
    const sessionId = next.sessionId
    const batch = queue.filter((e) => e.sessionId === sessionId).slice(0, STOCK_COUNT_BATCH_MAX)
    const batchIds = new Set(batch.map((e) => e.id))
    try {
      const result = await sender(sessionId, batch)
      try {
        reconcileCacheSync(sessionId, result)
      } catch {
        /* cache tidak terselaraskan: hidrasi berikutnya memulihkan; event tetap tercatat di master */
      }
      removeEvents(batchIds)
      sent += result.applied + result.duplicates
      void rememberBase(sessionId, {
        status: result.status,
        lines: readRawCache().sessions.find((s) => s.id === sessionId)?.lines ?? [],
      })
      if (result.rejected.length > 0) {
        dropped += result.rejected.length
        notify({ kind: "rejected", sessionId, count: result.rejected.length, message: rejectedMessage(result.rejected) })
      }
      attempt = 0
    } catch (error) {
      const status = error instanceof StockCountSendError ? error.status : 0
      const message = error instanceof Error ? error.message : String(error)
      if (status === 409 || status === 400 || (status === 404 && /sesi/i.test(message))) {
        // Ditolak permanen: sesi selesai/dibatalkan/hilang atau paket tidak valid → jangan ditahan selamanya.
        removeEvents(batchIds)
        dropped += batch.length
        notify({
          kind: status === 404 ? "session-missing" : "rejected",
          sessionId,
          count: batch.length,
          message:
            status === 404
              ? `Sesi stok opname tidak ada di master — ${batch.length} hitungan tidak dapat dicatat`
              : `${batch.length} hitungan ditolak master: ${message}`,
        })
        continue
      }
      failed = true
      stuckSessions.add(sessionId)
      if (status === 404) {
        blocked = "outdated-master"
        notify({ kind: "outdated-master", sessionId, count: batch.length, message: OUTDATED_MASTER_MESSAGE })
      } else if (status === 401 || status === 403) {
        blocked = "needs-login"
        notify({ kind: "needs-login", sessionId, count: batch.length, message: `Hitungan belum bisa dikirim: ${message}` })
      } else {
        blocked = blocked ?? "offline"
      }
      setQueueState({ blocked, lastError: message, nextRetryMs: null })
    }
  }

  const remaining = loadCountQueue().length
  if (remaining > 0 && failed) {
    // Master lama / perlu login tidak berubah dalam hitungan detik: langsung pakai jeda maksimum.
    const delay =
      blocked === "outdated-master" || blocked === "needs-login" ? STOCK_COUNT_BACKOFF_MAX_MS : countBackoffMs(attempt)
    attempt += 1
    setQueueState({ blocked, lastError: queueState.lastError, nextRetryMs: delay })
    scheduleFlush(delay)
  } else {
    if (remaining === 0) attempt = 0
    setQueueState({ blocked: null, lastError: null, nextRetryMs: null })
    if (remaining > 0) scheduleFlush(STOCK_COUNT_BACKOFF_MIN_MS)
  }
  return { sent, dropped, remaining, blocked }
}

/** Kirim antrean sekarang. Satu pengiriman berjalan; panggilan saat berjalan dijalankan ulang sesudahnya. */
export function flushCountQueue(): Promise<FlushOutcome> {
  if (running) {
    rerun = true
    return running
  }
  clearTimer()
  running = (async () => {
    try {
      let outcome = await runFlush()
      while (rerun) {
        rerun = false
        outcome = await runFlush()
      }
      return outcome
    } finally {
      running = null
    }
  })()
  return running
}

/** Tombol "kirim sekarang" / pemicu eksternal: batalkan backoff dan coba segera. */
export function retryCountQueueNow(): Promise<FlushOutcome> {
  attempt = 0
  return flushCountQueue()
}

let autoStarted = false

/** Pasang pemicu kirim: saat online, tersambung ulang, halaman terlihat/fokus; kirim sisa antrean sesi lalu. */
export function startStockCountAutoFlush(): void {
  if (autoStarted || typeof window === "undefined") return
  autoStarted = true
  const now = () => {
    if (pendingCountTotal() > 0) void retryCountQueueNow()
  }
  window.addEventListener("online", now)
  window.addEventListener("starter:lan-reconnected", now)
  window.addEventListener("focus", now)
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") now()
    })
  }
  now()
}

/* ── Mencatat hitungan (jalur hitung halaman) ────────────────────── */

export type RecordCountResult = { ok: true; event: StockCountEvent } | { ok: false; error: string }

function commit(event: StockCountEvent): RecordCountResult {
  if (!enqueueCountEvent(event)) {
    return { ok: false, error: "Gagal menyimpan hitungan — penyimpanan perangkat mungkin penuh" }
  }
  startStockCountAutoFlush()
  void flushCountQueue()
  return { ok: true, event }
}

function writable(session: StockTakingSession, actor: StockTakingActor): string | null {
  if (!canEditSession(session.status)) return "Sesi ini tidak bisa diubah"
  // Klaim petugas lain tetap dijaga; "sesi berubah di perangkat lain" tidak lagi relevan (event tidak saling menimpa).
  return assertStockTakingWritable(session, actor)
}

function base(session: StockTakingSession, itemId: string, mode: StockCountMode, actor: StockTakingActor): StockCountEvent {
  return {
    id: newCountEventId(),
    sessionId: session.id,
    itemId,
    mode,
    countedAt: new Date().toISOString(),
    countedBy: actor.name,
  }
}

/** Scan/ketik → set qty fisik barang (atau tambah bila `accumulate`). `session` = tampilan (sudah + overlay). */
export function recordStockCount(
  session: StockTakingSession,
  actor: StockTakingActor,
  input: { item: InventoryItem; countedQty: number; accumulate?: boolean; unitCost?: number },
): RecordCountResult {
  const blocked = writable(session, actor)
  if (blocked) return { ok: false, error: blocked }
  const exists = session.lines.some((l) => l.itemId === input.item.id)
  if (!exists && session.lines.length >= STOCK_TAKING_MAX_LINES) {
    return {
      ok: false,
      error: `Maksimal ${STOCK_TAKING_MAX_LINES.toLocaleString("id-ID")} baris per sesi — buat sesi baru untuk lokasi/area lain`,
    }
  }
  const qty = Math.max(0, Number(input.countedQty) || 0)
  const event: StockCountEvent = {
    ...base(session, input.item.id, input.accumulate ? "add" : "set", actor),
    qty,
    item: { sku: input.item.sku, name: input.item.name, unit: input.item.unit, quantity: input.item.quantity },
    ...(input.unitCost != null ? { unitCost: Math.max(0, input.unitCost) } : {}),
  }
  return commit(event)
}

/** Ubah qty fisik satu baris yang sudah ada. */
export function recordLineCount(
  session: StockTakingSession,
  actor: StockTakingActor,
  lineId: string,
  countedQty: number,
): RecordCountResult {
  const blocked = writable(session, actor)
  if (blocked) return { ok: false, error: blocked }
  const line = session.lines.find((l) => l.id === lineId)
  if (!line) return { ok: false, error: "Baris tidak ditemukan" }
  return commit({ ...base(session, line.itemId, "set", actor), qty: Math.max(0, Number(countedQty) || 0) })
}

/** Hapus satu baris hitung. */
export function recordLineRemoval(session: StockTakingSession, actor: StockTakingActor, lineId: string): RecordCountResult {
  const blocked = writable(session, actor)
  if (blocked) return { ok: false, error: blocked }
  const line = session.lines.find((l) => l.id === lineId)
  if (!line) return { ok: false, error: "Baris tidak ditemukan" }
  return commit(base(session, line.itemId, "remove", actor))
}

/** Alasan sesi belum boleh diposting (antrean tidak kosong), atau null. */
export function postingBlockedReason(sessionId: string): string | null {
  const n = pendingCountTotal(sessionId)
  if (n === 0) return null
  return `${n} hitungan belum terkirim ke master — tunggu sampai terkirim sebelum menyelesaikan sesi`
}
