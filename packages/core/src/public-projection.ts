import type {
  PublicProduct,
  PublicPromo,
  PublicPromoKind,
  PublicPromoScope,
  PublicSiteConfig,
  PublicSiteData,
} from "@starter/contracts"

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

/** Bentuk minimal promo sumber (dari POS promo-store). */
export interface PublicProjectionPromo {
  id: string
  code: string
  name: string
  kind: PublicPromoKind
  value: number
  scope: PublicPromoScope
  scopeValue: string
  minSubtotal: number
  maxDiscount: number
  startsAt: string
  endsAt: string
  usageLimit: number
  usedCount: number
  memberOnly: boolean
  buyQty: number
  getQty: number
  groupQty: number
  groupPrice: number
  minQty: number
  scheduleDays: number[]
  scheduleStartTime: string
  scheduleEndTime: string
  active: boolean
}

function dayString(offset = 0, now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

function publicPromoHeadline(promo: PublicProjectionPromo): string {
  switch (promo.kind) {
    case "percent":
      return `${promo.value}%`
    case "fixed":
      return `Potongan Rp ${Math.round(promo.value).toLocaleString("id-ID")}`
    case "special-price":
      return `Harga spesial Rp ${Math.round(promo.value).toLocaleString("id-ID")}`
    case "buy-x-get-y":
      return `Beli ${promo.buyQty} Gratis ${promo.getQty}`
    case "multi-buy":
      return `${promo.groupQty} seharga Rp ${Math.round(promo.groupPrice).toLocaleString("id-ID")}`
    case "bundle":
      return `Paket spesial`
    case "redeem-cheap":
      return `Tebus murah Rp ${Math.round(promo.value).toLocaleString("id-ID")}`
    case "free-gift":
      return `Gratis ${Math.max(1, promo.getQty || 1)} hadiah`
    default:
      return promo.name
  }
}

/**
 * Proyeksikan promo aktif / terjadwal ke bentuk publik (ADR-007).
 * Nonaktif, kedaluwarsa, dan kuota habis tidak ikut.
 */
export function projectPublicPromos(
  promos: PublicProjectionPromo[],
  today = dayString(0),
): PublicPromo[] {
  const out: PublicPromo[] = []
  for (const promo of promos) {
    if (!promo.active) continue
    if (promo.usageLimit > 0 && promo.usedCount >= promo.usageLimit) continue
    if (promo.endsAt && today > promo.endsAt) continue

    let status: PublicPromo["status"]
    if (promo.startsAt && today < promo.startsAt) status = "scheduled"
    else status = "active"

    const row: PublicPromo = {
      id: promo.id,
      name: promo.name,
      kind: promo.kind,
      value: promo.value,
      scope: promo.scope,
      status,
      headline: publicPromoHeadline(promo),
    }
    const code = promo.code?.trim()
    if (code) row.code = code
    if (promo.scopeValue?.trim()) row.scopeValue = promo.scopeValue.trim()
    if (promo.minSubtotal > 0) row.minSubtotal = promo.minSubtotal
    if (promo.maxDiscount > 0) row.maxDiscount = promo.maxDiscount
    if (promo.startsAt) row.startsAt = promo.startsAt
    if (promo.endsAt) row.endsAt = promo.endsAt
    if (promo.memberOnly) row.memberOnly = true
    if (promo.buyQty > 0) row.buyQty = promo.buyQty
    if (promo.getQty > 0) row.getQty = promo.getQty
    if (promo.groupQty > 0) row.groupQty = promo.groupQty
    if (promo.groupPrice > 0) row.groupPrice = promo.groupPrice
    if (promo.minQty > 0) row.minQty = promo.minQty
    if (promo.scheduleDays?.length) row.scheduleDays = [...promo.scheduleDays]
    if (promo.scheduleStartTime) row.scheduleStartTime = promo.scheduleStartTime
    if (promo.scheduleEndTime) row.scheduleEndTime = promo.scheduleEndTime
    out.push(row)
  }
  return out.sort((a, b) => {
    if (a.status !== b.status) return a.status === "active" ? -1 : 1
    return (a.endsAt || "9999").localeCompare(b.endsAt || "9999")
  })
}

/**
 * Bangun proyeksi publik dari data master (ADR-007): hanya item yang
 * di-opt-in tampil, stok diterjemahkan kasar (bukan angka persis).
 */
export function buildPublicProjection(input: {
  config: PublicSiteConfig
  items: PublicProjectionItem[]
  promos?: PublicProjectionPromo[]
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
  const promos = input.promos ? projectPublicPromos(input.promos) : undefined
  return {
    version: input.version ?? (promos ? 2 : 1),
    publishedAt: input.publishedAt ?? new Date().toISOString(),
    config: input.config,
    products,
    ...(promos && promos.length > 0 ? { promos } : {}),
  }
}
