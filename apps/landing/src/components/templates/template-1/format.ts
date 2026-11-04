import type { PublicStockStatus } from "@/lib/public-site"

export function formatPrice(value?: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return ""
  return `Rp ${Math.round(value).toLocaleString("id-ID")}`
}

export const STOCK_LABEL: Record<PublicStockStatus, string> = {
  available: "Tersedia",
  low: "Stok menipis",
  out: "Habis",
}
