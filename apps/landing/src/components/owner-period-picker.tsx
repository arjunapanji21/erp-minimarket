"use client"

import * as React from "react"
import { id as idLocale } from "date-fns/locale"
import { CalendarIcon } from "lucide-react"
import type { DateRange } from "react-day-picker"
import { Button } from "@starter/ui/button"
import { Calendar } from "@starter/ui/calendar"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@starter/ui/popover"
import { Separator } from "@starter/ui/separator"
import { cn } from "@starter/ui/utils"
import {
  formatPeriodRangeLabel,
  lastMonthRange,
  lastNDaysRange,
  matchPeriodPreset,
  monthToDateRange,
  normalizePeriodRange,
  thisWeekRange,
  todayRange,
  yearToDateRange,
  type PeriodPresetId,
  type PeriodRange,
} from "@/lib/period-range"

type Props = {
  value: PeriodRange
  onChange: (range: PeriodRange) => void
  disabled?: boolean
  className?: string
  align?: "start" | "center" | "end"
  id?: string
}

type PresetDef = {
  id: PeriodPresetId
  label: string
  range: () => PeriodRange
}

const PRESETS: PresetDef[] = [
  { id: "today", label: "Hari ini", range: () => todayRange() },
  { id: "week", label: "Minggu ini", range: () => thisWeekRange() },
  { id: "7d", label: "7 hari", range: () => lastNDaysRange(7) },
  { id: "30d", label: "30 hari", range: () => lastNDaysRange(30) },
  { id: "mtd", label: "MTD", range: () => monthToDateRange() },
  { id: "last-month", label: "Bulan lalu", range: () => lastMonthRange() },
  { id: "ytd", label: "YTD", range: () => yearToDateRange() },
]

function triggerLabel(preset: PeriodPresetId, range: PeriodRange): string {
  const dates = formatPeriodRangeLabel(range, "id-ID")
  switch (preset) {
    case "today":
      return `Hari ini · ${dates}`
    case "week":
      return `Minggu ini · ${dates}`
    case "7d":
      return `7 hari · ${dates}`
    case "30d":
      return `30 hari · ${dates}`
    case "mtd":
      return `MTD · ${dates}`
    case "last-month":
      return `Bulan lalu · ${dates}`
    case "ytd":
      return `YTD · ${dates}`
    default:
      return dates
  }
}

/** Picker periode owner cloud — mirror UX ERP, tanpa i18n runtime. */
export function OwnerPeriodPicker({
  value,
  onChange,
  disabled = false,
  className,
  align = "end",
  id,
}: Props) {
  const [open, setOpen] = React.useState(false)
  const [monthCount, setMonthCount] = React.useState(1)
  const [draft, setDraft] = React.useState<DateRange>({
    from: value.from,
    to: value.to,
  })

  React.useEffect(() => {
    const mq = window.matchMedia("(min-width: 640px)")
    const sync = () => setMonthCount(mq.matches ? 2 : 1)
    sync()
    mq.addEventListener("change", sync)
    return () => mq.removeEventListener("change", sync)
  }, [])

  React.useEffect(() => {
    if (!open) return
    setDraft({ from: value.from, to: value.to })
  }, [open, value])

  function apply(range: PeriodRange) {
    const next = normalizePeriodRange(range)
    setDraft({ from: next.from, to: next.to })
    onChange(next)
  }

  function onSelect(next: DateRange | undefined) {
    if (!next?.from) {
      setDraft({ from: undefined, to: undefined })
      return
    }
    if (!next.to) {
      setDraft({ from: next.from, to: undefined })
      return
    }
    apply({ from: next.from, to: next.to })
  }

  const activePreset = matchPeriodPreset(value)
  const label = triggerLabel(activePreset, value)

  return (
    <Popover open={disabled ? false : open} onOpenChange={(next) => !disabled && setOpen(next)}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          disabled={disabled}
          className={cn(
            "h-9 min-w-[12rem] max-w-[22rem] justify-start gap-2 px-3 font-normal",
            className,
          )}
        >
          <CalendarIcon className="size-4 shrink-0 opacity-70" />
          <span className="truncate">{label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align={align}>
        <div className="flex flex-col sm:flex-row">
          <div className="flex flex-wrap gap-1 border-b p-2 sm:w-40 sm:flex-col sm:flex-nowrap sm:border-r sm:border-b-0">
            {PRESETS.map((preset) => {
              const active = activePreset === preset.id
              return (
                <Button
                  key={preset.id}
                  type="button"
                  size="sm"
                  variant={active ? "secondary" : "ghost"}
                  className="h-8 justify-start px-2.5 font-normal"
                  onClick={() => apply(preset.range())}
                >
                  {preset.label}
                </Button>
              )
            })}
          </div>
          <div className="p-2">
            <Calendar
              mode="range"
              numberOfMonths={monthCount}
              locale={idLocale}
              defaultMonth={draft.from ?? value.from}
              selected={draft}
              onSelect={onSelect}
              disabled={{ after: new Date() }}
              className="p-0"
            />
            {draft.from && !draft.to ? (
              <>
                <Separator className="my-2" />
                <p className="px-1 pb-1 text-xs text-muted-foreground">
                  Pilih tanggal akhir untuk menerapkan rentang.
                </p>
              </>
            ) : null}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

export { monthToDateRange }
