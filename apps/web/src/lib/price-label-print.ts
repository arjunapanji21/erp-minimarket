import {
  priceForUnit,
  type InventoryItem,
} from "@/lib/inventory-store"

/** Layout keys aligned with erp-master price-tags. */
export type PriceLabelLayout =
  | "label_small"
  | "label_wide"
  | "label_display_a4"
  | "price_list"

export const PRICE_LABEL_LAYOUTS: {
  value: PriceLabelLayout
  labelId: string
  labelEn: string
  hintId: string
}[] = [
  {
    value: "label_small",
    labelId: "Label Rak (4×3 cm)",
    labelEn: "Shelf label (4×3 cm)",
    hintId: "Stiker rak kecil — nama + harga (max 2 satuan)",
  },
  {
    value: "label_wide",
    labelId: "Label Rak 2 Kolom (9×3 cm)",
    labelEn: "Wide shelf label 2-col (9×3 cm)",
    hintId: "Lebar 2 kolom + barcode per satuan",
  },
  {
    value: "label_display_a4",
    labelId: "Label Promo (A4)",
    labelEn: "Promo display (A4)",
    hintId: "Satu produk per halaman landscape — gondola",
  },
  {
    value: "price_list",
    labelId: "Daftar Harga (A4)",
    labelEn: "Price list (A4)",
    hintId: "Tabel daftar harga untuk print dokumen",
  },
]

export type PriceLabelUom = {
  barcode: string
  uom: string
  price: number
  conversionRate: number
}

export type PriceLabelProduct = {
  id: string
  name: string
  sku: string
  brand: string
  category: string
  uoms: PriceLabelUom[]
}

/** Build printable UOMs (harga > 0), sorted by conversion rate ASC — pola SO/ERP. */
export function buildPriceLabelProduct(item: InventoryItem): PriceLabelProduct | null {
  const uoms: PriceLabelUom[] = []

  const basePrice = Number(item.sellPrice) || 0
  if (basePrice > 0) {
    uoms.push({
      barcode: (item.barcode || item.sku || "").trim() || item.sku,
      uom: item.unit || "pcs",
      price: basePrice,
      conversionRate: 1,
    })
  }

  for (const conv of item.conversions ?? []) {
    const price = priceForUnit(item, conv.unit)
    if (!(price > 0)) continue
    const rate = Number(conv.factorToBase) || 1
    uoms.push({
      barcode: (conv.barcode || item.barcode || item.sku || "").trim() || item.sku,
      uom: conv.unit,
      price,
      conversionRate: rate,
    })
  }

  uoms.sort((a, b) => a.conversionRate - b.conversionRate)
  if (uoms.length === 0) return null

  return {
    id: item.id,
    name: item.name,
    sku: item.sku,
    brand: item.brand || "",
    category: String(item.category ?? ""),
    uoms,
  }
}

export function formatPriceId(amount: number): string {
  return new Intl.NumberFormat("id-ID", {
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
  }).format(Math.round(amount))
}

export function formatPrintDateTime(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function maxUomsForLayout(layout: PriceLabelLayout): number {
  if (layout === "label_display_a4") return 3
  if (layout === "price_list") return 2
  return 2
}
