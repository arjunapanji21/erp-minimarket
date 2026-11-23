/**
 * Proyeksi publik dari cloud relay (GAS / NestJS) — dibaca SERVER-SIDE saja.
 * Bentuk datanya mengikuti @starter/contracts PublicSiteData (disalin sebagai
 * tipe lokal agar app ini tidak bergantung pada package fondasi).
 *
 * Env (server-only, JANGAN pakai NEXT_PUBLIC_) — cukup 2:
 *   PUBLIC_GAS_URL         URL Web App GAS (…/exec) — action diturunkan di logic
 *   PUBLIC_PUBLISH_SECRET  sama dengan Script Properties PUBLISH_SECRET / ERP
 */

import {
  getPublishSecret,
  resolveGasActionUrl,
  withPublishSecret,
} from "@/lib/gas-relay"

export type PublicStockStatus = "available" | "low" | "out"

export interface PublicProduct {
  id: string
  name: string
  category?: string
  price?: number
  imageUrl?: string
  stockStatus: PublicStockStatus
}

export type PublicPromoKind =
  | "percent"
  | "fixed"
  | "special-price"
  | "buy-x-get-y"
  | "multi-buy"
  | "bundle"
  | "redeem-cheap"
  | "free-gift"

export type PublicPromoScope = "all" | "category" | "item"

export interface PublicPromo {
  id: string
  name: string
  code?: string
  kind: PublicPromoKind
  value: number
  scope: PublicPromoScope
  scopeValue?: string
  minSubtotal?: number
  maxDiscount?: number
  startsAt?: string
  endsAt?: string
  memberOnly?: boolean
  buyQty?: number
  getQty?: number
  groupQty?: number
  groupPrice?: number
  minQty?: number
  scheduleDays?: number[]
  scheduleStartTime?: string
  scheduleEndTime?: string
  status: "active" | "scheduled"
  headline: string
}

export interface PublicSiteTheme {
  themeColorId: string
  accentColor: string
  accentColorDark: string
  accentForeground?: string
  chromeDark?: string
}

export interface PublicSiteData {
  version: number
  publishedAt: string
  config: {
    storeName: string
    templateId: string
    tagline?: string
    logoUrl?: string
    phone?: string
    email?: string
    address?: string
    website?: string
    theme?: PublicSiteTheme
  }
  products: PublicProduct[]
  promos?: PublicPromo[]
  ownerNav?: PublicOwnerNavGroup[]
  ownerDashboard?: PublicOwnerDashboard
  ownerMetrics?: {
    revenueToday: number
    transactionsToday: number
    voidCountToday: number
    refundCountToday: number
    currency: string
  }
}

/** Titik deret harian — mirror contracts; jendela publish hingga ~366 hari. */
export interface PublicOwnerDailyPoint {
  date: string
  revenue: number
  transactions: number
  voidCount?: number
  refundCount?: number
  itemsSold?: number
}

export interface PublicOwnerStockAttention {
  id: string
  name: string
  category?: string
  stockStatus: PublicStockStatus
  price?: number
}

export interface PublicOwnerSaleLine {
  name: string
  qty: number
  total: number
}

export interface PublicOwnerRecentSale {
  number: string
  completedAt: string
  total: number
  itemCount: number
  paymentMethod?: string
  lines?: PublicOwnerSaleLine[]
}

export interface PublicOwnerShiftRow {
  closedOn: string
  cashierName?: string
  transactionCount: number
  cashSalesTotal: number
  variance: number | null
}

export interface PublicOwnerCashAccountRow {
  name: string
  type: "cash" | "bank"
  balance: number
  status: string
}

export interface PublicOwnerDocRow {
  number: string
  party: string
  issueDate: string
  dueDate: string
  outstanding: number
  status: string
}

export interface PublicOwnerPoRow {
  number: string
  vendor: string
  date: string
  status: string
  total: number
}

export interface PublicOwnerGrRow {
  number: string
  poNumber: string
  vendor: string
  date: string
  status: string
}

export interface PublicOwnerPartyRow {
  code: string
  name: string
  city?: string
  status: string
  phone?: string
}

export interface PublicOwnerItemRow {
  id: string
  name: string
  category?: string
  price?: number
  quantity: number
  stockStatus: PublicStockStatus
}

export interface PublicOwnerMovementRow {
  date: string
  type: string
  name: string
  quantity: number
  ref?: string
}

export interface PublicOwnerStatementLine {
  label: string
  amount: number
  role: "line" | "subtotal" | "total" | "section"
}

export interface PublicOwnerDashboard {
  currency: string
  today: {
    revenue: number
    transactions: number
    voidCount: number
    refundCount: number
  }
  mtd: {
    revenue: number
    transactions: number
    avgTicket: number
    itemsSold: number
    cogs?: number
    grossProfit?: number
  }
  dailySeries: PublicOwnerDailyPoint[]
  inventory: {
    productCount: number
    availableCount: number
    lowCount: number
    outCount: number
    attention: PublicOwnerStockAttention[]
  }
  sales: {
    promoActiveCount: number
    promoScheduledCount: number
    customerCount: number
    recentSales: PublicOwnerRecentSale[]
  }
  shifts: {
    openShift: boolean
    closedLast7Days: number
    recent: PublicOwnerShiftRow[]
  }
  procurement: {
    poOpenCount: number
    poAwaitingReceiptCount: number
    grDraftCount: number
    grPostedThisMonthCount: number
    vendorCount: number
  }
  finance: {
    cashAccounts: number
    cashTotal: number
    bankTotal: number
    liquidityTotal: number
    apOpenCount: number
    apOutstanding: number
    arOpenCount: number
    arOutstanding: number
    accounts?: PublicOwnerCashAccountRow[]
  }
  openAr?: PublicOwnerDocRow[]
  openAp?: PublicOwnerDocRow[]
  orders?: PublicOwnerPoRow[]
  receipts?: PublicOwnerGrRow[]
  vendors?: PublicOwnerPartyRow[]
  items?: PublicOwnerItemRow[]
  movements?: PublicOwnerMovementRow[]
  statement?: {
    periodLabel: string
    lines: PublicOwnerStatementLine[]
  }
  valuation?: {
    totalValue: number
    totalUnits: number
    skuCount: number
  }
  members?: PublicOwnerPartyRow[]
  customers?: PublicOwnerPartyRow[]
}

export interface PublicOwnerNavItem {
  id: string
  title: string
  slug: string
  icon?: string
}

export interface PublicOwnerNavGroup {
  id: string
  label: string
  items: PublicOwnerNavItem[]
}

export interface OwnerSummary {
  publishedAt: string | null
  productCount: number
  availableCount: number
  lowCount: number
  outCount: number
  promoCount?: number
  serverTime: string
  revenueToday?: number
  transactionsToday?: number
  voidCountToday?: number
  refundCountToday?: number
  currency?: string
}

export const FALLBACK_SITE: PublicSiteData = {
  version: 0,
  publishedAt: "",
  config: { storeName: "LUNAKERAS ERP - POS & Back Office", templateId: "template-1" },
  products: [],
  promos: [],
}

export async function getPublicSite(): Promise<PublicSiteData> {
  const url = resolveGasActionUrl("site")
  if (!url) return FALLBACK_SITE
  try {
    const res = await fetch(url, { next: { revalidate: 300 } })
    if (!res.ok) return FALLBACK_SITE
    const data = (await res.json()) as PublicSiteData
    if (!data || typeof data !== "object" || !data.config) return FALLBACK_SITE
    return {
      ...FALLBACK_SITE,
      ...data,
      products: data.products ?? [],
      promos: data.promos ?? [],
      // #253: the public relay no longer returns owner data; owner pages use getOwnerSite().
      ownerNav: [],
      ownerDashboard: undefined,
      ownerMetrics: undefined,
    }
  } catch {
    return FALLBACK_SITE
  }
}

export async function getPublicProduct(
  id: string,
): Promise<{ site: PublicSiteData; product: PublicProduct } | null> {
  const site = await getPublicSite()
  const needle = decodeURIComponent(id).trim()
  const product = site.products.find((p) => p.id === needle) ?? null
  if (!product) return null
  return { site, product }
}

/** Owner-only snapshot: dashboard + nav (secret-gated `owner-detail`). */
export type PublicOwnerDetail = PublicOwnerDashboard & { ownerNav?: PublicOwnerNavGroup[] }

/** Cuplikan modul owner. Hanya dari server (secret tidak ke browser). */
export async function getOwnerDetail(): Promise<PublicOwnerDetail | null> {
  const base = resolveGasActionUrl("owner-detail")
  const secret = getPublishSecret()
  if (!base || !secret) return null
  try {
    const res = await fetch(withPublishSecret(base, secret), {
      cache: "no-store",
      headers: { "x-publish-secret": secret },
    })
    if (!res.ok) return null
    const data = (await res.json()) as PublicOwnerDetail & { error?: string; status?: string }
    if (!data || data.error || data.status === "not-published" || !data.currency) return null
    return data
  } catch {
    return null
  }
}

/**
 * #253: public catalog merged with the secret-gated owner detail, for pages behind owner login.
 * Server-only; never pass the secret to the browser.
 */
export async function getOwnerSite(): Promise<{ site: PublicSiteData; detail: PublicOwnerDetail | null }> {
  const [site, detail] = await Promise.all([getPublicSite(), getOwnerDetail()])
  if (!detail) return { site, detail }
  const { ownerNav, ...dashboard } = detail
  return { site: { ...site, ownerNav: ownerNav ?? [], ownerDashboard: dashboard }, detail }
}

export async function getOwnerSummary(): Promise<OwnerSummary | null> {
  const base = resolveGasActionUrl("owner-summary")
  if (!base) return null
  const secret = getPublishSecret()
  const url = secret ? withPublishSecret(base, secret) : base
  try {
    const res = await fetch(url, {
      cache: "no-store",
      headers: secret ? { "x-publish-secret": secret } : undefined,
    })
    if (!res.ok) return null
    return (await res.json()) as OwnerSummary
  } catch {
    return null
  }
}

export function formatIdr(amount: number, currency = "IDR"): string {
  try {
    return new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency,
      maximumFractionDigits: currency === "IDR" ? 0 : 2,
    }).format(amount)
  } catch {
    return `${currency} ${Math.round(amount).toLocaleString("id-ID")}`
  }
}
