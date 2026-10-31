"use client"

import * as React from "react"
import { Loader2Icon } from "lucide-react"
import {
  ensureHeavyWorkUnloadGuard,
  subscribeHeavyWork,
  type HeavyWorkState,
} from "@/lib/heavy-work"
import { useTx } from "@/lib/i18n"

/**
 * Banner tetap di shell saat proses berat (impor/sync katalog).
 * Non-modal — UI tetap bisa dinavigasi; user tahu aplikasi tidak hang.
 */
export function HeavyWorkBanner() {
  const tx = useTx()
  const [state, setState] = React.useState<HeavyWorkState | null>(null)

  React.useEffect(() => {
    ensureHeavyWorkUnloadGuard()
    return subscribeHeavyWork(setState)
  }, [])

  if (!state) return null

  const pct =
    state.percent == null || !Number.isFinite(state.percent)
      ? null
      : Math.max(0, Math.min(100, Math.round(state.percent)))

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-start gap-2 border-b border-sky-500/35 bg-sky-500/10 px-4 py-2 text-sm text-sky-950 dark:text-sky-50"
      data-testid="heavy-work-banner"
    >
      <Loader2Icon className="mt-0.5 size-4 shrink-0 animate-spin" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {state.title}
          {pct != null ? (
            <span className="ms-2 tabular-nums text-xs font-normal opacity-80">{pct}%</span>
          ) : null}
        </p>
        <p className="text-xs opacity-90">
          {state.detail ||
            tx(
              "Large data job in progress — do not force-quit the app.",
              "Proses data besar sedang berjalan — jangan tutup aplikasi secara paksa.",
            )}
        </p>
        {pct != null ? (
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-sky-950/10 dark:bg-white/15">
            <div
              className="h-full rounded-full bg-sky-600 transition-[width] duration-300 ease-out dark:bg-sky-400"
              style={{ width: `${pct}%` }}
            />
          </div>
        ) : null}
      </div>
    </div>
  )
}
