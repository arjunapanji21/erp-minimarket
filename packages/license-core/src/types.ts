/** Payload yang ter-encode di dalam license key (setelah signature terverifikasi). */
export type LicensePayload = {
  v: 1
  /** Product id, mis. "offline-app-starter". Harus sama dengan produk client. */
  product: string
  /** SHA-256 hex hasil normalizeHwid() — BUKAN raw machine id mentah. */
  hwid: string
  /** Unix seconds. */
  issuedAt: number
  /** Unix seconds. Lisensi expired bila now >= expiresAt. */
  expiresAt: number
  /** Modul ERP yang diaktifkan, mis. ["pos","inventory","finance"]. */
  features: string[]
  edition?: string
  licensee?: string
}

export type LicensePayloadInput = Omit<LicensePayload, 'v' | 'issuedAt' | 'expiresAt' | 'features'> & {
  v?: 1
  issuedAt?: number | string
  expiresAt: number | string
  features?: string[]
}

export type LicenseFailureReason =
  | 'malformed'
  | 'bad-signature'
  | 'hwid-mismatch'
  | 'expired'
  | 'product-mismatch'
  | 'unsupported-version'
  | 'clock-rollback'

export type VerifyLicenseOptions = {
  /** Ed25519 public key: base64url (32 byte) atau raw bytes. HANYA public key di client. */
  publicKey: string | Uint8Array
  /** HWID perangkat ini (sudah dinormalisasi via normalizeHwid). */
  hwid: string
  product: string
  /** Unix seconds; default Date.now()/1000. Di-inject agar mudah di-test. */
  now?: number
}

export type VerifyLicenseResult =
  | { valid: true; payload: LicensePayload }
  | { valid: false; reason: LicenseFailureReason }

export type LicenseStatus = {
  isLicensed: boolean
  isExpired: boolean
  daysRemaining: number
  expiresAt: number
  expiresAtIso: string
  features: string[]
  edition?: string
  licensee?: string
}
