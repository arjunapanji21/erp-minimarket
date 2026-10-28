#!/usr/bin/env node
/**
 * Assert go-live: seed blank, tanpa social login demo, tanpa DEMO_POS_PINS,
 * license env shape, sidecar scripts, residual demo strings.
 * Exit 0 = OK. Dipakai lokal + CI.
 */
import { readFileSync, existsSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const errors = []

function read(rel) {
  const path = resolve(root, rel)
  if (!existsSync(path)) {
    errors.push(`missing file: ${rel}`)
    return ""
  }
  return readFileSync(path, "utf8")
}

function exists(rel) {
  return existsSync(resolve(root, rel))
}

// 1) seedProfile blank
try {
  const cfg = JSON.parse(read("client.config.json"))
  if (cfg.seedProfile !== "blank") {
    errors.push(`client.config.json seedProfile="${cfg.seedProfile}" (wajib "blank")`)
  }
  if (cfg.deploymentMode && cfg.deploymentMode !== "lan" && cfg.deploymentMode !== "standalone") {
    errors.push(`client.config.json deploymentMode="${cfg.deploymentMode}" (go-live expect lan|standalone)`)
  }
} catch (e) {
  errors.push(`client.config.json: ${e instanceof Error ? e.message : e}`)
}

// 2) login tanpa social GitHub/Facebook demo
const login = read("apps/web/src/components/login-form.tsx")
for (const needle of [
  "github@starter.local",
  "facebook@starter.local",
  "GitHubIcon",
  "FacebookIcon",
  "showSocial",
  "Or continue with",
]) {
  if (login.includes(needle)) {
    errors.push(`login-form.tsx masih memuat social/demo: ${needle}`)
  }
}

// 3) DEMO_POS_PINS dihapus
const posSec = read("apps/web/src/lib/pos-security-store.ts")
if (posSec.includes("DEMO_POS_PINS")) {
  errors.push("pos-security-store.ts masih mengekspor/memakai DEMO_POS_PINS")
}

// 4) README tidak menawarkan demo login bebas
const readme = read("README.md")
if (/demo@starter\.local|email\/password apa saja|Demo login:/i.test(readme)) {
  errors.push("README.md masih menyebut demo login bebas")
}

// 5) License production env (file atau cukup contoh + script package)
const envProd = exists("apps/web/.env.production")
  ? read("apps/web/.env.production")
  : read("apps/web/.env.production.example")
if (!/VITE_LICENSE_REQUIRED\s*=\s*true/.test(envProd)) {
  errors.push(".env.production(.example) wajib VITE_LICENSE_REQUIRED=true")
}
if (envProd.includes("VITE_LICENSE_PUBLIC_KEY_B64URL=")) {
  const m = envProd.match(/VITE_LICENSE_PUBLIC_KEY_B64URL=([A-Za-z0-9_-]*)/)
  const key = m?.[1] ?? ""
  if (key && key.length !== 43) {
    errors.push(`VITE_LICENSE_PUBLIC_KEY_B64URL panjang ${key.length} (wajib 43 char base64url)`)
  }
  // File contoh boleh kosong; file produksi harus terisi.
  if (exists("apps/web/.env.production") && key.length !== 43) {
    errors.push("apps/web/.env.production public key wajib 43 char")
  }
}

// 6) VITE_SEED_PROFILE tidak memaksa demo
const webEnvExample = read("apps/web/.env.example")
if (/VITE_SEED_PROFILE\s*=\s*demo/i.test(webEnvExample)) {
  errors.push(".env.example tidak boleh VITE_SEED_PROFILE=demo untuk go-live")
}

// 7) Packaging scripts ada
for (const rel of [
  "scripts/package-nest-sidecar.sh",
  "scripts/fetch-portable-node.sh",
  "scripts/prepare-desktop-dev.sh",
]) {
  if (!exists(rel)) errors.push(`missing script: ${rel}`)
}

// 8) Sidecar resolve path ada di Rust
const sidecarRs = read("apps/web/src-tauri/src/sidecar.rs")
if (!sidecarRs.includes("resolve_api_entry") || !sidecarRs.includes("KIT_API_ENTRY")) {
  errors.push("sidecar.rs harus resolve KIT_API_ENTRY / api/main.js")
}

// 9) Residual demo email di employees (peringatan keras)
const employees = read("apps/web/src/lib/employees-store.ts")
if (/demo@starter\.local/i.test(employees)) {
  errors.push("employees-store.ts masih memuat demo@starter.local")
}

// 10) Stock allow-negative (regresi clamp)
const posSvc = read("backends/api/src/pos/pos.service.ts")
if (/nextQty\s*=\s*Math\.max\(\s*0\s*,\s*current/.test(posSvc)) {
  errors.push("pos.service.ts masih clamp stok ke 0 — go-live izinkan qty negatif")
}

// 11) CORS Tauri origins (B03)
const mainTs = read("backends/api/src/main.ts")
if (!mainTs.includes("enableCors") || !mainTs.includes("tauri.localhost")) {
  errors.push("main.ts wajib enableCors dengan origin tauri.localhost")
}

// 12) Fetch bind smoke (B02)
const safeFetch = read("packages/client-sdk/src/safe-fetch.ts")
if (!safeFetch.includes("fetch.bind") && !safeFetch.includes(".bind(g)")) {
  errors.push("safe-fetch.ts wajib bind fetch ke globalThis")
}
const httpRepo = read("packages/client-sdk/src/http-repository.ts")
if (!httpRepo.includes("getSafeFetch")) {
  errors.push("http-repository.ts wajib memakai getSafeFetch")
}

// 13) Inventory qty SoT Nest — jangan overwrite dari sync UI (B06)
const entitiesSvc = read("backends/api/src/entities/entities.service.ts")
if (!entitiesSvc.includes('collection === "inventory"') || !entitiesSvc.includes("delete stripped.quantity")) {
  errors.push("entities.service.ts wajib strip quantity pada update inventory")
}
const bridge = read("apps/web/src/lib/collection-bridge.ts")
if (!bridge.includes('name === "inventory"') || !bridge.includes("quantity")) {
  errors.push("collection-bridge.ts wajib skip overwrite quantity inventory")
}

// 14) Sidecar hanya master (B09)
const lanRoleRs = read("apps/web/src-tauri/src/lan_role.rs")
const libRs = read("apps/web/src-tauri/src/lib.rs")
// Sidecar hanya untuk master; PC baru menunggu wizard (peran "unset" → tidak listen di LAN).
if (
  !lanRoleRs.includes("should_start_sidecar") ||
  !/Some\("slave"\) => return false/.test(lanRoleRs) ||
  !/None => existing_master_db/.test(lanRoleRs) ||
  !libRs.includes("should_start_sidecar")
) {
  errors.push("Tauri harus skip sidecar untuk slave dan sebelum peran dipilih (should_start_sidecar)")
}

// 15) Default IDR + PPN (B21/B22)
const currency = read("apps/web/src/lib/currency-settings.ts")
if (!/DEFAULT_CURRENCY_SETTINGS[\s\S]*code:\s*"IDR"/.test(currency)) {
  errors.push("DEFAULT_CURRENCY_SETTINGS wajib code IDR")
}
const tax = read("apps/web/src/lib/tax-settings.ts")
if (!/label:\s*"PPN"/.test(tax) || !/ratePercent:\s*11/.test(tax)) {
  errors.push("DEFAULT_TAX_SETTINGS wajib PPN 11%")
}

// 16) Auth secrets stripped by default (B11)
// SECRET_KEYS kini terpusat di access/collection-policy.ts (dipakai /collections dan /sync);
// includeSecrets hanya dihormati untuk PC master (mayReadSecrets).
const policySrc = read("backends/api/src/access/collection-policy.ts")
const entitiesCtl = read("backends/api/src/entities/entities.controller.ts")
if (
  !policySrc.includes("SECRET_KEYS") ||
  !policySrc.includes("mayReadSecrets") ||
  !entitiesSvc.includes("stripSecretFields") ||
  !entitiesSvc.includes("includeSecrets") ||
  !entitiesCtl.includes("mayReadSecrets(")
) {
  errors.push("secrets wajib di-strip (SECRET_KEYS di collection-policy) + includeSecrets hanya untuk master")
}

// 17) Sidecar memakai API + Node BAWAAN (E01): resource dipetakan ke <resource_dir>/api
// dan <resource_dir>/node — tempat yang dicari sidecar.rs. Glob "resources/api/**/*"
// mempertahankan path relatif (<resource_dir>/resources/api) sehingga dulu tak terpakai.
try {
  const tauriConf = JSON.parse(read("apps/web/src-tauri/tauri.conf.json"))
  const res = tauriConf?.bundle?.resources
  const mapped = res && !Array.isArray(res) && typeof res === "object" ? res : null
  if (!mapped || mapped["resources/api/"] !== "api/" || mapped["resources/node/"] !== "node/") {
    errors.push('tauri.conf.json bundle.resources wajib memetakan {"resources/api/": "api/", "resources/node/": "node/"} (E01)')
  }
} catch (e) {
  errors.push(`tauri.conf.json: ${e instanceof Error ? e.message : e}`)
}
if (!sidecarRs.includes("bundled_api_entry") || !sidecarRs.includes("bundled_node_bin")) {
  errors.push("sidecar.rs wajib mencari api/main.js & node bawaan di resource_dir (E01)")
}

if (errors.length) {
  console.error("assert-go-live FAILED:")
  for (const e of errors) console.error(" -", e)
  process.exit(1)
}

console.log(
  "assert-go-live: OK (seed blank, CORS, fetch bind, stock SoT, sidecar slave, IDR/PPN, no demo)",
)
