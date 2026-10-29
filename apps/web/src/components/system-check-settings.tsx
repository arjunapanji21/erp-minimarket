import { useMemo } from "react"
import { useLicenseAccess, useSharedLicense } from "@/components/licensing/license-access-context"
import { SystemCheckPanel } from "@/components/system-check-panel"
import { licenceSummary } from "@/lib/system-check-licence"

/** Tab Pengaturan → Cek & Perbaiki Sistem (lisensi dari konteks gerbang lisensi). */
export function SystemCheckSettings() {
  const { state, enforced } = useSharedLicense()
  const access = useLicenseAccess()
  const licence = useMemo(
    () => () => licenceSummary(state, enforced, { mode: access.mode, trialDaysRemaining: access.trialDaysRemaining }),
    [state, enforced, access.mode, access.trialDaysRemaining],
  )
  return <SystemCheckPanel licence={licence} />
}
