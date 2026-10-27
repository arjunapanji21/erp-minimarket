/**
 * Mode deployment klien (client.config.json → deploymentMode).
 * Override build: VITE_DEPLOYMENT_MODE=standalone|lan|cloud
 *
 * Tagihan (subscription/invoices) hanya untuk mode cloud.
 * Standalone / LAN = lisensi offline (HWID), tanpa billing SaaS.
 */

export type DeploymentMode = "standalone" | "lan" | "cloud"

const fromEnv = (import.meta.env.VITE_DEPLOYMENT_MODE ?? "lan")
  .trim()
  .toLowerCase()

export function getDeploymentMode(): DeploymentMode {
  if (fromEnv === "cloud" || fromEnv === "standalone" || fromEnv === "lan") {
    return fromEnv
  }
  return "lan"
}

export function isCloudDeployment(): boolean {
  return getDeploymentMode() === "cloud"
}

/** Tagihan / invoice SaaS — hanya cloud. */
export function isBillingEnabled(): boolean {
  return isCloudDeployment()
}
