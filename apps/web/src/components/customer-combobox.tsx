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
  createCustomerQuick,
  CUSTOMER_STORAGE_KEY,
  CUSTOMER_STORE_EVENT,
  customerTypeLabel,
  loadCustomerStore,
  sortCustomersByName,
  type Customer,
} from "@/lib/customer-store"
import { useCoalescedStore } from "@/lib/store-snapshots"

/** Tanpa query: jangan mount seluruh party (Phase 2). */
const PARTY_COMBO_EMPTY_CAP = 0
const PARTY_COMBO_RESULT_CAP = 40

export type CustomerComboboxValue = {
  customerId: string
  name: string
}

type CustomerComboboxProps = {
  value: CustomerComboboxValue
  onValueChange: (next: CustomerComboboxValue) => void
  placeholder?: string
  disabled?: boolean
  allowCreate?: boolean
  id?: string
  className?: string
  activeOnly?: boolean
}

export function CustomerCombobox({
  value,
  onValueChange,
  placeholder,
  disabled = false,
  allowCreate = true,
  id,
  className,
  activeOnly = true,
}: CustomerComboboxProps) {
  const tx = useTx()
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const customers = useCoalescedStore(
    "customer-combobox",
    () => loadCustomerStore().customers,
    { storageKeys: [CUSTOMER_STORAGE_KEY], events: [CUSTOMER_STORE_EVENT] },
  )

  const options = React.useMemo(() => {
    const list = sortCustomersByName(customers).filter((customer) =>
      activeOnly ? customer.status === "active" : true,
    )
    const q = query.trim().toLowerCase()
    if (!q) return list.slice(0, PARTY_COMBO_EMPTY_CAP)
    const matched: Customer[] = []
    for (const customer of list) {
      if (
        customer.name.toLowerCase().includes(q) ||
        customer.code.toLowerCase().includes(q) ||
        customer.phone.toLowerCase().includes(q) ||
        customer.email.toLowerCase().includes(q) ||
        customer.contactPerson.toLowerCase().includes(q)
      ) {
        matched.push(customer)
        if (matched.length >= PARTY_COMBO_RESULT_CAP) break
      }
    }
    return matched
  }, [customers, query, activeOnly])

  const selected =
    customers.find((customer) => customer.id === value.customerId) ??
    customers.find(
      (customer) =>
        value.name &&
        customer.name.trim().toLowerCase() === value.name.trim().toLowerCase(),
    )

  const selectedLabel = selected
    ? selected.name
    : value.name.trim() || placeholder || tx("Select customer", "Pilih pelanggan")

  const exactMatch = customers.some(
    (customer) => customer.name.trim().toLowerCase() === query.trim().toLowerCase(),
  )
  const canCreate = allowCreate && query.trim().length > 0 && !exactMatch

  function selectCustomer(customer: Customer) {
    onValueChange({ customerId: customer.id, name: customer.name })
    setOpen(false)
    setQuery("")
  }

  function handleCreate() {
    const created = createCustomerQuick({ name: query })
    if ("error" in created) {
      toast.error(created.error)
      return
    }
    void import("@/lib/party-bridges").then(({ ensureArCustomerFromMaster }) => {
      ensureArCustomerFromMaster(created)
    })
    toast.success(
      tx(`Customer “${created.name}” created`, `Pelanggan “${created.name}” dibuat`),
    )
    selectCustomer(created)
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
          data-testid="customer-combobox"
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
            placeholder={tx("Search customer…", "Cari pelanggan…")}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            <CommandEmpty>
              {!query.trim()
                ? tx("Type to search customers…", "Ketik untuk mencari pelanggan…")
                : canCreate
                  ? tx("No match — create below.", "Tidak cocok — buat di bawah.")
                  : tx("No customer found.", "Pelanggan tidak ditemukan.")}
            </CommandEmpty>
            <CommandGroup>
              {options.map((customer) => {
                const isSelected =
                  customer.id === value.customerId ||
                  (!value.customerId &&
                    customer.name.trim().toLowerCase() === value.name.trim().toLowerCase())
                return (
                  <CommandItem
                    key={customer.id}
                    value={`${customer.code} ${customer.name}`}
                    data-checked={isSelected}
                    onSelect={() => selectCustomer(customer)}
                  >
                    <CheckIcon
                      className={cn("size-4", isSelected ? "opacity-100" : "opacity-0")}
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{customer.name}</span>
                      <span className="text-muted-foreground truncate text-[10px]">
                        {customer.code} · {customerTypeLabel(customer.type)}
                        {customer.phone ? ` · ${customer.phone}` : ""}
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
                    data-testid="customer-create"
                    onSelect={handleCreate}
                  >
                    <PlusIcon className="size-4" />
                    <span>
                      {tx("Create customer", "Buat pelanggan")}{" "}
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
