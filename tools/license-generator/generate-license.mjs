#!/usr/bin/env node
/**
 * ⚠️ VENDOR-ONLY TOOL — private key dibaca dari env/file lokal gitignored, TIDAK PERNAH dari argumen commit.
 * Usage:
 *   LICENSE_PRIVATE_KEY_FILE=.license-keys/private-key.txt \
 *   node tools/license-generator/generate-license.mjs --hwid <HWID_HEX> --expires 2027-12-31 \
 *     [--product offline-app-starter] [--features pos,inventory,finance] [--edition Pro] [--licensee "PT X"]
 * Alternatif env: LICENSE_PRIVATE_KEY_B64URL=... (utamakan file/secret manager).
 */
import { readFileSync } from 'node:fs'
import { signLicense } from '../../packages/license-core/src/vendor.ts'

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : fallback
}

const hwid = arg('hwid')
const expires = arg('expires')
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
    features: (arg('features', '') ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    edition: arg('edition'),
    licensee: arg('licensee'),
  },
  privateKey,
)
console.log(key)
