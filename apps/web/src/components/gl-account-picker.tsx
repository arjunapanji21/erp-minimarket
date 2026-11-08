"use client"

/**
 * Picker akun GL terbatas (Phase 2) — jangan mount seluruh CoA sebagai SelectItem.
 * Pola sama InventoryProductPicker / ProductSearchSelect.
 */
import { useMemo } from "react"
import {
  ProductSearchSelect,
  type ProductSearchOption,
} from "@/components/product-search-select"
import type { GlAccount } from "@/lib/gl-store"

type GlAccountPickerProps = {
  id?: string
  label?: string
  value: string
  onValueChange: (accountId: string) => void
  accounts: GlAccount[]
  /** Hanya akun aktif (default true). */
  activeOnly?: boolean
  placeholder?: string
  emptyText?: string
  limit?: number
  disabled?: boolean
  className?: string
}

export function GlAccountPicker({
  id,
  label,
  value,
  onValueChange,
  accounts,
  activeOnly = true,
  placeholder = "Cari kode / nama akun…",
  emptyText = "Tidak ada akun",
  limit = 40,
  disabled,
  className,
}: GlAccountPickerProps) {
  const options = useMemo(() => {
    const out: ProductSearchOption[] = []
    for (const account of accounts) {
      if (activeOnly && account.status !== "active") continue
      out.push({
        id: account.id,
        name: account.name,
        sku: account.code,
      })
    }
    return out
  }, [accounts, activeOnly])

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
