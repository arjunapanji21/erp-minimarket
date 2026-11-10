"use client"

/**
 * Picker produk terbatas (perf Fase 3) — jangan mount ribuan SelectItem.
 * Pola: ketik → filter in-memory max `limit` baris.
 */
import { useMemo, useState } from "react"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { cn } from "@/lib/utils"

export type ProductSearchOption = {
  id: string
  name: string
  sku: string
}

type ProductSearchSelectProps = {
  id?: string
  label?: string
  value: string
  options: ProductSearchOption[]
  /** Resolved selected row when not present in `options` (index-backed pickers). */
  selectedOption?: ProductSearchOption | null
  placeholder?: string
  emptyText?: string
  hint?: string
  limit?: number
  disabled?: boolean
  className?: string
  onValueChange: (id: string) => void
  /** Parent rebuilds `options` from catalog index when query changes. */
  onQueryChange?: (query: string) => void
  /**
   * Bila true, `options` sudah hasil pencarian parent — jangan filter ulang
   * (hindari alokasi katalog penuh di parent).
   */
  optionsAreSearchResults?: boolean
  /** Aksi saat query terisi tetapi hasil kosong (mis. tambah barang baru). */
  emptyAction?: { label: string; onSelect: (query: string) => void }
}

export function ProductSearchSelect({
  id,
  label,
  value,
  options,
  selectedOption,
  placeholder = "Cari nama / SKU…",
  emptyText = "Tidak ada hasil",
  hint,
  limit = 40,
  disabled,
  className,
  onValueChange,
  onQueryChange,
  optionsAreSearchResults = false,
  emptyAction,
}: ProductSearchSelectProps) {
  const [query, setQuery] = useState("")
  const selected = useMemo(() => {
    if (selectedOption && selectedOption.id === value) return selectedOption
    return options.find((o) => o.id === value) ?? selectedOption ?? null
  }, [options, value, selectedOption])
  const filtered = useMemo(() => {
    if (optionsAreSearchResults) {
      if (!query.trim()) {
        return selected ? [selected] : []
      }
      const head = options.slice(0, limit)
      if (selected && !head.some((o) => o.id === selected.id)) {
        return [selected, ...head.slice(0, limit - 1)]
      }
      return head
    }
    const q = query.trim().toLowerCase()
    if (!q) {
      // Tanpa query: tampilkan item terpilih + sample awal (bukan seluruh katalog).
      const head = options.slice(0, limit)
      if (selected && !head.some((o) => o.id === selected.id)) {
        return [selected, ...head.slice(0, limit - 1)]
      }
      return head
    }
    const out: ProductSearchOption[] = []
    for (const item of options) {
      if (
        item.name.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q)
      ) {
        out.push(item)
        if (out.length >= limit) break
      }
    }
    return out
  }, [options, query, limit, selected, optionsAreSearchResults])

  return (
    <div className={cn("grid gap-2", className)}>
      {label ? <Label htmlFor={id}>{label}</Label> : null}
      {selected ? (
        <p className="text-muted-foreground text-xs">
          Terpilih: <span className="text-foreground font-medium">{selected.name}</span>{" "}
          <span className="tabular-nums">({selected.sku})</span>
        </p>
      ) : null}
      <Input
        id={id}
        value={query}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => {
          const next = e.target.value
          setQuery(next)
          onQueryChange?.(next)
        }}
        autoComplete="off"
      />
      <div className="max-h-40 overflow-y-auto rounded-lg border">
        {filtered.length === 0 ? (
          <div className="grid gap-2 px-3 py-4">
            <p className="text-muted-foreground text-center text-xs">{emptyText}</p>
            {emptyAction && query.trim() ? (
              <button
                type="button"
                disabled={disabled}
                className="text-primary hover:bg-muted/60 mx-auto rounded-md px-3 py-1.5 text-xs font-medium"
                onClick={() => emptyAction.onSelect(query.trim())}
              >
                {emptyAction.label}
              </button>
            ) : null}
          </div>
        ) : (
          <ul className="divide-y">
            {filtered.map((item) => {
              const active = item.id === value
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    disabled={disabled}
                    className={cn(
                      "hover:bg-muted/60 flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left text-sm",
                      active && "bg-primary/10",
                    )}
                    onClick={() => {
                      onValueChange(item.id)
                      setQuery("")
                      onQueryChange?.("")
                    }}
                  >
                    <span className="font-medium">{item.name}</span>
                    <span className="text-muted-foreground text-xs tabular-nums">{item.sku}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
      {hint ? (
        <p className="text-muted-foreground text-[11px]">{hint}</p>
      ) : options.length > limit ? (
        <p className="text-muted-foreground text-[11px]">
          Menampilkan maks. {limit} hasil — ketik untuk menyaring dari {options.length.toLocaleString("id-ID")} item.
        </p>
      ) : null}
    </div>
  )
}
