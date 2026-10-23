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

/** Permission catalog built programmatically from ERP modules. */
export const PERMISSION_GROUPS: PermissionGroup[] = ERP_MODULES.map((mod) => ({
  moduleId: mod.id,
  label: mod.label,
  permissions: mod.items.map((item) => ({ id: `${mod.id}:${item.id}`, label: item.title })),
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
    { id: "manager", name: "Manager", description: "Manages day-to-day operations across sales, inventory, production, projects, and HR.", isSystem: true, permissions: permsForModules(["dashboard", "procurement", "inventory", "sales", "manufacturing", "projects", "hr"]) },
    { id: "cashier", name: "Cashier", description: "Front-of-house checkout and customer handling with limited back-office access.", isSystem: true, permissions: ["dashboard:executive-overview", "sales:pos", "sales:sales-orders", "sales:customers", "inventory:item-master"] },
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
      .map((r) => ({
        id: r.id!,
        name: r.name!,
        description: typeof r.description === "string" ? r.description : "",
        isSystem: Boolean(r.isSystem),
        permissions: Array.isArray(r.permissions) ? r.permissions.filter((p): p is string => typeof p === "string" && valid.has(p)) : [],
      }))
    // Ensure the 4 system roles always exist (1:1 with legacy user.role values).
    for (const sys of DEFAULT_ROLES) if (!roles.some((r) => r.id === sys.id)) roles.unshift(sys)
    return roles.length ? roles : DEFAULT_ROLES
  } catch { return DEFAULT_ROLES }
}

export function persistRoles(roles: RoleDefinition[]) {
  localStorage.setItem(ROLES_KEY, JSON.stringify(roles))
}

export function permissionLabel(id: string): string {
  return PERMISSION_CATALOG.find((p) => p.id === id)?.label ?? id
}
