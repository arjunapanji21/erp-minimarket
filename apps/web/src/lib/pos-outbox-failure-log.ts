/**
 * Visible record of why the POS outbox does not drain (slave → master push).
 *
 * Pure helpers (classification, backoff, log reducer, Indonesian text; replay rules live in
 * pos-outbox-replay.ts)
 * plus thin localStorage wrappers at the bottom. Node self-check:
 * `scripts/pos-outbox-failure-log-self-check.ts`.
 *
 * Financial rule: nothing here removes, truncates, or skips an outbox item. A "held" item
 * stays in the outbox and is retried later; only the log entries are capped.
 */

export const OUTBOX_FAILURE_LOG_KEY = "starter.pos.outbox-failure-log"

export type OutboxItemKindName =
  | "sale"
  | "sale-status"
  | "sale-return"
  | "cash-movement"
  | "shift-open"
  | "shift-close"

export type OutboxFailureReason =
  | "network"
  | "timeout"
  | "gateway"
  | "server-error"
  | "shift-closed"
  | "conflict"
  | "request-timeout"
  | "rate-limited"
  | "rejected"
  | "device-revoked"
  | "login-required"
  | "pin-locked"
  | "shift-conflict"
  | "license-readonly"

/** What the flush loop does with the failing item. */
export type OutboxFailureHandling = "network" | "blocked" | "held" | "dead"

export type DescribedFailure = {
  reason: OutboxFailureReason
  status: number | null
  message: string
}

const MESSAGE_MAX = 160

/**
 * Trim a server/network message for storage and display. Masks anything that looks like a
 * secret (token/PIN/pairing/licence values, long random strings), email, and phone numbers.
 */
export function sanitizeFailureMessage(raw: unknown): string {
  let text = typeof raw === "string" ? raw : raw instanceof Error ? raw.message : String(raw ?? "")
  text = text.replace(/\s+/g, " ").trim()
  text = text
    .replace(/\bLIC1\.[A-Za-z0-9_.-]+/g, "[lisensi]")
    .replace(
      /\b(pin|token|kode|code|pairing|password|sandi|secret|key|kunci)("?\s*[:=]\s*)("[^"]*"|\S+)/gi,
      "$1$2[disensor]",
    )
  // A message about a PIN never needs the digits themselves.
  if (/\bPIN\b/i.test(text)) text = text.replace(/(?<![\d.,])\d{4,8}(?![\d.,])/g, "[disensor]")
  text = text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/(?<![\d.])(?:\+62|62|0)8\d{7,11}(?!\d)/g, "[telepon]")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "[…]")
  return text.length > MESSAGE_MAX ? `${text.slice(0, MESSAGE_MAX - 1)}…` : text
}

type FailureLike = { message?: unknown; status?: unknown; body?: unknown; name?: unknown }

function rawMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === "object" && typeof (error as FailureLike).message === "string") {
    return (error as { message: string }).message
  }
  return String(error ?? "")
}

function rawStatus(error: unknown, message: string): number | null {
  if (error && typeof error === "object") {
    const status = (error as FailureLike).status
    if (typeof status === "number" && Number.isFinite(status)) return status
  }
  const match = /HTTP (\d{3})\b/.exec(message)
  return match ? Number(match[1]) : null
}

function bodyCode(error: unknown): string | null {
  if (!error || typeof error !== "object") return null
  const body = (error as FailureLike).body
  if (!body || typeof body !== "object") return null
  const code = (body as { code?: unknown }).code
  return typeof code === "string" ? code : null
}

const SHIFT_CLOSED_RE = /shift sudah tertutup/i
const TIMEOUT_RE = /timeout|timed out|waktu habis|aborted/i

/** Turn any push error into a stable reason + HTTP status + safe message. */
export function describeOutboxFailure(error: unknown): DescribedFailure {
  const message = rawMessage(error)
  const status = rawStatus(error, message)
  const code = bodyCode(error)
  const name = error && typeof error === "object" ? String((error as FailureLike).name ?? "") : ""
  const safe = sanitizeFailureMessage(message)
  let reason: OutboxFailureReason
  if (code === "PIN_LOCKED" || (status !== null && /PIN terkunci/i.test(message))) reason = "pin-locked"
  else if (code === "DEVICE_TOKEN_INVALID") reason = "device-revoked"
  else if (code === "LOGIN_REQUIRED") reason = "login-required"
  else if (code === "REGISTER_SHIFT_OPEN") reason = "shift-conflict"
  else if (status === null) reason = name === "AbortError" || name === "TimeoutError" || TIMEOUT_RE.test(message) ? "timeout" : "network"
  else if (status === 401) reason = /\bPIN\b/i.test(message) ? "rejected" : "device-revoked"
  else if (status === 402) reason = "license-readonly"
  else if (SHIFT_CLOSED_RE.test(message)) reason = "shift-closed"
  else if (status === 408) reason = "request-timeout"
  else if (status === 409) reason = "conflict"
  else if (status === 429) reason = "rate-limited"
  else if (status === 502 || status === 503 || status === 504) reason = "gateway"
  else if (status >= 500) reason = "server-error"
  else reason = "rejected"
  return { reason, status, message: safe }
}

const BACKOFF_BASE_MS = 30_000
const BACKOFF_MAX_MS = 10 * 60_000

/** Per-item retry delay after `attempts` failed tries (30 s, 1 m, 2 m … max 10 m). */
export function outboxRetryDelayMs(attempts: number): number {
  const n = Math.max(1, Math.floor(attempts))
  return Math.min(BACKOFF_BASE_MS * 2 ** Math.min(n - 1, 10), BACKOFF_MAX_MS)
}

/* ── Log ─────────────────────────────────────────────────────────────── */

export type OutboxFailureEntry = {
  at: string
  kind: OutboxItemKindName
  itemId: string
  reason: OutboxFailureReason
  status: number | null
  message: string
  attempts: number
  handling: OutboxFailureHandling
}

export type OutboxItemRetryState = {
  kind: OutboxItemKindName
  itemId: string
  attempts: number
  firstAt: string
  lastAt: string
  /** ISO time before which the item is not re-sent automatically (absent = no per-item wait). */
  nextAttemptAt?: string
  reason: OutboxFailureReason
  status: number | null
  message: string
}

export type OutboxReasonAggregate = {
  count: number
  lastAt: string
  lastStatus: number | null
  lastMessage: string
  kinds: Partial<Record<OutboxItemKindName, number>>
}

export type OutboxFlushOutcome = {
  at: string
  sent: number
  held: number
  pending: number
  /** First item that stopped or held the queue in this flush. */
  blocker: (OutboxFailureEntry & { key: string }) | null
}

export type OutboxFailureLog = {
  v: 1
  entries: OutboxFailureEntry[]
  byReason: Partial<Record<OutboxFailureReason, OutboxReasonAggregate>>
  items: Record<string, OutboxItemRetryState>
  lastFlush: OutboxFlushOutcome | null
  lastSuccessAt: string | null
}

export const OUTBOX_FAILURE_ENTRIES_MAX = 50
const ITEM_STATE_MAX = 2000

export function emptyOutboxFailureLog(): OutboxFailureLog {
  return { v: 1, entries: [], byReason: {}, items: {}, lastFlush: null, lastSuccessAt: null }
}

export function coerceOutboxFailureLog(raw: unknown): OutboxFailureLog {
  if (!raw || typeof raw !== "object") return emptyOutboxFailureLog()
  const r = raw as Partial<OutboxFailureLog>
  return {
    v: 1,
    entries: Array.isArray(r.entries) ? r.entries.slice(0, OUTBOX_FAILURE_ENTRIES_MAX) : [],
    byReason: r.byReason && typeof r.byReason === "object" ? r.byReason : {},
    items: r.items && typeof r.items === "object" ? r.items : {},
    lastFlush: r.lastFlush && typeof r.lastFlush === "object" ? r.lastFlush : null,
    lastSuccessAt: typeof r.lastSuccessAt === "string" ? r.lastSuccessAt : null,
  }
}

/** Record one failed send. Returns the new log and the item's attempt count. */
export function recordOutboxFailure(
  log: OutboxFailureLog,
  input: {
    key: string
    kind: OutboxItemKindName
    itemId: string
    failure: DescribedFailure
    handling: OutboxFailureHandling
    now: number
  },
): { log: OutboxFailureLog; attempts: number } {
  const at = new Date(input.now).toISOString()
  const prev = log.items[input.key]
  const attempts = (prev?.attempts ?? 0) + 1
  const items = { ...log.items }
  if (input.handling === "dead") {
    delete items[input.key]
  } else {
    items[input.key] = {
      kind: input.kind,
      itemId: input.itemId,
      attempts,
      firstAt: prev?.firstAt ?? at,
      lastAt: at,
      // Only a held item waits on its own; network/blocked failures already pace the whole queue.
      ...(input.handling === "held"
        ? { nextAttemptAt: new Date(input.now + outboxRetryDelayMs(attempts)).toISOString() }
        : {}),
      reason: input.failure.reason,
      status: input.failure.status,
      message: input.failure.message,
    }
  }
  const entry: OutboxFailureEntry = {
    at,
    kind: input.kind,
    itemId: input.itemId,
    reason: input.failure.reason,
    status: input.failure.status,
    message: input.failure.message,
    attempts,
    handling: input.handling,
  }
  const agg = log.byReason[input.failure.reason]
  const kinds = { ...(agg?.kinds ?? {}) }
  kinds[input.kind] = (kinds[input.kind] ?? 0) + 1
  return {
    attempts,
    log: {
      ...log,
      entries: [entry, ...log.entries].slice(0, OUTBOX_FAILURE_ENTRIES_MAX),
      byReason: {
        ...log.byReason,
        [input.failure.reason]: {
          count: (agg?.count ?? 0) + 1,
          lastAt: at,
          lastStatus: input.failure.status,
          lastMessage: input.failure.message,
          kinds,
        },
      },
      items,
    },
  }
}

/** The master accepted the item: forget its retry state. */
export function recordOutboxSuccess(log: OutboxFailureLog, key: string, now: number): OutboxFailureLog {
  if (!(key in log.items) && log.lastSuccessAt) {
    return { ...log, lastSuccessAt: new Date(now).toISOString() }
  }
  const items = { ...log.items }
  delete items[key]
  return { ...log, items, lastSuccessAt: new Date(now).toISOString() }
}

/** Is the item still waiting for its per-item retry time? */
export function outboxItemWaiting(log: OutboxFailureLog, key: string, now: number): boolean {
  const next = Date.parse(log.items[key]?.nextAttemptAt ?? "")
  return Number.isFinite(next) && next > now
}

/** Clear per-item waits (manual "Sync sekarang"); attempts and history stay. */
export function clearOutboxWaits(log: OutboxFailureLog): OutboxFailureLog {
  const items: Record<string, OutboxItemRetryState> = {}
  for (const [key, state] of Object.entries(log.items)) {
    const { nextAttemptAt: _n, ...rest } = state
    items[key] = rest
  }
  return { ...log, items }
}

/** Drop retry state of items no longer in the outbox; cap the map size. */
export function pruneOutboxFailureLog(log: OutboxFailureLog, liveKeys: ReadonlySet<string>): OutboxFailureLog {
  const kept = Object.entries(log.items).filter(([key]) => liveKeys.has(key))
  kept.sort((a, b) => (a[1].lastAt < b[1].lastAt ? 1 : -1))
  return { ...log, items: Object.fromEntries(kept.slice(0, ITEM_STATE_MAX)) }
}

/* ── Indonesian text ─────────────────────────────────────────────────── */

const KIND_LABEL: Record<OutboxItemKindName, string> = {
  sale: "nota",
  "sale-status": "void/refund",
  "sale-return": "retur",
  "cash-movement": "kas masuk/keluar",
  "shift-open": "buka shift",
  "shift-close": "tutup shift",
}

export function outboxKindLabel(kind: OutboxItemKindName): string {
  return KIND_LABEL[kind] ?? kind
}

export function outboxReasonLabel(reason: OutboxFailureReason, status: number | null): string {
  const http = status ? ` (HTTP ${status})` : ""
  switch (reason) {
    case "network":
      return "PC master tidak terjangkau (koneksi gagal)"
    case "timeout":
      return "PC master tidak menjawab (waktu tunggu habis)"
    case "gateway":
      return `Server master belum siap${http}`
    case "server-error":
      return `Galat di server master${http}`
    case "shift-closed":
      return `Shift sudah ditutup di master${http}`
    case "conflict":
      return `Master menolak karena bentrok data${http}`
    case "request-timeout":
      return `Master kehabisan waktu memproses${http}`
    case "rate-limited":
      return `Master membatasi laju kiriman${http}`
    case "rejected":
      return `Master menolak data${http}`
    case "device-revoked":
      return "Perangkat ini tidak dikenali master — perlu pairing ulang"
    case "login-required":
      return "Sesi login habis — antrean ditahan sampai Anda login lagi"
    case "pin-locked":
      return "PIN supervisor terkunci sementara di master"
    case "shift-conflict":
      return "Register ini masih punya shift terbuka milik kasir lain di master"
    case "license-readonly":
      return `Master sedang mode baca saja karena status lisensi${http}`
  }
}

/** What the owner/technician can do next, per reason (plain Indonesian). */
export function outboxReasonAdvice(reason: OutboxFailureReason): string {
  switch (reason) {
    case "network":
      return "Periksa kabel/Wi-Fi dan pastikan aplikasi di PC master menyala."
    case "timeout":
      return "PC master sibuk atau lambat. Biarkan berjalan; bila terus terjadi, jalankan Cek & Perbaiki di PC master."
    case "gateway":
    case "server-error":
      return "Jalankan Cek & Perbaiki di PC master dan kirim paket support dari PC master ke teknisi."
    case "shift-closed":
      return "Shift ini sudah ditutup di master. Nota lain tetap dikirim; minta supervisor meninjau item ini di PC master."
    case "conflict":
    case "rejected":
      return "Nota lain tetap dikirim. Kirim paket support dari PC ini agar teknisi bisa melihat item yang ditolak."
    case "request-timeout":
    case "rate-limited":
      return "Master sedang penuh. Pengiriman diulang otomatis dengan jeda."
    case "device-revoked":
      return "Pasangkan ulang PC ini ke master (Pengaturan → Peran LAN)."
    case "login-required":
      return "Login ulang. Transaksi yang menunggu tetap aman di perangkat ini dan dikirim otomatis setelah login."
    case "pin-locked":
      return "Tunggu beberapa menit sampai kunci PIN supervisor terbuka, lalu tekan Sync sekarang."
    case "shift-conflict":
      return "Tutup shift kasir lain yang masih terbuka di PC master, lalu tekan Sync sekarang."
    case "license-readonly":
      return "Antrean ditahan, tidak dibuang. Buka Pengaturan → Lisensi di PC master; setelah lisensi aktif, kiriman lanjut otomatis."
  }
}

/** True when the master answered (HTTP response) — i.e. not a reachability problem. */
export function isMasterAnswerReason(reason: OutboxFailureReason): boolean {
  return reason !== "network" && reason !== "timeout"
}

export type OutboxFailureSummary = {
  /** Item currently holding/stopping the queue (latest flush). */
  blocker: OutboxFailureEntry | null
  /** Items with retry state = still in the outbox after at least one failed send. */
  failingItems: number
  /** Reasons of failing items, most frequent first. */
  reasons: Array<{ reason: OutboxFailureReason; status: number | null; count: number; message: string }>
  lastFailureAt: string | null
  lastSuccessAt: string | null
}

export function summarizeOutboxFailures(log: OutboxFailureLog): OutboxFailureSummary {
  const groups = new Map<string, { reason: OutboxFailureReason; status: number | null; count: number; message: string; lastAt: string }>()
  for (const state of Object.values(log.items)) {
    const id = `${state.reason}|${state.status ?? ""}`
    const g = groups.get(id)
    if (g) {
      g.count += 1
      if (state.lastAt > g.lastAt) {
        g.lastAt = state.lastAt
        g.message = state.message
      }
    } else {
      groups.set(id, { reason: state.reason, status: state.status, count: 1, message: state.message, lastAt: state.lastAt })
    }
  }
  const reasons = [...groups.values()]
    .sort((a, b) => b.count - a.count || (a.lastAt < b.lastAt ? 1 : -1))
    .map(({ reason, status, count, message }) => ({ reason, status, count, message }))
  return {
    blocker: log.lastFlush?.blocker ?? null,
    failingItems: Object.keys(log.items).length,
    reasons,
    lastFailureAt: log.entries[0]?.at ?? null,
    lastSuccessAt: log.lastSuccessAt,
  }
}

/** One line: "<alasan>: <kind> <id> — <pesan server> (dicoba N×)". */
export function describeOutboxBlocker(entry: OutboxFailureEntry): string {
  const tail = entry.message ? ` — ${entry.message}` : ""
  return `${outboxReasonLabel(entry.reason, entry.status)}: ${outboxKindLabel(entry.kind)} ${entry.itemId}${tail} (dicoba ${entry.attempts}×)`
}

/** Short text for the LAN banner; null when nothing failed with an answer from the master. */
export function outboxRejectionBannerText(summary: OutboxFailureSummary): string | null {
  const b = summary.blocker
  if (!b || b.reason === "network") return null
  const more = summary.failingItems > 1 ? ` (${summary.failingItems} item tertahan)` : ""
  const detail = `${outboxReasonLabel(b.reason, b.status)}${b.message ? ` — ${b.message}` : ""}${more}`
  const kind = outboxKindLabel(b.kind)
  if (b.reason === "timeout") return `${kind} belum terkirim: ${detail}`
  if (b.reason === "server-error" || b.reason === "gateway") return `Master gagal memproses ${kind}: ${detail}`
  return `Master menolak ${kind}: ${detail}`
}

/** Sentence for Cek & Perbaiki / Sinkronisasi data. Null when there is nothing to report. */
export function outboxFailureReportText(summary: OutboxFailureSummary): string | null {
  const parts: string[] = []
  if (summary.blocker) parts.push(`Penyebab terakhir: ${describeOutboxBlocker(summary.blocker)}`)
  const top = summary.reasons.slice(0, 3)
  if (top.length > 0) {
    parts.push(
      `Item tertahan per alasan: ${top
        .map((r) => `${outboxReasonLabel(r.reason, r.status)} ×${r.count}`)
        .join("; ")}`,
    )
  }
  return parts.length ? parts.join(". ") : null
}

/** Compact, privacy-safe view for the support bundle (perangkat-ini.json). */
export function outboxFailureSupportView(log: OutboxFailureLog): Record<string, unknown> {
  const summary = summarizeOutboxFailures(log)
  return {
    lastFlush: log.lastFlush,
    lastSuccessAt: log.lastSuccessAt,
    failingItems: summary.failingItems,
    reasons: summary.reasons,
    byReason: log.byReason,
    oldestFailing: Object.entries(log.items)
      .sort((a, b) => (a[1].firstAt < b[1].firstAt ? -1 : 1))
      .slice(0, 10)
      .map(([key, s]) => ({ key, ...s })),
    entries: log.entries.slice(0, 20),
  }
}

/* ── Storage (device-local) ──────────────────────────────────────────── */

export const POS_OUTBOX_FAILURE_EVENT = "starter:pos-outbox-failure"

export function loadOutboxFailureLog(): OutboxFailureLog {
  try {
    return coerceOutboxFailureLog(JSON.parse(localStorage.getItem(OUTBOX_FAILURE_LOG_KEY) ?? "null"))
  } catch {
    return emptyOutboxFailureLog()
  }
}

export function saveOutboxFailureLog(log: OutboxFailureLog): void {
  try {
    localStorage.setItem(OUTBOX_FAILURE_LOG_KEY, JSON.stringify(log))
  } catch {
    /* storage unavailable — diagnostics only */
  }
  try {
    window.dispatchEvent(new Event(POS_OUTBOX_FAILURE_EVENT))
  } catch {
    /* not in a browser */
  }
}

export function loadOutboxFailureSummary(): OutboxFailureSummary {
  return summarizeOutboxFailures(loadOutboxFailureLog())
}
