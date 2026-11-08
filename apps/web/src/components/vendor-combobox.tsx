"use client"

import * as React from "react"
import { CheckIcon, ChevronsUpDownIcon, PlusIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@starter/ui/command"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@starter/ui/popover"
import { cn } from "@/lib/utils"
import { useTx } from "@/lib/i18n"
import {
  createVendorQuick,
  loadVendorStore,
  paymentTermsLabel,
  sortVendorsByName,
  VENDOR_STORAGE_KEY,
  VENDOR_STORE_EVENT,
  type Vendor,
} from "@/lib/vendor-store"
import { useCoalescedStore } from "@/lib/store-snapshots"

/** Tanpa query: jangan mount seluruh party (Phase 2). */
const PARTY_COMBO_EMPTY_CAP = 0
const PARTY_COMBO_RESULT_CAP = 40

export type VendorComboboxValue = {
  vendorId: string
  name: string
}

type VendorComboboxProps = {
  value: VendorComboboxValue
  onValueChange: (next: VendorComboboxValue) => void
  placeholder?: string
  disabled?: boolean
  allowCreate?: boolean
  id?: string
  className?: string
  /** Hanya tampilkan vendor aktif (default true). */
  activeOnly?: boolean
}

export function VendorCombobox({
  value,
  onValueChange,
  placeholder,
  disabled = false,
  allowCreate = true,
  id,
  className,
  activeOnly = true,
}: VendorComboboxProps) {
  const tx = useTx()
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const vendors = useCoalescedStore(
    "vendor-combobox",
    () => loadVendorStore().vendors,
    { storageKeys: [VENDOR_STORAGE_KEY], events: [VENDOR_STORE_EVENT] },
  )

  const options = React.useMemo(() => {
    const list = sortVendorsByName(vendors).filter((vendor) =>
      activeOnly ? vendor.status === "active" : true,
    )
    const q = query.trim().toLowerCase()
    if (!q) return list.slice(0, PARTY_COMBO_EMPTY_CAP)
    const matched: Vendor[] = []
    for (const vendor of list) {
      if (
        vendor.name.toLowerCase().includes(q) ||
        vendor.code.toLowerCase().includes(q) ||
        vendor.city.toLowerCase().includes(q) ||
        vendor.contactPerson.toLowerCase().includes(q)
      ) {
        matched.push(vendor)
        if (matched.length >= PARTY_COMBO_RESULT_CAP) break
      }
    }
    return matched
  }, [vendors, query, activeOnly])

  const selected =
    vendors.find((vendor) => vendor.id === value.vendorId) ??
    vendors.find(
      (vendor) =>
        value.name &&
        vendor.name.trim().toLowerCase() === value.name.trim().toLowerCase(),
    )

  const selectedLabel = selected
    ? selected.name
    : value.name.trim() || placeholder || tx("Select vendor", "Pilih pemasok")

  const exactMatch = vendors.some(
    (vendor) => vendor.name.trim().toLowerCase() === query.trim().toLowerCase(),
  )
  const canCreate = allowCreate && query.trim().length > 0 && !exactMatch

  function selectVendor(vendor: Vendor) {
    onValueChange({ vendorId: vendor.id, name: vendor.name })
    setOpen(false)
    setQuery("")
  }

  function handleCreate() {
    const created = createVendorQuick(query)
    if ("error" in created) {
      toast.error(created.error)
      return
    }
    void import("@/lib/party-bridges").then(({ ensureApVendorFromMaster }) => {
      ensureApVendorFromMaster(created)
    })
    toast.success(tx(`Vendor “${created.name}” created`, `Pemasok “${created.name}” dibuat`))
    selectVendor(created)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          data-testid="gr-vendor-combobox"
          className={cn(
            "w-full justify-between font-normal",
            !selected && !value.name.trim() && "text-muted-foreground",
            className,
          )}
        >
          <span className="truncate text-left">
            {selectedLabel}
            {selected ? (
              <span className="text-muted-foreground ml-1.5 font-mono text-[10px]">
                {selected.code}
              </span>
            ) : null}
          </span>
          <ChevronsUpDownIcon className="size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={tx("Search vendor…", "Cari pemasok…")}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            <CommandEmpty>
              {!query.trim()
                ? tx("Type to search vendors…", "Ketik untuk mencari pemasok…")
                : canCreate
                  ? tx("No match — create below.", "Tidak cocok — buat di bawah.")
                  : tx("No vendor found.", "Pemasok tidak ditemukan.")}
            </CommandEmpty>
            <CommandGroup>
              {options.map((vendor) => {
                const isSelected =
                  vendor.id === value.vendorId ||
                  (!value.vendorId &&
                    vendor.name.trim().toLowerCase() === value.name.trim().toLowerCase())
                return (
                  <CommandItem
                    key={vendor.id}
                    value={`${vendor.code} ${vendor.name}`}
                    data-checked={isSelected}
                    onSelect={() => selectVendor(vendor)}
                  >
                    <CheckIcon
                      className={cn("size-4", isSelected ? "opacity-100" : "opacity-0")}
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{vendor.name}</span>
                      <span className="text-muted-foreground truncate text-[10px]">
                        {vendor.code}
                        {vendor.paymentTerms
                          ? ` · ${paymentTermsLabel(vendor.paymentTerms)}`
                          : ""}
                        {vendor.city ? ` · ${vendor.city}` : ""}
                      </span>
                    </span>
                  </CommandItem>
                )
              })}
            </CommandGroup>
            {canCreate ? (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem
                    value={`__create__${query}`}
                    data-testid="gr-vendor-create"
                    onSelect={handleCreate}
                  >
                    <PlusIcon className="size-4" />
                    <span>
                      {tx("Create vendor", "Buat pemasok")}{" "}
                      <span className="font-medium">“{query.trim()}”</span>
                    </span>
                  </CommandItem>
                </CommandGroup>
              </>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
