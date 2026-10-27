import { ERP_MODULES } from "@/lib/erp-modules"

export const ROLES_KEY = "starter.roles"

export type RoleDefinition = {
  /** Slug id stored on user.role (e.g. "superadmin", "warehouse-lead") */
  id: string
  name: string
  description: string
  isSystem: boolean
  /** Permission ids from PERMISSION_CATALOG (`${moduleId}:${itemId}`) */
  permissions: string[]
}

export type PermissionOption = { id: string; label: string }
export type PermissionGroup = { moduleId: string; label: string; permissions: PermissionOption[] }

/** Permission ekstra di luar item ERP (route inject / fitur lintas modul). */
const EXTRA_PERMISSIONS_BY_MODULE: Record<string, PermissionOption[]> = {
  dashboard: [{ id: "dashboard:approvals", label: "Approval Inbox" }],
}

/** Permission catalog built programmatically from ERP modules (kit minimarket). */
export const PERMISSION_GROUPS: PermissionGroup[] = ERP_MODULES.filter(
  (mod) => mod.availableInKit !== false,
).map((mod) => ({
  moduleId: mod.id,
  label: mod.label,
  permissions: [
    ...mod.items.map((item) => ({ id: `${mod.id}:${item.id}`, label: item.title })),
    ...(EXTRA_PERMISSIONS_BY_MODULE[mod.id] ?? []),
  ],
}))

export const PERMISSION_CATALOG: PermissionOption[] = PERMISSION_GROUPS.flatMap((g) => g.permissions)
export const ALL_PERMISSION_IDS = PERMISSION_CATALOG.map((p) => p.id)

function permsForModules(moduleIds: string[]): string[] {
  return PERMISSION_GROUPS.filter((g) => moduleIds.includes(g.moduleId)).flatMap((g) => g.permissions.map((p) => p.id))
}

function defaultRoles(): RoleDefinition[] {
  return [
    { id: "superadmin", name: "Superadmin", description: "Full access to every module and workspace setting, including role management.", isSystem: true, permissions: [...ALL_PERMISSION_IDS] },
    { id: "admin", name: "Admin", description: "Full operational access across all modules, including user administration.", isSystem: true, permissions: [...ALL_PERMISSION_IDS] },
    { id: "manager", name: "Manager", description: "Manages day-to-day retail operations across sales, inventory, and procurement.", isSystem: true, permissions: permsForModules(["dashboard", "procurement", "inventory", "sales", "finance"]) },
    {
      id: "cashier",
      name: "Cashier",
      description: "Front-of-house checkout and customer handling with limited back-office access.",
      isSystem: true,
      // Tanpa Ringkasan & Master Item — hanya pemilik/manager/admin.
      permissions: ["sales:pos", "sales:sales-orders", "sales:customers"],
    },
  ]
}

export const DEFAULT_ROLES: RoleDefinition[] = defaultRoles()

export function slugifyRoleName(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "role"
}

export function loadRoles(): RoleDefinition[] {
  try {
    const raw = localStorage.getItem(ROLES_KEY)
    if (!raw) return DEFAULT_ROLES
    const parsed = JSON.parse(raw) as Partial<RoleDefinition>[]
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_ROLES
    const valid = new Set(ALL_PERMISSION_IDS)
    const roles = parsed
      .filter((r) => r && typeof r.id === "string" && typeof r.name === "string")
      .map((r) => {
        let permissions = Array.isArray(r.permissions)
          ? r.permissions.filter((p): p is string => typeof p === "string" && valid.has(p))
          : []
        // Admin penuh selalu mengikuti katalog terbaru (termasuk permission baru).
        if (r.id === "superadmin" || r.id === "admin") {
          permissions = [...ALL_PERMISSION_IDS]
        } else if (r.id === "cashier") {
          // Paksa role kasir mengikuti default (tanpa Ringkasan / Master Item).
          const sys = DEFAULT_ROLES.find((s) => s.id === "cashier")
          permissions = sys ? [...sys.permissions] : []
        } else {
          const sys = DEFAULT_ROLES.find((s) => s.id === r.id)
          if (sys) {
            // Migrasi permission ekstra baru (mis. dashboard:approvals) ke role sistem.
            for (const extra of Object.values(EXTRA_PERMISSIONS_BY_MODULE).flat()) {
              if (
                sys.permissions.includes(extra.id) &&
                valid.has(extra.id) &&
                !permissions.includes(extra.id)
              ) {
                permissions.push(extra.id)
              }
            }
          }
        }
        return {
          id: r.id!,
          name: r.name!,
          description: typeof r.description === "string" ? r.description : "",
          isSystem: Boolean(r.isSystem) || DEFAULT_ROLES.some((s) => s.id === r.id),
          permissions,
        }
      })
    // Ensure the 4 system roles always exist (1:1 with legacy user.role values).
    for (const sys of DEFAULT_ROLES) if (!roles.some((r) => r.id === sys.id)) roles.unshift(sys)
    return roles.length ? roles : DEFAULT_ROLES
  } catch { return DEFAULT_ROLES }
}

export function persistRoles(roles: RoleDefinition[]) {
  localStorage.setItem(ROLES_KEY, JSON.stringify(roles))
  void import("@/lib/business-collections").then(({ syncStorageKeyToNest }) => {
    syncStorageKeyToNest(ROLES_KEY, roles)
  })
  window.dispatchEvent(new Event("starter:roles-changed"))
}

export function permissionLabel(id: string): string {
  return PERMISSION_CATALOG.find((p) => p.id === id)?.label ?? id
}
