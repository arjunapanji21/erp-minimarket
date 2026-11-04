/**
 * Proyeksi akun ERP → login owner cloud.
 * Hanya role monitoring; kirim salt+hash PBKDF2 (bukan plaintext).
 * Payload ini TIDAK boleh digabung ke PublicSiteData / action=site.
 */

import type { PublicOwnerAuthSnapshot } from "@starter/contracts"
import { loadAuthAccounts } from "@/lib/auth-accounts"

/** Role yang boleh masuk dashboard owner cloud (bukan kasir). */
export const CLOUD_OWNER_LOGIN_ROLES = new Set([
  "superadmin",
  "owner",
  "admin",
  "manager",
])

function normalizeRole(role: string): string {
  return role.trim().toLowerCase().replace(/\s+/g, "-")
}

export function buildOwnerAuthProjection(
  publishedAt: string = new Date().toISOString(),
): PublicOwnerAuthSnapshot {
  const accounts = loadAuthAccounts()
    .filter((a) => {
      if (!a.salt || !a.hash) return false
      if (a.hash.startsWith("fallback-")) return false
      return CLOUD_OWNER_LOGIN_ROLES.has(normalizeRole(a.role))
    })
    .map((a) => ({
      id: a.id,
      username: a.username,
      email: a.email,
      name: a.name,
      role: normalizeRole(a.role),
      salt: a.salt,
      hash: a.hash,
    }))

  return {
    version: 1,
    publishedAt,
    algo: "pbkdf2-sha256-100k",
    accounts,
  }
}
