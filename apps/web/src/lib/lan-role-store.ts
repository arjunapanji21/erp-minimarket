/**
 * Peran LAN master/slave per perangkat (ADR-006), satu build.
 *
 * - IP/host master kosong → perangkat ini **master** (menjalankan/menyimpan data final).
 * - IP/host master diisi → perangkat ini **slave** (sync ke alamat itu).
 *
 * Disimpan lokal per mesin (`localStorage`). Env `VITE_POS_API_URL` /
 * `VITE_API_BASE_URL` tetap didukung sebagai override build-time.
 */

export const LAN_MASTER_HOST_KEY = "starter.lan.master-host"
export const LAN_ROLE_EVENT = "starter:lan-role-updated"

export type LanDeviceRole = "master" | "slave"

function trimHost(raw: string): string {
  return raw.trim().replace(/\/$/, "")
}

/** Host/IP master tanpa skema — boleh `192.168.1.10` atau `192.168.1.10:8787`. */
export function loadLanMasterHost(): string {
  try {
    return trimHost(localStorage.getItem(LAN_MASTER_HOST_KEY) ?? "")
  } catch {
    return ""
  }
}

export function persistLanMasterHost(host: string): boolean {
  const next = trimHost(host)
  try {
    if (next) localStorage.setItem(LAN_MASTER_HOST_KEY, next)
    else localStorage.removeItem(LAN_MASTER_HOST_KEY)
  } catch {
    return false
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(LAN_ROLE_EVENT))
  }
  return true
}

export function resolveLanDeviceRole(masterHost = loadLanMasterHost()): LanDeviceRole {
  return masterHost ? "slave" : "master"
}

function envApiUrl(keys: string[]): string | null {
  try {
    const env = (import.meta as ImportMeta & { env?: Record<string, string> }).env
    for (const key of keys) {
      const v = env?.[key]?.trim()
      if (v) return v.replace(/\/$/, "")
    }
  } catch {
    /* ignore */
  }
  return null
}

/**
 * Basis URL API master untuk slave (atau override env).
 * Master lokal mengembalikan null (pakai sidecar / loopback di shell desktop).
 */
export function resolveLanApiBaseUrl(): string | null {
  const fromEnv = envApiUrl(["VITE_POS_API_URL", "VITE_API_BASE_URL"])
  if (fromEnv) return fromEnv

  const host = loadLanMasterHost()
  if (!host) return null

  if (/^https?:\/\//i.test(host)) return host.replace(/\/$/, "")
  // Host tanpa skema → HTTP LAN default port API kit.
  const withPort = host.includes(":") ? host : `${host}:8787`
  return `http://${withPort}`
}

/** True bila perangkat ini harus mendorong data ke master jarak jauh. */
export function isLanSlaveDevice(): boolean {
  return resolveLanDeviceRole() === "slave" || Boolean(envApiUrl(["VITE_POS_API_URL", "VITE_API_BASE_URL"]))
}
