/**
 * Konfigurasi lisensi mobile. Enforcement penuh: isi PUBLIC key asli (aman di
 * bundle — ini kunci publik) dan set LICENSE_REQUIRED_MOBILE = true, atau lewat
 * env EXPO_PUBLIC_LICENSE_PUBLIC_KEY_B64URL / EXPO_PUBLIC_LICENSE_REQUIRED.
 * Default pass-through agar app dev tidak terkunci (lihat docs/licensing.md).
 */
// Shared with desktop so one product id is used for every LIC1 key (#238).
export { LICENSE_PRODUCT_ID } from '@starter/license-core'

export const LICENSE_PUBLIC_KEY_B64URL = (
  process.env.EXPO_PUBLIC_LICENSE_PUBLIC_KEY_B64URL ?? ''
).trim()

export const LICENSE_REQUIRED =
  (process.env.EXPO_PUBLIC_LICENSE_REQUIRED ?? '').trim().toLowerCase() === 'true'

export function isLicenseConfigured(): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(LICENSE_PUBLIC_KEY_B64URL)
}

export function isLicenseEnforced(): boolean {
  return LICENSE_REQUIRED && isLicenseConfigured()
}
