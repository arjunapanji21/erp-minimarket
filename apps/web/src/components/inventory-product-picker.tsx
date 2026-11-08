"use client"

/**
 * Picker SKU bersama (Wave 0 large-catalog): jangan mount 28k SelectItem.
 * Opsi dari snapshot inventori; UI dibatasi ProductSearchSelect.
 */
import { useMemo } from "react"
import {
  ProductSearchSelect,
  type ProductSearchOption,
} from "@/components/product-search-select"
import { useInventorySnapshot } from "@/lib/store-snapshots"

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
}: InventoryProductPickerProps) {
  const items = useInventorySnapshot()
  const excludeKey = excludeIds?.join("\u0001") ?? ""
  const options = useMemo(() => {
    if (optionsProp) return optionsProp
    const blocked = new Set(excludeIds ?? [])
    const out: ProductSearchOption[] = []
    for (const item of items) {
      if (!includeArchived && item.status === "archived") continue
      if (blocked.has(item.id)) continue
      out.push({ id: item.id, name: item.name, sku: item.sku })
    }
    return out
  }, [items, includeArchived, excludeKey, optionsProp, excludeIds])

  return (
    <ProductSearchSelect
      id={id}
      label={label}
      value={value}
      options={options}
      placeholder={placeholder}
      emptyText={emptyText}
      limit={limit}
      disabled={disabled}
      className={className}
      onValueChange={onValueChange}
    />
  )
}
