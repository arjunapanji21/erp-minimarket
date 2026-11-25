"use client"

/**
 * Picker SKU bersama (Wave 0 large-catalog): jangan mount 28k SelectItem
 * dan jangan alokasi 25k ProductSearchOption — cari lewat catalog index.
 */
import { useDeferredValue, useEffect, useMemo, useState } from "react"
import { ensureCatalogItemsRemote, readsCatalogFromMaster, searchCatalogRemote } from "@/lib/inventory-remote"
import {
  ProductSearchSelect,
  type ProductSearchOption,
} from "@/components/product-search-select"
import { filterInventoryByQuery } from "@/lib/inventory-search-index"
import { loadInventoryRowsByIds } from "@/lib/inventory-row-storage"
import type { InventoryItem } from "@/lib/inventory-store"
import { useDeferredInventoryCatalogIndex } from "@/lib/store-snapshots"

type InventoryProductPickerProps = {
  id?: string
  label?: string
  value: string
  onValueChange: (id: string) => void
  /** Sertakan item archived (default: tidak). */
  includeArchived?: boolean
  /** Id yang disembunyikan dari daftar (produk jadi / sudah dipilih). */
  excludeIds?: string[]
  /** Override opsi (mis. sudah difilter di parent). */
  options?: ProductSearchOption[]
  placeholder?: string
  emptyText?: string
  limit?: number
  disabled?: boolean
  className?: string
  /** Aksi saat pencarian tidak menemukan hasil. */
  emptyAction?: { label: string; onSelect: (query: string) => void }
}

function toOption(item: InventoryItem): ProductSearchOption {
  return { id: item.id, name: item.name, sku: item.sku }
}

export function InventoryProductPicker({
  id,
  label,
  value,
  onValueChange,
  includeArchived = false,
  excludeIds,
  options: optionsProp,
  placeholder = "Cari nama / SKU…",
  emptyText = "Tidak ada hasil",
  limit = 40,
  disabled,
  className,
  emptyAction,
}: InventoryProductPickerProps) {
  const { index, ready } = useDeferredInventoryCatalogIndex()
  const [query, setQuery] = useState("")
  const excludeKey = excludeIds?.join("\u0001") ?? ""
  const blocked = useMemo(() => new Set(excludeIds ?? []), [excludeKey, excludeIds])

  const accept = useMemo(() => {
    return (item: InventoryItem) => {
      if (!includeArchived && item.status === "archived") return false
      if (blocked.has(item.id)) return false
      return true
    }
  }, [includeArchived, blocked])

  const selectedOption = useMemo((): ProductSearchOption | null => {
    if (!value) return null
    if (optionsProp) return optionsProp.find((o) => o.id === value) ?? null
    // Baca per-id dulu (murah); scan linear 20k+ SKU per baris hanya sebagai cadangan.
    const row = loadInventoryRowsByIds<InventoryItem>([value])[0]
    if (row) return toOption(row)
    const fromIndex = index.items.find((item) => item.id === value)
    return fromIndex ? toOption(fromIndex) : null
  }, [value, optionsProp, index.items])

  // Id terpilih di luar himpunan kerja (server-only): ambil barisnya dari master agar label tidak kosong.
  const selectedMissing = Boolean(value) && !optionsProp && !selectedOption
  useEffect(() => {
    if (!selectedMissing || !readsCatalogFromMaster()) return
    void ensureCatalogItemsRemote([value]).catch(() => {})
  }, [selectedMissing, value])

  const deferredQuery = useDeferredValue(query)
  // Klien server-only: master yang mencari; hasilnya masuk himpunan kerja → indeks lokal ikut terbarui.
  // B6: gagal (master tak terjangkau) → status galat + coba lagi, bukan daftar kosong.
  const [remoteResult, setRemoteResult] = useState<{ q: string; ok: boolean } | null>(null)
  const [retryTick, setRetryTick] = useState(0)
  const remoteQuery = readsCatalogFromMaster() && !optionsProp ? query.trim() : ""
  const remoteStatus: "idle" | "loading" | "error" = !remoteQuery
    ? "idle"
    : remoteResult?.q !== remoteQuery
      ? "loading"
      : remoteResult.ok
        ? "idle"
        : "error"
  useEffect(() => {
    if (!remoteQuery) return
    let cancelled = false
    const timer = setTimeout(() => {
      searchCatalogRemote(remoteQuery, limit).then(
        (rows) => {
          if (!cancelled) setRemoteResult({ q: remoteQuery, ok: rows !== null })
        },
        () => {
          if (!cancelled) setRemoteResult({ q: remoteQuery, ok: false })
        },
      )
    }, 200)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [remoteQuery, limit, retryTick])
  const options = useMemo(() => {
    if (optionsProp) return optionsProp
    if (!ready) return []
    const q = deferredQuery.trim()
    if (!q) return []
    return filterInventoryByQuery(index, q, { limit, accept }).map(toOption)
  }, [optionsProp, ready, deferredQuery, index, limit, accept])

  const usingIndex = !optionsProp

  return (
    <ProductSearchSelect
      id={id}
      label={label}
      value={value}
      options={options}
      selectedOption={selectedOption}
      placeholder={ready ? placeholder : "Memuat katalog…"}
      emptyText={
        !ready
          ? "Memuat katalog…"
          : usingIndex && !query.trim()
            ? "Ketik nama / SKU untuk mencari…"
            : emptyText
      }
      hint={
        usingIndex && ready
          ? `Menampilkan maks. ${limit} hasil — ketik untuk mencari di katalog.`
          : undefined
      }
      limit={limit}
      disabled={disabled || (!optionsProp && !ready)}
      className={className}
      onValueChange={onValueChange}
      onQueryChange={usingIndex ? setQuery : undefined}
      optionsAreSearchResults={usingIndex}
      emptyAction={emptyAction}
      searching={remoteStatus === "loading"}
      loadError={
        remoteStatus === "error"
          ? {
              message: "Gagal memuat barang dari PC master. Periksa koneksi lalu coba lagi.",
              onRetry: () => {
                setRemoteResult(null)
                setRetryTick((n) => n + 1)
              },
            }
          : null
      }
    />
  )
}
