import { Badge } from '@starter/ui/badge'
import type { LicenseStatus } from '@starter/license-core'

export function LicenseStatusBadge({ status }: { status: LicenseStatus | null }) {
  if (!status) return <Badge variant="outline">Lisensi tidak diwajibkan (mode dev)</Badge>
  if (status.isExpired) return <Badge variant="destructive">Lisensi kedaluwarsa</Badge>
  return (
    <Badge variant="secondary">
      {status.edition ?? 'Berlisensi'} · sisa {status.daysRemaining} hari
    </Badge>
  )
}
