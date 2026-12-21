/**
 * Classify a failed POS outbox push (#253 A4/A5). Pure — no storage or network.
 *
 * - `device-revoked`: the master rejected the device token → re-pair required.
 * - `login-required`: no valid user session (browser/slave not logged in, or session expired) → hold the
 *   queue until someone logs in; the device itself is still known to the master.
 * - `pin-locked`: supervisor PIN temporarily locked → hold and retry later; never unpair.
 * - `permanent`: business/validation rejection (4xx) → dead-letter, no automatic retry.
 * - `transient`: network, timeout, 5xx, rate limit, recoverable shift conflicts → retry with backoff.
 */
export type OutboxFailureKind = "device-revoked" | "login-required" | "pin-locked" | "permanent" | "transient"

/** Machine-readable codes sent by the master API (see backends/api). */
export const DEVICE_TOKEN_INVALID_CODE = "DEVICE_TOKEN_INVALID"
export const PIN_LOCKED_CODE = "PIN_LOCKED"
export const LOGIN_REQUIRED_CODE = "LOGIN_REQUIRED"

type FailureLike = { message?: unknown; status?: unknown; body?: unknown }

function failureMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === "object" && typeof (error as FailureLike).message === "string") {
    return (error as { message: string }).message
  }
  return String(error)
}

function failureStatus(error: unknown, message: string): number | null {
  if (error && typeof error === "object") {
    const status = (error as FailureLike).status
    if (typeof status === "number" && Number.isFinite(status)) return status
  }
  const match = /HTTP (\d{3})\b/.exec(message)
  return match ? Number(match[1]) : null
}

function failureCode(error: unknown): string | null {
  if (!error || typeof error !== "object") return null
  const body = (error as FailureLike).body
  if (!body || typeof body !== "object") return null
  const code = (body as { code?: unknown }).code
  return typeof code === "string" ? code : null
}

const RECOVERABLE_SHIFT_RE = /shift sudah tertutup|shift penjualan tidak ditemukan|buka shift dulu/i
const PIN_LOCKED_RE = /PIN terkunci/i

export function classifyOutboxFailure(error: unknown): OutboxFailureKind {
  const message = failureMessage(error)
  const code = failureCode(error)
  if (code === PIN_LOCKED_CODE) return "pin-locked"
  if (code === DEVICE_TOKEN_INVALID_CODE) return "device-revoked"
  if (code === LOGIN_REQUIRED_CODE) return "login-required"
  // Offline receipts must retry once the master/shift catches up.
  if (RECOVERABLE_SHIFT_RE.test(message)) return "transient"
  const status = failureStatus(error, message)
  if (status === null) return "transient"
  if (status === 401) {
    // Older masters return 401 for a locked/invalid PIN; only a token failure means unpair.
    if (PIN_LOCKED_RE.test(message)) return "pin-locked"
    if (/\bPIN\b/i.test(message)) return "permanent"
    return "device-revoked"
  }
  if (status === 429) return PIN_LOCKED_RE.test(message) ? "pin-locked" : "transient"
  // 402 = master is read-only because of its licence state; it clears once the licence is fixed,
  // so the item must wait in the queue, never become a dead letter (6 Dec 2026 incident).
  if (status === 402) return "transient"
  // 409 = conflict that can clear after another shift/receipt lands.
  if (status === 408 || status === 409) return "transient"
  if (status >= 400 && status < 500) return "permanent"
  return "transient"
}

/**
 * Dead letters are only re-queued automatically when they are not a permanent rejection
 * (e.g. legacy entries stored before this classification). Permanent ones stay visible
 * until a person retries them from "Sync sekarang".
 */
export function isAutoRetryableDeadLetter(entry: { error?: unknown }): boolean {
  return classifyOutboxFailure(new Error(String(entry.error ?? ""))) !== "permanent"
}

/**
 * A 403 rejection can become acceptable after a master update or a fix on the master (e.g. a
 * re-paired cashier whose queued sales still point at the shift of its old device id). Such dead
 * letters are re-queued automatically ONCE: the requeue stamps `revivedAt`, so when the master
 * rejects the item again it stays a dead letter until a person resends it.
 */
export function isRevivableRejectedDeadLetter(entry: { error?: unknown; revivedAt?: unknown }): boolean {
  if (typeof entry.revivedAt === "string" && entry.revivedAt) return false
  const error = new Error(String(entry.error ?? ""))
  return classifyOutboxFailure(error) === "permanent" && /\bHTTP 403\b/.test(error.message)
}

/**
 * #253 A10: dead letters are never truncated (a dropped void/return/cash movement would never reach
 * the master). From this many entries the owner gets a visible warning to resolve the backlog.
 */
export const DEAD_LETTER_WARN_AT = 500

/** Append a dead letter (newest first) without dropping older entries. */
export function appendDeadLetter<T>(items: readonly T[], entry: T): T[] {
  return [entry, ...items]
}

export function isDeadLetterBacklogHigh(count: number): boolean {
  return count >= DEAD_LETTER_WARN_AT
}
