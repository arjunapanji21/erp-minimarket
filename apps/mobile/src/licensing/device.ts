import { Platform } from 'react-native'
import * as Application from 'expo-application'
import { normalizeHwid, normalizeRawMachineId } from '@starter/license-core'

export type DeviceHwid = {
  hwid: string
  isSecureSource: boolean
  platformPrefix: 'ANDROID' | 'IOS' | 'MOBILE-DEV'
}

/**
 * HWID mobile (prefix platform lalu SHA-256 via normalizeHwid yang sama dgn core):
 * - Android: Application.getAndroidId() — berubah setelah factory reset / beda signing key.
 * - iOS: getIosIdForVendorAsync() (IDFV) — berubah bila SEMUA app vendor dihapus dari perangkat.
 * Expo Go / platform lain: raw id tidak tersedia → isSecureSource=false (dev saja).
 */
export async function getDeviceHwid(): Promise<DeviceHwid> {
  if (Platform.OS === 'android') {
    const raw = Application.getAndroidId()
    if (raw) {
      return {
        hwid: await normalizeHwid(normalizeRawMachineId(raw, 'ANDROID')),
        isSecureSource: true,
        platformPrefix: 'ANDROID',
      }
    }
  }
  if (Platform.OS === 'ios') {
    const raw = await Application.getIosIdForVendorAsync()
    if (raw) {
      return {
        hwid: await normalizeHwid(normalizeRawMachineId(raw, 'IOS')),
        isSecureSource: true,
        platformPrefix: 'IOS',
      }
    }
  }
  console.warn('[licensing] ID perangkat native tidak tersedia — memakai HWID dev (tidak aman).')
  return {
    hwid: await normalizeHwid(normalizeRawMachineId('starter-mobile-dev-device-v1', 'MOBILE-DEV')),
    isSecureSource: false,
    platformPrefix: 'MOBILE-DEV',
  }
}
