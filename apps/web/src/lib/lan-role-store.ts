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
/** Peran token di server (master/slave) setelah pairing — dari `/devices/pair` atau `/devices/me`. */
export const LAN_SERVER_ROLE_KEY = "starter.lan.server-role"
/** Sama dengan POS_REGISTER_CODE_KEY (pos-sales-store) — ditulis di sini agar tidak ada import siklik. */
const REGISTER_CODE_KEY = "starter.pos.register-code"

let masterRoleCheck: Promise<string | null> | null = null
let autoPairDelayMs = 0
let autoPairNextAt = 0
let autoPairInFlight: Promise<string | null> | null = null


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

/**
 * B09: PC baru tidak menjalankan sidecar sebelum peran dipilih. Saat wizard memilih
 * Master, simpan peran (Rust menyalakan sidecar) lalu tunggu /health sampai siap.
 * Di browser (non-Tauri) langsung selesai.
 */
export async function activateMasterRole(timeoutMs = 15_000): Promise<boolean> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return true
  try {
    localStorage.removeItem(LAN_MASTER_HOST_KEY)
  } catch {
    /* ignore */
  }
  await persistLanRoleToDisk("master")
  const { invoke } = await import("@tauri-apps/api/core")
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    try {
      await invoke("get_sidecar_health")
      window.dispatchEvent(new Event(LAN_ROLE_EVENT))
      return true
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 400))
    }
  }
  window.dispatchEvent(new Event(LAN_ROLE_EVENT))
  return false
}

/**
 * B09 (upgrade): versi lama menjalankan sidecar di SEMUA PC sehingga slave lama
 * punya `kit-master.db` dan tanpa file peran Rust menganggapnya master. Saat boot,
 * samakan peran di disk dengan peran yang diketahui UI: slave (IP master terisi)
 * → tulis "slave" (Rust menghentikan sidecar); master yang setup-nya selesai →
 * tulis "master". Belum setup → biarkan (wizard yang memilih).
 */
export async function reconcileLanRoleOnBoot(setupCompleted: boolean): Promise<string | null> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return null
  try {
    const { invoke } = await import("@tauri-apps/api/core")
    const disk = String(await invoke<string>("get_lan_device_role")).trim()
    const ui: LanDeviceRole | null = loadLanMasterHost() ? "slave" : setupCompleted ? "master" : null
    if (ui && disk !== ui) {
      await invoke("set_lan_device_role", { role: ui })
      return ui
    }
    return disk
  } catch {
    return null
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
  masterRoleCheck = null
  try {
    localStorage.removeItem(LAN_DEVICE_ID_KEY)
    localStorage.removeItem(LAN_DEVICE_TOKEN_KEY)
    localStorage.removeItem(LAN_SERVER_ROLE_KEY)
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

type PairResponse = {
  deviceId: string
  token: string
  role?: "master" | "slave"
  registerCode?: string
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { message?: string | string[] }
    if (typeof body.message === "string") return body.message
    if (Array.isArray(body.message)) return body.message.join(", ")
  } catch {
    /* ignore */
  }
  return fallback
}

export async function pairWithMaster(input: {
  code: string
  name?: string
}): Promise<PairResponse> {
  const base = resolveLanApiBaseUrl()
  if (!base) throw new Error("URL API master tidak tersedia")
  const { getSafeFetch } = await import("@starter/client-sdk")
  let previousRegister: string | null = null
  try {
    previousRegister = localStorage.getItem(REGISTER_CODE_KEY)
  } catch {
    previousRegister = null
  }
  const res = await getSafeFetch()(`${base}/devices/pair`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      code: input.code.trim(),
      name: (input.name ?? "Kasir").trim() || "Kasir",
      // Pairing ulang: minta register lama kembali (hanya dikabulkan bila pemiliknya sudah dicabut).
      ...(previousRegister ? { registerCode: previousRegister } : {}),
    }),
  })
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, `Pairing gagal (HTTP ${res.status})`))
  }
  const data = (await res.json()) as PairResponse
  persistLanDeviceCredentials(data.deviceId, data.token)
  try {
    if (data.role) localStorage.setItem(LAN_SERVER_ROLE_KEY, data.role)
    // Kode register ditetapkan master (B26) — nomor struk unik lintas perangkat.
    if (data.registerCode) localStorage.setItem(REGISTER_CODE_KEY, data.registerCode)
  } catch {
    /* ignore */
  }
  return data
}

/** Master: buat kode pairing slave sekali pakai (berlaku 10 menit). */
export async function createSlavePairingCode(): Promise<{ code: string; expiresAt: string }> {
  const base = resolveLanApiBaseUrl()
  if (!base) throw new Error("URL API master tidak tersedia")
  const token = await ensureLanDeviceToken()
  if (!token) throw new Error("PC ini belum terpasang ke sidecar master")
  const { getSafeFetch } = await import("@starter/client-sdk")
  const { lanUserSessionHeaders } = await import("@/lib/lan-user-session")
  const res = await getSafeFetch()(`${base}/devices/pairing-codes`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-device-token": token,
      ...lanUserSessionHeaders(),
    },
  })
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, `Gagal membuat kode (HTTP ${res.status})`))
  }
  return (await res.json()) as { code: string; expiresAt: string }
}


/** Pair ulang ke sidecar lokal dengan kode pairing resmi (hapus token basi dulu). */
export async function repairMasterDeviceToken(): Promise<string | null> {
  if (isLanSlaveDevice()) return null
  clearLanDeviceCredentials()
  masterRoleCheck = null
  autoPairDelayMs = 0
  autoPairNextAt = 0
  autoPairInFlight = null
  const base = resolveLanApiBaseUrl()
  if (!base) return null
  try {
    const code = await resolveMasterPairingCode()
    const data = await pairWithMaster({ code, name: "Master" })
    autoPairDelayMs = 0
    autoPairNextAt = 0
    return data.token
  } catch {
    return null
  }
}

/**
 * Validasi token master ke /devices/me.
 * 401 / bukan master → pair ulang dengan kode master lokal (dev:desktop sering ganti DB sidecar).
 */
async function ensureMasterRoleToken(existing: string): Promise<string | null> {
  const base = resolveLanApiBaseUrl()
  if (!base) return existing
  try {
    const { getSafeFetch } = await import("@starter/client-sdk")
    const res = await getSafeFetch()(`${base}/devices/me`, {
      headers: { "x-device-token": existing },
    })
    if (res.ok) {
      const me = (await res.json()) as { role?: string }
      if (me.role === "master") {
        try {
          localStorage.setItem(LAN_SERVER_ROLE_KEY, "master")
        } catch {
          /* ignore */
        }
        return existing
      }
      // Token valid tapi bukan peran master (token slave / lama) → pair ulang.
      return (await repairMasterDeviceToken()) ?? null
    }
    if (res.status === 401) {
      return (await repairMasterDeviceToken()) ?? null
    }
    // Sidecar belum siap / error sementara — pakai token yang ada.
    return existing
  } catch {
    return existing
  }
}

/**
 * Pastikan perangkat punya token untuk `x-device-token`.
 * Master: auto-pair ke sidecar loopback dengan kode pairing resmi.
 * Slave: wajib pairing manual lewat Settings → LAN (kembalikan null bila belum).
 */
export async function ensureLanDeviceToken(options?: {
  /** Paksa validasi /devices/me dan pair ulang bila 401. */
  forceValidate?: boolean
}): Promise<string | null> {
  const existing = loadLanDeviceToken()
  if (existing) {
    if (isLanSlaveDevice()) return existing
    if (options?.forceValidate) {
      masterRoleCheck = null
      try {
        localStorage.removeItem(LAN_SERVER_ROLE_KEY)
      } catch {
        /* ignore */
      }
    }
    masterRoleCheck ??= ensureMasterRoleToken(existing)
    return (await masterRoleCheck) ?? existing
  }

  if (isLanSlaveDevice()) return null

  const base = resolveLanApiBaseUrl()
  if (!base) return null

  // Backoff eksponensial auto-pair master (B28): jangan banjiri sidecar yang belum siap.
  const now = Date.now()
  if (now < autoPairNextAt) return null
  // Satu pairing sekaligus: panggilan paralel saat boot memakai hasil yang sama
  // (pairing master menggantikan token "Master" sebelumnya di server).
  autoPairInFlight ??= (async () => {
    try {
      const code = await resolveMasterPairingCode()
      const data = await pairWithMaster({ code, name: "Master" })
      autoPairDelayMs = 0
      autoPairNextAt = 0
      return data.token
    } catch {
      autoPairDelayMs = Math.min(Math.max(autoPairDelayMs * 2, 2_000), 300_000)
      autoPairNextAt = Date.now() + autoPairDelayMs
      return null
    } finally {
      autoPairInFlight = null
    }
  })()
  return autoPairInFlight
}


export type LanDeviceInfo = {
  id: string
  name: string
  created_at: string
  revoked_at: string | null
  role: "master" | "slave"
  registerCode: string | null
}

async function masterDeviceRequest(path: string, init: RequestInit = {}): Promise<Response> {
  const base = resolveLanApiBaseUrl()
  if (!base) throw new Error("URL API master tidak tersedia")
  const token = await ensureLanDeviceToken()
  if (!token) throw new Error("PC ini belum terpasang ke sidecar master")
  const { getSafeFetch } = await import("@starter/client-sdk")
  const { lanUserSessionHeaders } = await import("@/lib/lan-user-session")
  return getSafeFetch()(`${base}${path}`, {
    ...init,
    headers: { "content-type": "application/json", "x-device-token": token, ...lanUserSessionHeaders() },
  })
}

/** Master: daftar perangkat terpasang (aktif & dicabut). */
export async function listLanDevices(): Promise<LanDeviceInfo[]> {
  const res = await masterDeviceRequest("/devices")
  if (!res.ok) throw new Error(await readErrorMessage(res, `Gagal memuat perangkat (HTTP ${res.status})`))
  return (await res.json()) as LanDeviceInfo[]
}

/** Master (owner/manager): cabut token perangkat — perangkat itu harus pairing ulang. */
export async function revokeLanDevice(id: string): Promise<void> {
  const res = await masterDeviceRequest(`/devices/${encodeURIComponent(id)}`, { method: "DELETE" })
  if (!res.ok) throw new Error(await readErrorMessage(res, `Gagal mencabut perangkat (HTTP ${res.status})`))
}
