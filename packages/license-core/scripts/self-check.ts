/**
 * Self-check crypto (pengganti unit test — repo belum punya test runner).
 * Jalankan: pnpm --filter @starter/license-core test
 * Skenario: valid lolos · HWID beda gagal · expired gagal · tamper 1 char gagal
 *           · private key salah gagal · product beda gagal · malformed gagal
 */
import assert from 'node:assert/strict'
import { getLicenseStatus, normalizeHwid, verifyLicense } from '../src/index.ts'
import { generateKeyPair, signLicense } from '../src/vendor.ts'

const now = 1_800_000_000 // fixed clock agar deterministik
const kp = generateKeyPair()
const otherKp = generateKeyPair()
const hwid = await normalizeHwid('DESKTOP:TEST-MACHINE-001')
const otherHwid = await normalizeHwid('DESKTOP:TEST-MACHINE-999')
const base = { product: 'offline-app-starter', hwid, features: ['pos', 'inventory'], edition: 'Pro', licensee: 'PT Demo' }

let passed = 0
function check(name: string, fn: () => void) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

console.log('license-core self-check')

const validKey = signLicense({ ...base, issuedAt: now - 100, expiresAt: now + 86_400 * 30 }, kp.privateKeyB64Url)
check('key valid → lolos + status 30 hari', () => {
  const r = verifyLicense(validKey, { publicKey: kp.publicKeyB64Url, hwid, product: base.product, now })
  assert.equal(r.valid, true)
  if (r.valid) {
    const s = getLicenseStatus(r.payload, now)
    assert.equal(s.isLicensed, true)
    assert.equal(s.daysRemaining, 30)
    assert.deepEqual(s.features, ['pos', 'inventory'])
  }
})

check('HWID diganti → hwid-mismatch', () => {
  const r = verifyLicense(validKey, { publicKey: kp.publicKeyB64Url, hwid: otherHwid, product: base.product, now })
  assert.deepEqual(r, { valid: false, reason: 'hwid-mismatch' })
})

check('expiry lampau → expired', () => {
  const expiredKey = signLicense({ ...base, issuedAt: now - 90_000, expiresAt: now - 1 }, kp.privateKeyB64Url)
  const r = verifyLicense(expiredKey, { publicKey: kp.publicKeyB64Url, hwid, product: base.product, now })
  assert.deepEqual(r, { valid: false, reason: 'expired' })
})

check('signature di-tamper 1 char → bad-signature', () => {
  const parts = validKey.split('.')
  const sig = parts[2]!
  const tampered = `${parts[0]}.${parts[1]}.${sig[0] === 'A' ? 'B' : 'A'}${sig.slice(1)}`
  const r = verifyLicense(tampered, { publicKey: kp.publicKeyB64Url, hwid, product: base.product, now })
  assert.deepEqual(r, { valid: false, reason: 'bad-signature' })
})

check('payload di-tamper (features ditambah) → bad-signature', () => {
  const parts = validKey.split('.')
  const tampered = `${parts[0]}.${parts[1]!.slice(0, -2)}AA.${parts[2]}`
  const r = verifyLicense(tampered, { publicKey: kp.publicKeyB64Url, hwid, product: base.product, now })
  assert.equal(r.valid, false)
})

check('private key salah → bad-signature', () => {
  const forged = signLicense({ ...base, issuedAt: now - 100, expiresAt: now + 86_400 }, otherKp.privateKeyB64Url)
  const r = verifyLicense(forged, { publicKey: kp.publicKeyB64Url, hwid, product: base.product, now })
  assert.deepEqual(r, { valid: false, reason: 'bad-signature' })
})

check('product beda → product-mismatch', () => {
  const r = verifyLicense(validKey, { publicKey: kp.publicKeyB64Url, hwid, product: 'produk-lain', now })
  assert.deepEqual(r, { valid: false, reason: 'product-mismatch' })
})

check('malformed → malformed (kosong / acak / kepanjangan)', () => {
  for (const bad of ['', 'halo', 'LIC1.x', `LIC1.${'A'.repeat(5000)}.x`]) {
    assert.deepEqual(verifyLicense(bad, { publicKey: kp.publicKeyB64Url, hwid, product: base.product, now }), {
      valid: false,
      reason: 'malformed',
    })
  }
})

console.log(`\nSemua ${passed} skenario LOLOS. Contoh key valid:\n${validKey}`)
