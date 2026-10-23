/**
 * Proyeksi publik (ADR-007): satu-satunya bentuk data bisnis yang boleh
 * keluar ke cloud relay & website. Whitelist eksplisit — tanpa COGS,
 * margin, data supplier, atau angka stok persis.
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

export interface PublicSiteConfig {
  storeName: string
  /** Template terkunci per klien (dipilih vendor, dirender server-side). */
  templateId: string
  tagline?: string
  logoUrl?: string
  phone?: string
  email?: string
  address?: string
  website?: string
}

export interface PublicSiteData {
  version: number
  /** ISO 8601 waktu snapshot ini dipublikasikan master. */
  publishedAt: string
  config: PublicSiteConfig
  products: PublicProduct[]
}

export interface OwnerSummary {
  publishedAt: string | null
  productCount: number
  availableCount: number
  lowCount: number
  outCount: number
  serverTime: string
}
