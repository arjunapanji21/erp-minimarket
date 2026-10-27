/**
 * Status koneksi ke master LAN (N03/N04): dipakai banner offline dan
 * auto-flush outbox. Sumber: probe /health, hasil flush outbox, event browser.
 */
import { resolveLanApiBaseUrl } from "@/lib/lan-role-store"

export type LanStatus = "unknown" | "connecting" | "online" | "offline"

export const LAN_STATUS_EVENT = "starter:lan-status"
/** Dikirim saat master kembali terjangkau setelah offline. */
export const LAN_RECONNECTED_EVENT = "starter:lan-reconnected"

let current: LanStatus = "unknown"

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
    const res = await globalThis.fetch(`${base}/health`, {
      signal: controller.signal,
      cache: "no-store",
    })
    const ok = res.ok
    setLanStatus(ok ? "online" : "offline")
    return ok
  } catch {
    setLanStatus("offline")
    return false
  } finally {
    clearTimeout(timer)
  }
}
