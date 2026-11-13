/**
 * RBAC runtime — role dari sesi / team / auth-accounts + permissions di starter.roles.
 * Modul workspace (starter.erp.modules) tetap orthogonal: keduanya harus lolos.
 */

import { getSession, type SessionUser } from "@/lib/auth"
import { findAuthAccountByEmail } from "@/lib/auth-accounts"
import {
  findErpItemByPath,
  isPathAllowed,
  loadEnabledModules,
  type EnabledErpModules,
} from "@/lib/erp-modules"
import {
  ALL_PERMISSION_IDS,
  loadRoles,
  type RoleDefinition,
} from "@/lib/roles-store"

export const ROLES_CHANGED_EVENT = "starter:roles-changed"

/** Path khusus di luar katalog ERP item (di-inject ke sidebar). */
const PATH_PERMISSIONS: Record<string, string | "personal"> = {
  "/approval-inbox": "dashboard:approvals",
  // Kasir boleh bantuan & cari tanpa akses Ringkasan.
  "/help": "personal",
  "/search": "personal",
}

/** Tab Settings → permission yang dibutuhkan (selain personal). */
const SETTINGS_TAB_PERMISSION: Record<
  string,
  string | "personal" | "any-settings" | "owner-only" | "full-access"
> = {
  profile: "personal",
  notifications: "personal",
  appearance: "personal",
  /** HWID + aktivasi kunci — hanya pemilik (owner / superadmin setup). */
  license: "owner-only",
  company: "settings:settings-home",
  outlets: "settings:settings-home",
  "tax-currency": "settings:settings-home",
  units: "settings:settings-home",
  catalog: "settings:settings-home",
  "attendance-location": "settings:settings-home",
  users: "settings:user-management",
  /** Aktif/nonaktif modul toko (E05) — owner/admin. */
  modules: "settings:user-management",
  approvals: "settings:settings-home",
  audit: "settings:settings-home",
  "store-policy": "settings:settings-home",
  "pos-security": "settings:settings-home",
  "pos-exceptions": "settings:settings-home",
  lan: "settings:settings-home",
  /** Akses Online (#84): izin tab = pengaturan; perubahan dibatasi owner/admin/manager di panel. */
  online: "settings:settings-home",
  cloud: "settings:settings-home",
  printing: "settings:settings-home",
  /** Backup / restore / impor SQL — hanya owner/admin/superadmin. */
  backup: "full-access",
  /** R10: Cek & Perbaiki Sistem — hanya owner/admin/superadmin. */
  "system-check": "full-access",
  /** Pembaruan aplikasi desktop — owner/admin/superadmin. */
  updates: "full-access",
}

const FULL_ACCESS_ROLES = new Set(["superadmin", "admin", "owner"])

/** Role yang boleh mengelola lisensi perangkat (pemilik toko). */
const LICENSE_OWNER_ROLES = new Set(["owner", "superadmin"])

/** Role yang boleh ubah/switch outlet (bukan kasir). */
const OUTLET_MANAGER_ROLES = new Set([
  "owner",
  "superadmin",
  "admin",
  "manager",
])

/** Alias umum → slug sistem (hindari RBAC kosong karena casing / label). */
const ROLE_ALIASES: Record<string, string> = {
  cashier: "cashier",
  kasir: "cashier",
  "cash-ier": "cashier",
  owner: "owner",
  pemilik: "owner",
  admin: "admin",
  administrator: "admin",
  superadmin: "superadmin",
  "super-admin": "superadmin",
  manager: "manager",
  manajer: "manager",
}

/** Normalisasi id role agar permission lookup konsisten. */
export function normalizeRoleId(
  roleId: string | null | undefined,
): string | null {
  if (!roleId) return null
  const raw = roleId.trim()
  if (!raw) return null
  const key = raw.toLowerCase().replace(/\s+/g, "-")
  return ROLE_ALIASES[key] ?? key
}

/** Pemilik, admin, atau superadmin boleh melihat dan memasang pembaruan. */
export function canManageAppUpdates(
  session: SessionUser | null = getSession(),
): boolean {
  const role = normalizeRoleId(resolveCurrentRole(session))
  return Boolean(role && FULL_ACCESS_ROLES.has(role))
}

/**
 * Saldo kas/bank di dasbor — owner/admin/superadmin atau peran dengan
 * izin `finance:cash-bank` (selaras #18 / #71).
 */
export function canViewFinanceDashboard(
  session: SessionUser | null = getSession(),
): boolean {
  const role = normalizeRoleId(resolveCurrentRole(session))
  if (role && FULL_ACCESS_ROLES.has(role)) return true
  return getPermissionsForRole(role).includes("finance:cash-bank")
}

/** Input transfer / pengeluaran dari dasbor — hanya full-access. */
export function canManageOwnerFinance(
  session: SessionUser | null = getSession(),
): boolean {
  return canManageAppUpdates(session)
}

export function isLicenseOwnerRole(roleId: string | null | undefined): boolean {
  const r = normalizeRoleId(roleId)
  return Boolean(r && LICENSE_OWNER_ROLES.has(r))
}

/**
 * Stok Opname: saldo sistem + angka selisih hanya untuk owner/superadmin
 * (pola erp-master `view stock opname system quantity` / canViewStock).
 */
export function canViewStockOpnameSystemQty(
  roleId?: string | null,
): boolean {
  return isLicenseOwnerRole(
    roleId === undefined ? resolveCurrentRole() : roleId,
  )
}

/** Kasir tidak boleh mengubah atau berpindah outlet. */
export function canManageOutlets(
  roleId: string | null | undefined = resolveCurrentRole(),
): boolean {
  const r = normalizeRoleId(roleId)
  if (!r) return false
  if (OUTLET_MANAGER_ROLES.has(r)) return true
  return r.includes("supervisor")
}

function readTeamRole(email: string): string | undefined {
  try {
    const raw = localStorage.getItem("starter.team")
    if (!raw) return undefined
    const team = JSON.parse(raw) as Array<{ email?: string; role?: string }>
    if (!Array.isArray(team)) return undefined
    const needle = email.trim().toLowerCase()
    const member = team.find(
      (m) => typeof m.email === "string" && m.email.toLowerCase() === needle,
    )
    return typeof member?.role === "string" && member.role ? member.role : undefined
  } catch {
    return undefined
  }
}

/** Role efektif: session → team → auth account (sudah dinormalisasi). */
export function resolveCurrentRole(session: SessionUser | null = getSession()): string | null {
  if (!session?.email) return null
  if (session.role) return normalizeRoleId(session.role)
  const fromTeam = readTeamRole(session.email)
  if (fromTeam) return normalizeRoleId(fromTeam)
  const account = findAuthAccountByEmail(session.email)
  return normalizeRoleId(account?.role ?? null)
}

export function findRoleDefinition(roleId: string | null | undefined): RoleDefinition | null {
  const id = normalizeRoleId(roleId)
  if (!id) return null
  return loadRoles().find((r) => normalizeRoleId(r.id) === id) ?? null
}

export function getPermissionsForRole(roleId: string | null | undefined): string[] {
  const id = normalizeRoleId(roleId)
  if (!id) return []
  if (FULL_ACCESS_ROLES.has(id)) return [...ALL_PERMISSION_IDS]
  const role = findRoleDefinition(id)
  return role?.permissions ? [...role.permissions] : []
}

export function getCurrentPermissions(
  session: SessionUser | null = getSession(),
): string[] {
  return getPermissionsForRole(resolveCurrentRole(session))
}

export function hasPermission(
  permissionId: string,
  session: SessionUser | null = getSession(),
): boolean {
  const roleId = resolveCurrentRole(session)
  if (roleId && FULL_ACCESS_ROLES.has(roleId)) return true
  return getPermissionsForRole(roleId).includes(permissionId)
}

export function hasAnyPermission(
  permissionIds: string[],
  session: SessionUser | null = getSession(),
): boolean {
  return permissionIds.some((id) => hasPermission(id, session))
}

export function permissionForNavItem(moduleId: string, itemId: string): string {
  return `${moduleId}:${itemId}`
}

/** Permission untuk pathname (+ query Settings). */
export function permissionForPath(
  pathname: string,
  search = "",
): string | "personal" | "owner-only" | null {
  if (pathname === "/settings") {
    const params = new URLSearchParams(
      search.startsWith("?") ? search.slice(1) : search,
    )
    const tab = params.get("tab") || "profile"
    const mapped = SETTINGS_TAB_PERMISSION[tab]
    // null = hanya role full-access (owner/admin/superadmin).
    if (mapped === "full-access") return null
    if (mapped) return mapped
    return "settings:settings-home"
  }

  const override = PATH_PERMISSIONS[pathname]
  if (override) return override

  const match = findErpItemByPath(pathname)
  if (match) return permissionForNavItem(match.module.id, match.item.id)

  // Prefix fallback: izinkan bila user punya ≥1 permission di modul tersebut.
  return null
}

export function canAccessSettingsTab(
  tab: string,
  session: SessionUser | null = getSession(),
): boolean {
  const mapped = SETTINGS_TAB_PERMISSION[tab] ?? "settings:settings-home"
  if (mapped === "personal") return Boolean(session?.email)
  if (mapped === "owner-only") {
    return isLicenseOwnerRole(resolveCurrentRole(session))
  }
  if (mapped === "full-access") {
    return FULL_ACCESS_ROLES.has(normalizeRoleId(resolveCurrentRole(session)) ?? "")
  }
  if (mapped === "any-settings") {
    return (
      hasPermission("settings:settings-home", session) ||
      hasPermission("settings:user-management", session)
    )
  }
  return hasPermission(mapped, session)
}

export function canAccessPath(
  pathname: string,
  search = "",
  options?: {
    session?: SessionUser | null
    enabledModules?: EnabledErpModules
  },
): boolean {
  const session = options?.session ?? getSession()
  if (!session?.email) return false

  const path = pathname.replace(/\/+$/, "") || "/"
  const enabled = options?.enabledModules ?? loadEnabledModules()
  if (!isPathAllowed(path, enabled)) return false

  const permission = permissionForPath(path, search)
  if (permission === "personal") return true
  if (permission === "owner-only") {
    return isLicenseOwnerRole(resolveCurrentRole(session))
  }
  if (permission === null) {
    // Path tanpa mapping eksplisit: izinkan hanya full-access role.
    const roleId = resolveCurrentRole(session)
    return Boolean(roleId && FULL_ACCESS_ROLES.has(roleId))
  }
  return hasPermission(permission, session)
}

/** Default landing setelah login menurut role. */
export function defaultHomePathForRole(roleId: string | null | undefined): string {
  if (normalizeRoleId(roleId) === "cashier") return "/pos"
  return "/dashboard"
}

export function notifyRolesChanged() {
  window.dispatchEvent(new Event(ROLES_CHANGED_EVENT))
}
