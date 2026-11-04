import type { LucideIcon } from "lucide-react"
import {
  BookOpenIcon,
  ChartBarIcon,
  CrownIcon,
  FileBarChartIcon,
  FileTextIcon,
  GlobeIcon,
  HistoryIcon,
  LayoutDashboardIcon,
  PackageIcon,
  PackageSearchIcon,
  PercentIcon,
  ReceiptIcon,
  ScaleIcon,
  ShoppingCartIcon,
  TagIcon,
  TicketPercentIcon,
  TruckIcon,
  UsersIcon,
  WalletIcon,
} from "lucide-react"
import type {
  PublicOwnerNavGroup,
  PublicSiteData,
} from "@/lib/public-site"

const ICON_BY_KEY: Record<string, LucideIcon> = {
  "layout-dashboard": LayoutDashboardIcon,
  "chart-bar": ChartBarIcon,
  wallet: WalletIcon,
  receipt: ReceiptIcon,
  "file-text": FileTextIcon,
  "book-open": BookOpenIcon,
  "file-bar-chart": FileBarChartIcon,
  "shopping-cart": ShoppingCartIcon,
  "package-search": PackageSearchIcon,
  truck: TruckIcon,
  package: PackageIcon,
  history: HistoryIcon,
  scale: ScaleIcon,
  "ticket-percent": TicketPercentIcon,
  crown: CrownIcon,
  users: UsersIcon,
  percent: PercentIcon,
  globe: GlobeIcon,
  tag: TagIcon,
}

/**
 * Mirror allowlist ERP `owner-nav-publish.ts`.
 * Defense-in-depth: snapshot lama yang masih berisi POS/ops tetap disaring.
 */
export const CLOUD_OWNER_NAV_ALLOWLIST = new Set<string>([
  "dashboard:executive-overview",
  "dashboard:analytics",
  "finance:cash-bank",
  "finance:ar",
  "finance:ap",
  "finance:statements",
  "procurement:po",
  "procurement:goods-receipt",
  "procurement:vendors",
  "procurement:purchase-reports",
  "inventory:item-master",
  "inventory:stock-views",
  "inventory:valuation",
  "sales:promotions",
  "sales:members",
  "sales:customers",
  "sales:sales-reports",
  "sales:shifts",
])

/** Slug yang diblokir keras (meski lolos allowlist id). */
const BLOCKED_OWNER_SLUGS = new Set(["pos"])

export function isCloudOwnerNavItemAllowed(
  groupId: string,
  itemId: string,
  slug?: string,
): boolean {
  if (slug && BLOCKED_OWNER_SLUGS.has(slug.replace(/^\/+/, ""))) return false
  if (groupId === "sales" && itemId === "pos") return false
  return CLOUD_OWNER_NAV_ALLOWLIST.has(`${groupId}:${itemId}`)
}

function filterCloudOwnerNav(
  groups: PublicOwnerNavGroup[],
): PublicOwnerNavGroup[] {
  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        isCloudOwnerNavItemAllowed(group.id, item.id, item.slug),
      ),
    }))
    .filter((g) => g.items.length > 0)
}

/** Fallback bila snapshot belum berisi ownerNav (publish lama). */
export const FALLBACK_OWNER_NAV: PublicOwnerNavGroup[] = filterCloudOwnerNav([
  {
    id: "dashboard",
    label: "Dasbor",
    items: [
      {
        id: "executive-overview",
        title: "Ringkasan",
        slug: "",
        icon: "layout-dashboard",
      },
      {
        id: "analytics",
        title: "Analitik",
        slug: "analytics",
        icon: "chart-bar",
      },
    ],
  },
  {
    id: "finance",
    label: "Keuangan & Akuntansi",
    items: [
      {
        id: "cash-bank",
        title: "Kas & Bank",
        slug: "finance/cash-bank",
        icon: "wallet",
      },
      { id: "ar", title: "Piutang Usaha", slug: "finance/ar", icon: "receipt" },
      {
        id: "ap",
        title: "Utang Usaha",
        slug: "finance/ap",
        icon: "file-text",
      },
      {
        id: "statements",
        title: "Laporan Keuangan",
        slug: "finance/statements",
        icon: "file-bar-chart",
      },
    ],
  },
  {
    id: "procurement",
    label: "Pengadaan & Pembelian",
    items: [
      {
        id: "po",
        title: "Pesanan Pembelian",
        slug: "procurement/purchase-orders",
        icon: "shopping-cart",
      },
      {
        id: "goods-receipt",
        title: "Penerimaan Barang",
        slug: "procurement/goods-receipt",
        icon: "package-search",
      },
      {
        id: "vendors",
        title: "Manajemen Vendor",
        slug: "procurement/vendors",
        icon: "truck",
      },
      {
        id: "purchase-reports",
        title: "Laporan Pembelian",
        slug: "procurement/reports",
        icon: "file-bar-chart",
      },
    ],
  },
  {
    id: "inventory",
    label: "Persediaan & Gudang",
    items: [
      {
        id: "item-master",
        title: "Master Item (SKU)",
        slug: "inventory",
        icon: "package",
      },
      {
        id: "stock-views",
        title: "Kartu Stok",
        slug: "inventory/stock",
        icon: "history",
      },
      {
        id: "valuation",
        title: "Valuasi & Laporan",
        slug: "inventory/valuation",
        icon: "scale",
      },
    ],
  },
  {
    id: "sales",
    label: "Penjualan & CRM",
    items: [
      {
        id: "promotions",
        title: "Promo",
        slug: "sales/promotions",
        icon: "ticket-percent",
      },
      {
        id: "members",
        title: "Member",
        slug: "sales/members",
        icon: "crown",
      },
      {
        id: "customers",
        title: "Pelanggan",
        slug: "sales/customers",
        icon: "users",
      },
      {
        id: "sales-reports",
        title: "Laporan Penjualan",
        slug: "sales/reports",
        icon: "file-bar-chart",
      },
      {
        id: "shifts",
        title: "Shift Kasir",
        slug: "sales/shifts",
        icon: "history",
      },
    ],
  },
])

export const PUBLIC_CATALOG_NAV: PublicOwnerNavGroup = {
  id: "public-catalog",
  label: "Katalog publik",
  items: [
    { id: "website", title: "Website publik", slug: "__public__", icon: "globe" },
    { id: "promo-public", title: "Promo publik", slug: "__promo__", icon: "percent" },
    { id: "produk-public", title: "Produk publik", slug: "__produk__", icon: "tag" },
  ],
}

export function resolveOwnerNav(site: PublicSiteData): PublicOwnerNavGroup[] {
  const fromSite = site.ownerNav?.filter((g) => g.items?.length)
  const raw =
    fromSite && fromSite.length > 0 ? fromSite : FALLBACK_OWNER_NAV
  return filterCloudOwnerNav(raw)
}

export function ownerHrefForSlug(slug: string): string {
  if (slug === "__public__") return "/"
  if (slug === "__promo__") return "/promo"
  if (slug === "__produk__") return "/produk"
  if (!slug) return "/owner"
  return `/owner/${slug.replace(/^\/+/, "")}`
}

export function iconForNav(icon?: string): LucideIcon {
  if (icon && ICON_BY_KEY[icon]) return ICON_BY_KEY[icon]
  return LayoutDashboardIcon
}

export function findOwnerNavItem(
  site: PublicSiteData,
  slugParts: string[],
): { group: PublicOwnerNavGroup; item: PublicOwnerNavGroup["items"][number] } | null {
  const slug = slugParts.join("/")
  if (BLOCKED_OWNER_SLUGS.has(slug)) return null
  const nav = resolveOwnerNav(site)
  for (const group of nav) {
    for (const item of group.items) {
      if ((item.slug || "") === slug) return { group, item }
    }
  }
  return null
}
