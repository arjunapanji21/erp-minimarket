/**
 * Sesi owner website (cookie httpOnly).
 * Login hanya via akun ERP yang dipublish ke GAS (salt+hash PBKDF2).
 * Env landing: PUBLIC_GAS_URL + PUBLIC_PUBLISH_SECRET.
 */

import {
  gasRelayConfigured,
  getPublishSecret,
  resolveGasActionUrl,
  withPublishSecret,
} from "@/lib/gas-relay"

export const OWNER_SESSION_COOKIE = "lk_owner_session"
export const OWNER_SESSION_DAYS = 7

export type OwnerAuthAccount = {
  id: string
  username: string
  email: string
  name: string
  role: string
  salt: string
  hash: string
}

export type OwnerAuthSnapshot = {
  version: number
  publishedAt: string | null
  algo: string
  accounts: OwnerAuthAccount[]
}

export type OwnerLoginSuccess = {
  ok: true
  sub: string
  role: string
  source: "erp"
}

function encoder() {
  return new TextEncoder()
}

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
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

/** Mirror ERP auth-accounts: PBKDF2-SHA256 100k. */
async function hashPasswordPbkdf2(
  password: string,
  salt: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  )
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: encoder().encode(salt),
      iterations: 100_000,
      hash: "SHA-256",
    },
    key,
    256,
  )
  return toHex(bits)
}

export { getPublishSecret }

/** Secret penandatangan cookie — diturunkan dari publish secret. */
export function getSessionSecret(): string {
  const publish = getPublishSecret()
  return publish ? `lk-owner-session:${publish}` : ""
}

export function ownerAuthConfigured(): boolean {
  return gasRelayConfigured() && getSessionSecret().length > 0
}

/**
 * Fail closed: /owner always needs a login, on any host (Vercel, Dokploy/VPS, `next start`).
 * The only opt-out is local `next dev` (NODE_ENV=development) without GAS env, so the
 * owner UI can still be previewed while developing. When GAS env is set, login is always required.
 */
export function ownerAuthRequired(): boolean {
  if (ownerAuthConfigured()) return true
  return process.env.NODE_ENV !== "development"
}

/** URL snapshot auth — diturunkan dari PUBLIC_GAS_URL (+ legacy). */
export function resolveOwnerAuthUrl(): string | null {
  return resolveGasActionUrl("owner-auth")
}

export async function fetchOwnerAuthSnapshot(): Promise<OwnerAuthSnapshot | null> {
  const base = resolveOwnerAuthUrl()
  if (!base) return null
  const secret = getPublishSecret()
  if (!secret) return null
  const url = withPublishSecret(base, secret)
  try {
    const res = await fetch(url, {
      cache: "no-store",
      headers: { "x-publish-secret": secret },
    })
    if (!res.ok) return null
    const data = (await res.json()) as OwnerAuthSnapshot & { error?: string }
    if (data?.error) return null
    if (!data || !Array.isArray(data.accounts)) return null
    return {
      version: Number(data.version ?? 0),
      publishedAt: data.publishedAt ?? null,
      algo: String(data.algo || "pbkdf2-sha256-100k"),
      accounts: data.accounts.filter(
        (a) =>
          a &&
          typeof a.username === "string" &&
          typeof a.salt === "string" &&
          typeof a.hash === "string" &&
          a.salt &&
          a.hash &&
          !String(a.hash).startsWith("fallback-"),
      ),
    }
  } catch {
    return null
  }
}

function findAccount(
  accounts: OwnerAuthAccount[],
  login: string,
): OwnerAuthAccount | null {
  const key = login.trim().toLowerCase()
  if (!key) return null
  return (
    accounts.find(
      (a) =>
        a.username.toLowerCase() === key ||
        a.email.toLowerCase() === key,
    ) ?? null
  )
}

/** Verifikasi login lewat akun ERP yang dipublish ke GAS. */
export async function authenticateOwnerLogin(
  login: string,
  password: string,
): Promise<OwnerLoginSuccess | { ok: false }> {
  const snap = await fetchOwnerAuthSnapshot()
  if (!snap || snap.accounts.length === 0) return { ok: false }

  const account = findAccount(snap.accounts, login)
  if (!account) return { ok: false }

  try {
    const hash = await hashPasswordPbkdf2(password, account.salt)
    if (!timingSafeEqual(hash, account.hash)) return { ok: false }
    return {
      ok: true,
      sub: account.username || account.email,
      role: account.role || "owner",
      source: "erp",
    }
  } catch {
    return { ok: false }
  }
}

export async function createOwnerSessionToken(
  sub = "owner",
  role = "owner",
): Promise<string> {
  const secret = getSessionSecret()
  if (!secret) throw new Error("PUBLIC_PUBLISH_SECRET belum diset")
  const exp = Math.floor(Date.now() / 1000) + OWNER_SESSION_DAYS * 24 * 60 * 60
  const payload = `${exp}.${encodeURIComponent(`${sub}|${role}`)}`
  const sig = await hmacHex(secret, payload)
  return `${payload}.${sig}`
}

export async function verifyOwnerSessionToken(
  token: string | undefined | null,
): Promise<{ ok: true; sub: string; role: string } | { ok: false }> {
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
    const decoded = decodeURIComponent(subEnc)
    const pipe = decoded.indexOf("|")
    if (pipe >= 0) {
      return {
        ok: true,
        sub: decoded.slice(0, pipe),
        role: decoded.slice(pipe + 1) || "owner",
      }
    }
    return { ok: true, sub: decoded, role: "owner" }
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
