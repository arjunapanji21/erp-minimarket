"use client"

import { useMemo, useRef, useState } from "react"
import { AlertCircleIcon, BarcodeIcon, SearchIcon, XIcon } from "lucide-react"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import type { InventoryItem } from "@/lib/inventory-store"
import {
  filterInventoryByQuery,
  findInCatalogByScanCode,
  type InventoryCatalogIndex,
} from "@/lib/inventory-search-index"
import { useInventoryCatalogIndex } from "@/lib/store-snapshots"
import { cn } from "@/lib/utils"

type StockOpnameProductSearchProps = {
  /** @deprecated Phase 4: indeks katalog dipakai; prop diabaikan bila ada. */
  items?: InventoryItem[]
  /** Override indeks (tests). Default = useInventoryCatalogIndex. */
  catalogIndex?: InventoryCatalogIndex
  /** Item IDs already counted — still selectable (re-count / replace). */
  onSelect: (item: InventoryItem) => void
  onScanRequest?: () => void
  className?: string
  autoFocus?: boolean
  disabled?: boolean
  /** Tampilkan qty stok sistem di saran (hanya owner/superadmin). */
  showStockQty?: boolean
}

export function StockOpnameProductSearch({
  catalogIndex: catalogIndexProp,
  onSelect,
  onScanRequest,
  className,
  autoFocus = false,
  disabled = false,
  showStockQty = false,
}: StockOpnameProductSearchProps) {
  const liveIndex = useInventoryCatalogIndex()
  const catalogIndex = catalogIndexProp ?? liveIndex
  const [query, setQuery] = useState("")
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const suggestions = useMemo(() => {
    if (query.trim().length < 2) return []
    return filterInventoryByQuery(catalogIndex, query)
      .filter((i) => i.status !== "archived")
      .slice(0, 8)
  }, [catalogIndex, query])

  function resolveAndSelect(raw: string): boolean {
    const trimmed = raw.trim()
    if (!trimmed) {
      setError("Barcode / SKU tidak boleh kosong")
      return false
    }
    const hit = findInCatalogByScanCode(catalogIndex, trimmed)
    if (hit && hit.item.status !== "archived") {
      onSelect(hit.item)
      setQuery("")
      setError(null)
      return true
    }
    // Soft match: exact name (indeks filter; batas kecil)
    const byName = filterInventoryByQuery(catalogIndex, trimmed)
      .filter((i) => i.status !== "archived")
      .find((i) => i.name.trim().toLowerCase() === trimmed.toLowerCase())
    if (byName) {
      onSelect(byName)
      setQuery("")
      setError(null)
      return true
    }
    setError(`"${trimmed}" tidak ditemukan di Master Item`)
    return false
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && query.trim()) {
      e.preventDefault()
      resolveAndSelect(query)
    }
  }

  return (
    <div className={cn("space-y-3", className)}>
      <div className="relative flex gap-2">
        <div className="relative flex-1">
          <BarcodeIcon className="absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={inputRef}
            type="text"
            placeholder="Scan atau ketik barcode / SKU / nama…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              if (error) setError(null)
            }}
            onKeyDown={handleKeyDown}
            autoFocus={autoFocus}
            disabled={disabled}
            className="pr-10 pl-11 font-mono text-base"
          />
          {query && !disabled ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute top-1/2 right-1 size-8 -translate-y-1/2"
              onClick={() => {
                setQuery("")
                setError(null)
                inputRef.current?.focus()
              }}
            >
              <XIcon className="size-4" />
            </Button>
          ) : null}
        </div>

        {onScanRequest ? (
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={onScanRequest}
            disabled={disabled}
            className="shrink-0"
            title="Buka kamera scanner"
          >
            <BarcodeIcon className="size-5" />
          </Button>
        ) : null}

        <Button
          type="button"
          variant="outline"
          size="icon"
          disabled={disabled || !query.trim()}
          onClick={() => resolveAndSelect(query)}
          className="shrink-0"
          title="Cari"
        >
          <SearchIcon className="size-5" />
        </Button>
      </div>

      {suggestions.length > 0 ? (
        <ul className="overflow-hidden rounded-lg border bg-background">
          {suggestions.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="flex w-full items-start gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
                onClick={() => {
                  onSelect(item)
                  setQuery("")
                  setError(null)
                }}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{item.name}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {item.sku}
                    {item.barcode ? ` · ${item.barcode}` : ""}
                    {showStockQty ? ` · stok ${item.quantity} ${item.unit}` : ` · ${item.unit}`}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {error ? (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/10 p-3">
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
          <p className="text-sm text-destructive">{error}</p>
        </div>
      ) : (
        <div className="space-y-1 text-xs text-muted-foreground">
          <p className="font-medium">Cara hitung (pola SO)</p>
          <ul className="ml-2 list-inside list-disc space-y-0.5">
            <li>Scan barcode, atau ketik SKU lalu Enter</li>
            <li>Atau ketik minimal 2 huruf nama untuk pilih dari saran</li>
            <li>Isi qty fisik di numpad → Simpan</li>
          </ul>
        </div>
      )}
    </div>
  )
}
