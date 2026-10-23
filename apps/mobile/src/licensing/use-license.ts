import { useCallback, useEffect, useState } from 'react'
import {
  checkClockRollback,
  getLicenseStatus,
  nextLastSeenAt,
  verifyLicense,
  type LicenseFailureReason,
  type LicensePayload,
  type LicenseStatus,
} from '@starter/license-core'
import { isLicenseEnforced, LICENSE_PRODUCT_ID, LICENSE_PUBLIC_KEY_B64URL } from './config'
import { getDeviceHwid, type DeviceHwid } from './device'
import { secureLicenseStorage } from './storage'

export type LicenseState =
  | { phase: 'loading' }
  | { phase: 'not-configured'; device: DeviceHwid | null }
  | { phase: 'licensed'; device: DeviceHwid; payload: LicensePayload; status: LicenseStatus }
  | { phase: 'unlicensed'; device: DeviceHwid | null; reason: LicenseFailureReason | 'not-found' | 'device-error' }

export function useLicense() {
  const [state, setState] = useState<LicenseState>({ phase: 'loading' })
  const [verifying, setVerifying] = useState(false)
  const enforced = isLicenseEnforced()

  const evaluate = useCallback(
    async (storedKey: string | null): Promise<LicenseState> => {
      let device: DeviceHwid
      try {
        device = await getDeviceHwid()
      } catch {
        return { phase: 'unlicensed', device: null, reason: 'device-error' }
      }
      if (!enforced) return { phase: 'not-configured', device }
      if (!storedKey) return { phase: 'unlicensed', device, reason: 'not-found' }
      const now = Math.floor(Date.now() / 1000)
      const lastSeen = await secureLicenseStorage.getLastSeenAt()
      if (!checkClockRollback(lastSeen, now).ok) {
        return { phase: 'unlicensed', device, reason: 'clock-rollback' }
      }
      const result = verifyLicense(storedKey, {
        publicKey: LICENSE_PUBLIC_KEY_B64URL,
        hwid: device.hwid,
        product: LICENSE_PRODUCT_ID,
        now,
      })
      if (!result.valid) return { phase: 'unlicensed', device, reason: result.reason }
      await secureLicenseStorage.setLastSeenAt(nextLastSeenAt(lastSeen, now))
      return { phase: 'licensed', device, payload: result.payload, status: getLicenseStatus(result.payload, now) }
    },
    [enforced],
  )

  const refresh = useCallback(async () => {
    setState(await evaluate(await secureLicenseStorage.getLicenseKey()))
  }, [evaluate])

  useEffect(() => {
    void refresh()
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
        await secureLicenseStorage.setLicenseKey(key.trim())
        setState(await evaluate(key.trim()))
        return { ok: true as const }
      } finally {
        setVerifying(false)
      }
    },
    [evaluate],
  )

  const deactivate = useCallback(async () => {
    await secureLicenseStorage.clearLicenseKey()
    await refresh()
  }, [refresh])

  return { state, enforced, activate, deactivate, refresh, verifying }
}
