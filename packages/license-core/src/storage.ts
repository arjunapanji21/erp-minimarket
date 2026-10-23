/**
 * Storage adapter interface — implementasi per platform:
 * web/Tauri-MVP: localStorage · Tauri produksi: file di app-data-dir / keychain
 * Expo: expo-secure-store (lihat apps/mobile/src/licensing/storage.ts)
 */
export interface LicenseStorage {
  getLicenseKey(): Promise<string | null>
  setLicenseKey(key: string): Promise<void>
  clearLicenseKey(): Promise<void>
  getLastSeenAt(): Promise<number | null>
  setLastSeenAt(unixSec: number): Promise<void>
}

export type KeyValueStore = {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
}

export function createKvLicenseStorage(kv: KeyValueStore, prefix = 'starter.license'): LicenseStorage {
  const keyName = `${prefix}.key`
  const lastSeenName = `${prefix}.lastSeen`
  return {
    async getLicenseKey() {
      return kv.get(keyName)
    },
    async setLicenseKey(key) {
      await kv.set(keyName, key)
    },
    async clearLicenseKey() {
      await kv.remove(keyName)
    },
    async getLastSeenAt() {
      const raw = await kv.get(lastSeenName)
      const n = raw === null ? NaN : Number(raw)
      return Number.isFinite(n) ? n : null
    },
    async setLastSeenAt(unixSec) {
      await kv.set(lastSeenName, String(unixSec))
    },
  }
}

export function createMemoryLicenseStorage(): LicenseStorage {
  let key: string | null = null
  let lastSeen: number | null = null
  return {
    async getLicenseKey() {
      return key
    },
    async setLicenseKey(k) {
      key = k
    },
    async clearLicenseKey() {
      key = null
    },
    async getLastSeenAt() {
      return lastSeen
    },
    async setLastSeenAt(v) {
      lastSeen = v
    },
  }
}
