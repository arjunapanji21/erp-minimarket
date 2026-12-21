import { AlertCircleIcon, RefreshCwIcon, WifiOffIcon } from "lucide-react"
import { Button } from "@starter/ui/button"
import { masterErrorCopy, type MasterErrorKind } from "@/lib/master-read"

type Props = {
  kind?: MasterErrorKind
  onRetry?: () => void
  /** `card`: ringkas untuk kartu KPI; `full`: mengisi halaman. */
  variant?: "full" | "card"
  testId?: string
}

/** Pengganti isi halaman/kartu bila data master tidak bisa dibaca. Tanpa salinan lama. */
export function MasterOfflineState({ kind = "offline", onRetry, variant = "full", testId = "master-offline-state" }: Props) {
  const copy = masterErrorCopy(kind)
  const Icon = kind === "offline" ? WifiOffIcon : AlertCircleIcon
  if (variant === "card") {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground" data-testid={testId} data-kind={kind} role="status">
        <Icon className="size-4 shrink-0" />
        <span>{copy.title}</span>
        {onRetry ? (
          <Button type="button" size="sm" variant="ghost" className="h-6 px-2" onClick={onRetry}>
            <RefreshCwIcon data-icon="inline-start" />
            Coba lagi
          </Button>
        ) : null}
      </div>
    )
  }
  return (
    <div
      className="flex min-h-[40vh] flex-col items-center justify-center gap-3 px-4 text-center"
      data-testid={testId}
      data-kind={kind}
      role="status"
    >
      <Icon className="size-8 text-muted-foreground" />
      <div className="space-y-1">
        <p className="text-sm font-medium">{copy.title}</p>
        <p className="max-w-sm text-xs text-muted-foreground">{copy.text}</p>
      </div>
      {onRetry ? (
        <Button type="button" size="sm" onClick={onRetry}>
          <RefreshCwIcon data-icon="inline-start" />
          Coba lagi
        </Button>
      ) : null}
    </div>
  )
}
