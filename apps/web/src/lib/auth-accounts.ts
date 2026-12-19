/**
 * Akun login lokal (offline) — PBKDF2 via WebCrypto.
 * Dipakai setup wizard + form Masuk (bukan akun demo hardcoded).
 * Dual-write Nest (`auth_accounts`) agar slave LAN berbagi kredensial master.
 * Login: email ATAU username.
 */

import { scheduleCollectionSync } from "@/lib/collection-bridge"
import {
  browserDeviceLabel,
  isBrowserServerOnly,
  isLanSlaveDevice,
  loadLanDeviceToken,
  loadOrCreateBrowserId,
  persistBrowserLoginDevice,
  resolveLanApiBaseUrl,
} from "@/lib/lan-role-store"

export const AUTH_ACCOUNTS_KEY = "starter.auth.accounts"

export type AuthAccount = {
  id: string
  email: string
  /** Login tanpa @ — unik, lowercase. */
  username: string
  name: string
  role: string
  /** Kosong di slave sampai akun pernah login di perangkat ini (hash tidak dikirim master, B11). */
  salt: string
  hash: string
  createdAt: string
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

function normalizeUsername(username: string): string {
  return username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, "")
}

function usernameFromEmail(email: string): string {
  const local = email.split("@")[0] ?? ""
  return normalizeUsername(local) || "user"
}

function randomSalt(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")
}

async function hashPassword(password: string, salt: string): Promise<string> {
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      "PBKDF2",
      false,
      ["deriveBits"],
    )
    const bits = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: new TextEncoder().encode(salt),
        iterations: 100_000,
        hash: "SHA-256",
      },
      key,
      256,
    )
    return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("")
  } catch {
    let h = 0
    const s = `${salt}:${password}`
    for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0
    return `fallback-${h}`
  }
}

function coerceAccount(row: Record<string, unknown>): AuthAccount | null {
  if (
    typeof row.id !== "string" ||
    typeof row.email !== "string"
  ) {
    return null
  }
  const email = normalizeEmail(row.email)
  const username =
    typeof row.username === "string" && row.username.trim()
      ? normalizeUsername(row.username)
      : usernameFromEmail(email)
  return {
    id: row.id,
    email,
    username,
    name: typeof row.name === "string" ? row.name : username,
    role: typeof row.role === "string" ? row.role : "cashier",
    salt: typeof row.salt === "string" ? row.salt : "",
    hash: typeof row.hash === "string" ? row.hash : "",
    createdAt:
      typeof row.createdAt === "string" ? row.createdAt : new Date().toISOString(),
  }
}

export function loadAuthAccounts(): AuthAccount[] {
  try {
    const raw = localStorage.getItem(AUTH_ACCOUNTS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const accounts = parsed
      .map((row) =>
        row && typeof row === "object"
          ? coerceAccount(row as Record<string, unknown>)
          : null,
      )
      .filter((row): row is AuthAccount => Boolean(row))

    // Backfill username ke storage bila akun lama belum punya field.
    const needsPersist = accounts.some((a, i) => {
      const src = parsed[i] as { username?: string } | undefined
      return !src?.username || normalizeUsername(src.username) !== a.username
    })
    if (needsPersist && accounts.length > 0) {
      try {
        localStorage.setItem(AUTH_ACCOUNTS_KEY, JSON.stringify(accounts))
      } catch {
        /* ignore */
      }
    }
    return accounts
  } catch {
    return []
  }
}

function persistAuthAccounts(accounts: AuthAccount[]): void {
  localStorage.setItem(AUTH_ACCOUNTS_KEY, JSON.stringify(accounts))
  // Hanya master yang menulis SoT auth — slave hanya hydrate (hindari overwrite).
  if (!isLanSlaveDevice()) {
    scheduleCollectionSync(
      "auth_accounts",
      accounts as unknown as Array<Record<string, unknown> & { id: string }>,
    )
  }
}

/** Tarik akun dari Nest (master) — dipakai slave sebelum login / setelah pairing. */
export async function refreshAuthAccountsFromMaster(): Promise<boolean> {
  // Browser: the server checks the password at login; accounts are not readable before login.
  if (isBrowserServerOnly()) return false
  try {
    const { hydrateBusinessCollection } = await import("@/lib/business-collections")
    return await hydrateBusinessCollection("auth_accounts")
  } catch {
    return false
  }
}

export function findAuthAccountByEmail(email: string): AuthAccount | undefined {
  const needle = normalizeEmail(email)
  return loadAuthAccounts().find((a) => a.email === needle)
}

export function findAuthAccountByUsername(username: string): AuthAccount | undefined {
  const needle = normalizeUsername(username)
  if (!needle) return undefined
  return loadAuthAccounts().find((a) => a.username === needle)
}

/** Cari akun lewat email ATAU username. */
export function findAuthAccountByLogin(login: string): AuthAccount | undefined {
  const raw = login.trim()
  if (!raw) return undefined
  if (raw.includes("@")) return findAuthAccountByEmail(raw)
  return (
    findAuthAccountByUsername(raw) ??
    findAuthAccountByEmail(raw) // jaga-jaga email tanpa @ di data lama
  )
}

export async function createAuthAccount(input: {
  email: string
  name: string
  password: string
  role?: string
  username?: string
}): Promise<AuthAccount> {
  const email = normalizeEmail(input.email)
  if (!email || !email.includes("@")) throw new Error("Email tidak valid")
  if (input.password.length < 8) throw new Error("Kata sandi minimal 8 karakter")
  if (findAuthAccountByEmail(email)) throw new Error("Email sudah terdaftar")

  const username =
    normalizeUsername(input.username ?? "") || usernameFromEmail(email)
  if (!username) throw new Error("Username tidak valid")
  if (findAuthAccountByUsername(username)) {
    throw new Error("Username sudah terdaftar")
  }

  const salt = randomSalt()
  const account: AuthAccount = {
    id: `usr_${Date.now().toString(36)}`,
    email,
    username,
    name: input.name.trim() || username,
    role: input.role ?? "superadmin",
    salt,
    hash: await hashPassword(input.password, salt),
    createdAt: new Date().toISOString(),
  }
  persistAuthAccounts([...loadAuthAccounts(), account])
  return account
}

/** Buat atau ganti hash kata sandi untuk email yang sudah ada (edit user offline). */
export async function upsertAuthAccount(input: {
  email: string
  name: string
  password: string
  role?: string
  username?: string
}): Promise<AuthAccount> {
  const email = normalizeEmail(input.email)
  if (!email || !email.includes("@")) throw new Error("Email tidak valid")
  if (input.password.length < 8) throw new Error("Kata sandi minimal 8 karakter")

  const existing = findAuthAccountByEmail(email)
  const salt = randomSalt()
  const hash = await hashPassword(input.password, salt)
  const username =
    normalizeUsername(input.username ?? "") ||
    existing?.username ||
    usernameFromEmail(email)

  if (
    findAuthAccountByUsername(username) &&
    findAuthAccountByUsername(username)?.email !== email
  ) {
    throw new Error("Username sudah terdaftar")
  }

  if (existing) {
    const next: AuthAccount = {
      ...existing,
      username,
      name: input.name.trim() || existing.name,
      role: input.role ?? existing.role,
      salt,
      hash,
    }
    persistAuthAccounts(
      loadAuthAccounts().map((a) => (a.email === email ? next : a)),
    )
    return next
  }
  return createAuthAccount({ ...input, username })
}

export function updateAuthAccountProfile(input: {
  email: string
  /** Email lama bila email diganti. */
  previousEmail?: string
  name: string
  role?: string
  username?: string
}): AuthAccount | null {
  const email = normalizeEmail(input.email)
  const previous = normalizeEmail(input.previousEmail ?? input.email)
  const accounts = loadAuthAccounts()
  const idx = accounts.findIndex((a) => a.email === previous)
  if (idx < 0) return null
  if (email !== previous && accounts.some((a) => a.email === email)) {
    throw new Error("Email sudah terdaftar")
  }
  const current = accounts[idx]!
  const username =
    normalizeUsername(input.username ?? "") || current.username || usernameFromEmail(email)
  if (
    accounts.some((a, i) => i !== idx && a.username === username)
  ) {
    throw new Error("Username sudah terdaftar")
  }
  const next: AuthAccount = {
    ...current,
    email,
    username,
    name: input.name.trim() || current.name,
    role: input.role ?? current.role,
  }
  const copy = [...accounts]
  copy[idx] = next
  persistAuthAccounts(copy)
  return next
}

export function deleteAuthAccountByEmail(email: string): boolean {
  const needle = normalizeEmail(email)
  const before = loadAuthAccounts()
  const next = before.filter((a) => a.email !== needle)
  if (next.length === before.length) return false
  persistAuthAccounts(next)
  return true
}

type MasterVerifyResult =
  | { status: "ok"; profile: Record<string, unknown> }
  | { status: "rejected" }
  | { status: "unreachable" }

/** Slave: cocokkan kata sandi di master (hash tidak pernah dikirim ke slave). */
async function verifyPasswordOnMaster(login: string, password: string): Promise<MasterVerifyResult> {
  const base = resolveLanApiBaseUrl()
  const token = loadLanDeviceToken()
  if (!base || !token) return { status: "unreachable" }
  try {
    const { getSafeFetch } = await import("@starter/client-sdk")
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5_000)
    let res: Response
    try {
      res = await getSafeFetch()(`${base}/auth/verify`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-device-token": token },
        body: JSON.stringify(
          isBrowserServerOnly()
            ? { login, password, browserId: loadOrCreateBrowserId(), deviceLabel: browserDeviceLabel() }
            : { login, password },
        ),
        signal: controller.signal,
      })
    } finally {
      clearTimeout(timer)
    }
    if (res.ok) {
      const profile = (await res.json()) as Record<string, unknown>
      // E14: token sesi master (terikat perangkat) — bukan bagian profil akun.
      const { sessionToken, sessionExpiresAt, device, ...rest } = profile
      // Browser (ADR-014): the server created/reused this browser's device at login.
      if (isBrowserServerOnly()) {
        persistBrowserLoginDevice(device as { id?: unknown; registerCode?: unknown } | undefined)
      }
      if (typeof sessionToken === "string" && sessionToken) {
        const { saveLanUserSession } = await import("@/lib/lan-user-session")
        saveLanUserSession({
          token: sessionToken,
          email: String(rest.email ?? login),
          role: String(rest.role ?? "cashier"),
          expiresAt: typeof sessionExpiresAt === "string" ? sessionExpiresAt : undefined,
        })
      }
      return { status: "ok", profile: rest }
    }
    // 401/403/429: master menolak login ini (sandi salah, terkunci sementara) —
    // jangan jatuh ke verifier lokal.
    if (res.status === 401 || res.status === 403 || res.status === 429) return { status: "rejected" }
    return { status: "unreachable" }
  } catch {
    return { status: "unreachable" }
  }
}

/**
 * Simpan verifier lokal (salt+hash baru dibuat di perangkat ini) setelah master
 * menerima kata sandi, agar login offline berikutnya tetap bisa.
 */
async function cacheLocalVerifier(profile: Record<string, unknown>, password: string): Promise<AuthAccount | null> {
  const salt = randomSalt()
  const base = coerceAccount({ ...profile, salt, hash: await hashPassword(password, salt) })
  if (!base) return null
  const others = loadAuthAccounts().filter((a) => a.id !== base.id && a.email !== base.email)
  try {
    localStorage.setItem(AUTH_ACCOUNTS_KEY, JSON.stringify([...others, base]))
  } catch {
    /* ignore */
  }
  return base
}

export async function verifyAuthPassword(
  login: string,
  password: string,
): Promise<AuthAccount | null> {
  // Master + slave: verifikasi lewat sidecar bila tersedia agar mendapat
  // `x-user-session` (P1 #15 — aksi admin fail-closed tanpa sesi manager).
  const remote = await verifyPasswordOnMaster(login.trim(), password)
  if (remote.status === "ok") return cacheLocalVerifier(remote.profile, password)
  if (remote.status === "rejected") return null
  // Browser: tanpa sesi server tidak ada akses data, jadi tidak ada login offline.
  if (isBrowserServerOnly()) {
    throw new Error("Tidak dapat terhubung ke server toko. Periksa koneksi lalu coba lagi.")
  }
  // Sidecar tak terjangkau → verifier lokal (offline / boot awal).
  if (isLanSlaveDevice()) {
    /* slave: hanya akun yang pernah login sukses di sini */
  }
  const account = findAuthAccountByLogin(login)
  if (!account || !account.hash || !account.salt) return null
  const hash = await hashPassword(password, account.salt)
  return hash === account.hash ? account : null
}

/** Ganti kata sandi setelah verifikasi kata sandi saat ini. */
export async function changeAuthPassword(input: {
  email: string
  currentPassword: string
  newPassword: string
}): Promise<AuthAccount> {
  const email = normalizeEmail(input.email)
  if (isLanSlaveDevice()) {
    throw new Error("Ganti kata sandi dilakukan di PC master (akun disimpan di master)")
  }
  if (input.newPassword.length < 8) {
    throw new Error("Kata sandi baru minimal 8 karakter")
  }
  const account = await verifyAuthPassword(email, input.currentPassword)
  if (!account) {
    throw new Error("Kata sandi saat ini salah")
  }
  const salt = randomSalt()
  const next: AuthAccount = {
    ...account,
    salt,
    hash: await hashPassword(input.newPassword, salt),
  }
  persistAuthAccounts(
    loadAuthAccounts().map((row) => (row.email === email ? next : row)),
  )
  return next
}

export function hasAnyAuthAccount(): boolean {
  return loadAuthAccounts().length > 0
}
