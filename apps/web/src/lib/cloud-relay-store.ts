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
    return {
      kind: parsed.kind === "nest" ? "nest" : "gas",
      baseUrl: String(parsed.baseUrl ?? "").trim(),
      publishSecret: String(parsed.publishSecret ?? ""),
    }
  } catch {
    return { ...DEFAULT_CLOUD_RELAY }
  }
}

export function saveCloudRelaySettings(settings: CloudRelaySettings): CloudRelaySettings {
  const next: CloudRelaySettings = {
    kind: settings.kind === "nest" ? "nest" : "gas",
    baseUrl: settings.baseUrl.trim().replace(/\/$/, ""),
    publishSecret: settings.publishSecret,
  }
  try {
    localStorage.setItem(CLOUD_RELAY_KEY, JSON.stringify(next))
  } catch {
    /* ignore */
  }
  return next
}
