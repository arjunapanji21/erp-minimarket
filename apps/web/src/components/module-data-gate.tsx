import { useEffect, useState, type ReactNode } from "react"
import { useLocation } from "react-router-dom"
import { Loader2Icon } from "lucide-react"
import { pendingModuleHydration } from "@/lib/business-collections"
import { getModuleIdsForPath } from "@/lib/erp-modules"

const GATE_TIMEOUT_MS = 5000

/**
 * B30: data modul dimuat saat dibutuhkan. Saat rute modul dibuka dan datanya
 * belum ter-hydrate di sesi ini, tunggu sebentar (maks. 5 dtk, mis. master
 * offline) agar halaman tidak menampilkan cache basi lalu "melompat".
 */
export function ModuleDataGate({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const [readyFor, setReadyFor] = useState<string | null>(null)
  // POS hanya butuh data inti (sudah dimuat saat boot) — jangan pernah ditahan.
  const moduleKey = pathname.startsWith("/pos") ? "" : getModuleIdsForPath(pathname).join(",")

  useEffect(() => {
    let cancelled = false
    const pending = moduleKey ? pendingModuleHydration(moduleKey.split(",")) : null
    if (!pending) {
      setReadyFor(moduleKey)
      return
    }
    const timer = setTimeout(() => !cancelled && setReadyFor(moduleKey), GATE_TIMEOUT_MS)
    void pending.finally(() => {
      clearTimeout(timer)
      if (!cancelled) setReadyFor(moduleKey)
    })
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [moduleKey])

  if (readyFor !== moduleKey) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-muted-foreground" data-testid="module-data-gate">
        <Loader2Icon className="size-4 animate-spin" /> Memuat data modul…
      </div>
    )
  }
  return <>{children}</>
}
