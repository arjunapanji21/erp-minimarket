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
async function invokeMachineIdWithTimeout(ms: number): Promise<string | null> {
  const { invoke } = await import('@tauri-apps/api/core')
  return await Promise.race([
    invoke<string>('get_machine_id').then((raw) => raw?.trim() || null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
  ])
}

/**
 * Windows reads MachineGuid by spawning `reg.exe`, which can be slow or fail (e.g. right after a
 * cold boot). One failed 4 s attempt used to fall back to the web-dev id — the same constant on
 * every PC — and the master published it as its HWID (6 Dec 2026: the master row carried the
 * web-dev hash, the key no longer matched and every write got HTTP 402). Retry with longer waits
 * before giving up; the fallback stays `isSecureSource: false` and is never published.
 */
export const MACHINE_ID_TIMEOUTS_MS = [4000, 8000, 12000] as const

/** A secure HWID never changes while the app runs — keep it instead of spawning reg.exe again. */
let secureHwid: DeviceHwid | null = null
/** One read at a time: concurrent boot callers share it instead of spawning reg.exe in parallel. */
let pendingRead: Promise<DeviceHwid | null> | null = null

function readTauriHwid(): Promise<DeviceHwid | null> {
  if (secureHwid) return Promise.resolve(secureHwid)
  pendingRead ??= readTauriHwidOnce().finally(() => {
    pendingRead = null
  })
  return pendingRead
}

async function readTauriHwidOnce(): Promise<DeviceHwid | null> {
  for (const ms of MACHINE_ID_TIMEOUTS_MS) {
    try {
      const raw = await invokeMachineIdWithTimeout(ms)
      if (raw) {
        const prefixed = normalizeRawMachineId(raw, 'DESKTOP')
        secureHwid = {
          hwid: await normalizeHwid(prefixed),
          source: 'tauri',
          isSecureSource: true,
          platformPrefix: 'DESKTOP',
        }
        return secureHwid
      }
      console.warn(`[licensing] get_machine_id kosong/timeout (${ms} ms) — mencoba lagi`)
    } catch (err) {
      console.warn('[licensing] get_machine_id gagal — mencoba lagi:', err)
    }
  }
  return null
}

export async function getDeviceHwid(): Promise<DeviceHwid> {
  if (isTauriRuntime()) {
    const tauri = await readTauriHwid()
    if (tauri) return tauri
    console.error(
      '[licensing] ID mesin tidak terbaca — memakai ID cadangan (tidak aman); status lisensi master tidak akan dipublikasikan.',
    )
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
