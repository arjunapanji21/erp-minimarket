"use client"

import * as React from "react"
import { id as idLocale, enUS } from "date-fns/locale"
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
import { cn } from "@/lib/utils"
import { useLanguage, useTx } from "@/lib/i18n"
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

type PeriodDateRangePickerProps = {
  value: PeriodRange
  onChange: (range: PeriodRange) => void
  /** Tampilkan tombol preset "Semua waktu" — memanggil onClear. */
  allowAllTime?: boolean
  /** Dipakai bila allowAllTime dan pengguna memilih Semua. */
  onClear?: () => void
  /** true bila filter "semua waktu" aktif (tidak ada rentang). */
  isAllTime?: boolean
  /** Nonaktifkan trigger (mis. filter dikunci dari luar). */
  disabled?: boolean
  className?: string
  align?: "start" | "center" | "end"
  id?: string
}

type PresetDef = {
  id: PeriodPresetId | "all"
  labelEn: string
  labelId: string
  range?: () => PeriodRange
  clear?: boolean
}

const PRESETS: PresetDef[] = [
  { id: "today", labelEn: "Today", labelId: "Hari ini", range: () => todayRange() },
  { id: "week", labelEn: "This week", labelId: "Minggu ini", range: () => thisWeekRange() },
  { id: "7d", labelEn: "Last 7 days", labelId: "7 hari", range: () => lastNDaysRange(7) },
  { id: "30d", labelEn: "Last 30 days", labelId: "30 hari", range: () => lastNDaysRange(30) },
  { id: "mtd", labelEn: "Month to date", labelId: "MTD", range: () => monthToDateRange() },
  {
    id: "last-month",
    labelEn: "Last month",
    labelId: "Bulan lalu",
    range: () => lastMonthRange(),
  },
  { id: "ytd", labelEn: "Year to date", labelId: "YTD", range: () => yearToDateRange() },
  { id: "all", labelEn: "All time", labelId: "Semua waktu", clear: true },
]

function presetTriggerLabel(
  preset: PeriodPresetId,
  range: PeriodRange,
  locale: string,
  tx: (en: string, id: string) => string,
): string {
  const dates = formatPeriodRangeLabel(range, locale)
  switch (preset) {
    case "today":
      return `${tx("Today", "Hari ini")} · ${dates}`
    case "week":
      return `${tx("This week", "Minggu ini")} · ${dates}`
    case "7d":
      return `${tx("7 days", "7 hari")} · ${dates}`
    case "30d":
      return `${tx("30 days", "30 hari")} · ${dates}`
    case "mtd":
      return `${tx("MTD", "MTD")} · ${dates}`
    case "last-month":
      return `${tx("Last month", "Bulan lalu")} · ${dates}`
    case "ytd":
      return `${tx("YTD", "YTD")} · ${dates}`
    default:
      return dates
  }
}

export function PeriodDateRangePicker({
  value,
  onChange,
  allowAllTime = false,
  onClear,
  isAllTime = false,
  disabled = false,
  className,
  align = "end",
  id,
}: PeriodDateRangePickerProps) {
  const tx = useTx()
  const { lang } = useLanguage()
  const locale = lang === "id" ? "id-ID" : "en-US"
  const dayPickerLocale = lang === "id" ? idLocale : enUS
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
    setDraft(
      isAllTime
        ? { from: undefined, to: undefined }
        : { from: value.from, to: value.to },
    )
  }, [open, value, isAllTime])

  function apply(range: PeriodRange) {
    const next = normalizePeriodRange(range)
    setDraft({ from: next.from, to: next.to })
    onChange(next)
    // Popover tetap terbuka — tutup hanya lewat klik di luar.
  }

  function onSelect(next: DateRange | undefined) {
    if (!next?.from) {
      setDraft({ from: undefined, to: undefined })
      return
    }
    // Klik pertama: hanya tandai awal — jangan commit supaya rentang multi-hari bisa dipilih.
    if (!next.to) {
      setDraft({ from: next.from, to: undefined })
      return
    }
    apply({ from: next.from, to: next.to })
  }

  const activePreset: PeriodPresetId | "all" | null = isAllTime
    ? "all"
    : matchPeriodPreset(value)

  const label = isAllTime
    ? tx("All time", "Semua waktu")
    : presetTriggerLabel(activePreset === "all" ? "custom" : activePreset, value, locale, tx)

  const visiblePresets = PRESETS.filter((p) => (p.clear ? allowAllTime && onClear : true))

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
            isAllTime && "text-muted-foreground",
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
            {visiblePresets.map((preset) => {
              const active = activePreset === preset.id
              return (
                <Button
                  key={preset.id}
                  type="button"
                  size="sm"
                  variant={active ? "secondary" : "ghost"}
                  className="h-8 justify-start px-2.5 font-normal"
                  onClick={() => {
                    if (preset.clear && onClear) {
                      setDraft({ from: undefined, to: undefined })
                      onClear()
                      return
                    }
                    if (preset.range) apply(preset.range())
                  }}
                >
                  {tx(preset.labelEn, preset.labelId)}
                </Button>
              )
            })}
          </div>
          <div className="p-2">
            <Calendar
              mode="range"
              numberOfMonths={monthCount}
              locale={dayPickerLocale}
              defaultMonth={draft.from ?? value.from}
              selected={draft}
              onSelect={onSelect}
              disabled={{ after: new Date() }}
              className="p-0"
            />
            {draft.from && !draft.to ? (
              <>
                <Separator className="my-2" />
                <p className="text-muted-foreground px-1 pb-1 text-xs">
                  {tx(
                    "Select an end date to apply the range.",
                    "Pilih tanggal akhir untuk menerapkan rentang.",
                  )}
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
