/**
 * Self-check validator client.config (Fase H):
 *   node scripts/client-config-self-check.ts
 */
import {
  RETAIL_ERP_DEFAULT_MODULES,
  SOLUTION_PROFILE_MODULES,
  effectiveModules,
  resolveAppIdentifier,
  resolveBackendKind,
  validateClientConfig,
} from "../src/client-config.ts"

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(`client-config-self-check gagal: ${message}`)
}

const validErp = {
  client: { slug: "kopi-jaya", businessName: "Kopi Jaya" },
  solutionProfile: "erp",
  deploymentMode: "lan",
  backend: "nest-sqlite",
  publicSite: { enabled: true, templateId: "template-2" },
  modules: ["inventory", "pos", "sales-crm"],
  branding: {},
  seedProfile: "blank",
}

const ok = validateClientConfig(validErp)
assert(ok.ok && !!ok.value, `config ERP valid harus lolos: ${ok.errors.join("; ")}`)
assert(ok.value!.deploymentMode === "lan", "deploymentMode harus lan")
assert(effectiveModules(ok.value!).includes("settings"), "modul platform selalu ikut")
assert(effectiveModules(ok.value!).length === 4 + 3, "modul efektif = platform + domain terpilih")
assert(resolveAppIdentifier(ok.value!) === "id.lunakeras.kopijaya", "identifier diturunkan dari slug")
assert(resolveBackendKind(ok.value!).databaseKind === "sqlite", "nest-sqlite → dialek sqlite")

const legacyLan = validateClientConfig({ ...validErp, deploymentMode: "lan-master" })
assert(legacyLan.ok && legacyLan.value!.deploymentMode === "lan", "alias lan-master → lan")
const legacySlave = validateClientConfig({ ...validErp, deploymentMode: "lan-slave" })
assert(legacySlave.ok && legacySlave.value!.deploymentMode === "lan", "alias lan-slave → lan")

const badTemplate = validateClientConfig({
  ...validErp,
  publicSite: { enabled: true, templateId: "template-99" },
})
assert(!badTemplate.ok, "template di luar whitelist harus ditolak (ADR-007)")

const outsideProfile = validateClientConfig({ ...validErp, solutionProfile: "blank" })
assert(!outsideProfile.ok, "modul domain pada profil blank harus ditolak")

const lanGas = validateClientConfig({ ...validErp, backend: "gas" })
assert(!lanGas.ok, "LAN + GAS langsung harus ditolak")

const badSlug = validateClientConfig({
  ...validErp,
  client: { slug: "Kopi Jaya!", businessName: "Kopi Jaya" },
})
assert(!badSlug.ok, "slug tidak valid harus ditolak")

for (const m of RETAIL_ERP_DEFAULT_MODULES) {
  assert(
    SOLUTION_PROFILE_MODULES.erp.includes(m),
    `RETAIL_ERP_DEFAULT_MODULES "${m}" harus subset profil erp`,
  )
}
const retailCfg = validateClientConfig({ ...validErp, modules: RETAIL_ERP_DEFAULT_MODULES })
assert(retailCfg.ok, `paket ritel default harus valid: ${retailCfg.errors.join("; ")}`)

console.log("client-config-self-check: OK (validator client.config — whitelist template, profil, LAN≠GAS, retail defaults)")
