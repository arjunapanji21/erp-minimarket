/**
 * Idle timeout sesi aplikasi.
 *
 * Produk: sesi **tidak** berakhir karena tidak aktif — user hanya kembali ke
 * login saat menekan Keluar. `SESSION_IDLE_MS = 0` = watch no-op (tetap
 * diekspor agar pemanggilan lama tidak putus).
 */

import { clearSession, isAuthenticated } from "@/lib/auth"

/** 0 = tidak ada auto-logout idle. */
export const SESSION_IDLE_MS = 0
export const SESSION_IDLE_EVENT = "starter:session-idle"

const ACTIVITY_EVENTS: Array<keyof WindowEventMap> = [
  "pointerdown",
  "keydown",
  "mousemove",
  "touchstart",
  "scroll",
]

/**
 * Pasang di shell terautentikasi; kembalikan disposer.
 * Bila `timeoutMs <= 0` (default produk), tidak memasang timer / listener.
 */
export function startSessionIdleWatch(
  timeoutMs = SESSION_IDLE_MS,
  onIdle?: () => void,
): () => void {
  if (typeof window === "undefined") return () => undefined
  if (!(timeoutMs > 0)) return () => undefined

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
