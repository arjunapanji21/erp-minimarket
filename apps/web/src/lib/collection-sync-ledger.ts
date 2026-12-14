/**
 * Durable record of collection rows a cashier PC (slave) changed but the master has not confirmed.
 *
 * The send queue in collection-bridge lives in memory: closing or reloading the app used to lose
 * it, and an incremental boot never re-sent those rows (new items from a GR stayed on the slave
 * only). This ledger survives restarts: pending ids are re-sent on the next sync tick and listed
 * on screen with the master's reason until the master accepts them.
 *
 * Pure reducers + thin localStorage wrappers at the bottom.
 * Self-check: `scripts/collection-sync-ledger-self-check.ts`.
 */

export const COLLECTION_SYNC_LEDGER_KEY = "starter.bridge.pending-ledger"
export const COLLECTION_SYNC_LEDGER_EVENT = "starter:collection-sync-ledger"
/** Above this many ids per collection only a flag is kept and the next resend plans in full. */
export const LEDGER_MAX_IDS = 2000
/** Rows still unsent after this long are shown as stuck on the cashier PC. */
export const LEDGER_STUCK_AFTER_MS = 5 * 60_000

const REASON_MAX = 200

export type LedgerEntry = {
  upsertIds: string[]
  deletedIds: string[]
  /** First time something in this collection became pending (kept while still pending). */
  since: number
  /** Too many ids to list: the next resend plans every local row against the master. */
  overflow?: boolean
  lastAttemptAt?: number
  /** Last reason for the whole collection (network, session, policy, …). */
  lastError?: string
  /** Per-row reason when the master refused specific rows. */
  rowErrors?: Record<string, string>
}

export type Ledger = Record<string, LedgerEntry>

export type LedgerIds = { upsertIds?: readonly string[]; deletedIds?: readonly string[] }

function clean(ids: readonly string[] | undefined): string[] {
  return (ids ?? []).filter((id): id is string => typeof id === "string" && id.length > 0)
}

function trimReason(reason: string): string {
  const text = reason.replace(/\s+/g, " ").trim()
  return text.length > REASON_MAX ? `${text.slice(0, REASON_MAX - 1)}…` : text
}

/** Track ids as pending (idempotent). The latest kind wins: an upsert after a delete is an upsert. */
export function ledgerAdd(ledger: Ledger, collection: string, ids: LedgerIds, now: number): Ledger {
  const upserts = clean(ids.upsertIds)
  const deletes = clean(ids.deletedIds)
  if (upserts.length === 0 && deletes.length === 0) return ledger
  const prev = ledger[collection]
  const up = new Set(prev?.upsertIds ?? [])
  const del = new Set(prev?.deletedIds ?? [])
  for (const id of upserts) {
    up.add(id)
    del.delete(id)
  }
  for (const id of deletes) {
    del.add(id)
    up.delete(id)
  }
  const overflow = Boolean(prev?.overflow) || up.size + del.size > LEDGER_MAX_IDS
  const entry: LedgerEntry = {
    ...prev,
    upsertIds: overflow ? [...up].slice(0, LEDGER_MAX_IDS) : [...up],
    deletedIds: overflow ? [...del].slice(0, Math.max(0, LEDGER_MAX_IDS - up.size)) : [...del],
    since: prev?.since ?? now,
  }
  if (overflow) entry.overflow = true
  return { ...ledger, [collection]: entry }
}

/** The master accepted these ids: forget them (and the entry once nothing is left). */
export function ledgerConfirm(ledger: Ledger, collection: string, ids: readonly string[]): Ledger {
  const prev = ledger[collection]
  if (!prev) return ledger
  const done = new Set(clean(ids))
  if (done.size === 0) return ledger
  const upsertIds = prev.upsertIds.filter((id) => !done.has(id))
  const deletedIds = prev.deletedIds.filter((id) => !done.has(id))
  let rowErrors: Record<string, string> | undefined
  if (prev.rowErrors) {
    rowErrors = {}
    for (const [id, reason] of Object.entries(prev.rowErrors)) if (!done.has(id)) rowErrors[id] = reason
    if (Object.keys(rowErrors).length === 0) rowErrors = undefined
  }
  if (upsertIds.length === 0 && deletedIds.length === 0 && !prev.overflow) {
    const { [collection]: _gone, ...rest } = ledger
    return rest
  }
  const entry: LedgerEntry = { ...prev, upsertIds, deletedIds }
  if (rowErrors) entry.rowErrors = rowErrors
  else delete entry.rowErrors
  return { ...ledger, [collection]: entry }
}

/** A full plan reached the master: only `keepIds` (held/refused rows) are still pending. */
export function ledgerSettleFull(ledger: Ledger, collection: string, keepIds: readonly string[]): Ledger {
  const prev = ledger[collection]
  if (!prev) return ledger
  const keep = new Set(clean(keepIds))
  const upsertIds = prev.upsertIds.filter((id) => keep.has(id))
  const deletedIds = prev.deletedIds.filter((id) => keep.has(id))
  if (upsertIds.length + deletedIds.length === 0) return ledgerDrop(ledger, collection)
  const entry: LedgerEntry = { ...prev, upsertIds, deletedIds }
  delete entry.overflow
  if (prev.rowErrors) {
    const rowErrors: Record<string, string> = {}
    for (const [id, reason] of Object.entries(prev.rowErrors)) if (keep.has(id)) rowErrors[id] = reason
    if (Object.keys(rowErrors).length > 0) entry.rowErrors = rowErrors
    else delete entry.rowErrors
  }
  return { ...ledger, [collection]: entry }
}

/** Record why the last attempt did not go through (whole collection and/or specific rows). */
export function ledgerFail(
  ledger: Ledger,
  collection: string,
  reason: string,
  now: number,
  rowErrors?: ReadonlyArray<{ id: string; error: string }>,
): Ledger {
  const prev = ledger[collection]
  if (!prev) return ledger
  const entry: LedgerEntry = { ...prev, lastAttemptAt: now, lastError: trimReason(reason) }
  if (rowErrors && rowErrors.length > 0) {
    const merged = { ...(prev.rowErrors ?? {}) }
    for (const row of rowErrors) if (row.id) merged[row.id] = trimReason(row.error)
    entry.rowErrors = merged
  }
  return { ...ledger, [collection]: entry }
}

/** Drop a collection entirely (e.g. master database restored: stale local data is not re-sent). */
export function ledgerDrop(ledger: Ledger, collection: string): Ledger {
  if (!ledger[collection]) return ledger
  const { [collection]: _gone, ...rest } = ledger
  return rest
}

/** Dirty hint for the resend; `null` = plan all local rows (overflow). */
export function ledgerHint(entry: LedgerEntry): { upsertIds: string[]; deletedIds: string[] } | null {
  if (entry.overflow) return null
  return { upsertIds: [...entry.upsertIds], deletedIds: [...entry.deletedIds] }
}

export type StuckLedgerEntry = {
  collection: string
  count: number
  overflow: boolean
  since: number
  lastError: string | null
  /** Up to `sample` ids, refused rows first. */
  sampleIds: string[]
  rowErrors: Record<string, string>
}

/** Entries pending longer than `minAgeMs`, oldest first. */
export function stuckLedgerEntries(
  ledger: Ledger,
  now: number,
  minAgeMs: number = LEDGER_STUCK_AFTER_MS,
  sample = 3,
): StuckLedgerEntry[] {
  const out: StuckLedgerEntry[] = []
  for (const [collection, entry] of Object.entries(ledger)) {
    if (now - entry.since < minAgeMs) continue
    const rowErrors = entry.rowErrors ?? {}
    const ids = [...entry.upsertIds, ...entry.deletedIds]
    const refused = ids.filter((id) => id in rowErrors)
    const rest = ids.filter((id) => !(id in rowErrors))
    out.push({
      collection,
      count: ids.length,
      overflow: Boolean(entry.overflow),
      since: entry.since,
      lastError: entry.lastError ?? null,
      sampleIds: [...refused, ...rest].slice(0, sample),
      rowErrors,
    })
  }
  return out.sort((a, b) => a.since - b.since)
}

/* ── localStorage wrappers ─────────────────────────────────────────── */

function parseLedger(raw: string | null): Ledger {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
    const out: Ledger = {}
    for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue
      const e = value as Partial<LedgerEntry>
      out[name] = {
        ...e,
        upsertIds: Array.isArray(e.upsertIds) ? clean(e.upsertIds) : [],
        deletedIds: Array.isArray(e.deletedIds) ? clean(e.deletedIds) : [],
        since: typeof e.since === "number" ? e.since : Date.now(),
      }
    }
    return out
  } catch {
    return {}
  }
}

export function loadCollectionSyncLedger(): Ledger {
  try {
    return parseLedger(localStorage.getItem(COLLECTION_SYNC_LEDGER_KEY))
  } catch {
    return {}
  }
}

function saveLedger(next: Ledger): void {
  try {
    if (Object.keys(next).length === 0) localStorage.removeItem(COLLECTION_SYNC_LEDGER_KEY)
    else localStorage.setItem(COLLECTION_SYNC_LEDGER_KEY, JSON.stringify(next))
  } catch {
    /* quota: the in-memory queue still retries while the app is open */
  }
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new Event(COLLECTION_SYNC_LEDGER_EVENT))
    } catch {
      /* ignore */
    }
  }
}

/** Read-modify-write; skips the write when nothing changed. */
export function updateCollectionSyncLedger(fn: (ledger: Ledger) => Ledger): void {
  const prev = loadCollectionSyncLedger()
  const next = fn(prev)
  if (next === prev) return
  saveLedger(next)
}
