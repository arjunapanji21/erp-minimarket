import { useCallback, useEffect, useRef, useState } from 'react'
import {
  checkClockRollback,
  getLicenseStatus,
  nextLastSeenAt,
  verifyLicense,
  type LicenseFailureReason,
  type LicensePayload,
  type LicenseStatus,
} from '@starter/license-core'
import {
  isLicenseConfigured,
  isLicenseEnforced,
  LICENSE_PRODUCT_ID,
  LICENSE_PUBLIC_KEY_B64URL,
} from './config'
import { getDeviceHwid, type DeviceHwid } from './device'
import { publishMasterLicenseStatus, resolveSlaveMasterLicense } from './master-license'
import { isLanSlaveDevice } from '@/lib/lan-role-store'
import { webLicenseStorage } from './storage'

export type LicenseState =
  | { phase: 'loading' }
  | { phase: 'not-configured'; device: DeviceHwid | null }
  | { phase: 'licensed'; device: DeviceHwid; payload: LicensePayload; status: LicenseStatus }
  | {
      phase: 'unlicensed'
      device: DeviceHwid | null
      reason: LicenseFailureReason | 'not-found' | 'device-error'
    }

export type UseLicense = {
  state: LicenseState
  enforced: boolean
  activate: (key: string) => Promise<{ ok: true } | { ok: false; reason: LicenseFailureReason }>
  deactivate: () => Promise<void>
  refresh: () => Promise<void>
  verifying: boolean
}

export function useLicense(): UseLicense {
  const [state, setState] = useState<LicenseState>({ phase: 'loading' })
  const [verifying, setVerifying] = useState(false)
  const warnedRef = useRef(false)
  const enforced = isLicenseEnforced()

  const evaluate = useCallback(async (storedKey: string | null): Promise<LicenseState> => {
    let device: DeviceHwid
    try {
      device = await getDeviceHwid()
    } catch {
      return { phase: 'unlicensed', device: null, reason: 'device-error' }
    }
    if (!isLicenseConfigured()) {
      if (!warnedRef.current) {
        warnedRef.current = true
        console.warn(
          '[licensing] Public key lisensi BELUM dikonfigurasi — soft trial/readonly tanpa verifikasi kunci. Lihat docs/licensing.md.',
        )
      }
      return { phase: 'not-configured', device }
    }

    if (!enforced && !warnedRef.current) {
      warnedRef.current = true
      console.warn(
        '[licensing] VITE_LICENSE_REQUIRED != true — soft gate (silent window + readonly), bukan hard lock.',
      )
    }

    // Slave: pakai kunci + HWID master (B08). Lengket: baris master yang rusak/hilang tidak
    // menjatuhkan kasir ke masa uji; lisensi terverifikasi terakhir dipakai (diverifikasi ulang).
    let verifyHwid = device.hwid
    if (isLanSlaveDevice()) {
      const sticky = resolveSlaveMasterLicense()
      if (sticky.valid) {
        storedKey = sticky.licenseKey
        verifyHwid = sticky.hwid
      } else if (sticky.reason !== 'not-found') {
        return { phase: 'unlicensed', device, reason: sticky.reason }
      }
    }

    if (!storedKey) return { phase: 'unlicensed', device, reason: 'not-found' }

    const now = Math.floor(Date.now() / 1000)
    const lastSeen = await webLicenseStorage.getLastSeenAt()
    const rollback = checkClockRollback(lastSeen, now)
    if (!rollback.ok) return { phase: 'unlicensed', device, reason: 'clock-rollback' }

    const result = verifyLicense(storedKey, {
      publicKey: LICENSE_PUBLIC_KEY_B64URL,
      hwid: verifyHwid,
      product: LICENSE_PRODUCT_ID,
      now,
    })
    if (!result.valid) return { phase: 'unlicensed', device, reason: result.reason }
    await webLicenseStorage.setLastSeenAt(nextLastSeenAt(lastSeen, now))
    return {
      phase: 'licensed',
      device,
      payload: result.payload,
      status: getLicenseStatus(result.payload, now),
    }
  }, [enforced])

  const refresh = useCallback(async () => {
    // Re-evaluate in the background: going back to 'loading' would unmount the whole route tree
    // (LicenseAccessProvider renders a placeholder), resetting forms mid-typing — e.g. the
    // pairing/login fields when the master license status hydrates (flaky e2e pairing, B9).
    // Only the first evaluation starts from 'loading' (initial state).
    setState(await evaluate(await webLicenseStorage.getLicenseKey()))
  }, [evaluate])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    const onChanged = () => {
      void refresh()
    }
    window.addEventListener("starter:license", onChanged)
    window.addEventListener("storage", onChanged)
    return () => {
      window.removeEventListener("starter:license", onChanged)
      window.removeEventListener("storage", onChanged)
    }
  }, [refresh])

  const activate = useCallback(
    async (key: string) => {
      setVerifying(true)
      try {
        const device = await getDeviceHwid()
        const result = verifyLicense(key, {
          publicKey: LICENSE_PUBLIC_KEY_B64URL,
          hwid: device.hwid,
          product: LICENSE_PRODUCT_ID,
        })
        if (!result.valid) return { ok: false as const, reason: result.reason }
        await webLicenseStorage.setLicenseKey(key.trim())
        await webLicenseStorage.setLastSeenAt(nextLastSeenAt(null))
        void publishMasterLicenseStatus()
        setState(await evaluate(key.trim()))
        try {
          window.dispatchEvent(new Event("starter:license"))
        } catch {
          /* ignore */
        }
        return { ok: true as const }
      } finally {
        setVerifying(false)
      }
    },
    [evaluate],
  )

  const deactivate = useCallback(async () => {
    await webLicenseStorage.clearLicenseKey()
    try {
      window.dispatchEvent(new Event("starter:license"))
    } catch {
      /* ignore */
    }
    await refresh()
  }, [refresh])

  return { state, enforced, activate, deactivate, refresh, verifying }
}
