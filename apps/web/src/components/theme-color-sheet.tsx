"use client"

import { useEffect, useState } from "react"
import { PaletteIcon } from "lucide-react"
import { useTheme } from "@/providers/theme-provider"
import { Button } from "@starter/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@starter/ui/sheet"
import {
  COMBO_THEME_COLORS,
  SOLID_THEME_COLORS,
  applyThemeColor,
  getStoredThemeColorId,
  resolveThemeMode,
  type ThemeColor,
  type ThemeColorId,
} from "@/lib/theme-color"
import { cn } from "@/lib/utils"

function ColorSwatch({ color }: { color: ThemeColor }) {
  return (
    <span
      className="relative size-8 shrink-0 overflow-hidden rounded-full border shadow-sm"
      aria-hidden
    >
      <span
        className="absolute inset-0"
        style={{ backgroundColor: color.swatchA }}
      />
      <span
        className="absolute inset-x-0 bottom-0 h-1/2"
        style={{ backgroundColor: color.swatchB }}
      />
    </span>
  )
}

function ColorGrid({
  colors,
  active,
  onSelect,
}: {
  colors: ThemeColor[]
  active: ThemeColorId
  onSelect: (id: ThemeColorId) => void
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {colors.map((color) => {
        const selected = active === color.id
        return (
          <button
            key={color.id}
            type="button"
            onClick={() => onSelect(color.id)}
            className={cn(
              "flex items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-muted",
              selected && "border-primary ring-2 ring-primary/30",
            )}
          >
            <ColorSwatch color={color} />
            <span className="text-sm font-medium leading-tight">{color.label}</span>
          </button>
        )
      })}
    </div>
  )
}

export function ThemeColorSheet() {
  const { resolvedTheme } = useTheme()
  const [active, setActive] = useState<ThemeColorId>("blue")

  useEffect(() => {
    setActive(getStoredThemeColorId())
  }, [])

  function onSelect(id: ThemeColorId) {
    setActive(id)
    applyThemeColor(id, resolveThemeMode(resolvedTheme))
  }

  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline" size="sm" className="ml-auto gap-1.5">
          <PaletteIcon className="size-3.5" />
          Theme
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="w-full sm:max-w-sm">
        <SheetHeader>
          <SheetTitle>Theme color</SheetTitle>
          <SheetDescription>
            Solid presets or two-color combos (accent · chrome). Dark mode uses a
            deep tinted chrome.
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-6 overflow-y-auto px-4 pb-6">
          <section className="flex flex-col gap-3">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Presets
            </h3>
            <ColorGrid
              colors={SOLID_THEME_COLORS}
              active={active}
              onSelect={onSelect}
            />
          </section>
          <section className="flex flex-col gap-3">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Combinations
            </h3>
            <ColorGrid
              colors={COMBO_THEME_COLORS}
              active={active}
              onSelect={onSelect}
            />
          </section>
        </div>
      </SheetContent>
    </Sheet>
  )
}
