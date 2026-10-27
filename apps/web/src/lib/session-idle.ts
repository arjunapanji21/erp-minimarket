/**
 * Idle timeout sesi aplikasi (P1 go-live).
 * Default 45 menit tanpa interaksi → clearSession + arahkan ke /login.
 */

import { clearSession, isAuthenticated } from "@/lib/auth"

export const SESSION_IDLE_MS = 45 * 60 * 1000
export const SESSION_IDLE_EVENT = "starter:session-idle"

const ACTIVITY_EVENTS: Array<keyof WindowEventMap> = [
  "pointerdown",
  "keydown",
  "mousemove",
  "touchstart",
  "scroll",
]

/** Pasang di shell terautentikasi; kembalikan disposer. */
export function startSessionIdleWatch(
  timeoutMs = SESSION_IDLE_MS,
  onIdle?: () => void,
): () => void {
  if (typeof window === "undefined") return () => undefined

  let timer: ReturnType<typeof setTimeout> | null = null

  const fire = () => {
    if (!isAuthenticated()) return
    clearSession()
    try {
      window.dispatchEvent(new Event(SESSION_IDLE_EVENT))
    } catch {
      /* ignore */
    }
    onIdle?.()
  }

  const arm = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(fire, timeoutMs)
  }

  for (const ev of ACTIVITY_EVENTS) {
    window.addEventListener(ev, arm, { passive: true })
  }
  arm()

  return () => {
    if (timer) clearTimeout(timer)
    for (const ev of ACTIVITY_EVENTS) {
      window.removeEventListener(ev, arm)
    }
  }
}
