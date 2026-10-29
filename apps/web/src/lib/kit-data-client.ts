/**
 * Pintu masuk UI → client-sdk (ADR-004).
 * Master LAN → Http ke loopback Nest+SQLite; slave → Http ke IP master.
 * Token perangkat wajib untuk /collections/* dan /pos/*.
 */
import { createErpClient, type ErpClient } from "@starter/client-sdk"
import {
  ensureLanDeviceToken,
  loadLanDeviceToken,
  resolveLanApiBaseUrl,
} from "@/lib/lan-role-store"
import { lanUserSessionHeaders } from "@/lib/lan-user-session"

declare global {
  interface Window {
    __KIT_API_BASE_URL__?: string
  }
}

let cached: ErpClient | null = null

export function resolveKitApiBaseUrl(): string | null {
  try {
    const fromWindow =
      typeof window !== "undefined" ? window.__KIT_API_BASE_URL__?.trim() : ""
    if (fromWindow) return fromWindow.replace(/\/$/, "")
  } catch {
    /* ignore */
  }
  return resolveLanApiBaseUrl()
}

/** Pastikan token pairing ada lalu bangun ulang client Http. */
export async function prepareKitDataClient(): Promise<ErpClient> {
  await ensureLanDeviceToken()
  resetKitDataClient()
  return getKitDataClient()
}

/** Singleton ErpClient — panggil prepareKitDataClient() di boot agar token siap. */
export function getKitDataClient(): ErpClient {
  if (cached) return cached
  const baseUrl = resolveKitApiBaseUrl()
  const deviceToken = loadLanDeviceToken() ?? undefined
  cached = baseUrl
    ? createErpClient({
        backend: "http",
        apiBaseUrl: baseUrl,
        deviceToken,
        // E14: sesi pengguna (role) dibaca saat request — ikut berganti saat login/logout.
        extraHeaders: lanUserSessionHeaders,
      })
    : createErpClient({ backend: "memory" })
  return cached
}

/** Invalidate setelah ganti IP master / token (atau uji). */
export function resetKitDataClient() {
  cached = null
}

export const resetKitDataClientForTests = resetKitDataClient
