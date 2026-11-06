/**
 * Proyeksi navigasi modul ERP aktif → dashboard owner website (read-only).
 * Tanpa ikon React — hanya id/label/slug agar aman di JSON GAS.
 */

import {
  getEnabledSidebarGroups,
  type ErpModuleId,
} from "@/lib/erp-modules"

export type PublishedOwnerNavItem = {
  id: string
  title: string
  slug: string
  icon?: string
}

export type PublishedOwnerNavGroup = {
  id: string
  label: string
  items: PublishedOwnerNavItem[]
}

/** Label grup/modul bahasa Indonesia (fallback ke label Inggris ERP). */
const GROUP_LABEL_ID: Partial<Record<ErpModuleId | string, string>> = {
  dashboard: "Dasbor",
  messaging: "Pesan",
  finance: "Keuangan & Akuntansi",
  procurement: "Pengadaan & Pembelian",
  inventory: "Persediaan & Gudang",
  sales: "Penjualan & CRM",
  hr: "SDM & Penggajian",
  manufacturing: "Manufaktur",
  projects: "Proyek",
}

const ITEM_TITLE_ID: Record<string, string> = {
  "dashboard:executive-overview": "Ringkasan",
  "dashboard:analytics": "Analitik",
  "dashboard:notifications": "Notifikasi",
  "messaging:messages": "Kotak masuk",
  "finance:cash-bank": "Kas & Bank",
  "finance:ar": "Piutang Usaha",
  "finance:ap": "Utang Usaha",
  "finance:gl": "Buku Besar",
  "finance:fixed-assets": "Aset Tetap",
  "finance:statements": "Laporan Keuangan",
  "procurement:pr": "Permintaan Pembelian",
  "procurement:rfq": "Permintaan Penawaran",
  "procurement:po": "Pesanan Pembelian",
  "procurement:goods-receipt": "Penerimaan Barang",
  "procurement:vendors": "Manajemen Vendor",
  "procurement:purchase-reports": "Laporan Pembelian",
  "inventory:item-master": "Master Item (SKU)",
  "inventory:price-labels": "Cetak Label Harga",
  "inventory:stock-views": "Kartu Stok",
  "inventory:stock-movements": "Mutasi & Transfer",
  "inventory:stock-taking": "Stok Opname",
  "inventory:valuation": "Valuasi & Laporan",
  "sales:pos": "Kasir (POS)",
  "sales:promotions": "Promo",
  "sales:members": "Member",
  "sales:leads": "Lead & Pipeline",
  "sales:quotations": "Penawaran Penjualan",
  "sales:sales-orders": "Pesanan Penjualan",
  "sales:delivery-orders": "Surat Jalan",
  "sales:customers": "Manajemen Pelanggan",
  "sales:sales-reports": "Laporan Penjualan",
  "sales:legacy-archive": "Laporan arsip aplikasi lama",
  "sales:shifts": "Shift Kasir",
}

const ITEM_ICON: Record<string, string> = {
  "dashboard:executive-overview": "layout-dashboard",
  "dashboard:analytics": "chart-bar",
  "dashboard:notifications": "bell",
  "messaging:messages": "message-circle",
  "finance:cash-bank": "wallet",
  "finance:ar": "receipt",
  "finance:ap": "file-text",
  "finance:gl": "book-open",
  "finance:fixed-assets": "building-2",
  "finance:statements": "file-bar-chart",
  "procurement:pr": "clipboard-list",
  "procurement:rfq": "file-stack",
  "procurement:po": "shopping-cart",
  "procurement:goods-receipt": "package-search",
  "procurement:vendors": "truck",
  "procurement:purchase-reports": "file-bar-chart",
  "inventory:item-master": "package",
  "inventory:price-labels": "tag",
  "inventory:stock-views": "history",
  "inventory:stock-movements": "boxes",
  "inventory:stock-taking": "clipboard-check",
  "inventory:valuation": "scale",
  "sales:pos": "shopping-cart",
  "sales:promotions": "ticket-percent",
  "sales:members": "crown",
  "sales:leads": "chart-bar",
  "sales:quotations": "file-text",
  "sales:sales-orders": "clipboard-list",
  "sales:delivery-orders": "truck",
  "sales:customers": "users",
  "sales:sales-reports": "file-bar-chart",
  "sales:legacy-archive": "archive",
  "sales:shifts": "history",
}

/**
 * Modul monitoring owner cloud (read-only).
 * Kasir/ops/ledger berat/aksi lokal sengaja tidak dipublish.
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

export function isCloudOwnerNavItemAllowed(
  groupId: string,
  itemId: string,
): boolean {
  if (groupId === "sales" && itemId === "pos") return false
  return CLOUD_OWNER_NAV_ALLOWLIST.has(`${groupId}:${itemId}`)
}

/** `/dashboard` → `` (Ringkasan di `/owner`); `/finance/ap` → `finance/ap`. */
export function erpUrlToOwnerSlug(url: string): string {
  const path = url.split("?")[0]?.replace(/^\//, "") ?? ""
  if (!path || path === "dashboard") return ""
  return path
}

export function buildPublishedOwnerNav(): PublishedOwnerNavGroup[] {
  const groups = getEnabledSidebarGroups()
  return groups
    .map((group) => {
      const items: PublishedOwnerNavItem[] = group.items
        .filter((item) => isCloudOwnerNavItemAllowed(group.id, item.id))
        .map((item) => {
          const key = `${group.id}:${item.id}`
          return {
            id: item.id,
            title: ITEM_TITLE_ID[key] || item.title,
            slug: erpUrlToOwnerSlug(item.url),
            icon: ITEM_ICON[key],
          }
        })
      return {
        id: group.id,
        label: GROUP_LABEL_ID[group.id] || group.label,
        items,
      }
    })
    .filter((g) => g.items.length > 0)
}
