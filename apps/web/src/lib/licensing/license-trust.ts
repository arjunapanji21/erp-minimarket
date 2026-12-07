/**
 * Pure licence trust rules (no storage, no React) so they can be unit-tested:
 *
 * A. `checkMasterLicensePublish` — the master only publishes `license_status` when the HWID comes
 *    from the real machine id (not the web-dev fallback) and the LIC1 key, if any, is signed for
 *    this product AND this HWID. A refused publish leaves the last good row on the server.
 *
 * B. `resolveStickyLicense` — a slave keeps the last VERIFIED master licence (key + master HWID).
 *    A broken, missing or unreachable `license_status` row cannot drop it back to the trial; only
 *    a newer signed key replaces it (an expired signed key = revocation). The kept key is fully
 *    re-verified (signature, product, HWID, expiry) on every evaluation, lifetime keys included.
 */
import {
  unsafeParsePayload,
  verifyLicense,
  type LicenseFailureReason,
  type LicensePayload,
} from "@starter/license-core"

export type VerifyContext = {
  publicKey: string
  product: string
  /** Unix seconds. */
  now?: number
}

/* ── A. Master publish guard ─────────────────────────────────────────── */

export type PublishDevice = { hwid: string; isSecureSource: boolean }

export type PublishRefusal =
  | "insecure-hwid"
  | "hwid-missing"
  | Exclude<LicenseFailureReason, "expired" | "clock-rollback">

export type PublishCheck = { ok: true } | { ok: false; reason: PublishRefusal; message: string }

const PUBLISH_MESSAGES: Record<PublishRefusal, string> = {
  "insecure-hwid":
    "ID perangkat master tidak terbaca dari Windows (memakai ID cadangan). Status lisensi tidak dikirim ke kasir; tutup lalu buka lagi aplikasi master.",
  "hwid-missing": "ID perangkat master kosong. Status lisensi tidak dikirim ke kasir.",
  "hwid-mismatch":
    "Kunci lisensi tersimpan bukan untuk PC master ini (HWID berbeda). Status lisensi tidak dikirim ke kasir agar lisensi kasir tetap aman.",
  "bad-signature": "Tanda tangan kunci lisensi tidak sah. Status lisensi tidak dikirim ke kasir.",
  "product-mismatch": "Kunci lisensi untuk produk lain. Status lisensi tidak dikirim ke kasir.",
  malformed: "Format kunci lisensi rusak. Status lisensi tidak dikirim ke kasir.",
  "unsupported-version": "Versi kunci lisensi tidak didukung. Status lisensi tidak dikirim ke kasir.",
}

export function publishRefusalMessage(reason: PublishRefusal): string {
  return PUBLISH_MESSAGES[reason]
}

/**
 * Decide whether the master may publish `{ hwid, licenseKey }`. `tauri` = running in the desktop
 * shell, where an insecure (fallback) HWID always means the machine id could not be read.
 * An expired but genuinely signed key may still be published: it is a signed status, not damage.
 */
export function checkMasterLicensePublish(input: {
  device: PublishDevice
  licenseKey: string | null
  tauri: boolean
  ctx: VerifyContext | null
}): PublishCheck {
  const hwid = input.device.hwid.trim()
  const refuse = (reason: PublishRefusal): PublishCheck => ({
    ok: false,
    reason,
    message: publishRefusalMessage(reason),
  })
  if (!hwid) return refuse("hwid-missing")
  if (input.tauri && !input.device.isSecureSource) return refuse("insecure-hwid")
  const key = input.licenseKey?.trim() ?? ""
  if (!key || !input.ctx) return { ok: true }
  const result = verifyLicense(key, {
    publicKey: input.ctx.publicKey,
    hwid,
    product: input.ctx.product,
    now: input.ctx.now,
  })
  if (result.valid || result.reason === "expired") return { ok: true }
  if (result.reason === "clock-rollback") return { ok: true }
  return refuse(result.reason)
}

/* ── B. Slave sticky licence ─────────────────────────────────────────── */

export type VerifiedLicenseRecord = {
  licenseKey: string
  /** HWID of the master the key was verified against (the key's own HWID). */
  hwid: string
  /** `issuedAt` of the key (unix seconds) — orders signed statuses. */
  issuedAt: number
  /** When this device first verified it (unix seconds). */
  verifiedAt: number
}

export type LicenseCandidate = { licenseKey: string | null; hwid: string | null } | null

export type StickyResult =
  | {
      valid: true
      payload: LicensePayload
      licenseKey: string
      hwid: string
      source: "incoming" | "stored"
    }
  | { valid: false; reason: LicenseFailureReason | "not-found" }

export type StickyResolution = {
  result: StickyResult
  /** Record to save; absent = keep what is stored. */
  persist?: VerifiedLicenseRecord
}

export function parseVerifiedLicenseRecord(raw: unknown): VerifiedLicenseRecord | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  const licenseKey = typeof r.licenseKey === "string" ? r.licenseKey.trim() : ""
  const hwid = typeof r.hwid === "string" ? r.hwid.trim() : ""
  const issuedAt = Number(r.issuedAt)
  const verifiedAt = Number(r.verifiedAt)
  if (!licenseKey || !hwid || !Number.isFinite(issuedAt) || !Number.isFinite(verifiedAt)) return null
  return { licenseKey, hwid, issuedAt, verifiedAt }
}

/**
 * Pick the licence a slave should trust.
 * 1. An incoming key that is genuinely signed for the incoming HWID and at least as new as the
 *    kept one wins — valid → licensed and kept; expired → the signed revocation/expiry is kept.
 * 2. Otherwise (no row, broken row, foreign HWID, bad signature, older key) the kept record
 *    decides, re-verified now against its own HWID.
 */
export function resolveStickyLicense(input: {
  incoming: LicenseCandidate
  stored: VerifiedLicenseRecord | null
  ctx: VerifyContext
}): StickyResolution {
  const now = input.ctx.now ?? Math.floor(Date.now() / 1000)
  const verify = (licenseKey: string, hwid: string) =>
    verifyLicense(licenseKey, {
      publicKey: input.ctx.publicKey,
      hwid,
      product: input.ctx.product,
      now,
    })
  const stored = input.stored
  const incomingKey = input.incoming?.licenseKey?.trim() ?? ""
  const incomingHwid = input.incoming?.hwid?.trim() ?? ""
  const incoming = incomingKey && incomingHwid ? verify(incomingKey, incomingHwid) : null

  if (incoming && (incoming.valid || incoming.reason === "expired")) {
    const issuedAt = incoming.valid
      ? incoming.payload.issuedAt
      : (unsafeParsePayload(incomingKey)?.issuedAt ?? 0)
    if (!stored || issuedAt >= stored.issuedAt) {
      const same = stored && stored.licenseKey === incomingKey && stored.hwid === incomingHwid
      const persist = same
        ? undefined
        : { licenseKey: incomingKey, hwid: incomingHwid, issuedAt, verifiedAt: now }
      const result: StickyResult = incoming.valid
        ? {
            valid: true,
            payload: incoming.payload,
            licenseKey: incomingKey,
            hwid: incomingHwid,
            source: "incoming",
          }
        : { valid: false, reason: "expired" }
      return persist ? { result, persist } : { result }
    }
  }

  if (!stored) {
    if (incoming && !incoming.valid) return { result: { valid: false, reason: incoming.reason } }
    return { result: { valid: false, reason: "not-found" } }
  }
  const kept = verify(stored.licenseKey, stored.hwid)
  if (!kept.valid) return { result: { valid: false, reason: kept.reason } }
  return {
    result: {
      valid: true,
      payload: kept.payload,
      licenseKey: stored.licenseKey,
      hwid: stored.hwid,
      source: "stored",
    },
  }
}
