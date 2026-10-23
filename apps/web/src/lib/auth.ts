import { SHELL_ENTRANCE_KEY } from '@/lib/page-motion'

const AUTH_KEY = 'starter.auth.session'

export type SessionUser = {
  email: string
  name: string
}

export function getSession(): SessionUser | null {
  try {
    const raw = localStorage.getItem(AUTH_KEY)
    if (!raw) return null
    return JSON.parse(raw) as SessionUser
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
