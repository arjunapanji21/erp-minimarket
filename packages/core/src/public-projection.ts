import type { PublicProduct, PublicSiteConfig, PublicSiteData } from "@starter/contracts"

/** Bentuk minimal item sumber (dipetakan solusi dari item master-nya). */
export interface PublicProjectionItem {
  id: string
  name: string
  category?: string
  sellPrice?: number
  imageUrl?: string
  quantity: number
  lowStockThreshold?: number
  showOnPublic: boolean
  archived?: boolean
}

/**
 * Bangun proyeksi publik dari data master (ADR-007): hanya item yang
 * di-opt-in tampil, stok diterjemahkan kasar (bukan angka persis).
 */
export function buildPublicProjection(input: {
  config: PublicSiteConfig
  items: PublicProjectionItem[]
  version?: number
  publishedAt?: string
}): PublicSiteData {
  const products: PublicProduct[] = input.items
    .filter((item) => item.showOnPublic && !item.archived)
    .map((item) => ({
      id: item.id,
      name: item.name,
      category: item.category,
      price: item.sellPrice,
      imageUrl: item.imageUrl,
      stockStatus:
        item.quantity <= 0
          ? "out"
          : item.quantity <= (item.lowStockThreshold ?? 0)
            ? "low"
            : "available",
    }))
  return {
    version: input.version ?? 1,
    publishedAt: input.publishedAt ?? new Date().toISOString(),
    config: input.config,
    products,
  }
}
