import * as React from "react"
import { useSearchParams } from "react-router-dom"
import {
  filterRowsByDate,
  readSelection,
  writeSelection,
  type ListDateFilterConfig,
  type ListDateSelection,
} from "@/lib/list-date-filter"

/**
 * Filter tanggal daftar: pilihan tersimpan di URL (`?from=&to=` / `?range=all`) sehingga
 * bisa dibagikan dan bertahan saat kembali ke halaman. Parameter lain di URL tidak disentuh.
 */
export function useListDateFilter<TRow>(
  config: ListDateFilterConfig<TRow> | undefined,
  rows: readonly TRow[],
  enabled = true,
) {
  const [searchParams, setSearchParams] = useSearchParams()
  const active = !!config && enabled
  const selection = React.useMemo<ListDateSelection | null>(
    () =>
      config
        ? readSelection(searchParams, config.defaultPreset, config.urlKey)
        : null,
    [config, searchParams],
  )
  const filtered = React.useMemo(
    () =>
      active && config && selection
        ? filterRowsByDate(rows, config, selection)
        : (rows as TRow[]),
    [active, config, selection, rows],
  )
  const setSelection = React.useCallback(
    (next: ListDateSelection) => {
      if (!config) return
      setSearchParams(
        (prev) => writeSelection(prev, next, config.defaultPreset, config.urlKey),
        { replace: true },
      )
    },
    [config, setSearchParams],
  )
  return { active, selection, setSelection, rows: filtered, hiddenCount: rows.length - filtered.length }
}
