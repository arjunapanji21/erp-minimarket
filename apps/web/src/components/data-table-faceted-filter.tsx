"use client"

import * as React from "react"
import { CheckIcon, PlusCircleIcon } from "lucide-react"
import { Badge } from "@starter/ui/badge"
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
import { Separator } from "@starter/ui/separator"
import { cn } from "@/lib/utils"
import { useLanguage } from "@/lib/i18n"

export type FacetedFilterOption = {
  label: string
  value: string
  icon?: React.ComponentType<{ className?: string }>
}

type DataTableFacetedFilterProps = {
  title?: string
  options: FacetedFilterOption[]
  value?: string[]
  onValueChange?: (value: string[]) => void
  facets?: Map<string, number>
  disabled?: boolean
}

export function DataTableFacetedFilter({
  title,
  options,
  value = [],
  onValueChange,
  facets,
  disabled = false,
}: DataTableFacetedFilterProps) {
  const { lang } = useLanguage()
  const selectedValues = React.useMemo(() => new Set(value), [value])

  function setSelectedValues(next: Set<string>) {
    onValueChange?.(Array.from(next))
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-8 border-dashed"
          disabled={disabled}
        >
          <PlusCircleIcon className="size-4" />
          {title}
          {selectedValues.size > 0 ? (
            <>
              <Separator orientation="vertical" className="mx-2 h-4" />
              <Badge
                variant="secondary"
                className="rounded-sm px-1 font-normal lg:hidden"
              >
                {selectedValues.size}
              </Badge>
              <div className="hidden space-x-1 lg:flex">
                {selectedValues.size > 2 ? (
                  <Badge
                    variant="secondary"
                    className="rounded-sm px-1 font-normal"
                  >
                    {selectedValues.size} selected
                  </Badge>
                ) : (
                  options
                    .filter((option) => selectedValues.has(option.value))
                    .map((option) => (
                      <Badge
                        variant="secondary"
                        key={option.value}
                        className="rounded-sm px-1 font-normal"
                      >
                        {option.label}
                      </Badge>
                    ))
                )}
              </div>
            </>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[200px] p-0" align="start">
        <Command>
          <CommandInput placeholder={title} />
          <CommandList>
            <CommandEmpty>{lang === "id" ? "Tidak ada hasil." : "No results found."}</CommandEmpty>
            <CommandGroup>
              {options.map((option) => {
                const isSelected = selectedValues.has(option.value)
                return (
                  <CommandItem
                    key={option.value}
                    value={option.label}
                    data-checked={isSelected}
                    onSelect={() => {
                      const next = new Set(selectedValues)
                      if (isSelected) {
                        next.delete(option.value)
                      } else {
                        next.add(option.value)
                      }
                      setSelectedValues(next)
                    }}
                  >
                    <div
                      className={cn(
                        "flex size-4 items-center justify-center rounded-sm border border-primary",
                        isSelected
                          ? "bg-primary text-primary-foreground"
                          : "opacity-50 [&_svg]:invisible",
                      )}
                    >
                      <CheckIcon className="size-4 text-primary-foreground" />
                    </div>
                    {option.icon ? (
                      <option.icon className="size-4 text-muted-foreground" />
                    ) : null}
                    <span>{option.label}</span>
                    {facets?.get(option.value) != null ? (
                      <span className="ms-auto flex size-4 items-center justify-center font-mono text-xs text-muted-foreground">
                        {facets.get(option.value)}
                      </span>
                    ) : null}
                  </CommandItem>
                )
              })}
            </CommandGroup>
            {selectedValues.size > 0 ? (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem
                    onSelect={() => setSelectedValues(new Set())}
                    className="justify-center text-center"
                  >
                    Clear filters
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

export function computeFacetCounts<T>(
  items: T[],
  getFacetValue: (item: T) => string,
): Map<string, number> {
  const counts = new Map<string, number>()
  for (const item of items) {
    const key = getFacetValue(item)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}
