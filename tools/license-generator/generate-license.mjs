#!/usr/bin/env node
/**
 * ⚠️ VENDOR-ONLY TOOL — private key dibaca dari env/file lokal gitignored, TIDAK PERNAH dari argumen commit.
 * Usage:
 *   LICENSE_PRIVATE_KEY_FILE=.license-keys/private-key.txt \
 *   node tools/license-generator/generate-license.mjs --hwid <HWID_HEX> --expires 2027-12-31 \
 *     [--product offline-app-starter] [--features pos,inventory,finance] [--edition Pro] [--licensee "PT X"]
 *   R10 — ganti PC / instal ulang: tempel kode permintaan dari aplikasi pelanggan:
 *   node tools/license-generator/generate-license.mjs --request REQ1.xxxx.yyyy [--expires 2027-12-31]
 *     (HWID, pemegang, edisi, fitur, dan tanggal kedaluwarsa lama diambil dari kode bila tidak diisi)
 * Alternatif env: LICENSE_PRIVATE_KEY_B64URL=... (utamakan file/secret manager).
 */
import { readFileSync } from 'node:fs'
import { signLicense } from '../../packages/license-core/src/vendor.ts'
import { decodeRequestCode } from '../../packages/license-core/src/request-code.ts'

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : fallback
}

let request = null
if (arg('request')) {
  const decoded = decodeRequestCode(arg('request'))
  if (!decoded.ok) {
    console.error(`Kode permintaan tidak valid: ${decoded.error}`)
    process.exit(1)
  }
  request = decoded.request
  console.error(`Permintaan: ${request.reason} · pemegang ${request.licensee ?? '-'} · edisi ${request.edition ?? '-'} · HWID ${request.hwid.slice(0, 12)}…`)
}
const hwid = arg('hwid', request?.hwid)
const expires = arg('expires', request?.previousExpiresAt ? String(request.previousExpiresAt) : undefined)
if (!hwid || !expires) {
  console.error('Wajib: --hwid <hex dari perangkat pelanggan> --expires <ISO date / unix>')
  process.exit(1)
}
let privateKey = process.env.LICENSE_PRIVATE_KEY_B64URL
if (!privateKey && process.env.LICENSE_PRIVATE_KEY_FILE) {
  privateKey = readFileSync(process.env.LICENSE_PRIVATE_KEY_FILE, 'utf8').trim()
}
if (!privateKey) {
  console.error('Private key tidak ditemukan. Set LICENSE_PRIVATE_KEY_FILE atau LICENSE_PRIVATE_KEY_B64URL (lokal saja!).')
  process.exit(1)
}

const key = signLicense(
  {
    product: arg('product', 'offline-app-starter'),
    hwid,
    expiresAt: /^\d+$/.test(expires) ? Number(expires) : expires,
    features: (arg('features', (request?.features ?? []).join(',')) ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    edition: arg('edition', request?.edition),
    licensee: arg('licensee', request?.licensee),
  },
  privateKey,
)
console.log(key)
