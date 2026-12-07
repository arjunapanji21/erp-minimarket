/**
 * Lisensi mengikuti master (ADR-008, B08): kunci LIC1 terikat HWID PC master.
 * Master menerbitkan status lisensinya ke koleksi `license_status` (hanya
 * master yang boleh menulis); slave memverifikasi kunci itu dengan public key
 * terhadap HWID master, atau mengikuti masa diam (silent window) master.
 * Slave tidak lagi punya trial 30 hari sendiri.
 */
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { isLicenseConfigured, LICENSE_PRODUCT_ID, LICENSE_PUBLIC_KEY_B64URL } from "./config"
import { TRIAL_STARTED_KEY } from "./entitlements-keys"
import {
  checkMasterLicensePublish,
  parseVerifiedLicenseRecord,
  resolveStickyLicense,
  type StickyResult,
  type VerifiedLicenseRecord,
} from "./license-trust"

export const MASTER_LICENSE_STATUS_KEY = "starter.license.master-status"
const LICENSE_KEY_STORAGE = "starter.license.key"
/** Slave: last master licence verified on this device (see license-trust.ts, B). */
export const LAST_VERIFIED_LICENSE_KEY = "starter.license.last-verified"
/** Master: last refused publish (diagnostics for the operator / support bundle). */
export const PUBLISH_REFUSED_KEY = "starter.license.publish-refused"

export type MasterLicenseStatus = {
  hwid: string
  licenseKey: string | null
  trialStartedAt: number | null
  publishedAt: string
}

export function readMasterLicenseStatus(): MasterLicenseStatus | null {
  try {
    const raw = localStorage.getItem(MASTER_LICENSE_STATUS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<MasterLicenseStatus> | null
    if (!parsed || typeof parsed.hwid !== "string" || !parsed.hwid) return null
    const trial = Number(parsed.trialStartedAt)
    return {
      hwid: parsed.hwid,
      licenseKey: typeof parsed.licenseKey === "string" && parsed.licenseKey ? parsed.licenseKey : null,
      trialStartedAt: Number.isFinite(trial) && trial > 0 ? trial : null,
      publishedAt: typeof parsed.publishedAt === "string" ? parsed.publishedAt : "",
    }
  } catch {
    return null
  }
}

let warnedFallback = ""

export function readLastVerifiedLicense(): VerifiedLicenseRecord | null {
  try {
    const raw = localStorage.getItem(LAST_VERIFIED_LICENSE_KEY)
    return raw ? parseVerifiedLicenseRecord(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

/** True once this slave has verified a master licence (trial no longer applies here). */
export function hasEverVerifiedMasterLicense(): boolean {
  return readLastVerifiedLicense() !== null
}

/**
 * Slave: licence to trust right now — the published master row when it verifies, otherwise the
 * last verified one kept on this device (re-verified each call). Persists a newer signed status.
 */
export function resolveSlaveMasterLicense(now = Math.floor(Date.now() / 1000)): StickyResult {
  if (!isLicenseConfigured()) return { valid: false, reason: "not-found" }
  const master = readMasterLicenseStatus()
  const resolution = resolveStickyLicense({
    incoming: master ? { licenseKey: master.licenseKey, hwid: master.hwid } : null,
    stored: readLastVerifiedLicense(),
    ctx: { publicKey: LICENSE_PUBLIC_KEY_B64URL, product: LICENSE_PRODUCT_ID, now },
  })
  if (resolution.persist) {
    try {
      localStorage.setItem(LAST_VERIFIED_LICENSE_KEY, JSON.stringify(resolution.persist))
    } catch {
      /* storage penuh/terkunci — dicoba lagi di evaluasi berikutnya */
    }
  }
  const fallbackMark = master ? `${master.hwid}|${master.publishedAt}` : ""
  if (resolution.result.valid && resolution.result.source === "stored" && master && warnedFallback !== fallbackMark) {
    warnedFallback = fallbackMark
    console.warn(
      "[licensing] Status lisensi dari master tidak lolos verifikasi; kasir memakai lisensi terverifikasi terakhir.",
    )
  }
  return resolution.result
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

/** Master: terbitkan HWID + kunci + awal masa diam agar slave mengikuti. */
export async function publishMasterLicenseStatus(): Promise<void> {
  if (isLanSlaveDevice()) return
  try {
    const { getDeviceHwid } = await import("./device")
    const device = await getDeviceHwid()
    const licenseKey = localStorage.getItem(LICENSE_KEY_STORAGE)
    // A: never publish a fallback HWID or a key that is not signed for this machine.
    const check = checkMasterLicensePublish({
      device,
      licenseKey,
      tauri: isTauriRuntime(),
      ctx: isLicenseConfigured()
        ? { publicKey: LICENSE_PUBLIC_KEY_B64URL, product: LICENSE_PRODUCT_ID }
        : null,
    })
    if (!check.ok) {
      console.warn(`[licensing] Publikasi license_status ditolak (${check.reason}): ${check.message}`)
      try {
        localStorage.setItem(
          PUBLISH_REFUSED_KEY,
          JSON.stringify({ at: new Date().toISOString(), reason: check.reason, message: check.message }),
        )
      } catch {
        /* ignore */
      }
      return
    }
    try {
      localStorage.removeItem(PUBLISH_REFUSED_KEY)
    } catch {
      /* ignore */
    }
    const trialRaw = Number(localStorage.getItem(TRIAL_STARTED_KEY))
    const next: MasterLicenseStatus = {
      hwid: device.hwid,
      licenseKey,
      trialStartedAt: Number.isFinite(trialRaw) && trialRaw > 0 ? trialRaw : null,
      publishedAt: new Date().toISOString(),
    }
    const prev = readMasterLicenseStatus()
    if (
      prev &&
      prev.hwid === next.hwid &&
      prev.licenseKey === next.licenseKey &&
      prev.trialStartedAt === next.trialStartedAt
    ) {
      return
    }
    localStorage.setItem(MASTER_LICENSE_STATUS_KEY, JSON.stringify(next))
    const { bindingByStorageKey, scheduleBindingSync } = await import("@/lib/business-collections")
    const binding = bindingByStorageKey(MASTER_LICENSE_STATUS_KEY)
    if (binding) scheduleBindingSync(binding, next)
  } catch {
    /* best-effort; dicoba lagi saat boot berikutnya / aktivasi */
  }
}
