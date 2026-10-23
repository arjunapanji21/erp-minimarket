"use client"

import * as React from "react"
import { CheckIcon, ChevronsUpDownIcon, PlusIcon } from "lucide-react"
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
  createUnitFromInput,
  listActiveUnits,
  loadUnitMaster,
  normalizeUnitCode,
  UNIT_MASTER_EVENT,
  unitLabel,
  type MasterUnit,
} from "@/lib/unit-master-store"

type UnitComboboxProps = {
  value: string
  onValueChange: (code: string) => void
  /** Kode yang tidak boleh dipilih (mis. satuan dasar di baris konversi). */
  exclude?: string[]
  placeholder?: string
  disabled?: boolean
  allowCreate?: boolean
  id?: string
  className?: string
  /** Dipanggil setelah satuan baru dibuat di master. */
  onUnitsChange?: (units: MasterUnit[]) => void
}

export function UnitCombobox({
  value,
  onValueChange,
  exclude = [],
  placeholder,
  disabled = false,
  allowCreate = true,
  id,
  className,
  onUnitsChange,
}: UnitComboboxProps) {
  const tx = useTx()
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [units, setUnits] = React.useState<MasterUnit[]>(() => loadUnitMaster())

  React.useEffect(() => {
    const refresh = () => setUnits(loadUnitMaster())
    window.addEventListener(UNIT_MASTER_EVENT, refresh)
    window.addEventListener("storage", refresh)
    return () => {
      window.removeEventListener(UNIT_MASTER_EVENT, refresh)
      window.removeEventListener("storage", refresh)
    }
  }, [])

  const excludeSet = React.useMemo(
    () => new Set(exclude.map((code) => normalizeUnitCode(code, ""))),
    [exclude],
  )

  const active = React.useMemo(
    () =>
      listActiveUnits(units).filter((unit) => !excludeSet.has(unit.code)),
    [units, excludeSet],
  )

  const selectedLabel = value
    ? unitLabel(value, units)
    : placeholder ?? tx("Select unit", "Pilih satuan")

  const normalizedQuery = normalizeUnitCode(query, "")
  const exactMatch = active.some(
    (unit) =>
      unit.code === normalizedQuery ||
      unit.label.toLowerCase() === query.trim().toLowerCase(),
  )
  const canCreate =
    allowCreate &&
    query.trim().length > 0 &&
    normalizedQuery.length > 0 &&
    !exactMatch &&
    !excludeSet.has(normalizedQuery)

  function selectCode(code: string) {
    onValueChange(code)
    setOpen(false)
    setQuery("")
  }

  function handleCreate() {
    try {
      const created = createUnitFromInput(query)
      const next = loadUnitMaster()
      setUnits(next)
      onUnitsChange?.(next)
      selectCode(created.code)
    } catch (error) {
      // Combobox stays open; parent may toast if needed.
      console.error(error)
    }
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
          className={cn(
            "w-full justify-between font-normal",
            !value && "text-muted-foreground",
            className,
          )}
        >
          <span className="truncate">{selectedLabel}</span>
          <ChevronsUpDownIcon className="size-4 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={tx("Search unit…", "Cari satuan…")}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            <CommandEmpty>
              {canCreate
                ? tx("No match — create below.", "Tidak cocok — buat di bawah.")
                : tx("No unit found.", "Satuan tidak ditemukan.")}
            </CommandEmpty>
            <CommandGroup>
              {active
                .filter((unit) => {
                  if (!query.trim()) return true
                  const q = query.trim().toLowerCase()
                  return (
                    unit.code.includes(q) ||
                    unit.label.toLowerCase().includes(q) ||
                    unit.code.includes(normalizedQuery)
                  )
                })
                .map((unit) => {
                  const selected = normalizeUnitCode(value, "") === unit.code
                  return (
                    <CommandItem
                      key={unit.code}
                      value={`${unit.code} ${unit.label}`}
                      data-checked={selected}
                      onSelect={() => selectCode(unit.code)}
                    >
                      <CheckIcon
                        className={cn(
                          "size-4",
                          selected ? "opacity-100" : "opacity-0",
                        )}
                      />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate">{unit.label}</span>
                        <span className="text-muted-foreground truncate font-mono text-[10px]">
                          {unit.code}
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
                  <CommandItem value={`__create__${query}`} onSelect={handleCreate}>
                    <PlusIcon className="size-4" />
                    <span>
                      {tx("Create", "Buat")}{" "}
                      <span className="font-medium">“{query.trim()}”</span>
                      <span className="text-muted-foreground">
                        {" "}
                        ({normalizedQuery})
                      </span>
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
