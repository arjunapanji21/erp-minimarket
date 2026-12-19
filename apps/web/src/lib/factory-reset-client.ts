/**
 * Setelah Nest mengosongkan database master: bersihkan cache UI agar seperti
 * instalasi baru (wizard setup), sambil mempertahankan lisensi & preferensi perangkat.
 */

import { bigStorageKeys } from "@/lib/big-storage"
import { SETUP_COMPLETED_KEY } from "@/lib/setup-store"

const PRESERVE_PREFIXES = ["starter.license", "starter.trial"] as const

const PRESERVE_EXACT = new Set([
  "starter.print.settings",
  "starter.lan.master-host",
  "starter.lan.device-token",
  "starter.lan.device-id",
  "starter.lan.browser-id",
  "starter.lan.server-role",
  "starter.lan.pairing-code",
  "starter.ui-language",
  "starter.branding",
  "starter.app-settings",
  "starter.account-avatar",
  "starter.notification-prefs",
  "starter.theme",
  "starter.theme-color",
  "theme",
  "starter.dev-device-id",
  "starter.cloud.relay",
])

function shouldKeep(key: string): boolean {
  if (PRESERVE_EXACT.has(key)) return true
  return PRESERVE_PREFIXES.some((prefix) => key === prefix || key.startsWith(`${prefix}.`) || key.startsWith(prefix))
}

/** Hapus snapshot bisnis + auth/setup agar wizard first-run muncul lagi. */
export function clearLocalStorageForFactoryReset(): number {
  if (typeof localStorage === "undefined") return 0
  const keys: string[] = []
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i)
    if (key) keys.push(key)
  }
  keys.push(...bigStorageKeys())
  let dropped = 0
  for (const key of [...new Set(keys)]) {
    if (shouldKeep(key)) continue
    try {
      localStorage.removeItem(key)
      dropped += 1
    } catch {
      /* ignore */
    }
  }
  try {
    localStorage.removeItem(SETUP_COMPLETED_KEY)
  } catch {
    /* ignore */
  }
  return dropped
}

export async function reloadAppAfterFactoryReset(): Promise<void> {
  const { blockSnapshotPush, openSnapshotPush } = await import("@/lib/db-epoch-client")
  blockSnapshotPush()
  clearLocalStorageForFactoryReset()
  try {
    const { invalidateLiveSyncState } = await import("@/lib/live-refresh")
    invalidateLiveSyncState()
    const { flushBigStorage } = await import("@/lib/big-storage")
    await flushBigStorage(true)
  } catch {
    /* boot akan mengisi ulang */
  }
  openSnapshotPush()
  if (typeof window !== "undefined") {
    window.location.assign("/setup")
  }
}
