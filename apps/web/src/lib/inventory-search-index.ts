/**
 * Indeks pencarian master item untuk katalog besar (10k–30k+ SKU).
 * Haystack dihitung sekali per perubahan katalog; pencarian hanya `includes` pada string itu.
 * Wave 1: + scan map O(1) untuk barcode/SKU (GR / stock opname / POS helper).
 */
import { categoryLabel, type InventoryItem } from "@/lib/inventory-store"

export type InventorySearchIndex = {
  items: InventoryItem[]
  hay: string[]
}

export type InventoryScanHit = { item: InventoryItem; unit: string }

/** Indeks penuh Wave 1: haystack filter + map scan code → item/unit. */
export type InventoryCatalogIndex = InventorySearchIndex & {
  byScan: Map<string, InventoryScanHit>
}

export function buildInventorySearchIndex(items: InventoryItem[]): InventorySearchIndex {
  const hay = new Array<string>(items.length)
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!
    const parts = [
      item.name,
      item.sku,
      item.barcode ?? "",
      item.brand ?? "",
      categoryLabel(item.category),
      ...(item.extraBarcodes ?? []),
    ]
    for (const conversion of item.conversions) {
      if (conversion.barcode) parts.push(conversion.barcode)
    }
    hay[i] = parts.join("\u0001").toLowerCase()
  }
  return { items, hay }
}

export function buildInventoryScanMap(
  items: InventoryItem[],
): Map<string, InventoryScanHit> {
  const byScan = new Map<string, InventoryScanHit>()
  const put = (raw: string | undefined, hit: InventoryScanHit) => {
    const key = String(raw ?? "").trim().toUpperCase()
    if (!key || byScan.has(key)) return
    byScan.set(key, hit)
  }
  for (const item of items) {
    put(item.sku, { item, unit: item.unit })
    put(item.barcode, { item, unit: item.unit })
    for (const code of item.extraBarcodes ?? []) put(code, { item, unit: item.unit })
    for (const conversion of item.conversions) {
      put(conversion.barcode, { item, unit: conversion.unit })
    }
  }
  return byScan
}

export function buildInventoryCatalogIndex(
  items: InventoryItem[],
): InventoryCatalogIndex {
  const base = buildInventorySearchIndex(items)
  return { ...base, byScan: buildInventoryScanMap(items) }
}

export function findInCatalogByScanCode(
  index: InventoryCatalogIndex | InventorySearchIndex,
  rawCode: string,
): InventoryScanHit | null {
  const code = rawCode.trim().toUpperCase()
  if (!code) return null
  if ("byScan" in index) return index.byScan.get(code) ?? null
  return null
}

function matchesTerms(hay: string, terms: string[]): boolean {
  for (const term of terms) {
    if (!hay.includes(term)) return false
  }
  return true
}

/** Filter katalog dengan indeks. Tanpa query → salinan referensi items (jangan dimutasi). */
export function filterInventoryByQuery(
  index: InventorySearchIndex,
  query: string,
  opts?: {
    limit?: number
    /** Skip item (mis. archived / excludeIds). */
    accept?: (item: InventoryItem) => boolean
  },
): InventoryItem[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const limit = opts?.limit
  const accept = opts?.accept
  if (terms.length === 0) {
    if (limit == null && !accept) return index.items
    const out: InventoryItem[] = []
    for (const item of index.items) {
      if (accept && !accept(item)) continue
      out.push(item)
      if (limit != null && out.length >= limit) break
    }
    return out
  }
  const out: InventoryItem[] = []
  const { items, hay } = index
  for (let i = 0; i < items.length; i++) {
    if (!matchesTerms(hay[i]!, terms)) continue
    const item = items[i]!
    if (accept && !accept(item)) continue
    out.push(item)
    if (limit != null && out.length >= limit) break
  }
  return out
}
