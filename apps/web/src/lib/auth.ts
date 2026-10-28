import { SHELL_ENTRANCE_KEY } from '@/lib/page-motion'

const AUTH_KEY = 'starter.auth.session'

export type SessionUser = {
  email: string
  name: string
  /** Role slug (RBAC) — diisi saat login; boleh kosong pada sesi lama. */
  role?: string
}

export function getSession(): SessionUser | null {
  try {
    const raw = localStorage.getItem(AUTH_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SessionUser>
    if (!parsed || typeof parsed.email !== "string") return null
    return {
      email: parsed.email,
      name: typeof parsed.name === "string" ? parsed.name : parsed.email,
      role: typeof parsed.role === "string" ? parsed.role : undefined,
    }
  } catch {
    return null
  }
}

export function setSession(user: SessionUser) {
  localStorage.setItem(AUTH_KEY, JSON.stringify(user))
  window.dispatchEvent(new Event('starter:session'))
}

export function clearSession() {
  localStorage.removeItem(AUTH_KEY)
  // E14: cabut token sesi master milik pengguna ini (PC kasir/slave).
  void import('@/lib/lan-user-session').then((m) => m.endLanUserSession()).catch(() => undefined)
  try {
    sessionStorage.removeItem(SHELL_ENTRANCE_KEY)
  } catch {
    // ignore
  }
  window.dispatchEvent(new Event('starter:session'))
}

export function isAuthenticated() {
  return getSession() != null
}
