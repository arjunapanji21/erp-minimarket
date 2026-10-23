/**
 * ⚠️⚠️ VENDOR-ONLY — JANGAN PERNAH IMPORT FILE INI DARI CLIENT (web/Tauri/RN). ⚠️⚠️
 * File ini memegang kemampuan SIGNING (private key). Client hanya boleh import
 * entry utama `@starter/license-core` (verify-only). Import file ini ke bundle
 * client = private key bocor = semua lisensi bisa dipalsukan.
 * Dipakai hanya oleh: tools/license-generator/*.mjs dan scripts/self-check.ts
 */
import { ed25519 } from '@noble/curves/ed25519'
import { base64UrlDecode, base64UrlEncode } from './base64url.ts'
import type { LicensePayload, LicensePayloadInput } from './types.ts'
import { canonicalPayloadJson, LICENSE_KEY_PREFIX, signingInput } from './verify.ts'

export type LicenseKeyPair = {
  publicKey: Uint8Array
  privateKey: Uint8Array
  publicKeyB64Url: string
  privateKeyB64Url: string
}

export function generateKeyPair(): LicenseKeyPair {
  const privateKey = ed25519.utils.randomPrivateKey()
  const publicKey = ed25519.getPublicKey(privateKey)
  return {
    publicKey,
    privateKey,
    publicKeyB64Url: base64UrlEncode(publicKey),
    privateKeyB64Url: base64UrlEncode(privateKey),
  }
}

export function parsePrivateKey(privateKey: string | Uint8Array): Uint8Array {
  const bytes = typeof privateKey === 'string' ? base64UrlDecode(privateKey.trim()) : privateKey
  if (bytes.length !== 32) throw new Error('Ed25519 private key (seed) harus 32 byte (base64url)')
  return bytes
}

function toUnixSeconds(value: number | string | undefined, fallback?: number): number {
  if (value === undefined) {
    if (fallback === undefined) throw new Error('timestamp wajib diisi')
    return fallback
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('timestamp tidak valid')
    return Math.floor(value)
  }
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) throw new Error(`timestamp ISO tidak valid: ${value}`)
  return Math.floor(ms / 1000)
}

export function buildLicensePayload(input: LicensePayloadInput, now?: number): LicensePayload {
  const nowSec = now ?? Math.floor(Date.now() / 1000)
  const payload: LicensePayload = {
    v: 1,
    product: input.product.trim(),
    hwid: input.hwid.trim().toLowerCase(),
    issuedAt: toUnixSeconds(input.issuedAt, nowSec),
    expiresAt: toUnixSeconds(input.expiresAt),
    features: [...new Set((input.features ?? []).map((f) => f.trim()).filter(Boolean))],
    ...(input.edition ? { edition: input.edition } : {}),
    ...(input.licensee ? { licensee: input.licensee } : {}),
  }
  if (!payload.product) throw new Error('product wajib diisi')
  if (!payload.hwid) throw new Error('hwid wajib diisi')
  if (payload.expiresAt <= payload.issuedAt) throw new Error('expiresAt harus setelah issuedAt')
  return payload
}

/** Sign payload → `LIC1.<base64url(payload)>.<base64url(signature)>` */
export function signLicense(input: LicensePayloadInput, privateKey: string | Uint8Array): string {
  const payload = buildLicensePayload(input)
  const payloadSegment = base64UrlEncode(new TextEncoder().encode(canonicalPayloadJson(payload)))
  const signature = ed25519.sign(signingInput(payloadSegment), parsePrivateKey(privateKey))
  return `${LICENSE_KEY_PREFIX}.${payloadSegment}.${base64UrlEncode(signature)}`
}
