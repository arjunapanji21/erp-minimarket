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
export const LAN_DEVICE_TOKEN_KEY = "starter.lan.device-token"
export const LAN_DEVICE_ID_KEY = "starter.lan.device-id"
/** Cache lokal kode pairing (fallback browser; sumber otoritatif di Tauri = pairing-code.txt). */
export const LAN_PAIRING_CODE_KEY = "starter.lan.pairing-code"
export const LAN_ROLE_EVENT = "starter:lan-role-updated"

/** Port default sidecar Nest di PC master. */
export const LAN_MASTER_LOOPBACK = "http://127.0.0.1:8787"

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

async function persistLanRoleToDisk(role: LanDeviceRole): Promise<void> {
  try {
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      const { invoke } = await import("@tauri-apps/api/core")
      await invoke("set_lan_device_role", { role })
    }
  } catch {
    /* browser / command belum ada */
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
  const role: LanDeviceRole = next ? "slave" : "master"
  void persistLanRoleToDisk(role)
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
 * Basis URL API master.
 * - Slave / env override → host jarak jauh
 * - Master lokal → loopback sidecar Nest+SQLite
 */
export function resolveLanApiBaseUrl(): string | null {
  const fromEnv = envApiUrl(["VITE_POS_API_URL", "VITE_API_BASE_URL"])
  if (fromEnv) return fromEnv

  const host = loadLanMasterHost()
  if (!host) return LAN_MASTER_LOOPBACK

  if (/^https?:\/\//i.test(host)) return host.replace(/\/$/, "")
  const withPort = host.includes(":") ? host : `${host}:8787`
  return `http://${withPort}`
}

/** True bila perangkat ini slave (IP master diisi) atau override env mengarah ke API jarak jauh. */
export function isLanSlaveDevice(): boolean {
  return resolveLanDeviceRole() === "slave"
}

export function loadLanDeviceToken(): string | null {
  try {
    return localStorage.getItem(LAN_DEVICE_TOKEN_KEY)
  } catch {
    return null
  }
}

export function loadLanDeviceId(): string | null {
  try {
    return localStorage.getItem(LAN_DEVICE_ID_KEY)
  } catch {
    return null
  }
}

export function persistLanDeviceCredentials(deviceId: string, token: string): void {
  try {
    localStorage.setItem(LAN_DEVICE_ID_KEY, deviceId)
    localStorage.setItem(LAN_DEVICE_TOKEN_KEY, token)
  } catch {
    /* ignore */
  }
}

/** Hapus token perangkat — wajib pair ulang (mis. setelah HTTP 401). */
export function clearLanDeviceCredentials(): void {
  try {
    localStorage.removeItem(LAN_DEVICE_ID_KEY)
    localStorage.removeItem(LAN_DEVICE_TOKEN_KEY)
  } catch {
    /* ignore */
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(LAN_ROLE_EVENT))
  }
}

function generateBrowserPairingCode(): string {
  const n = Math.floor(Math.random() * 100_000_000)
  return String(n).padStart(8, "0")
}

/** Kode pairing untuk master — Tauri file dulu, lalu localStorage, lalu generate. */
export async function resolveMasterPairingCode(): Promise<string> {
  try {
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      const { invoke } = await import("@tauri-apps/api/core")
      const code = String(await invoke<string>("get_pairing_code")).trim()
      if (code) {
        try {
          localStorage.setItem(LAN_PAIRING_CODE_KEY, code)
        } catch {
          /* ignore */
        }
        return code
      }
    }
  } catch {
    /* bukan Tauri / command belum ada */
  }
  try {
    const cached = localStorage.getItem(LAN_PAIRING_CODE_KEY)?.trim()
    if (cached) return cached
    const next = generateBrowserPairingCode()
    localStorage.setItem(LAN_PAIRING_CODE_KEY, next)
    return next
  } catch {
    return generateBrowserPairingCode()
  }
}

export async function pairWithMaster(input: {
  code: string
  name?: string
}): Promise<{ deviceId: string; token: string }> {
  const base = resolveLanApiBaseUrl()
  if (!base) throw new Error("URL API master tidak tersedia")
  const { getSafeFetch } = await import("@starter/client-sdk")
  const res = await getSafeFetch()(`${base}/devices/pair`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      code: input.code.trim(),
      name: (input.name ?? "Kasir").trim() || "Kasir",
    }),
  })
  if (!res.ok) {
    let message = `Pairing gagal (HTTP ${res.status})`
    try {
      const body = (await res.json()) as { message?: string | string[] }
      if (typeof body.message === "string") message = body.message
      else if (Array.isArray(body.message)) message = body.message.join(", ")
    } catch {
      /* ignore */
    }
    throw new Error(message)
  }
  const data = (await res.json()) as { deviceId: string; token: string }
  persistLanDeviceCredentials(data.deviceId, data.token)
  return data
}

/**
 * Pastikan perangkat punya token untuk `x-device-token`.
 * Master: auto-pair ke sidecar loopback dengan kode pairing resmi.
 * Slave: wajib pairing manual lewat Settings → LAN (kembalikan null bila belum).
 */
export async function ensureLanDeviceToken(): Promise<string | null> {
  const existing = loadLanDeviceToken()
  if (existing) return existing

  if (isLanSlaveDevice()) return null

  const base = resolveLanApiBaseUrl()
  if (!base) return null

  try {
    const code = await resolveMasterPairingCode()
    const data = await pairWithMaster({ code, name: "Master" })
    return data.token
  } catch {
    return null
  }
}
