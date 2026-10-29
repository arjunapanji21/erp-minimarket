import { useMemo } from "react"
import { useSharedLicense } from "@/components/licensing/license-access-context"
import { SystemCheckPanel } from "@/components/system-check-panel"
import { licenceSummary } from "@/lib/system-check-licence"

/** Tab Pengaturan → Cek & Perbaiki Sistem (lisensi dari konteks gerbang lisensi). */
export function SystemCheckSettings() {
  const { state, enforced } = useSharedLicense()
  const licence = useMemo(() => () => licenceSummary(state, enforced), [state, enforced])
  return <SystemCheckPanel licence={licence} />
}
