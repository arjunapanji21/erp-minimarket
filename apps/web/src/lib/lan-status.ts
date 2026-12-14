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

export function setLanStatus(next: LanStatus): void {
  if (next === current) return
  const prev = current
  current = next
  if (typeof window === "undefined") return
  try {
    window.dispatchEvent(new CustomEvent(LAN_STATUS_EVENT, { detail: { status: next, prev } }))
    if (next === "online" && prev === "offline") {
      window.dispatchEvent(new Event(LAN_RECONNECTED_EVENT))
    }
  } catch {
    /* ignore */
  }
}

/** Probe cepat ke master; tidak pernah menggantung lebih lama dari `timeoutMs`. */
export async function probeMaster(timeoutMs = 1500): Promise<boolean> {
  const base = resolveLanApiBaseUrl()
  if (!base) return false
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const sentAt = Date.now()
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
    setLanStatus(ok ? "online" : "offline")
    return ok
  } catch {
    setLanStatus("offline")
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
  const probe = opts.probe ?? (() => probeMaster(2_000))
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
