/**
 * Indeks katalog POS (2f): pencarian & scan cepat untuk puluhan ribu item.
 * - byCode: SKU / barcode (huruf besar) → produk, O(1) untuk scanner keyboard-wedge
 * - hay: teks pencarian huruf kecil yang dihitung sekali per perubahan katalog
 * Murni (tanpa React) → diuji di Node: scripts/pos-catalog-self-check.ts.
 */
export type IndexableProduct = {
  id: string
  name: string
  sku: string
  barcode?: string
  category: string
}

export type CatalogIndex<P extends IndexableProduct> = {
  products: P[]
  byId: Map<string, P>
  byCode: Map<string, P>
  hay: string[]
}

export function buildCatalogIndex<P extends IndexableProduct>(products: P[]): CatalogIndex<P> {
  const byId = new Map<string, P>()
  const byCode = new Map<string, P>()
  const hay: string[] = new Array(products.length)
  for (let i = 0; i < products.length; i++) {
    const p = products[i]
    byId.set(p.id, p)
    const sku = p.sku?.trim().toUpperCase()
    if (sku && !byCode.has(sku)) byCode.set(sku, p)
    const barcode = p.barcode?.trim().toUpperCase()
    if (barcode && !byCode.has(barcode)) byCode.set(barcode, p)
    hay[i] = `${p.name}\u0001${p.sku}\u0001${p.barcode ?? ""}`.toLowerCase()
  }
  return { products, byId, byCode, hay }
}

/** Produk dengan SKU/barcode persis (scan), atau undefined. */
export function findByCode<P extends IndexableProduct>(index: CatalogIndex<P>, code: string): P | undefined {
  const key = code.trim().toUpperCase()
  return key ? index.byCode.get(key) : undefined
}

/**
 * Cari (nama/SKU/barcode mengandung semua kata) + filter kategori.
 * `limit` menghentikan pemindaian lebih awal; `total` tetap dihitung bila `countAll`.
 */
export function searchCatalog<P extends IndexableProduct>(
  index: CatalogIndex<P>,
  query: string,
  category: string,
  opts: { limit?: number; countAll?: boolean } = {},
): { items: P[]; total: number } {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const limit = opts.limit ?? Infinity
  const items: P[] = []
  let total = 0
  const { products, hay } = index
  for (let i = 0; i < products.length; i++) {
    const p = products[i]
    if (category !== "all" && p.category !== category) continue
    if (terms.length) {
      const h = hay[i]
      let ok = true
      for (const t of terms) {
        if (!h.includes(t)) {
          ok = false
          break
        }
      }
      if (!ok) continue
    }
    total++
    if (items.length < limit) items.push(p)
    else if (!opts.countAll) break
  }
  return { items, total }
}
