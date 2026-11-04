/**
 * Konfigurasi cloud relay per perangkat master (GAS atau Nest /public).
 * Secret disimpan lokal di PC master — tidak ikut sync ke slave.
 */

export const CLOUD_RELAY_KEY = "starter.cloud.relay"

export type CloudRelayKind = "gas" | "nest"

export type CloudRelaySettings = {
  kind: CloudRelayKind
  /** GAS: URL Web App. Nest: basis API mis. http://127.0.0.1:8787 */
  baseUrl: string
  publishSecret: string
}

export const DEFAULT_CLOUD_RELAY: CloudRelaySettings = {
  kind: "gas",
  baseUrl: "",
  publishSecret: "",
}

export function loadCloudRelaySettings(): CloudRelaySettings {
  try {
    const raw = localStorage.getItem(CLOUD_RELAY_KEY)
    if (!raw) return { ...DEFAULT_CLOUD_RELAY }
    const parsed = JSON.parse(raw) as Partial<CloudRelaySettings>
    const kind = parsed.kind === "nest" ? "nest" : "gas"
    return {
      kind,
      baseUrl: normalizeCloudRelayBaseUrl(String(parsed.baseUrl ?? ""), kind),
      publishSecret: String(parsed.publishSecret ?? "").trim(),
    }
  } catch {
    return { ...DEFAULT_CLOUD_RELAY }
  }
}

/** Bersihkan URL Web App GAS (buang ?action=… / hash yang sering ikut di-paste). */
export function normalizeCloudRelayBaseUrl(raw: string, kind: CloudRelayKind = "gas"): string {
  let value = String(raw || "").trim()
  if (!value) return ""
  try {
    const parsed = new URL(value)
    if (kind === "gas") {
      parsed.search = ""
      parsed.hash = ""
    }
    value = parsed.toString()
  } catch {
    /* biarkan apa adanya — validasi saat publish */
  }
  return value.replace(/\/$/, "")
}

export function saveCloudRelaySettings(settings: CloudRelaySettings): CloudRelaySettings {
  const kind = settings.kind === "nest" ? "nest" : "gas"
  const next: CloudRelaySettings = {
    kind,
    baseUrl: normalizeCloudRelayBaseUrl(settings.baseUrl, kind),
    publishSecret: String(settings.publishSecret ?? "").trim(),
  }
  try {
    localStorage.setItem(CLOUD_RELAY_KEY, JSON.stringify(next))
  } catch {
    /* ignore */
  }
  return next
}
