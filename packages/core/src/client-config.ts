import {
  DOMAIN_MODULES,
  PLATFORM_MODULES,
  PUBLIC_TEMPLATE_IDS,
  type ClientBackendChoice,
  type ClientConfigFile,
  type SolutionProfileId,
} from "@starter/contracts"

/**
 * Validasi & resolusi profil untuk `client.config.json` (Fase H).
 * Fungsi murni — dipakai skrip duplikasi dan (kelak) perkakas vendor.
 */

/** Pilihan yang diizinkan — diekspor untuk wizard terminal & self-check. */
export const CLIENT_BACKENDS: ClientBackendChoice[] = ["gas", "nest-sqlite", "nest-postgres", "memory"]
/** Mode resmi — master/slave LAN digabung di `lan` (peran di app lewat IP master). */
export const DEPLOYMENT_MODES = ["standalone", "lan", "cloud"] as const
export type DeploymentMode = (typeof DEPLOYMENT_MODES)[number]
const LEGACY_LAN_MODES = ["lan-master", "lan-slave"] as const
export const SOLUTION_PROFILES: SolutionProfileId[] = ["erp", "blank"]
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Normalisasi mode (termasuk alias lama lan-master / lan-slave → lan). */
export function normalizeDeploymentMode(raw: unknown): DeploymentMode | null {
  if (raw === "standalone" || raw === "lan" || raw === "cloud") return raw
  if (typeof raw === "string" && (LEGACY_LAN_MODES as readonly string[]).includes(raw)) {
    return "lan"
  }
  return null
}

export function isLanDeploymentMode(mode: unknown): boolean {
  return normalizeDeploymentMode(mode) === "lan"
}

/** Modul domain per profil solusi; `modules` di config hanya boleh menguranginya. */
export const SOLUTION_PROFILE_MODULES: Record<SolutionProfileId, string[]> = {
  erp: [...DOMAIN_MODULES],
  blank: [],
}

/**
 * Default modul saat wizard `./new` untuk profil `erp` (minimarket / ritel kecil).
 * Subset dari SOLUTION_PROFILE_MODULES.erp — tanpa manufacturing, projects, hr, finance penuh.
 * Finance & reports tetap bisa ditambah manual di wizard/config.
 */
export const RETAIL_ERP_DEFAULT_MODULES: string[] = [
  "inventory",
  "pos",
  "sales-crm",
  "procurement",
]

export interface ClientConfigValidation {
  ok: boolean
  errors: string[]
  value?: ClientConfigFile
}

export function validateClientConfig(input: unknown): ClientConfigValidation {
  const errors: string[] = []
  if (typeof input !== "object" || input === null) {
    return { ok: false, errors: ["Konfigurasi harus berupa objek JSON."] }
  }
  const c = input as Record<string, any>
  const client = (c.client ?? {}) as Record<string, any>

  if (typeof client.slug !== "string" || !SLUG_RE.test(client.slug)) {
    errors.push("client.slug wajib huruf kecil/angka/tanda hubung (mis. \"kopi-jaya\").")
  }
  if (typeof client.businessName !== "string" || client.businessName.trim() === "") {
    errors.push("client.businessName wajib diisi.")
  }
  if (!SOLUTION_PROFILES.includes(c.solutionProfile)) {
    errors.push(`solutionProfile harus salah satu: ${SOLUTION_PROFILES.join(", ")}.`)
  }
  const normalizedMode = normalizeDeploymentMode(c.deploymentMode)
  if (!normalizedMode) {
    errors.push(
      `deploymentMode harus salah satu: ${DEPLOYMENT_MODES.join(", ")} ` +
        `(alias lama lan-master/lan-slave diterima → lan).`,
    )
  }
  if (!CLIENT_BACKENDS.includes(c.backend)) {
    errors.push(`backend harus salah satu: ${CLIENT_BACKENDS.join(", ")}.`)
  }

  const site = (c.publicSite ?? {}) as Record<string, any>
  if (site.enabled !== undefined && typeof site.enabled !== "boolean") {
    errors.push("publicSite.enabled harus boolean.")
  }
  if (site.enabled && !PUBLIC_TEMPLATE_IDS.includes(site.templateId)) {
    errors.push(`publicSite.templateId harus whitelist: ${PUBLIC_TEMPLATE_IDS.join(", ")} (ADR-007).`)
  }

  const profileModules = SOLUTION_PROFILES.includes(c.solutionProfile)
    ? SOLUTION_PROFILE_MODULES[c.solutionProfile as SolutionProfileId]
    : []
  const modules: unknown[] = Array.isArray(c.modules) ? c.modules : []
  if (!Array.isArray(c.modules)) errors.push("modules harus berupa array id modul.")
  for (const m of modules) {
    if (typeof m !== "string" || !(DOMAIN_MODULES as readonly string[]).includes(m)) {
      errors.push(`Modul tidak dikenal: ${String(m)}. Modul dikenal: ${DOMAIN_MODULES.join(", ")}.`)
    } else if (!profileModules.includes(m)) {
      errors.push(`Modul "${m}" di luar profil solusi "${String(c.solutionProfile)}" — modul di luar profil tidak ikut deployment.`)
    }
  }

  if (c.seedProfile !== "demo" && c.seedProfile !== "blank") {
    errors.push('seedProfile harus "demo" atau "blank".')
  }
  if (normalizedMode === "lan" && c.backend === "gas") {
    errors.push(
      "Mode LAN tidak boleh memakai backend GAS langsung (ADR-005/006): GAS hanya relay/backup.",
    )
  }

  if (errors.length > 0) return { ok: false, errors }

  const value = {
    ...(input as ClientConfigFile),
    deploymentMode: normalizedMode!,
  }
  return { ok: true, errors: [], value }
}

/** Daftar modul efektif deployment: platform (selalu) + domain terpilih. */
export function effectiveModules(config: ClientConfigFile): string[] {
  return [...PLATFORM_MODULES, ...config.modules]
}

/** Identifier aplikasi desktop: dari config, atau diturunkan dari slug. */
export function resolveAppIdentifier(config: ClientConfigFile): string {
  return config.client.appIdentifier ?? `id.lunakeras.${config.client.slug.replace(/-/g, "")}`
}

/** Backend pilihan klien → kind adapter client-sdk + dialek API. */
export function resolveBackendKind(config: ClientConfigFile): { adapter: string; databaseKind?: string } {
  switch (config.backend) {
    case "nest-sqlite":
      return { adapter: "http", databaseKind: "sqlite" }
    case "nest-postgres":
      return { adapter: "http", databaseKind: "postgres" }
    case "gas":
      return { adapter: "gas" }
    default:
      return { adapter: "memory" }
  }
}
