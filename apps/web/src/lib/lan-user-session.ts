/**
 * Sesi pengguna di master untuk PC kasir/slave (E14).
 * `/auth/verify` di master mengembalikan token sesi yang terikat ke perangkat;
 * token dikirim sebagai header `x-user-session` agar master tahu role pengguna
 * yang login (owner/admin/manager boleh mengubah data induk dari slave; kasir tidak).
 * Token hanya dikirim bila milik pengguna yang SEDANG login di perangkat ini.
 */
import { getSession } from "@/lib/auth"

export const LAN_USER_SESSION_KEY = "starter.lan.user-session"
export const LAN_USER_SESSION_HEADER = "x-user-session"

const MANAGER_ROLES = new Set(["owner", "superadmin", "admin", "manager", "pemilik", "manajer", "administrator", "super-admin"])

type StoredSession = { token: string; email: string; role: string; expiresAt: string }

function read(): StoredSession | null {
  try {
    const raw = localStorage.getItem(LAN_USER_SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredSession>
    if (typeof parsed?.token !== "string" || typeof parsed.email !== "string") return null
    return {
      token: parsed.token,
      email: parsed.email,
      role: typeof parsed.role === "string" ? parsed.role : "",
      expiresAt: typeof parsed.expiresAt === "string" ? parsed.expiresAt : "",
    }
  } catch {
    return null
  }
}

/** Simpan token sesi hasil verifikasi kata sandi di master. */
export function saveLanUserSession(input: { token: string; email: string; role: string; expiresAt?: string }): void {
  try {
    localStorage.setItem(
      LAN_USER_SESSION_KEY,
      JSON.stringify({ ...input, email: input.email.trim().toLowerCase(), expiresAt: input.expiresAt ?? "" }),
    )
  } catch {
    /* kuota penuh — tanpa sesi = level kasir */
  }
}

/** Token sesi aktif untuk pengguna yang sedang login (null bila beda user / TTL lama habis). */
export function activeLanUserSession(): StoredSession | null {
  const stored = read()
  if (!stored) return null
  const current = getSession()?.email?.trim().toLowerCase()
  if (!current || current !== stored.email) return null
  // expiresAt kosong = no-expiry (sesi baru). ISO lampau = sesi TTL lama, minta login ulang.
  const exp = stored.expiresAt.trim()
  if (exp) {
    const expMs = Date.parse(exp)
    if (Number.isFinite(expMs) && expMs <= Date.now()) return null
  }
  return stored
}

/** Header untuk request ke master (kosong bila tidak ada sesi aktif). */
export function lanUserSessionHeaders(): Record<string, string> {
  const session = activeLanUserSession()
  return session ? { [LAN_USER_SESSION_HEADER]: session.token } : {}
}

/** Nama role termasuk owner/admin/manager? */
export function isManagerRoleName(role: string | null | undefined): boolean {
  return MANAGER_ROLES.has(role?.trim().toLowerCase().replace(/\s+/g, "-") ?? "")
}

/** Sesi aktif ber-role owner/admin/manager (boleh baca akun/audit di slave). */
export function hasManagerLanSession(): boolean {
  return isManagerRoleName(activeLanUserSession()?.role)
}

/** Logout: hapus token lokal lalu cabut di master (best-effort). */
export async function endLanUserSession(): Promise<void> {
  const stored = read()
  try {
    localStorage.removeItem(LAN_USER_SESSION_KEY)
  } catch {
    /* ignore */
  }
  if (!stored) return
  try {
    const { loadLanDeviceToken, resolveLanApiBaseUrl } = await import("@/lib/lan-role-store")
    const base = resolveLanApiBaseUrl()
    const device = loadLanDeviceToken()
    if (!base || !device) return
    const { getSafeFetch } = await import("@starter/client-sdk")
    await getSafeFetch()(`${base}/auth/logout`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-device-token": device, [LAN_USER_SESSION_HEADER]: stored.token },
      body: "{}",
    })
  } catch {
    /* master offline — cabut lokal sudah cukup; token server tetap sampai logout berhasil */
  }
}
