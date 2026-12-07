/**
 * Entitlements: silent trial 30 hari + batas outlet + mode baca.
 * Jangan tampilkan teks "trial" di UI — hanya batasi fitur secara diam-diam.
 */

import {
  getLicenseStatus,
  verifyLicense,
  type LicensePayload,
  type LicenseStatus,
} from "@starter/license-core"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import {
  isLicenseConfigured,
  LICENSE_PRODUCT_ID,
  LICENSE_PUBLIC_KEY_B64URL,
} from "./config"

import { TRIAL_STARTED_KEY } from "./entitlements-keys"
import {
  hasEverVerifiedMasterLicense,
  readMasterLicenseStatus,
  resolveSlaveMasterLicense,
} from "./master-license"

export { TRIAL_STARTED_KEY }
export const TRIAL_DAYS = 30
/** Feature lisensi yang mengizinkan lebih dari 1 outlet. */
export const MULTI_OUTLET_FEATURE = "multi-outlet"

export type LicenseAccessMode = "full" | "readonly"

export type LicenseEntitlements = {
  mode: LicenseAccessMode
  canAddOutlet: boolean
  maxOutlets: number
  isLicensed: boolean
  /** Ada kunci valid (tidak expired). */
  hasValidLicense: boolean
  status: LicenseStatus | null
  payload: LicensePayload | null
  /** Sisa hari jendela diam tanpa kunci; null jika sudah berlisensi. */
  trialDaysRemaining: number | null
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000)
}

/** Catat awal masa diam (setup / boot pertama). Idempotent. */
export function ensureTrialStarted(at = new Date()): number {
  try {
    const existing = localStorage.getItem(TRIAL_STARTED_KEY)
    if (existing) {
      const n = Number(existing)
      if (Number.isFinite(n) && n > 0) return n
    }
    const sec = Math.floor(at.getTime() / 1000)
    localStorage.setItem(TRIAL_STARTED_KEY, String(sec))
    return sec
  } catch {
    return Math.floor(at.getTime() / 1000)
  }
}

export function getTrialStartedAt(): number | null {
  try {
    const raw = localStorage.getItem(TRIAL_STARTED_KEY)
    if (!raw) return null
    const n = Number(raw)
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

/** True selama jendela 30 hari sejak first-run (tanpa menyebut trial di UI). */
export function isWithinSilentWindow(now = nowSec()): boolean {
  const started = getTrialStartedAt() ?? ensureTrialStarted()
  return now < started + TRIAL_DAYS * 86_400
}

function editionAllowsMultiOutlet(edition: string | undefined): boolean {
  if (!edition) return false
  const e = edition.trim().toLowerCase()
  if (!e) return false
  if (/(single|starter|basic|solo)/.test(e)) return false
  return /(multi|pro|enterprise|unlimited|business)/.test(e)
}

export function payloadAllowsMultiOutlet(payload: LicensePayload | null): boolean {
  if (!payload) return false
  if (payload.features.includes(MULTI_OUTLET_FEATURE)) return true
  return editionAllowsMultiOutlet(payload.edition)
}

function readStoredLicenseKey(): string | null {
  try {
    return localStorage.getItem("starter.license.key")
  } catch {
    return null
  }
}

/**
 * Verifikasi sinkron kunci tersimpan (jika public key terkonfigurasi).
 * Tanpa public key → anggap tidak berlisensi (mode silent window / readonly).
 */
export function readVerifiedLicense(hwid: string | null): {
  payload: LicensePayload | null
  status: LicenseStatus | null
} {
  if (!isLicenseConfigured()) return { payload: null, status: null }
  // Slave: kunci master terhadap HWID master (B08), lengket ke lisensi terverifikasi terakhir.
  if (isLanSlaveDevice()) {
    const sticky = resolveSlaveMasterLicense()
    if (sticky.valid) return { payload: sticky.payload, status: getLicenseStatus(sticky.payload) }
    // Pernah valid / status bertanda tangan dari master → jangan pakai kunci lain.
    if (sticky.reason !== "not-found") return { payload: null, status: null }
  }
  if (!hwid) return { payload: null, status: null }
  const key = readStoredLicenseKey()
  if (!key) return { payload: null, status: null }
  const result = verifyLicense(key, {
    publicKey: LICENSE_PUBLIC_KEY_B64URL,
    hwid,
    product: LICENSE_PRODUCT_ID,
  })
  if (!result.valid) return { payload: null, status: null }
  return {
    payload: result.payload,
    status: getLicenseStatus(result.payload),
  }
}

export function resolveEntitlements(input: {
  hwid: string | null
  /** Hasil hook bila sudah licensed; override verifikasi sinkron. */
  licensedPayload?: LicensePayload | null
  licensedStatus?: LicenseStatus | null
}): LicenseEntitlements {
  ensureTrialStarted()

  let payload = input.licensedPayload ?? null
  let status = input.licensedStatus ?? null
  if (!payload || !status?.isLicensed) {
    const verified = readVerifiedLicense(input.hwid)
    payload = verified.payload
    status = verified.status
  }

  const hasValidLicense = Boolean(status?.isLicensed && payload)
  const multi = payloadAllowsMultiOutlet(payload)
  const canAddOutlet = hasValidLicense && multi
  const maxOutlets = canAddOutlet ? Number.POSITIVE_INFINITY : 1

  const slave = isLanSlaveDevice()
  const master = slave ? readMasterLicenseStatus() : null
  // B: begitu slave pernah memverifikasi lisensi master, masa uji tidak berlaku lagi di sini —
  // hanya lisensi bertanda tangan (valid / dicabut / kedaluwarsa) yang menentukan.
  const trialRetired = slave && hasEverVerifiedMasterLicense()
  // Slave mengikuti masa diam master; sebelum pernah sync, pakai jendela lokal.
  const started = master?.trialStartedAt ?? getTrialStartedAt() ?? ensureTrialStarted()
  const trialEnds = started + TRIAL_DAYS * 86_400
  const trialDaysRemaining = hasValidLicense || trialRetired
    ? null
    : Math.max(0, Math.ceil((trialEnds - nowSec()) / 86_400))

  // Tanpa public key (dev lokal): jangan kunci readonly agar developer tidak terkunci.
  // Build produksi (.env.production) menanam public key → trial 30 hari lalu readonly
  // sampai kunci LIC1… diaktifkan (menghapus trial / mengisi edisi+expiry dari payload).
  // Slave LAN: ikuti lisensi/masa diam master (ADR-008, B08) — tidak punya trial sendiri.
  let mode: LicenseAccessMode = "full"
  if (isLicenseConfigured()) {
    if (hasValidLicense) mode = "full"
    else if (!trialRetired && nowSec() < trialEnds) mode = "full"
    else mode = "readonly"
  }

  return {
    mode,
    canAddOutlet,
    maxOutlets,
    isLicensed: hasValidLicense,
    hasValidLicense,
    status: hasValidLicense ? status : null,
    payload: hasValidLicense ? payload : null,
    trialDaysRemaining,
  }
}
