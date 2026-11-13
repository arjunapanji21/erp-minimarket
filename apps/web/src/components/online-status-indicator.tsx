import { useEffect, useState } from "react"
import { GlobeIcon } from "lucide-react"
import { useTx } from "@/lib/i18n"
import { isDesktopRuntime } from "@/lib/save-blob"
import { presentStatus, shouldShowHeaderIndicator, subscribeTunnelStatus, type TunnelReport } from "@/lib/tunnel"

const DOT: Record<string, string> = {
  ok: "bg-emerald-500",
  warn: "bg-amber-500",
  bad: "bg-red-500",
  muted: "bg-muted-foreground/50",
}

/** Header (#84): titik status Akses Online — hanya di desktop master yang sudah diaktivasi. */
export function OnlineStatusIndicator({ onClick }: { onClick?: () => void }) {
  const tx = useTx()
  const [report, setReport] = useState<TunnelReport | null>(null)

  useEffect(() => {
    if (!isDesktopRuntime()) return
    return subscribeTunnelStatus(setReport)
  }, [])

  if (!shouldShowHeaderIndicator(report)) return null
  const view = presentStatus(report?.status)
  const label = `${tx("Online access", "Akses online")}: ${tx(view.en, view.id)}`
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      data-testid="header-online-indicator"
      data-status={report?.status}
      className="inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
    >
      <GlobeIcon className="size-3.5" aria-hidden="true" />
      <span className={`size-2 rounded-full ${DOT[view.tone]}`} aria-hidden="true" />
      <span className="hidden md:inline">{tx(view.en, view.id)}</span>
    </button>
  )
}
