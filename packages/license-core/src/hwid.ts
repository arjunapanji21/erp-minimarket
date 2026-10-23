import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex, utf8Encode } from './base64url.ts'

const HWID_DOMAIN = 'starter-license-hwid:v1:'

/**
 * Normalisasi raw machine id sebelum di-hash: trim, uppercase, buang whitespace.
 * Adapters WAJIB memberi prefix platform pada `raw`, mis. "DESKTOP:<MachineGuid>",
 * "ANDROID:<androidId>", "IOS:<idfv>", "WEBDEV:<dev-id>" — lihat adapters.
 */
export function normalizeRawMachineId(raw: string, platformPrefix: string): string {
  const prefix = platformPrefix.trim().toUpperCase().replace(/:+$/, '')
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, '')
  return `${prefix}:${cleaned}`
}

/**
 * Hash SHA-256 (domain-separated) atas raw id yang dinormalisasi.
 * Output: hex 64 char — inilah yang ditampilkan user & dikirim ke vendor.
 * Sengaja async supaya API stabil bila kelak diganti WebCrypto subtle.
 */
export async function normalizeHwid(raw: string): Promise<string> {
  const normalized = raw.trim().toUpperCase().replace(/\s+/g, '')
  if (!normalized) throw new Error('normalizeHwid: raw machine id kosong')
  return bytesToHex(sha256(utf8Encode(HWID_DOMAIN + normalized)))
}
