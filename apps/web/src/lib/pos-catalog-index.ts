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
    const p = products[i] as P & {
      conversions?: Array<{ barcode?: string }>
    }
    byId.set(p.id, p)
    const sku = p.sku?.trim().toUpperCase()
    if (sku && !byCode.has(sku)) byCode.set(sku, p)
    const barcode = p.barcode?.trim().toUpperCase()
    if (barcode && !byCode.has(barcode)) byCode.set(barcode, p)
    const convCodes: string[] = []
    for (const conv of p.conversions ?? []) {
      const cb = conv.barcode?.trim().toUpperCase()
      if (cb && !byCode.has(cb)) {
        byCode.set(cb, p)
        convCodes.push(cb)
      }
    }
    hay[i] =
      `${p.name}\u0001${p.sku}\u0001${p.barcode ?? ""}\u0001${convCodes.join("\u0001")}`.toLowerCase()
  }
  return { products, byId, byCode, hay }
}

/** Produk dengan SKU/barcode persis (scan), atau undefined. */
export function findByCode<P extends IndexableProduct>(index: CatalogIndex<P>, code: string): P | undefined {
  const key = code.trim().toUpperCase()
  return key ? index.byCode.get(key) : undefined
}

function matchesCatalogRow(
  hay: string,
  filterCategory: string,
  productCategory: string,
  terms: string[],
): boolean {
  if (filterCategory !== "all" && productCategory !== filterCategory) return false
  if (!terms.length) return true
  for (const t of terms) {
    if (!hay.includes(t)) return false
  }
  return true
}

/**
 * Cari (nama/SKU/barcode mengandung semua kata) + filter kategori.
 * `limit` menghentikan pemindaian lebih awal; `total` tetap dihitung bila `countAll`.
 *
 * Perf: di UI ketikan pakai `countAll: false` (stop setelah `limit`), lalu hitung
 * total pasti di idle lewat `countCatalogMatches` agar tidak scan 10k+ tiap keystroke.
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
    const p = products[i]!
    if (!matchesCatalogRow(hay[i]!, category, p.category, terms)) continue
    total++
    if (items.length < limit) items.push(p)
    else if (!opts.countAll) break
  }
  return { items, total }
}

/** Hitung jumlah cocok tanpa membangun array item (untuk total UI di idle). */
export function countCatalogMatches<P extends IndexableProduct>(
  index: CatalogIndex<P>,
  query: string,
  category: string,
): number {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const { products, hay } = index
  let total = 0
  for (let i = 0; i < products.length; i++) {
    if (matchesCatalogRow(hay[i]!, category, products[i]!.category, terms)) total++
  }
  return total
}
