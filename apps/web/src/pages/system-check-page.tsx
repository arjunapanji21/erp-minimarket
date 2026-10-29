import { useMemo } from "react"
import { AppLogo } from "@/components/app-logo"
import { SystemCheckPanel } from "@/components/system-check-panel"
import { useLicense } from "@/lib/licensing/use-license"
import { licenceSummary } from "@/lib/system-check-licence"

/**
 * R10: halaman darurat — dibuka dari layar masuk atau layar error tanpa login aplikasi.
 * Tetap wajib PIN pemilik/admin; di PC master memakai jalur loopback yang jalan walau database rusak.
 */
export function SystemCheckPage() {
  const { state, enforced } = useLicense()
  const licence = useMemo(() => () => licenceSummary(state, enforced), [state, enforced])
  return (
    <div className="bg-background min-h-svh">
      <div className="mx-auto max-w-3xl space-y-4 p-6">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AppLogo className="size-7 rounded-md" alt="" decorative />
            <span className="font-medium">LUNAKERAS ERP</span>
          </div>
          <a className="text-sm underline underline-offset-4" href="/login" data-testid="system-check-back">
            Kembali ke halaman masuk
          </a>
        </div>
        <SystemCheckPanel licence={licence} emergency />
      </div>
    </div>
  )
}
