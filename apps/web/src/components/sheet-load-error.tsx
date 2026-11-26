import { AlertCircleIcon, RefreshCwIcon } from "lucide-react"
import { Button } from "@starter/ui/button"

/** Inline load error inside a form sheet: what failed + "Coba lagi" (never a silent empty state). */
export function SheetLoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      data-testid="sheet-load-error"
      className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm"
    >
      <span className="flex min-w-0 items-center gap-2">
        <AlertCircleIcon className="size-4 shrink-0 text-destructive" />
        <span className="min-w-0">{message}</span>
      </span>
      <Button type="button" size="sm" variant="outline" onClick={onRetry}>
        <RefreshCwIcon data-icon="inline-start" />
        Coba lagi
      </Button>
    </div>
  )
}
