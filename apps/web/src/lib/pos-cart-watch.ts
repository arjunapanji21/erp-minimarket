/**
 * E17: deteksi perubahan katalog (item dihapus / harga berubah di master) untuk
 * baris keranjang kasir, agar kasir diberi tahu sebelum bayar — bukan hilang diam-diam.
 */
export type CartWatchLine = { productId: string; unit: string; unitPrice?: number }
export type CartWatchEntry = { name: string; price: number }
export type CartWatchSnapshot = Record<string, CartWatchEntry>

export type CartWatchResult = {
  removed: { key: string; productId: string; unit: string; name: string }[]
  priceChanges: { key: string; name: string; unit: string; from: number; to: number }[]
  next: CartWatchSnapshot
}

export function cartWatchKey(productId: string, unit: string): string {
  return `${productId}::${unit}`
}

export function diffCartAgainstCatalog(
  prev: CartWatchSnapshot,
  cart: CartWatchLine[],
  lookup: (productId: string, unit: string) => CartWatchEntry | null,
): CartWatchResult {
  const removed: CartWatchResult["removed"] = []
  const priceChanges: CartWatchResult["priceChanges"] = []
  const next: CartWatchSnapshot = {}
  for (const line of cart) {
    const key = cartWatchKey(line.productId, line.unit)
    const now = lookup(line.productId, line.unit)
    const before = prev[key]
    if (!now) {
      // Hanya item yang sebelumnya terlihat di katalog (bukan katalog yang belum termuat).
      if (!before) continue
      removed.push({ key, productId: line.productId, unit: line.unit, name: before.name })
      continue
    }
    next[key] = now
    // Harga override (approval) tidak terpengaruh perubahan harga katalog.
    if (before && line.unitPrice === undefined && before.price !== now.price) {
      priceChanges.push({ key, name: now.name, unit: line.unit, from: before.price, to: now.price })
    }
  }
  return { removed, priceChanges, next }
}
