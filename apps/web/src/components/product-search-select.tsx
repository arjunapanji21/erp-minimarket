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
  placeholder?: string
  emptyText?: string
  limit?: number
  disabled?: boolean
  className?: string
  onValueChange: (id: string) => void
}

export function ProductSearchSelect({
  id,
  label,
  value,
  options,
  placeholder = "Cari nama / SKU…",
  emptyText = "Tidak ada hasil",
  limit = 40,
  disabled,
  className,
  onValueChange,
}: ProductSearchSelectProps) {
  const [query, setQuery] = useState("")
  const selected = useMemo(
    () => options.find((o) => o.id === value) ?? null,
    [options, value],
  )
  const filtered = useMemo(() => {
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
  }, [options, query, limit, selected])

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
        onChange={(e) => setQuery(e.target.value)}
        autoComplete="off"
      />
      <div className="max-h-40 overflow-y-auto rounded-lg border">
        {filtered.length === 0 ? (
          <p className="text-muted-foreground px-3 py-4 text-center text-xs">{emptyText}</p>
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
      {options.length > limit ? (
        <p className="text-muted-foreground text-[11px]">
          Menampilkan maks. {limit} hasil — ketik untuk menyaring dari {options.length.toLocaleString("id-ID")} item.
        </p>
      ) : null}
    </div>
  )
}
