"use client"

import { PeriodDateRangePicker } from "@/components/period-date-range-picker"
import { useLanguage } from "@/lib/i18n"
import {
  defaultSelection,
  type ListDateFilterConfig,
  type ListDateSelection,
} from "@/lib/list-date-filter"
import { parseDateKey, toDateKey, type PeriodRange } from "@/lib/period-range"

function toPeriod(
  selection: ListDateSelection,
  defaultPreset: ListDateFilterConfig<never>["defaultPreset"],
): PeriodRange {
  // "Semua waktu": picker tetap butuh rentang untuk kalender → pakai rentang default sebagai tampilan.
  const effective =
    selection.kind === "range"
      ? selection
      : defaultSelection(defaultPreset === "all" ? "30d" : defaultPreset)
  const today = new Date()
  if (effective.kind !== "range") return { from: today, to: today }
  return {
    from: parseDateKey(effective.from) ?? today,
    to: parseDateKey(effective.to) ?? today,
  }
}

export function ListDateFilterPicker<TRow>({
  config,
  selection,
  onChange,
  shown,
  total,
}: {
  config: ListDateFilterConfig<TRow>
  selection: ListDateSelection
  onChange: (next: ListDateSelection) => void
  shown: number
  total: number
}) {
  const { lang } = useLanguage()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <PeriodDateRangePicker
        align="start"
        allowAllTime
        isAllTime={selection.kind === "all"}
        value={toPeriod(selection, config.defaultPreset)}
        onChange={(range) =>
          onChange({ kind: "range", from: toDateKey(range.from), to: toDateKey(range.to) })
        }
        onClear={() => onChange({ kind: "all" })}
        className="h-8"
      />
      {shown < total ? (
        <span className="text-xs text-muted-foreground">
          {lang === "id"
            ? `${config.label}: ${shown} dari ${total}`
            : `${config.label}: ${shown} of ${total}`}
        </span>
      ) : null}
    </div>
  )
}
