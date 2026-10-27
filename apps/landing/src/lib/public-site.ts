/**
 * Proyeksi publik dari cloud relay (GAS / NestJS) — dibaca SERVER-SIDE saja.
 * Bentuk datanya mengikuti @starter/contracts PublicSiteData (disalin sebagai
 * tipe lokal agar app ini tidak bergantung pada package fondasi).
 *
 * Env (server-only, JANGAN pakai NEXT_PUBLIC_):
 *   PUBLIC_SITE_URL        alamat GET proyeksi, mis. https://relay/.../exec?action=site
 *                          atau http://127.0.0.1:8787/public/site
 *   PUBLIC_OWNER_URL       alamat ringkasan owner (…?action=owner-summary atau /public/owner-summary)
 *   PUBLIC_PUBLISH_SECRET  rahasia untuk ringkasan owner (Nest); GAS owner-summary publik dari snapshot
 */

export type PublicStockStatus = "available" | "low" | "out"

export interface PublicProduct {
  id: string
  name: string
  category?: string
  price?: number
  imageUrl?: string
  stockStatus: PublicStockStatus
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
  }
  products: PublicProduct[]
  ownerMetrics?: {
    revenueToday: number
    transactionsToday: number
    voidCountToday: number
    refundCountToday: number
    currency: string
  }
}

export interface OwnerSummary {
  publishedAt: string | null
  productCount: number
  availableCount: number
  lowCount: number
  outCount: number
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
}

export async function getPublicSite(): Promise<PublicSiteData> {
  const url = process.env.PUBLIC_SITE_URL
  if (!url) return FALLBACK_SITE
  try {
    const res = await fetch(url, { next: { revalidate: 300 } })
    if (!res.ok) return FALLBACK_SITE
    const data = (await res.json()) as PublicSiteData
    if (!data || typeof data !== "object" || !data.config) return FALLBACK_SITE
    return { ...FALLBACK_SITE, ...data, products: data.products ?? [] }
  } catch {
    return FALLBACK_SITE
  }
}

export async function getOwnerSummary(): Promise<OwnerSummary | null> {
  const url = process.env.PUBLIC_OWNER_URL
  if (!url) return null
  try {
    const res = await fetch(url, {
      cache: "no-store",
      headers: process.env.PUBLIC_PUBLISH_SECRET
        ? { "x-publish-secret": process.env.PUBLIC_PUBLISH_SECRET }
        : undefined,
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
