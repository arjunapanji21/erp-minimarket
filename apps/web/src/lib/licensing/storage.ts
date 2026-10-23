import { createKvLicenseStorage, type LicenseStorage } from '@starter/license-core'

/**
 * MVP desktop/web: localStorage. Interface LicenseStorage dari core membuat
 * penggantian ke file di Tauri app-data-dir / OS keychain kelak cukup dengan
 * menukar adapter ini — hook & UI tidak berubah.
 */
export const webLicenseStorage: LicenseStorage = createKvLicenseStorage(
  {
    async get(key) {
      try {
        return localStorage.getItem(key)
      } catch {
        return null
      }
    },
    async set(key, value) {
      try {
        localStorage.setItem(key, value)
      } catch {
        /* abaikan (private mode dsb.) */
      }
    },
    async remove(key) {
      try {
        localStorage.removeItem(key)
      } catch {
        /* abaikan */
      }
    },
  },
  'starter.license',
)
