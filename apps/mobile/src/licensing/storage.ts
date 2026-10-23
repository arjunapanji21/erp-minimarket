import * as SecureStore from 'expo-secure-store'
import { createKvLicenseStorage, createMemoryLicenseStorage, type LicenseStorage } from '@starter/license-core'

export const LICENSE_KEY_STORE_KEY = 'LICENSE_KEY'

/**
 * Penyimpanan aman: expo-secure-store (Keychain iOS / Keystore Android).
 * Fallback memory HANYA untuk dev bila SecureStore tidak tersedia (Expo Go
 * terbatas dsb.) — kunci hilang saat app ditutup dan console.warn ditampilkan;
 * JANGAN jadikan AsyncStorage plaintext sebagai fallback produksi. Bila butuh
 * fallback persisten di dev, bungkus AsyncStorage dengan enkripsi dan sadari
 * risikonya (root/jailbreak bisa membaca key dari storage aplikasi).
 */
let warnedFallback = false
const memoryFallback = createMemoryLicenseStorage()

export const secureLicenseStorage: LicenseStorage = createKvLicenseStorage(
  {
    async get(key) {
      try {
        return await SecureStore.getItemAsync(key)
      } catch {
        if (!warnedFallback) {
          warnedFallback = true
          console.warn('[licensing] SecureStore tidak tersedia — fallback memory (DEV saja).')
        }
        return memoryFallback.getLicenseKey()
      }
    },
    async set(key, value) {
      try {
        await SecureStore.setItemAsync(key, value)
      } catch {
        await memoryFallback.setLicenseKey(value)
      }
    },
    async remove(key) {
      try {
        await SecureStore.deleteItemAsync(key)
      } catch {
        await memoryFallback.clearLicenseKey()
      }
    },
  },
  // createKvLicenseStorage memakai suffix sendiri; key utama tetap terbaca sebagai starter.license.key.
  // Untuk akses manual/debug, LICENSE_KEY_STORE_KEY adalah nama konseptual key lisensi di SecureStore.
  'starter.license',
)
