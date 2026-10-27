/**
 * Lisensi mengikuti master (ADR-008, B08): kunci LIC1 terikat HWID PC master.
 * Master menerbitkan status lisensinya ke koleksi `license_status` (hanya
 * master yang boleh menulis); slave memverifikasi kunci itu dengan public key
 * terhadap HWID master, atau mengikuti masa diam (silent window) master.
 * Slave tidak lagi punya trial 30 hari sendiri.
 */
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { TRIAL_STARTED_KEY } from "./entitlements-keys"

export const MASTER_LICENSE_STATUS_KEY = "starter.license.master-status"
const LICENSE_KEY_STORAGE = "starter.license.key"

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

/** Master: terbitkan HWID + kunci + awal masa diam agar slave mengikuti. */
export async function publishMasterLicenseStatus(): Promise<void> {
  if (isLanSlaveDevice()) return
  try {
    const { getDeviceHwid } = await import("./device")
    const device = await getDeviceHwid()
    const trialRaw = Number(localStorage.getItem(TRIAL_STARTED_KEY))
    const next: MasterLicenseStatus = {
      hwid: device.hwid,
      licenseKey: localStorage.getItem(LICENSE_KEY_STORAGE),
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
