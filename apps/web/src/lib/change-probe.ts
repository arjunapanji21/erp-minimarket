/**
 * Change probe: a cheap poll of GET /sync/cursor so a cashier PC (slave), the
 * master PC and browsers see master-side changes within seconds instead of
 * waiting for the 60 s / 5 min refresh cycles.
 *
 * Pure core (no browser/network imports) so it can be tested with fakes; the
 * real wiring lives in `startChangeProbe()` in live-refresh.ts.
 *
 * Rules:
 *  - server cursor > local cursor → pull deltas (refresh) and, when allowed,
 *    the newest receipts, then announce `starter:master-changed`.
 *  - server cursor < local cursor (master restored from backup) → drop the
 *    incremental state and resync.
 *  - epoch differs / new "Sinkronkan sekarang" request → handled here too.
 *  - network failure is silent: try again at the next tick.
 */

/** Pages that read master APIs directly listen to this and reload. */
export const MASTER_CHANGED_EVENT = "starter:master-changed"
export const PROBE_INTERVAL_MS = 5_000
/** Receipts are fetched at most this often (the page is the heaviest probe action). */
export const PROBE_SALES_MIN_GAP_MS = 10_000
export const PROBE_SALES_LIMIT = 50
/** After a refresh that did not catch up, wait before trying again (doubles per failure, capped). */
export const PROBE_BACKOFF_BASE_MS = 15_000
export const PROBE_BACKOFF_MAX_MS = 60_000

export type ProbeCursorBody = { cursor?: unknown; epoch?: unknown; syncRequest?: unknown }

export type ChangeProbeDeps = {
  now(): number
  isVisible(): boolean
  isOffline(): boolean
  /** Rejects or resolves null when the master cannot be reached. */
  fetchCursor(): Promise<ProbeCursorBody | null>
  /** Cursor the device pulled up to (null = never synced). */
  localCursor(): string | null
  storedEpoch(): number | null
  /** Incremental pull; resolves -1 when it failed. */
  refresh(): Promise<number>
  hydrateSales(): Promise<unknown>
  /** False for cashier-limited sessions (they only pull cashier data). */
  salesEnabled(): boolean
  invalidate(): void
  noteSyncRequest(raw: unknown): void
  notifyChanged(): void
}

export type ChangeProbe = { tick(): Promise<void> }

export function probeBackoffMs(failures: number): number {
  if (failures <= 0) return 0
  return Math.min(PROBE_BACKOFF_MAX_MS, PROBE_BACKOFF_BASE_MS * 2 ** (failures - 1))
}

export function createChangeProbe(deps: ChangeProbeDeps): ChangeProbe {
  let inFlight = false
  let failures = 0
  let nextRefreshAt = 0
  let lastSalesAt = 0
  let salesPending = false

  const hydrateSalesIfDue = async (): Promise<boolean> => {
    if (!salesPending || !deps.salesEnabled()) return false
    if (deps.now() - lastSalesAt < PROBE_SALES_MIN_GAP_MS) return false
    salesPending = false
    lastSalesAt = deps.now()
    try {
      await deps.hydrateSales()
    } catch {
      /* best-effort: the regular cycle still hydrates receipts */
    }
    return true
  }

  const run = async (): Promise<void> => {
    let body: ProbeCursorBody | null
    try {
      body = await deps.fetchCursor()
    } catch {
      return
    }
    if (!body) return

    if (body.syncRequest) deps.noteSyncRequest(body.syncRequest)

    const server = Number(body.cursor)
    if (!Number.isFinite(server)) return

    const epoch = Number(body.epoch)
    const stored = deps.storedEpoch()
    // refresh() reconciles the epoch itself (drop snapshots + full resync), so just trigger it.
    const epochChanged = Number.isFinite(epoch) && epoch >= 1 && stored !== null && stored !== epoch

    const localRaw = deps.localCursor()
    const local = localRaw == null ? null : Number(localRaw)
    const restored = local !== null && Number.isFinite(local) && server < local
    const behind = local === null || !Number.isFinite(local) || server > local

    let changed = false
    if ((behind || restored || epochChanged) && deps.now() >= nextRefreshAt) {
      if (restored) deps.invalidate()
      const applied = await deps.refresh().catch(() => -1)
      const after = deps.localCursor()
      const afterNum = after == null ? null : Number(after)
      const caughtUp = afterNum !== null && Number.isFinite(afterNum) && afterNum >= server
      const progressed = after !== localRaw
      if (applied >= 0 && (caughtUp || progressed)) {
        failures = 0
        nextRefreshAt = 0
      } else {
        failures += 1
        nextRefreshAt = deps.now() + probeBackoffMs(failures)
      }
      if (applied >= 0) {
        salesPending = true
        changed = true
      }
    }

    if (await hydrateSalesIfDue()) changed = true
    if (changed) deps.notifyChanged()
  }

  return {
    async tick() {
      if (inFlight) return
      if (!deps.isVisible() || deps.isOffline()) return
      inFlight = true
      try {
        await run()
      } catch {
        /* never surface probe errors */
      } finally {
        inFlight = false
      }
    },
  }
}
