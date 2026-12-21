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
/** Dikirim setelah sesi login master disimpan. */
export const LAN_USER_SESSION_SAVED_EVENT = "starter:lan-user-session-saved"

export function saveLanUserSession(input: { token: string; email: string; role: string; expiresAt?: string }): void {
  try {
    localStorage.setItem(
      LAN_USER_SESSION_KEY,
      JSON.stringify({ ...input, email: input.email.trim().toLowerCase(), expiresAt: input.expiresAt ?? "" }),
    )
  } catch {
    /* kuota penuh — tanpa sesi = level kasir */
  }
  // Antrean POS yang menunggu login dikirim lagi (pos-master-sync mendengarkan ini).
  try {
    window.dispatchEvent(new Event(LAN_USER_SESSION_SAVED_EVENT))
  } catch {
    /* tanpa window (tes Node) */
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

/** True bila error API meminta sesi pengguna (P1 #15 / assertManagerUser). */
export function isMissingUserSessionError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "")
  return /sesi pengguna|bukan hanya token perangkat|x-user-session/i.test(msg)
}

export type EstablishManagerLanResult = "ready" | "rejected" | "not-manager" | "unreachable"

/**
 * Pastikan ada `x-user-session` manager di sidecar Nest.
 * - Sudah ada sesi aktif → `ready`
 * - Dengan login+password → verifikasi `/auth/verify`, simpan sesi, samakan UI session
 */
export async function establishManagerLanSession(input?: {
  login?: string
  password?: string
}): Promise<EstablishManagerLanResult> {
  if (!input?.login?.trim() || input.password == null || input.password === "") {
    return hasManagerLanSession() ? "ready" : "rejected"
  }
  const { verifyAuthPassword } = await import("@/lib/auth-accounts")
  const { setSession } = await import("@/lib/auth")
  const account = await verifyAuthPassword(input.login.trim(), input.password)
  if (!account) return "rejected"
  if (!isManagerRoleName(account.role)) return "not-manager"
  setSession({
    email: account.email,
    name: account.name || account.email.split("@")[0] || "User",
    role: account.role,
  })
  // verifyAuthPassword menyimpan sesi hanya jika sidecar merespons OK.
  if (!hasManagerLanSession()) return "unreachable"
  return "ready"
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
