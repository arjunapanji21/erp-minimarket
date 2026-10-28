import type { LucideIcon } from "lucide-react"
import {
  BanknoteIcon,
  BellIcon,
  BookOpenIcon,
  BoxesIcon,
  Building2Icon,
  CalendarDaysIcon,
  ChartBarIcon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  CrownIcon,
  FactoryIcon,
  FileBarChartIcon,
  FileStackIcon,
  FileTextIcon,
  FolderIcon,
  HardDriveIcon,
  LayoutDashboardIcon,
  MessageCircleIcon,
  PackageIcon,
  PackageSearchIcon,
  ReceiptIcon,
  ScaleIcon,
  ShoppingCartIcon,
  TicketPercentIcon,
  TruckIcon,
  UserCogIcon,
  UsersIcon,
  WalletIcon,
  WarehouseIcon,
} from "lucide-react"

export const ERP_MODULES_STORAGE_KEY = "starter.erp.modules"
export const ERP_MODULES_CHANGED_EVENT = "erp-modules-changed"

export type ErpModuleId =
  | "dashboard"
  | "messaging"
  | "finance"
  | "procurement"
  | "inventory"
  | "sales"
  | "manufacturing"
  | "projects"
  | "hr"
  | "settings"

export type ErpNavItem = {
  id: string
  title: string
  url: string
  icon: LucideIcon
  page: "real" | "placeholder"
  /** Short copy for placeholder / search */
  description?: string
}

export type ErpModule = {
  id: ErpModuleId
  label: string
  description: string
  defaultEnabled: boolean
  /** When true, module cannot be turned off in Settings */
  alwaysOn?: boolean
  /**
   * Kit minimarket: false = modul disembunyikan & selalu off
   * (manufacture / project / HR tidak dipakai ritel).
   */
  availableInKit?: boolean
  items: ErpNavItem[]
}

/** Modul yang tidak termasuk profil minimarket/ritel. */
export const KIT_EXCLUDED_MODULE_IDS: readonly ErpModuleId[] = [
  "manufacturing",
  "projects",
  "hr",
] as const

export function isModuleAvailableInKit(id: ErpModuleId): boolean {
  return !(KIT_EXCLUDED_MODULE_IDS as readonly string[]).includes(id)
}

export type EnabledErpModules = Record<ErpModuleId, boolean>

export const ERP_MODULES: ErpModule[] = [
  {
    id: "dashboard",
    label: "Dashboard",
    description: "Executive overview, analytics, and notifications.",
    defaultEnabled: true,
    alwaysOn: true,
    items: [
      {
        id: "executive-overview",
        title: "Overview",
        url: "/dashboard",
        icon: LayoutDashboardIcon,
        page: "real",
        description: "Workspace dashboard and KPIs",
      },
      {
        id: "analytics",
        title: "Analytics",
        url: "/analytics",
        icon: ChartBarIcon,
        page: "real",
        description: "Charts and performance reports",
      },
      {
        id: "notifications",
        title: "Notifications",
        url: "/notifications",
        icon: BellIcon,
        page: "real",
        description: "Inbox and system alerts",
      },
    ],
  },
  {
    id: "messaging",
    label: "Messaging",
    description: "Team inbox and internal chat between staff.",
    defaultEnabled: false,
    items: [
      {
        id: "messages",
        title: "Inbox",
        url: "/messages",
        icon: MessageCircleIcon,
        page: "real",
        description: "Team chat and collaboration",
      },
    ],
  },
  {
    id: "finance",
    label: "Finance & Accounting",
    description: "Cash, AR/AP, ledger, assets, and statements.",
    defaultEnabled: false,
    items: [
      {
        id: "cash-bank",
        title: "Cash & Bank",
        url: "/finance/cash-bank",
        icon: WalletIcon,
        page: "real",
        description: "Bank accounts, cash books, and reconciliations",
      },
      {
        id: "ar",
        title: "Accounts Receivable",
        url: "/finance/ar",
        icon: ReceiptIcon,
        page: "real",
        description: "Customer invoices and collections",
      },
      {
        id: "ap",
        title: "Accounts Payable",
        url: "/finance/ap",
        icon: FileTextIcon,
        page: "real",
        description: "Vendor bills and payments",
      },
      {
        id: "gl",
        title: "General Ledger",
        url: "/finance/gl",
        icon: BookOpenIcon,
        page: "real",
        description: "Chart of accounts and journal entries",
      },
      {
        id: "fixed-assets",
        title: "Fixed Assets",
        url: "/finance/fixed-assets",
        icon: Building2Icon,
        page: "real",
        description: "Asset register and depreciation",
      },
      {
        id: "statements",
        title: "Financial Statements",
        url: "/finance/statements",
        icon: FileBarChartIcon,
        page: "real",
        description: "P&L, balance sheet, and cash flow",
      },
    ],
  },
  {
    id: "procurement",
    label: "Procurement & Purchasing",
    description: "Requisitions, RFQs, POs, receipts, and vendors.",
    // Minimarket wajib bisa PO/terima barang dari pemasok (E05).
    defaultEnabled: true,
    items: [
      {
        id: "pr",
        title: "Purchase Requisitions",
        url: "/procurement/purchase-requisitions",
        icon: ClipboardListIcon,
        page: "real",
        description: "Internal purchase requests",
      },
      {
        id: "rfq",
        title: "Request for Quotation",
        url: "/procurement/rfq",
        icon: FileStackIcon,
        page: "real",
        description: "Invite vendors and collect quotes",
      },
      {
        id: "po",
        title: "Purchase Orders",
        url: "/procurement/purchase-orders",
        icon: ShoppingCartIcon,
        page: "real",
        description: "Approved purchase orders",
      },
      {
        id: "goods-receipt",
        title: "Goods Receipt",
        url: "/procurement/goods-receipt",
        icon: PackageSearchIcon,
        page: "real",
        description: "Receive goods against POs",
      },
      {
        id: "vendors",
        title: "Vendor Management",
        url: "/procurement/vendors",
        icon: TruckIcon,
        page: "real",
        description: "Supplier master and performance",
      },
    ],
  },
  {
    id: "inventory",
    label: "Inventory & Warehouse",
    description: "SKU master, movements, stock take, and valuation.",
    defaultEnabled: true,
    items: [
      {
        id: "item-master",
        title: "Item Master (SKU)",
        url: "/inventory",
        icon: PackageIcon,
        page: "real",
        description: "Products and stock levels",
      },
      {
        id: "stock-movements",
        title: "Movement & Transfers",
        url: "/inventory/stock-movements",
        icon: BoxesIcon,
        page: "real",
        description: "Transfers between locations",
      },
      {
        id: "stock-taking",
        title: "Stock Taking",
        url: "/inventory/stock-taking",
        icon: ClipboardCheckIcon,
        page: "real",
        description: "Cycle counts and adjustments",
      },
      {
        id: "valuation",
        title: "Valuations & Reports",
        url: "/inventory/valuation",
        icon: ScaleIcon,
        page: "real",
        description: "Valuation methods and stock reports",
      },
    ],
  },
  {
    id: "sales",
    label: "Sales & CRM",
    description: "POS, pipeline, quotations, orders, and customers.",
    defaultEnabled: true,
    items: [
      {
        id: "pos",
        title: "Point of Sale",
        url: "/pos",
        icon: ShoppingCartIcon,
        page: "real",
        description: "Quick retail checkout",
      },
      {
        id: "promotions",
        title: "Promotions",
        url: "/sales/promotions",
        icon: TicketPercentIcon,
        page: "real",
        description: "Promo otomatis dan kode voucher POS",
      },
      {
        id: "members",
        title: "Members",
        url: "/sales/members",
        icon: CrownIcon,
        page: "real",
        description: "Member loyalitas, tier, dan poin POS",
      },
      {
        id: "leads",
        title: "Lead & Pipeline",
        url: "/sales/leads",
        icon: ChartBarIcon,
        page: "real",
        description: "CRM leads and deal stages",
      },
      {
        id: "quotations",
        title: "Sales Quotations",
        url: "/sales/quotations",
        icon: FileTextIcon,
        page: "real",
        description: "Quotes to customers",
      },
      {
        id: "sales-orders",
        title: "Sales Orders",
        url: "/sales/orders",
        icon: ClipboardListIcon,
        page: "real",
        description: "Confirmed sales orders",
      },
      {
        id: "delivery-orders",
        title: "Delivery Orders",
        url: "/sales/delivery-orders",
        icon: TruckIcon,
        page: "real",
        description: "Shipments and DO documents",
      },
      {
        id: "customers",
        title: "Customer Management",
        url: "/sales/customers",
        icon: UsersIcon,
        page: "real",
        description: "Customer master data",
      },
    ],
  },
  {
    id: "manufacturing",
    label: "Manufacturing & Production",
    description: "BOM, work orders, material issue, and QC.",
    defaultEnabled: false,
    availableInKit: false,
    items: [
      {
        id: "bom",
        title: "Bill of Materials",
        url: "/manufacturing/bom",
        icon: FileStackIcon,
        page: "real",
        description: "Product structures and recipes",
      },
      {
        id: "work-orders",
        title: "Productions",
        url: "/manufacturing/work-orders",
        icon: FactoryIcon,
        page: "real",
        description: "Plan and track production jobs",
      },
      {
        id: "material-issuance",
        title: "Material Issuance",
        url: "/manufacturing/material-issuance",
        icon: WarehouseIcon,
        page: "real",
        description: "Issue materials to production",
      },
      {
        id: "output-qc",
        title: "Quality Checks",
        url: "/manufacturing/output-qc",
        icon: ClipboardCheckIcon,
        page: "real",
        description: "Finished goods and quality checks",
      },
    ],
  },
  {
    id: "projects",
    label: "Project Management",
    description: "Projects, scheduling, timesheets, budgets, and files.",
    defaultEnabled: false,
    availableInKit: false,
    items: [
      {
        id: "project-master",
        title: "Project Master List",
        url: "/projects",
        icon: FolderIcon,
        page: "real",
        description: "All projects and Kanban boards",
      },
      {
        id: "scheduling",
        title: "Scheduling & Tasks",
        url: "/reminders",
        icon: CalendarDaysIcon,
        page: "real",
        description: "Reminders and schedule helpers",
      },
      {
        id: "timesheets",
        title: "Timesheets",
        url: "/projects/timesheets",
        icon: ClipboardListIcon,
        page: "real",
        description: "Time logged against projects",
      },
      {
        id: "budgeting",
        title: "Budgeting & Expense",
        url: "/projects/budgeting",
        icon: BanknoteIcon,
        page: "real",
        description: "Budgets and project spend",
      },
      {
        id: "files",
        title: "Files & Documents",
        url: "/files",
        icon: HardDriveIcon,
        page: "real",
        description: "Shared files and folders",
      },
    ],
  },
  {
    id: "hr",
    label: "Human Resources & Payroll",
    description: "Employees, attendance, payroll, and performance.",
    defaultEnabled: false,
    availableInKit: false,
    items: [
      {
        id: "employees",
        title: "Employee Directory",
        url: "/hr/employees",
        icon: UsersIcon,
        page: "real",
        description:
          "HR people master — employees may exist without a login account",
      },
      {
        id: "attendance",
        title: "Attendance & Leaves",
        url: "/hr/attendance",
        icon: CalendarDaysIcon,
        page: "real",
        description:
          "Manual attendance, leave requests, and geofence + selfie clock-in",
      },
      {
        id: "payroll",
        title: "Payroll",
        url: "/hr/payroll",
        icon: BanknoteIcon,
        page: "real",
        description: "Salary runs and payslips",
      },
      {
        id: "performance",
        title: "Performance (KPI)",
        url: "/hr/performance",
        icon: ChartBarIcon,
        page: "real",
        description: "Goals and performance reviews",
      },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    description: "Company profile, roles, workflows, and workspace preferences.",
    defaultEnabled: true,
    alwaysOn: true,
    items: [
      {
        id: "settings-home",
        title: "Settings",
        url: "/settings",
        icon: Building2Icon,
        page: "real",
        description: "Company, users, workflows, and app preferences",
      },
      {
        id: "user-management",
        title: "Users & Roles",
        url: "/settings?tab=users",
        icon: UserCogIcon,
        page: "real",
        description:
          "Login accounts, roles, and access — separate from employee records",
      },
    ],
  },
]

export function getDefaultEnabledModules(): EnabledErpModules {
  return Object.fromEntries(
    ERP_MODULES.map((mod) => [mod.id, mod.defaultEnabled]),
  ) as EnabledErpModules
}

export function loadEnabledModules(): EnabledErpModules {
  const defaults = getDefaultEnabledModules()
  try {
    const raw = localStorage.getItem(ERP_MODULES_STORAGE_KEY)
    if (!raw) {
      return forceKitExclusions(defaults)
    }
    const parsed = JSON.parse(raw) as Partial<EnabledErpModules>
    const next = { ...defaults }
    for (const mod of ERP_MODULES) {
      if (mod.alwaysOn) {
        next[mod.id] = true
        continue
      }
      if (typeof parsed[mod.id] === "boolean") {
        next[mod.id] = parsed[mod.id]!
      }
    }
    return forceKitExclusions(next)
  } catch {
    return forceKitExclusions(defaults)
  }
}

function forceKitExclusions(enabled: EnabledErpModules): EnabledErpModules {
  const next = { ...enabled }
  for (const mod of ERP_MODULES) {
    if (mod.availableInKit === false) next[mod.id] = false
  }
  return next
}

export function saveEnabledModules(enabled: EnabledErpModules): EnabledErpModules {
  const next = forceKitExclusions({ ...enabled })
  for (const mod of ERP_MODULES) {
    if (mod.alwaysOn) next[mod.id] = true
  }
  localStorage.setItem(ERP_MODULES_STORAGE_KEY, JSON.stringify(next))
  window.dispatchEvent(new Event(ERP_MODULES_CHANGED_EVENT))
  return next
}

export function setModuleEnabled(
  id: ErpModuleId,
  value: boolean,
): EnabledErpModules {
  const mod = ERP_MODULES.find((m) => m.id === id)
  if (mod?.alwaysOn) {
    return loadEnabledModules()
  }
  const current = loadEnabledModules()
  return saveEnabledModules({ ...current, [id]: value })
}

export function isModuleEnabled(
  id: ErpModuleId,
  enabled = loadEnabledModules(),
): boolean {
  if (!isModuleAvailableInKit(id)) return false
  return enabled[id] !== false
}

export function findErpItemByPath(pathname: string): {
  module: ErpModule
  item: ErpNavItem
} | null {
  let best: { module: ErpModule; item: ErpNavItem } | null = null
  for (const mod of ERP_MODULES) {
    for (const item of mod.items) {
      const itemPath = item.url.split("?")[0]
      if (pathname === itemPath) {
        return { module: mod, item }
      }
      if (
        pathname.startsWith(`${itemPath}/`) &&
        (!best || itemPath.length > best.item.url.split("?")[0].length)
      ) {
        best = { module: mod, item }
      }
    }
  }
  return best
}

export function getModuleIdsForPath(pathname: string): ErpModuleId[] {
  // Project detail boards live under Project Management
  if (/^\/projects\/[^/]+$/.test(pathname)) return ["projects"]

  const match = findErpItemByPath(pathname)
  if (match) return [match.module.id]

  // Prefix fallback for placeholder trees (e.g. /finance/*)
  const prefixMap: { prefix: string; id: ErpModuleId }[] = [
    { prefix: "/finance", id: "finance" },
    { prefix: "/procurement", id: "procurement" },
    { prefix: "/inventory", id: "inventory" },
    { prefix: "/sales", id: "sales" },
    { prefix: "/pos", id: "sales" },
    { prefix: "/manufacturing", id: "manufacturing" },
    { prefix: "/projects", id: "projects" },
    { prefix: "/reminders", id: "projects" },
    { prefix: "/files", id: "projects" },
    { prefix: "/hr", id: "hr" },
    { prefix: "/users", id: "settings" },
    { prefix: "/settings", id: "settings" },
    { prefix: "/dashboard", id: "dashboard" },
    { prefix: "/analytics", id: "dashboard" },
    { prefix: "/notifications", id: "dashboard" },
    { prefix: "/messages", id: "messaging" },
    { prefix: "/chats", id: "messaging" },
  ]

  for (const { prefix, id } of prefixMap) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return [id]
  }
  return []
}

export function getModuleIdForPath(pathname: string): ErpModuleId | null {
  return getModuleIdsForPath(pathname)[0] ?? null
}

export function isPathAllowed(
  pathname: string,
  enabled = loadEnabledModules(),
): boolean {
  const ids = getModuleIdsForPath(pathname)
  if (ids.length === 0) return true
  return ids.some((id) => isModuleEnabled(id, enabled))
}

export function getPlaceholderItems(): Array<{
  module: ErpModule
  item: ErpNavItem
}> {
  const result: Array<{ module: ErpModule; item: ErpNavItem }> = []
  for (const mod of ERP_MODULES) {
    for (const item of mod.items) {
      if (item.page === "placeholder") {
        result.push({ module: mod, item })
      }
    }
  }
  return result
}

export function getEnabledSidebarGroups(
  enabled = loadEnabledModules(),
  /** Bila diisi, item tanpa permission ini disembunyikan (RBAC). */
  allowedPermissions?: Iterable<string> | null,
) {
  const allow =
    allowedPermissions == null ? null : new Set(allowedPermissions)
  // Settings lives in the secondary nav (single entry → /settings), not as a module group.
  return ERP_MODULES.filter(
    (mod) =>
      mod.id !== "settings" &&
      mod.availableInKit !== false &&
      isModuleEnabled(mod.id, enabled),
  )
    .map((mod) => ({
      id: mod.id,
      label: mod.label,
      items: mod.items
        .filter((item) => {
          if (!allow) return true
          return allow.has(`${mod.id}:${item.id}`)
        })
        .map((item) => ({
          id: item.id,
          title: item.title,
          url: item.url,
          icon: item.icon,
          page: item.page,
        })),
    }))
    .filter((group) => group.items.length > 0)
}

export function flattenErpNavItems(enabledOnly = false, enabled = loadEnabledModules()) {
  const items: Array<{
    moduleId: ErpModuleId
    moduleLabel: string
    item: ErpNavItem
  }> = []

  for (const mod of ERP_MODULES) {
    if (mod.availableInKit === false) continue
    if (enabledOnly && !isModuleEnabled(mod.id, enabled)) continue
    for (const item of mod.items) {
      items.push({
        moduleId: mod.id,
        moduleLabel: mod.label,
        item,
      })
    }
  }
  return items
}

export function subscribeErpModules(onStoreChange: () => void) {
  const handler = () => onStoreChange()
  window.addEventListener(ERP_MODULES_CHANGED_EVENT, handler)
  window.addEventListener("storage", handler)
  return () => {
    window.removeEventListener(ERP_MODULES_CHANGED_EVENT, handler)
    window.removeEventListener("storage", handler)
  }
}

export function getErpModulesSnapshot(): string {
  return JSON.stringify(loadEnabledModules())
}
