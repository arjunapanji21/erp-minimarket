/**
 * Sesi owner website (cookie httpOnly) — terpisah dari login ERP desktop.
 * Password: OWNER_DASHBOARD_PASSWORD (wajib di produksi).
 * Username opsional: OWNER_DASHBOARD_USER (default menerima "owner").
 */

export const OWNER_SESSION_COOKIE = "lk_owner_session"
export const OWNER_SESSION_DAYS = 7

function encoder() {
  return new TextEncoder()
}

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const sig = await crypto.subtle.sign("HMAC", key, encoder().encode(message))
  return toHex(sig)
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let out = 0
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return out === 0
}

export function getOwnerPassword(): string {
  return (process.env.OWNER_DASHBOARD_PASSWORD ?? "").trim()
}

export function getOwnerUsername(): string {
  const raw = (process.env.OWNER_DASHBOARD_USER ?? "owner").trim().toLowerCase()
  return raw || "owner"
}

/** Secret penandatangan cookie — jangan pakai password mentah bila bisa. */
export function getSessionSecret(): string {
  const explicit = (process.env.OWNER_SESSION_SECRET ?? "").trim()
  if (explicit) return explicit
  const password = getOwnerPassword()
  return password ? `lk-owner:${password}` : ""
}

export function ownerAuthConfigured(): boolean {
  return getOwnerPassword().length > 0 && getSessionSecret().length > 0
}

export function ownerAuthRequired(): boolean {
  if (ownerAuthConfigured()) return true
  const vercelProd = (process.env.VERCEL_ENV ?? "").trim() === "production"
  const flag =
    (process.env.OWNER_DASHBOARD_REQUIRE_AUTH ?? "").trim().toLowerCase() ===
    "true"
  return vercelProd || flag
}

export function verifyOwnerCredentials(login: string, password: string): boolean {
  const expectedPass = getOwnerPassword()
  if (!expectedPass) return false
  const expectedUser = getOwnerUsername()
  const gotUser = login.trim().toLowerCase()
  const userOk =
    gotUser === expectedUser ||
    gotUser === "owner" ||
    gotUser.endsWith("@owner") ||
    gotUser.includes("owner@")
  return userOk && timingSafeEqual(password, expectedPass)
}

export async function createOwnerSessionToken(sub = "owner"): Promise<string> {
  const secret = getSessionSecret()
  if (!secret) throw new Error("OWNER_DASHBOARD_PASSWORD belum diset")
  const exp = Math.floor(Date.now() / 1000) + OWNER_SESSION_DAYS * 24 * 60 * 60
  const payload = `${exp}.${encodeURIComponent(sub)}`
  const sig = await hmacHex(secret, payload)
  return `${payload}.${sig}`
}

export async function verifyOwnerSessionToken(
  token: string | undefined | null,
): Promise<{ ok: true; sub: string } | { ok: false }> {
  if (!token) return { ok: false }
  const secret = getSessionSecret()
  if (!secret) return { ok: false }
  const parts = token.split(".")
  if (parts.length !== 3) return { ok: false }
  const [expRaw, subEnc, sig] = parts
  const payload = `${expRaw}.${subEnc}`
  const expected = await hmacHex(secret, payload)
  if (!timingSafeEqual(sig, expected)) return { ok: false }
  const exp = Number(expRaw)
  if (!Number.isFinite(exp) || exp * 1000 < Date.now()) return { ok: false }
  try {
    return { ok: true, sub: decodeURIComponent(subEnc) }
  } catch {
    return { ok: false }
  }
}

export function sessionCookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: maxAgeSeconds,
  }
}
