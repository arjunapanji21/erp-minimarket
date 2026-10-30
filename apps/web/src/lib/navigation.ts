import { canAccessPath, defaultHomePathForRole, resolveCurrentRole } from './access-control'
import { getProjectById } from './projects'
import {
  ERP_MODULES,
  findErpItemByPath,
  flattenErpNavItems,
  isPathAllowed,
  loadEnabledModules,
  type ErpModuleId,
} from './erp-modules'

export type NavItem = {
  title: string
  path: string
  /** Breadcrumb trail for this page (excluding Home) */
  breadcrumbs: string[]
  section?: ErpModuleId | 'secondary'
  moduleId?: ErpModuleId
}

function buildNavItems(): NavItem[] {
  const fromModules: NavItem[] = flattenErpNavItems(false).map(
    ({ moduleId, moduleLabel, item }) => ({
      title: item.title,
      path: item.url,
      breadcrumbs: [moduleLabel, item.title],
      section: moduleId,
      moduleId,
    }),
  )

  const secondary: NavItem[] = [
    {
      title: 'Approval',
      path: '/approval-inbox',
      breadcrumbs: ['Dashboard', 'Approval'],
      section: 'dashboard',
      moduleId: 'dashboard',
    },
    {
      title: 'Profile & Account',
      path: '/settings?tab=profile',
      breadcrumbs: ['Settings', 'Profile & Account'],
      section: 'secondary',
      moduleId: 'settings',
    },
    {
      title: 'Notification preferences',
      path: '/settings?tab=notifications',
      breadcrumbs: ['Settings', 'Notification preferences'],
      section: 'secondary',
      moduleId: 'settings',
    },
    {
      title: 'Profile',
      path: '/settings?tab=company',
      breadcrumbs: ['Settings', 'Profile'],
      section: 'secondary',
      moduleId: 'settings',
    },
    {
      title: 'License',
      path: '/settings?tab=license',
      breadcrumbs: ['Settings', 'License'],
      section: 'secondary',
      moduleId: 'settings',
    },
    {
      title: 'Users & Roles',
      path: '/settings?tab=users',
      breadcrumbs: ['Settings', 'Users & Roles'],
      section: 'secondary',
      moduleId: 'settings',
    },
    {
      title: 'Alur Persetujuan',
      path: '/settings?tab=approvals',
      breadcrumbs: ['Settings', 'Approval Workflows'],
      section: 'secondary',
      moduleId: 'settings',
    },
    {
      title: 'Audit Logs',
      path: '/settings?tab=audit',
      breadcrumbs: ['Settings', 'Audit Logs'],
      section: 'secondary',
      moduleId: 'settings',
    },
    {
      title: 'User guide',
      path: '/help',
      breadcrumbs: ['User guide'],
      section: 'secondary',
    },
  ]

  // Dedupe by path — prefer first occurrence (module tree order)
  const seen = new Set<string>()
  const deduped: NavItem[] = []
  for (const item of [...fromModules, ...secondary]) {
    if (seen.has(item.path)) continue
    seen.add(item.path)
    deduped.push(item)
  }
  return deduped
}

export const NAV_ITEMS: NavItem[] = buildNavItems()

export function getSearchableNavItems(
  enabledOnly = true,
): NavItem[] {
  if (!enabledOnly) return NAV_ITEMS
  const enabled = loadEnabledModules()
  return NAV_ITEMS.filter((item) => {
    const [pathname, query = ''] = item.path.split('?')
    const search = query ? `?${query}` : ''
    if (!isPathAllowed(pathname, enabled)) return false
    // Help / secondary tanpa modul: tetap cek RBAC bila ada mapping.
    return canAccessPath(pathname, search, { enabledModules: enabled })
  })
}

function normalizeSearch(search: string): string {
  if (!search) return ''
  return search.startsWith('?') ? search : `?${search}`
}

export function getNavItemByPath(
  pathname: string,
  search = '',
): NavItem | undefined {
  const withQuery = `${pathname}${normalizeSearch(search)}`
  const fullMatch = NAV_ITEMS.find((item) => item.path === withQuery)
  if (fullMatch) return fullMatch

  const exact = NAV_ITEMS.find((item) => item.path === pathname)
  if (exact) return exact

  // Longest prefix match for nested paths (ignore query on nav item paths)
  return NAV_ITEMS.filter((item) => {
    const itemPathname = item.path.split('?')[0]
    return pathname.startsWith(`${itemPathname}/`)
  }).sort((a, b) => b.path.length - a.path.length)[0]
}

export function getBreadcrumbsForPath(
  pathname: string,
  search = '',
): {
  label: string
  href?: string
}[] {
  const projectMatch = pathname.match(/^\/projects\/([^/]+)$/)
  if (projectMatch) {
    const projectName =
      getProjectById(projectMatch[1])?.name ?? 'Project'
    return [
      { label: 'Home', href: '/dashboard' },
      { label: 'Project Management', href: '/projects' },
      { label: 'Project Master List', href: '/projects' },
      { label: projectName },
    ]
  }

  // Prefer query-aware settings tabs (e.g. /settings?tab=company) over the
  // generic ERP Settings item matched by pathname alone.
  const item = getNavItemByPath(pathname, search)
  const hasSettingsTab =
    pathname === '/settings' && normalizeSearch(search).includes('tab=')

  const homeHref = defaultHomePathForRole(resolveCurrentRole())

  if (!hasSettingsTab) {
    const erpMatch = findErpItemByPath(pathname)
    if (erpMatch) {
      return [
        { label: 'Home', href: homeHref },
        { label: erpMatch.module.label },
        { label: erpMatch.item.title },
      ]
    }
  }

  const crumbs: { label: string; href?: string }[] = [
    { label: 'Home', href: homeHref },
  ]

  if (!item) {
    crumbs.push({ label: 'Page' })
    return crumbs
  }

  item.breadcrumbs.forEach((label, index) => {
    const isLast = index === item.breadcrumbs.length - 1
    if (isLast) {
      crumbs.push({ label })
      return
    }
    if (label === 'System Settings' || label === 'Settings') {
      crumbs.push({ label, href: '/settings' })
      return
    }
    const mod = ERP_MODULES.find((m) => m.label === label)
    if (mod?.items[0]) {
      crumbs.push({ label, href: mod.items[0].url })
      return
    }
    crumbs.push({ label })
  })

  return crumbs
}
