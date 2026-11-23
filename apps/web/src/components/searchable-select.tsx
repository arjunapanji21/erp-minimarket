"use client"

import * as React from "react"
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react"
import { Button } from "@starter/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@starter/ui/command"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@starter/ui/popover"
import { cn } from "@/lib/utils"
import { useTx } from "@/lib/i18n"

export type SearchableSelectOption = {
  value: string
  label: string
  /** Secondary line (code, SKU, email, …); also searchable. */
  description?: string
  /** Optional group heading; groups keep first-seen order. */
  group?: string
  /** Extra search terms. */
  keywords?: string[]
  disabled?: boolean
}

type SearchableSelectProps = {
  value: string | undefined
  onValueChange: (value: string) => void
  options: SearchableSelectOption[]
  placeholder?: string
  searchPlaceholder?: string
  emptyText?: string
  disabled?: boolean
  id?: string
  /** Trigger classes (width/height), same role as `SelectTrigger` className. */
  className?: string
  "aria-label"?: string
}

/**
 * Generic type-to-filter select (Popover + Command), same pattern as
 * `UnitCombobox` / `VendorCombobox`, for picking from a list of records or
 * many options. Drop-in for a Radix `Select` with `value`/`onValueChange`.
 */
export function SearchableSelect({
  value,
  onValueChange,
  options,
  placeholder,
  searchPlaceholder,
  emptyText,
  disabled = false,
  id,
  className,
  "aria-label": ariaLabel,
}: SearchableSelectProps) {
  const tx = useTx()
  const [open, setOpen] = React.useState(false)

  const selected = value ? options.find((option) => option.value === value) : undefined
  const triggerLabel = selected?.label ?? placeholder ?? tx("Select…", "Pilih…")

  const groups = React.useMemo(() => {
    const order: string[] = []
    const byGroup = new Map<string, SearchableSelectOption[]>()
    for (const option of options) {
      const key = option.group ?? ""
      if (!byGroup.has(key)) {
        byGroup.set(key, [])
        order.push(key)
      }
      byGroup.get(key)!.push(option)
    }
    return order.map((key) => ({ heading: key, options: byGroup.get(key)! }))
  }, [options])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn(
            "w-full min-w-0 justify-between font-normal",
            !selected && "text-muted-foreground",
            className,
          )}
        >
          <span className="truncate">{triggerLabel}</span>
          <ChevronsUpDownIcon className="size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] min-w-[12rem] max-w-[calc(100vw-2rem)] p-0"
        align="start"
      >
        <Command>
          <CommandInput placeholder={searchPlaceholder ?? tx("Search…", "Cari…")} />
          <CommandList>
            <CommandEmpty>{emptyText ?? tx("No match found.", "Tidak ditemukan.")}</CommandEmpty>
            {groups.map((group) => (
              <CommandGroup key={group.heading || "__default"} heading={group.heading || undefined}>
                {group.options.map((option) => {
                  const isSelected = option.value === value
                  return (
                    <CommandItem
                      key={option.value}
                      // cmdk needs a unique value; label first so it drives matching.
                      value={`${option.label} ${option.value}`}
                      keywords={[
                        ...(option.description ? [option.description] : []),
                        ...(option.keywords ?? []),
                      ]}
                      disabled={option.disabled}
                      data-checked={isSelected}
                      onSelect={() => {
                        onValueChange(option.value)
                        setOpen(false)
                      }}
                    >
                      <CheckIcon
                        className={cn("size-4", isSelected ? "opacity-100" : "opacity-0")}
                      />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate">{option.label}</span>
                        {option.description ? (
                          <span className="truncate text-xs text-muted-foreground">
                            {option.description}
                          </span>
                        ) : null}
                      </span>
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
