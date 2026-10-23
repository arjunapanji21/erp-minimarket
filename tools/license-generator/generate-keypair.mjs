#!/usr/bin/env node
/**
 * ⚠️ VENDOR-ONLY TOOL — JANGAN BUNDLING KE CLIENT, JANGAN COMMIT PRIVATE KEY.
 * Generate keypair Ed25519. Private key ditulis ke file lokal (gitignored)
 * atau stdout HANYA bila --print-private diberikan secara eksplisit.
 * Usage: node tools/license-generator/generate-keypair.mjs [--out .license-keys/dev] [--print-private]
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { generateKeyPair } from '../../packages/license-core/src/vendor.ts'

const args = process.argv.slice(2)
const outIdx = args.indexOf('--out')
const outDir = outIdx >= 0 ? args[outIdx + 1] : '.license-keys'
const kp = generateKeyPair()

mkdirSync(outDir, { recursive: true })
const pubPath = path.join(outDir, 'public-key.txt')
const privPath = path.join(outDir, 'private-key.txt')
writeFileSync(pubPath, kp.publicKeyB64Url + '\n', 'utf8')
writeFileSync(privPath, kp.privateKeyB64Url + '\n', { encoding: 'utf8', mode: 0o600 })

console.log(`Public key  → ${pubPath}\n  ${kp.publicKeyB64Url}`)
console.log(`Private key → ${privPath} (mode 0600, gitignored — SIMPAN DI SECRET MANAGER, jangan commit/chat/email)`)
if (args.includes('--print-private')) console.log(`Private key (stdout diminta eksplisit): ${kp.privateKeyB64Url}`)
console.log('\nSet di client (env, BUKAN hardcoded berkomitmen produksi):')
console.log(`  VITE_LICENSE_PUBLIC_KEY_B64URL=${kp.publicKeyB64Url}`)
