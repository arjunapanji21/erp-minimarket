/**
 * A (master publish guard) + B (slave sticky licence). Jalankan: node scripts/license-trust-self-check.ts
 * Replays the 6 Dec 2026 incident: the master row briefly carried the web-dev fallback HWID.
 */
import assert from "node:assert/strict"
import { LICENSE_PRODUCT_ID, normalizeHwid, normalizeRawMachineId } from "@starter/license-core"
import { generateKeyPair, signLicense } from "@starter/license-core/vendor"
import {
  checkMasterLicensePublish,
  parseVerifiedLicenseRecord,
  resolveStickyLicense,
  type VerifiedLicenseRecord,
} from "../src/lib/licensing/license-trust.ts"

const DAY = 86_400
const NOW = Math.floor(Date.now() / 1000)
const vendor = generateKeyPair()
const attacker = generateKeyPair()
const ctx = { publicKey: vendor.publicKeyB64Url, product: LICENSE_PRODUCT_ID, now: NOW }

const MASTER = await normalizeHwid(normalizeRawMachineId("11111111-2222-3333-4444-555555555555", "DESKTOP"))
const FALLBACK = await normalizeHwid(normalizeRawMachineId("starter-web-dev-device-v1", "WEBDEV"))
const OTHER_PC = await normalizeHwid(normalizeRawMachineId("99999999-2222-3333-4444-555555555555", "DESKTOP"))

const key = (opts: { hwid?: string; issuedAt?: number; expiresAt?: number; signer?: string } = {}) =>
  signLicense(
    {
      product: LICENSE_PRODUCT_ID,
      hwid: opts.hwid ?? MASTER,
      issuedAt: opts.issuedAt ?? NOW - 10 * DAY,
      expiresAt: opts.expiresAt ?? Date.UTC(2099, 11, 31) / 1000, // lifetime
      features: ["pos"],
      edition: "Pro",
    },
    opts.signer ?? vendor.privateKeyB64Url,
  )
const lifetime = key()

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
}

/* ── (1) A: publication refused when the HWID does not match ─────────── */
ok("publish: key + own secure HWID is allowed", () => {
  const r = checkMasterLicensePublish({ device: { hwid: MASTER, isSecureSource: true }, licenseKey: lifetime, tauri: true, ctx })
  assert.equal(r.ok, true)
})
ok("publish: fallback HWID in the desktop app is refused (incident 6 Dec)", () => {
  const r = checkMasterLicensePublish({ device: { hwid: FALLBACK, isSecureSource: false }, licenseKey: lifetime, tauri: true, ctx })
  assert.equal(r.ok, false)
  assert.equal(!r.ok && r.reason, "insecure-hwid")
  assert.match(!r.ok ? r.message : "", /tidak dikirim ke kasir/)
})
ok("publish: key issued for another HWID is refused (hwid-mismatch)", () => {
  const r = checkMasterLicensePublish({ device: { hwid: OTHER_PC, isSecureSource: true }, licenseKey: lifetime, tauri: true, ctx })
  assert.equal(!r.ok && r.reason, "hwid-mismatch")
})
ok("publish: key signed by a foreign private key is refused", () => {
  const forged = key({ signer: attacker.privateKeyB64Url })
  const r = checkMasterLicensePublish({ device: { hwid: MASTER, isSecureSource: true }, licenseKey: forged, tauri: true, ctx })
  assert.equal(!r.ok && r.reason, "bad-signature")
})
ok("publish: expired but signed key is a signed status and may be published", () => {
  const expired = key({ issuedAt: NOW - 400 * DAY, expiresAt: NOW - DAY })
  const r = checkMasterLicensePublish({ device: { hwid: MASTER, isSecureSource: true }, licenseKey: expired, tauri: true, ctx })
  assert.equal(r.ok, true)
})
ok("publish: no key (trial) with a secure HWID is allowed", () => {
  assert.equal(checkMasterLicensePublish({ device: { hwid: MASTER, isSecureSource: true }, licenseKey: null, tauri: true, ctx }).ok, true)
})
ok("publish: browser dev build (not Tauri) keeps working with the dev id", () => {
  assert.equal(checkMasterLicensePublish({ device: { hwid: FALLBACK, isSecureSource: false }, licenseKey: null, tauri: false, ctx: null }).ok, true)
})

/* ── (2) B: once valid, the slave stays licensed without the master ──── */
let stored: VerifiedLicenseRecord | null = null
const step = (incoming: { licenseKey: string | null; hwid: string | null } | null, at = NOW) => {
  const res = resolveStickyLicense({ incoming, stored, ctx: { ...ctx, now: at } })
  if (res.persist) stored = res.persist
  return res
}
ok("sticky: first valid master row is verified and kept", () => {
  const r = step({ licenseKey: lifetime, hwid: MASTER })
  assert.equal(r.result.valid, true)
  assert.equal(r.result.valid && r.result.source, "incoming")
  assert.ok(stored && stored.licenseKey === lifetime && stored.hwid === MASTER)
  assert.deepEqual(parseVerifiedLicenseRecord(JSON.parse(JSON.stringify(stored))), stored)
})
ok("sticky: no master row at all (offline / never synced again) → still licensed", () => {
  const r = step(null, NOW + 90 * DAY)
  assert.equal(r.result.valid, true)
  assert.equal(r.result.valid && r.result.source, "stored")
})
ok("sticky: master row without key → still licensed (deleting is not revoking)", () => {
  const r = step({ licenseKey: null, hwid: MASTER })
  assert.equal(r.result.valid, true)
})

/* ── (3) B: lifetime stays valid when the next row is broken ─────────── */
ok("sticky: incident row (same key, fallback HWID) → kept lifetime licence, not trial", () => {
  const r = step({ licenseKey: lifetime, hwid: FALLBACK })
  assert.equal(r.result.valid, true)
  assert.equal(r.result.valid && r.result.hwid, MASTER)
  assert.equal(r.persist, undefined, "broken row never replaces the kept licence")
})
ok("sticky: malformed / foreign-signed rows do not replace it", () => {
  assert.equal(step({ licenseKey: "LIC1.rusak.rusak", hwid: MASTER }).result.valid, true)
  assert.equal(step({ licenseKey: key({ signer: attacker.privateKeyB64Url, issuedAt: NOW }), hwid: MASTER }).result.valid, true)
  assert.equal(stored?.licenseKey, lifetime)
})
ok("sticky: the kept lifetime key is re-verified every time (tampered record fails)", () => {
  const tampered = { ...(stored as VerifiedLicenseRecord), hwid: OTHER_PC }
  const r = resolveStickyLicense({ incoming: null, stored: tampered, ctx })
  assert.equal(r.result.valid, false)
  assert.equal(!r.result.valid && r.result.reason, "hwid-mismatch")
  const otherKeyPair = resolveStickyLicense({ incoming: null, stored, ctx: { ...ctx, publicKey: attacker.publicKeyB64Url } })
  assert.equal(otherKeyPair.result.valid, false, "signature checked against the configured public key")
})
ok("sticky: never verified + broken row → not licensed (trial rules unchanged)", () => {
  const r = resolveStickyLicense({ incoming: { licenseKey: lifetime, hwid: FALLBACK }, stored: null, ctx })
  assert.equal(!r.result.valid && r.result.reason, "hwid-mismatch")
  const none = resolveStickyLicense({ incoming: null, stored: null, ctx })
  assert.equal(!none.result.valid && none.result.reason, "not-found")
})

/* ── (4) Revocation only through a signed status ─────────────────────── */
ok("revoke: newer signed expired key replaces the kept licence and locks", () => {
  const revoked = key({ issuedAt: NOW - DAY, expiresAt: NOW - 60 })
  const r = step({ licenseKey: revoked, hwid: MASTER })
  assert.equal(!r.result.valid && r.result.reason, "expired")
  assert.equal(stored?.licenseKey, revoked)
  assert.equal(step(null).result.valid, false, "stays revoked offline")
})
ok("revoke: replaying the older lifetime row cannot undo the revocation", () => {
  const r = step({ licenseKey: lifetime, hwid: MASTER })
  assert.equal(r.result.valid, false)
  assert.notEqual(stored?.licenseKey, lifetime)
})
ok("renew: a newer valid signed key (e.g. new master PC) is accepted", () => {
  const renewed = key({ hwid: OTHER_PC, issuedAt: NOW })
  const r = step({ licenseKey: renewed, hwid: OTHER_PC })
  assert.equal(r.result.valid, true)
  assert.equal(stored?.hwid, OTHER_PC)
})

console.log(`license-trust self-check: ${n} lulus`)
