/**
 * Browser (HP/laptop via LAN IP or tunnel) has no device pairing: the master answers 401
 * `LOGIN_REQUIRED` when the login session is missing or was removed (logout, device revoked
 * on the master PC, session deleted from the database). One place handles it for every
 * request: drop the local session and go to the login page (ADR-014).
 */
import { isBrowserServerOnly } from "@/lib/runtime-mode"

export const LOGIN_REQUIRED_CODE = "LOGIN_REQUIRED"

let installed = false
let handling = false

/** True when a 401 JSON body asks the user to log in again. */
export function isLoginRequiredBody(body: unknown): boolean {
  return Boolean(body && typeof body === "object" && (body as { code?: unknown }).code === LOGIN_REQUIRED_CODE)
}

async function handleLoginRequired(): Promise<void> {
  if (handling) return
  if (window.location.pathname.startsWith("/login")) return
  handling = true
  try {
    const { clearSession, isAuthenticated } = await import("@/lib/auth")
    if (isAuthenticated()) clearSession()
    // AppShell redirects on the session event; hard navigation is the fallback for pages outside it.
    window.setTimeout(() => {
      if (!window.location.pathname.startsWith("/login")) window.location.replace("/login")
    }, 400)
  } finally {
    window.setTimeout(() => {
      handling = false
    }, 2_000)
  }
}

/** Wrap `fetch` once (browser server-only only). Responses are returned untouched. */
export function installBrowserLoginGuard(): void {
  if (installed || typeof window === "undefined" || !isBrowserServerOnly()) return
  installed = true
  const original = globalThis.fetch.bind(globalThis)
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    const res = await original(...args)
    if (res.status === 401) {
      void res
        .clone()
        .json()
        .then((body) => {
          if (isLoginRequiredBody(body)) void handleLoginRequired()
        })
        .catch(() => undefined)
    }
    return res
  }) as typeof fetch
}
