/**
 * Status koneksi ke master LAN (N03/N04): dipakai banner offline dan
 * auto-flush outbox. Sumber: probe /health, hasil flush outbox, event browser.
 */
import { resolveLanApiBaseUrl } from "@/lib/lan-role-store"
import { computeClockSkew, clockSkewMessage, CLOCK_SKEW_WARN_MS } from "@/lib/clock-skew"

export { computeClockSkew, clockSkewMessage, CLOCK_SKEW_WARN_MS }

export type LanStatus = "unknown" | "connecting" | "online" | "offline"

export const LAN_STATUS_EVENT = "starter:lan-status"
/** Dikirim saat master kembali terjangkau setelah offline. */
export const LAN_RECONNECTED_EVENT = "starter:lan-reconnected"

let current: LanStatus = "unknown"

/**
 * R10: selisih jam perangkat ini terhadap PC master (ms; positif = jam di sini lebih lambat).
 * Diukur dari `time` di /health dengan koreksi setengah waktu tempuh.
 */
export const CLOCK_SKEW_EVENT = "starter:clock-skew"
let clockSkewMs: number | null = null

export function getMasterClockSkewMs(): number | null {
  return clockSkewMs
}

function setClockSkew(next: number | null): void {
  clockSkewMs = next
  if (typeof window === "undefined") return
  try {
    window.dispatchEvent(new CustomEvent(CLOCK_SKEW_EVENT, { detail: { skewMs: next } }))
  } catch {
    /* ignore */
  }
}

export function getLanStatus(): LanStatus {
  return current
}

/** A probe/send failed while not online (e.g. boot): the next "online" counts as a reconnect. */
let failedSinceOnline = false

export function setLanStatus(next: LanStatus): void {
  if (next === current) return
  const prev = current
  current = next
  const reconnected = next === "online" && (prev === "offline" || failedSinceOnline)
  if (next === "online") failedSinceOnline = false
  pushBounded(statusHistory, { at: new Date().toISOString(), status: next, prev })
  if (typeof window === "undefined") return
  try {
    window.dispatchEvent(new CustomEvent(LAN_STATUS_EVENT, { detail: { status: next, prev } }))
    if (reconnected) {
      window.dispatchEvent(new Event(LAN_RECONNECTED_EVENT))
    }
  } catch {
    /* ignore */
  }
}

/**
 * A busy master (backup, large sync) can answer /health slowly; 1.5 s used to flag the cashier
 * offline while ping showed < 1 ms. Give it 4 s.
 */
export const PROBE_TIMEOUT_MS = 4_000
/** Consecutive failed probes/sends before the device is shown offline. One success = online. */
export const OFFLINE_AFTER_FAILURES = 2

let consecutiveFailures = 0

export type LanProbeRecord = { at: string; ok: boolean; latencyMs: number; detail?: string }
export type LanStatusChange = { at: string; status: LanStatus; prev: LanStatus }
const HISTORY_MAX = 30
const probeHistory: LanProbeRecord[] = []
const statusHistory: LanStatusChange[] = []

function pushBounded<T>(list: T[], item: T): void {
  list.push(item)
  if (list.length > HISTORY_MAX) list.splice(0, list.length - HISTORY_MAX)
}

/** Local connection history for support bundles (works without the master). */
export function lanDiagnostics(): {
  status: LanStatus
  consecutiveFailures: number
  lastProbe: LanProbeRecord | null
  probes: LanProbeRecord[]
  changes: LanStatusChange[]
} {
  return {
    status: current,
    consecutiveFailures,
    lastProbe: probeHistory[probeHistory.length - 1] ?? null,
    probes: [...probeHistory],
    changes: [...statusHistory],
  }
}

/** The master answered (probe or send): online immediately. */
export function noteMasterReachable(): void {
  consecutiveFailures = 0
  setLanStatus("online")
}

/** The master did not answer: offline only after OFFLINE_AFTER_FAILURES in a row. */
export function noteMasterUnreachable(): void {
  consecutiveFailures += 1
  if (current !== "online") failedSinceOnline = true
  if (consecutiveFailures >= OFFLINE_AFTER_FAILURES) setLanStatus("offline")
}

export function resetLanStatusForTests(): void {
  consecutiveFailures = 0
  failedSinceOnline = false
  current = "unknown"
  probeHistory.length = 0
  statusHistory.length = 0
}

/** Probe cepat ke master; tidak pernah menggantung lebih lama dari `timeoutMs`. */
export async function probeMaster(timeoutMs = PROBE_TIMEOUT_MS): Promise<boolean> {
  const base = resolveLanApiBaseUrl()
  if (!base) return false
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const sentAt = Date.now()
  const record = (ok: boolean, detail?: string) =>
    pushBounded(probeHistory, { at: new Date(sentAt).toISOString(), ok, latencyMs: Date.now() - sentAt, ...(detail ? { detail } : {}) })
  try {
    const res = await globalThis.fetch(`${base}/health`, {
      signal: controller.signal,
      cache: "no-store",
    })
    const receivedAt = Date.now()
    const ok = res.ok
    if (ok) {
      try {
        const body = (await res.json()) as { time?: string }
        setClockSkew(computeClockSkew(body?.time, sentAt, receivedAt))
      } catch {
        /* body bukan JSON — abaikan */
      }
    }
    record(ok, ok ? undefined : `HTTP ${res.status}`)
    if (ok) noteMasterReachable()
    else noteMasterUnreachable()
    return ok
  } catch (error) {
    record(false, controller.signal.aborted ? `timeout ${timeoutMs} ms` : error instanceof Error ? error.message : String(error))
    noteMasterUnreachable()
    return false
  } finally {
    clearTimeout(timer)
  }
}

/** Wait before probe attempt `attempt` (0-based): every 2 s for ~1 min, then every 15 s. */
export function localApiProbeDelayMs(attempt: number): number {
  return attempt < 30 ? 2_000 : 15_000
}

/**
 * Master PC: its own API starts together with the app and can need several seconds after a
 * cold boot, longer than the boot probe waits. Nothing else re-probes on the master, so it used
 * to stay "offline" for the whole session: no live refresh, no epoch check, and changes were
 * never sent to the local database. Keep probing until it answers; the switch to "online" fires
 * LAN_RECONNECTED_EVENT (epoch check → pending changes are sent, live refresh resumes).
 */
export async function probeUntilOnline(
  opts: {
    probe?: () => Promise<boolean>
    sleep?: (ms: number) => Promise<void>
    isOnline?: () => boolean
    maxAttempts?: number
  } = {},
): Promise<boolean> {
  const probe = opts.probe ?? (() => probeMaster())
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const isOnline = opts.isOnline ?? (() => current === "online")
  const max = opts.maxAttempts ?? Number.POSITIVE_INFINITY
  for (let attempt = 0; attempt < max; attempt++) {
    await sleep(localApiProbeDelayMs(attempt))
    if (isOnline()) return true
    if (await probe()) return true
  }
  return false
}
