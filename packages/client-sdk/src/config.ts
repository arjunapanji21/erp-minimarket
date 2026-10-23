import type { DataBackendKind, DeploymentMode } from "@starter/contracts"

/**
 * Resolusi konfigurasi klien (ADR-004/005): adapter dipilih lewat
 * konfigurasi deployment, bukan percabangan kode di UI.
 */
export interface ClientConfig {
  backend: DataBackendKind
  mode: DeploymentMode
  /** Id perangkat ini (asal perubahan untuk sync). */
  deviceId: string
}

const BACKENDS: DataBackendKind[] = ["memory", "local", "http", "gas"]
const MODES: DeploymentMode[] = ["standalone", "lan", "cloud"]

function normalizeMode(raw: string | undefined): DeploymentMode {
  if (raw === "lan-master" || raw === "lan-slave") return "lan"
  if (MODES.includes(raw as DeploymentMode)) return raw as DeploymentMode
  return "standalone"
}

export function resolveClientConfig(
  env: Record<string, string | undefined>,
  deviceId = "device-local",
): ClientConfig {
  const backend = BACKENDS.includes(env.DATA_BACKEND as DataBackendKind)
    ? (env.DATA_BACKEND as DataBackendKind)
    : "memory"
  const mode = normalizeMode(env.DEPLOYMENT_MODE)
  return { backend, mode, deviceId }
}
