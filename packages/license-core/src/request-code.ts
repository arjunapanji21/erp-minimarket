import { base64UrlDecode, base64UrlEncode, utf8Decode, utf8Encode } from './base64url.ts'

/**
 * R10: kode permintaan lisensi (offline, ADR-008). Saat PC diganti / Windows diinstal
 * ulang, HWID berubah → kunci lama `hwid-mismatch`. Aplikasi membuat satu kode
 * `REQ1.<data>.<cek>` yang berisi HWID baru + data lisensi lama (tanpa tanda tangan
 * dan tanpa kunci lama), cukup disalin lewat WhatsApp/email. Vendor menempelkannya ke
 * `generate-license.mjs --request …` → kunci LIC1 baru. Tidak ada koneksi ke vendor.
 * `cek` = FNV-1a 32-bit (hex) untuk menangkap salah salin.
 */
export const REQUEST_CODE_PREFIX = 'REQ1'

export type LicenseRequestReason = 'activation' | 'hardware-change' | 'reinstall' | 'renewal'

export type LicenseRequest = {
  hwid: string
  reason: LicenseRequestReason
  product?: string
  licensee?: string
  edition?: string
  features?: string[]
  /** Unix detik — kedaluwarsa lisensi lama (bila ada). */
  previousExpiresAt?: number
  /** 8 karakter awal HWID lisensi lama (bukan kuncinya). */
  previousHwid?: string
  appVersion?: string
  /** Unix detik saat kode dibuat. */
  createdAt: number
}

function fnv1a(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

export function encodeRequestCode(req: LicenseRequest): string {
  const clean: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(req)) if (v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)) clean[k] = v
  const body = base64UrlEncode(utf8Encode(JSON.stringify(clean)))
  return `${REQUEST_CODE_PREFIX}.${body}.${fnv1a(body)}`
}

export type DecodeRequestResult = { ok: true; request: LicenseRequest } | { ok: false; error: string }

export function decodeRequestCode(code: string): DecodeRequestResult {
  const parts = code.replace(/\s+/g, '').split('.')
  if (parts.length !== 3 || parts[0] !== REQUEST_CODE_PREFIX) return { ok: false, error: 'Bukan kode permintaan REQ1' }
  const [, body, sum] = parts
  if (fnv1a(body!) !== sum) return { ok: false, error: 'Kode rusak / salah salin (cek tidak cocok)' }
  try {
    const parsed = JSON.parse(utf8Decode(base64UrlDecode(body!))) as LicenseRequest
    if (!parsed || typeof parsed.hwid !== 'string' || !/^[0-9a-f]{16,128}$/i.test(parsed.hwid)) {
      return { ok: false, error: 'HWID dalam kode tidak valid' }
    }
    return { ok: true, request: parsed }
  } catch {
    return { ok: false, error: 'Isi kode tidak terbaca' }
  }
}
