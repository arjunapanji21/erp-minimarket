import { ed25519 } from '@noble/curves/ed25519'
import { base64UrlDecode, base64UrlEncode, timingSafeEqualString, utf8Decode, utf8Encode } from './base64url.ts'
import type { LicensePayload, VerifyLicenseOptions, VerifyLicenseResult } from './types.ts'

export const LICENSE_KEY_PREFIX = 'LIC1'
export const MAX_LICENSE_KEY_LENGTH = 4096

export function parsePublicKey(publicKey: string | Uint8Array): Uint8Array {
  const bytes = typeof publicKey === 'string' ? base64UrlDecode(publicKey.trim()) : publicKey
  if (bytes.length !== 32) throw new Error('Ed25519 public key harus 32 byte (base64url)')
  return bytes
}

/** Serialisasi deterministik (urutan key tetap) — dipakai signer di vendor.ts. */
export function canonicalPayloadJson(payload: LicensePayload): string {
  const ordered: Record<string, unknown> = {
    v: payload.v,
    product: payload.product,
    hwid: payload.hwid,
    issuedAt: payload.issuedAt,
    expiresAt: payload.expiresAt,
    features: payload.features,
  }
  if (payload.edition !== undefined) ordered.edition = payload.edition
  if (payload.licensee !== undefined) ordered.licensee = payload.licensee
  return JSON.stringify(ordered)
}

/** Bagian yang ditandatangani: ASCII "LIC1.<payloadSegment>" — tamper 1 char pun gagal. */
export function signingInput(payloadSegment: string): Uint8Array {
  return utf8Encode(`${LICENSE_KEY_PREFIX}.${payloadSegment}`)
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function shapeCheck(parsed: unknown): LicensePayload | null {
  if (!isRecord(parsed)) return null
  if (typeof parsed.v !== 'number') return null
  if (typeof parsed.product !== 'string' || !parsed.product) return null
  if (typeof parsed.hwid !== 'string' || !parsed.hwid) return null
  if (typeof parsed.issuedAt !== 'number' || !Number.isFinite(parsed.issuedAt)) return null
  if (typeof parsed.expiresAt !== 'number' || !Number.isFinite(parsed.expiresAt)) return null
  const features = parsed.features === undefined ? [] : parsed.features
  if (!Array.isArray(features) || features.some((f) => typeof f !== 'string')) return null
  return {
    v: parsed.v as 1,
    product: parsed.product,
    hwid: parsed.hwid,
    issuedAt: parsed.issuedAt,
    expiresAt: parsed.expiresAt,
    features: [...features],
    ...(typeof parsed.edition === 'string' ? { edition: parsed.edition } : {}),
    ...(typeof parsed.licensee === 'string' ? { licensee: parsed.licensee } : {}),
  }
}

/**
 * Verifikasi license key. URUTAN WAJIB: parse aman → signature DULU →
 * versi → product → hwid → expiry. Signature palsu tidak pernah lolos
 * walau isi payload-nya "kelihatan benar".
 */
export function verifyLicense(key: string, opts: VerifyLicenseOptions): VerifyLicenseResult {
  try {
    if (typeof key !== 'string') return { valid: false, reason: 'malformed' }
    const trimmed = key.trim()
    if (!trimmed || trimmed.length > MAX_LICENSE_KEY_LENGTH) return { valid: false, reason: 'malformed' }
    const parts = trimmed.split('.')
    if (parts.length !== 3 || parts[0] !== LICENSE_KEY_PREFIX) return { valid: false, reason: 'malformed' }
    const payloadSegment = parts[1]!
    const signatureSegment = parts[2]!
    if (!payloadSegment || !signatureSegment) return { valid: false, reason: 'malformed' }

    let payload: LicensePayload | null
    let signature: Uint8Array
    try {
      payload = shapeCheck(JSON.parse(utf8Decode(base64UrlDecode(payloadSegment))) as unknown)
      signature = base64UrlDecode(signatureSegment)
    } catch {
      return { valid: false, reason: 'malformed' }
    }
    if (!payload || signature.length !== 64) return { valid: false, reason: 'malformed' }

    // 1) SIGNATURE DULU (throw dari parsePublicKey = config error, diteruskan)
    const publicKey = parsePublicKey(opts.publicKey)
    let signatureOk = false
    try {
      signatureOk = ed25519.verify(signature, signingInput(payloadSegment), publicKey)
    } catch {
      signatureOk = false
    }
    if (!signatureOk) return { valid: false, reason: 'bad-signature' }

    // 2) Klaim payload (hanya dipercaya setelah signature valid)
    if (payload.v !== 1) return { valid: false, reason: 'unsupported-version' }
    if (payload.product !== opts.product) return { valid: false, reason: 'product-mismatch' }
    const expectedHwid = opts.hwid.trim().toLowerCase()
    if (!timingSafeEqualString(payload.hwid.trim().toLowerCase(), expectedHwid)) {
      return { valid: false, reason: 'hwid-mismatch' }
    }
    const now = opts.now ?? Math.floor(Date.now() / 1000)
    if (now >= payload.expiresAt) return { valid: false, reason: 'expired' }
    return { valid: true, payload }
  } catch (err) {
    // parsePublicKey throw → kesalahan konfigurasi developer, bukan key user.
    if (err instanceof Error && err.message.includes('public key')) throw err
    return { valid: false, reason: 'malformed' }
  }
}

/** Parse tanpa verifikasi — HANYA untuk menampilkan klaim mentah di UI debug. Jangan percaya hasilnya. */
export function unsafeParsePayload(key: string): LicensePayload | null {
  try {
    const parts = key.trim().split('.')
    if (parts.length !== 3) return null
    return shapeCheck(JSON.parse(utf8Decode(base64UrlDecode(parts[1]!))) as unknown)
  } catch {
    return null
  }
}

export function encodePayloadSegment(payload: LicensePayload): string {
  return base64UrlEncode(utf8Encode(canonicalPayloadJson(payload)))
}
