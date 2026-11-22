/**
 * Konfigurasi lisensi client. PUBLIC key aman tertanam/lewat env (bukan rahasia).
 * Enforcement PENUH hanya aktif bila KEDUA syarat terpenuhi:
 *   1. VITE_LICENSE_PUBLIC_KEY_B64URL terisi public key Ed25519 asli (32 byte, base64url)
 *   2. VITE_LICENSE_REQUIRED=true
 * Selama salah satu belum terpenuhi, LicenseGate pass-through (tidak mengunci
 * developer) + console.warn — lihat docs/licensing.md.
 */
// Shared with mobile so one product id is used for every LIC1 key (#238).
export { LICENSE_PRODUCT_ID } from '@starter/license-core'

const PLACEHOLDERS = new Set(['', 'BELUM_DIKONFIGURASI', 'PLACEHOLDER', 'TODO'])

export const LICENSE_PUBLIC_KEY_B64URL = (
  import.meta.env.VITE_LICENSE_PUBLIC_KEY_B64URL ?? ''
).trim()

export const LICENSE_REQUIRED =
  (import.meta.env.VITE_LICENSE_REQUIRED ?? '').trim().toLowerCase() === 'true'

export function isLicenseConfigured(): boolean {
  if (PLACEHOLDERS.has(LICENSE_PUBLIC_KEY_B64URL.toUpperCase())) return false
  // Public key Ed25519 = 32 byte = 43 char base64url tanpa padding.
  return /^[A-Za-z0-9_-]{43}$/.test(LICENSE_PUBLIC_KEY_B64URL)
}

export function isLicenseEnforced(): boolean {
  return LICENSE_REQUIRED && isLicenseConfigured()
}
