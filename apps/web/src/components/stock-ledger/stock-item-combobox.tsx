"use client"

/**
 * Searchable single-item picker for the stock ledger pages: a compact trigger
 * (fits a filter bar) that opens a popover with a search box and up to `limit`
 * matches. Never mounts the whole catalog (28k+ SKUs).
 */
import { useDeferredValue, useEffect, useMemo, useState } from "react"
import { CheckIcon, ChevronsUpDownIcon, SearchIcon, XIcon } from "lucide-react"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@starter/ui/popover"
import { useTx } from "@/lib/i18n"
import { readsCatalogFromMaster, searchCatalogRemote } from "@/lib/inventory-remote"
import { filterInventoryByQuery } from "@/lib/inventory-search-index"
import type { InventoryItem } from "@/lib/inventory-store"
import { useDeferredInventoryCatalogIndex } from "@/lib/store-snapshots"
import { cn } from "@/lib/utils"

export type StockItemOption = {
  id: string
  sku: string
  name: string
  unit: string
}

function toOption(item: Pick<InventoryItem, "id" | "sku" | "name" | "unit">): StockItemOption {
  return { id: item.id, sku: item.sku, name: item.name, unit: item.unit }
}

export function StockItemCombobox({
  id,
  value,
  onChange,
  limit = 30,
  className,
}: {
  id?: string
  value: StockItemOption | null
  onChange: (next: StockItemOption | null) => void
  limit?: number
  className?: string
}) {
  const tx = useTx()
  const { index, ready } = useDeferredInventoryCatalogIndex()
  const fromMaster = readsCatalogFromMaster()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const deferredQuery = useDeferredValue(query)
  const [remoteResults, setRemoteResults] = useState<StockItemOption[] | null>(null)
  const [remoteFailed, setRemoteFailed] = useState(false)

  useEffect(() => {
    if (!fromMaster) return
    const q = query.trim()
    if (!q) return
    let cancelled = false
    const timer = setTimeout(() => {
      void searchCatalogRemote(q, limit).then((rows) => {
        if (cancelled) return
        setRemoteFailed(rows === null)
        setRemoteResults(rows ? rows.map(toOption) : null)
      })
    }, 200)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [fromMaster, query, limit])

  const options = useMemo<StockItemOption[]>(() => {
    const q = deferredQuery.trim()
    if (!q) return []
    if (fromMaster && remoteResults) return remoteResults
    if (!ready) return []
    return filterInventoryByQuery(index, q, { limit, accept: (item) => item.status !== "archived" }).map(toOption)
  }, [deferredQuery, fromMaster, remoteResults, ready, index, limit])

  function pick(next: StockItemOption | null) {
    onChange(next)
    setOpen(false)
    setQuery("")
  }

  const searching = query.trim().length > 0
  const emptyText = !searching
    ? tx("Type a name, SKU or barcode…", "Ketik nama, SKU, atau barcode…")
    : !ready && !fromMaster
      ? tx("Loading catalog…", "Memuat katalog…")
      : remoteFailed
        ? tx("Master unreachable — try again", "Master tidak terjangkau — coba lagi")
        : tx("No matching item", "Barang tidak ditemukan")

  return (
    <div className={cn("relative flex min-w-0", className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            data-testid="stock-item-picker"
            className={cn("h-9 w-full min-w-0 justify-between gap-2 font-normal", value && "pe-9")}
          >
            {value ? (
              <span className="flex min-w-0 items-baseline gap-2 text-left">
                <span className="truncate font-medium">{value.name}</span>
                <span className="shrink-0 font-mono text-xs text-muted-foreground">{value.sku}</span>
              </span>
            ) : (
              <span className="truncate text-muted-foreground">{tx("All items — pick one…", "Semua barang — pilih barang…")}</span>
            )}
            {value ? null : <ChevronsUpDownIcon className="size-4 shrink-0 opacity-50" />}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[min(26rem,calc(100vw-2rem))] p-0">
          <div className="relative border-b p-2">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tx("Search name / SKU…", "Cari nama / SKU…")}
              className="h-8 pl-8"
              autoComplete="off"
              aria-label={tx("Search item", "Cari barang")}
            />
          </div>
          <div className="max-h-72 overflow-y-auto p-1" role="listbox">
            {options.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">{emptyText}</p>
            ) : (
              options.map((option) => {
                const active = option.id === value?.id
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-muted",
                      active && "bg-primary/10",
                    )}
                    onClick={() => pick(option)}
                  >
                    <CheckIcon className={cn("size-4 shrink-0", active ? "opacity-100" : "opacity-0")} />
                    <span className="grid min-w-0">
                      <span className="truncate font-medium">{option.name}</span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {option.sku} · {option.unit}
                      </span>
                    </span>
                  </button>
                )
              })
            )}
          </div>
          {options.length >= limit ? (
            <p className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">
              {tx(`Showing the first ${limit} matches — type more to narrow.`, `Menampilkan ${limit} hasil pertama — ketik lebih spesifik.`)}
            </p>
          ) : null}
        </PopoverContent>
      </Popover>
      {value ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="absolute top-1/2 right-1 -translate-y-1/2"
          onClick={() => pick(null)}
          aria-label={tx("Clear item filter", "Hapus filter barang")}
          data-testid="stock-item-clear"
        >
          <XIcon className="size-4" />
        </Button>
      ) : null}
    </div>
  )
}
