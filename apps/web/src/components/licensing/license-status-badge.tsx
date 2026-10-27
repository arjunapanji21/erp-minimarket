import { Badge } from '@starter/ui/badge'
import type { LicenseStatus } from '@starter/license-core'

export function LicenseStatusBadge({
  status,
  trialDaysRemaining,
}: {
  status: LicenseStatus | null
  /** Sisa hari tanpa kunci (null = sudah berlisensi). */
  trialDaysRemaining?: number | null
}) {
  if (status && !status.isExpired) {
    return (
      <Badge variant="secondary">
        {status.edition ?? 'Berlisensi'} · sisa {status.daysRemaining} hari
      </Badge>
    )
  }
  if (status?.isExpired) {
    return <Badge variant="destructive">Lisensi kedaluwarsa</Badge>
  }
  if (typeof trialDaysRemaining === 'number' && trialDaysRemaining > 0) {
    return (
      <Badge variant="outline">
        Uji coba · sisa {trialDaysRemaining} hari
      </Badge>
    )
  }
  if (trialDaysRemaining === 0) {
    return <Badge variant="destructive">Uji coba berakhir</Badge>
  }
  return <Badge variant="outline">Belum diaktifkan</Badge>
}
