import { encodeRequestCode, unsafeParsePayload, type LicenseRequestReason } from '@starter/license-core'
import { webLicenseStorage } from './storage'

/**
 * R10: kode permintaan lisensi untuk ganti PC / instal ulang tanpa teknisi datang.
 * Berisi HWID perangkat ini + data lisensi lama (pemegang, edisi, fitur, kedaluwarsa)
 * yang dibaca dari kunci tersimpan TANPA menyertakan kuncinya.
 */
export async function buildLicenseRequestCode(input: {
  hwid: string
  licensed: boolean
  appVersion?: string
  now?: number
}): Promise<{ code: string; reason: LicenseRequestReason }> {
  const stored = await webLicenseStorage.getLicenseKey()
  const previous = stored ? unsafeParsePayload(stored) : null
  const reason: LicenseRequestReason = input.licensed
    ? 'renewal'
    : previous && previous.hwid !== input.hwid
      ? 'hardware-change'
      : 'activation'
  const code = encodeRequestCode({
    hwid: input.hwid,
    reason,
    product: previous?.product,
    licensee: previous?.licensee,
    edition: previous?.edition,
    features: previous?.features,
    previousExpiresAt: previous?.expiresAt,
    previousHwid: previous && previous.hwid !== input.hwid ? previous.hwid.slice(0, 8) : undefined,
    appVersion: input.appVersion,
    createdAt: Math.floor((input.now ?? Date.now()) / 1000),
  })
  return { code, reason }
}

export const REQUEST_REASON_LABEL: Record<LicenseRequestReason, string> = {
  activation: 'aktivasi baru',
  'hardware-change': 'ganti PC / perangkat keras',
  reinstall: 'instal ulang',
  renewal: 'perpanjangan',
}
