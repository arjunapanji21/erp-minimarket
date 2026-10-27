import { normalizeHwid, normalizeRawMachineId } from '@starter/license-core'

export type DeviceHwid = {
  /** Hex SHA-256 — tampilkan ini ke user / kirim ke vendor. */
  hwid: string
  source: 'tauri' | 'web-dev'
  /** false = fallback browser dev, TIDAK aman untuk produksi (mudah dipalsukan). */
  isSecureSource: boolean
  platformPrefix: string
}

const DEV_DEVICE_STORAGE_KEY = 'starter.dev-device-id'
/** Raw id dev yang deterministik agar license DEV contoh di docs bisa dipakai ulang. */
export const WEB_DEV_RAW_ID = 'starter-web-dev-device-v1'

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

/**
 * HWID perangkat:
 * - Tauri: invoke('get_machine_id') ke Rust (MachineGuid / IOPlatformUUID / machine-id)
 * - Browser Vite (dev): sticky dev id di localStorage, ditandai DEV & tidak aman.
 */
async function invokeMachineIdWithTimeout(ms = 4000): Promise<string | null> {
  const { invoke } = await import('@tauri-apps/api/core')
  return await Promise.race([
    invoke<string>('get_machine_id').then((raw) => raw?.trim() || null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
  ])
}

export async function getDeviceHwid(): Promise<DeviceHwid> {
  if (isTauriRuntime()) {
    try {
      const raw = await invokeMachineIdWithTimeout()
      if (raw) {
        const prefixed = normalizeRawMachineId(raw, 'DESKTOP')
        return {
          hwid: await normalizeHwid(prefixed),
          source: 'tauri',
          isSecureSource: true,
          platformPrefix: 'DESKTOP',
        }
      }
      console.warn('[licensing] get_machine_id timeout/empty — fallback web-dev id')
    } catch (err) {
      console.warn('[licensing] get_machine_id gagal, fallback ke web dev id:', err)
    }
  }
  let raw = WEB_DEV_RAW_ID
  try {
    raw = localStorage.getItem(DEV_DEVICE_STORAGE_KEY) ?? WEB_DEV_RAW_ID
    localStorage.setItem(DEV_DEVICE_STORAGE_KEY, raw)
  } catch {
    /* storage tidak tersedia — pakai konstanta dev */
  }
  const prefixed = normalizeRawMachineId(raw, 'WEBDEV')
  return {
    hwid: await normalizeHwid(prefixed),
    source: 'web-dev',
    isSecureSource: false,
    platformPrefix: 'WEBDEV',
  }
}
