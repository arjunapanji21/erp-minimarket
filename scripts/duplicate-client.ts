/**
 * Perkakas duplikasi klien (Fase H — architecture.md §15/§16).
 *
 *   # Alias root: ./new  (meneruskan argumen ke skrip ini)
 *
 *   # Wizard terminal (tanpa file config manual)
 *   ./new --target ../kopi-jaya [--git]
 *   ./new   # --target & --git ditanya di terminal
 *
 *   # Non-interaktif (CI / config sudah siap)
 *   ./new --config client.config.json --target ../kopi-jaya [--git]
 *
 * Menyalin kit menjadi deployment klien: salinan bersih (tanpa .git/node_modules/
 * artefak build), identitas diterapkan dari client.config.json pada titik jangkar
 * resmi, dan DEPLOYMENT.md diringkas untuk checklist serah terima.
 * Skrip GAGAL KERAS bila config tidak valid atau jangkar tidak ditemukan —
 * berhenti berarti eskalasi keputusan (ADR), bukan tambal sulam.
 */
import { execFileSync } from "node:child_process"
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { createInterface } from "node:readline/promises"
import { stdin as input, stdout as output } from "node:process"
import {
  CLIENT_BACKENDS,
  DEPLOYMENT_MODES,
  RETAIL_ERP_DEFAULT_MODULES,
  SOLUTION_PROFILE_MODULES,
  SOLUTION_PROFILES,
  SLUG_RE,
  effectiveModules,
  isLanDeploymentMode,
  resolveAppIdentifier,
  resolveBackendKind,
  validateClientConfig,
} from "../packages/core/src/client-config.ts"
import {
  PUBLIC_TEMPLATE_IDS,
  type ClientBackendChoice,
  type ClientConfigFile,
  type PublicTemplateId,
  type SeedProfileId,
  type SolutionProfileId,
} from "../packages/contracts/src/client-config.ts"
import type { DeploymentMode } from "../packages/contracts/src/capabilities.ts"

/**
 * Baca `--name value`, `--name=value`, atau bentuk tanpa spasi `--name../path`.
 * (Sering salah ketik: `--target../foo` atau `--target ../foo--git`.)
 */
function arg(name: string): string | undefined {
  const flag = `--${name}`
  const argv = process.argv
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i]!
    if (a === flag) {
      const next = argv[i + 1]
      if (!next || next.startsWith("--")) return undefined
      return next
    }
    if (a.startsWith(`${flag}=`)) return a.slice(flag.length + 1) || undefined
    // --target../erp-minimarket (tanpa spasi / tanpa =)
    if (a.startsWith(flag) && a.length > flag.length) {
      const rest = a.slice(flag.length)
      if (rest.startsWith("=")) return rest.slice(1) || undefined
      if (!rest.startsWith("-")) return rest
    }
  }
  return undefined
}

/** Pisahkan `--git` yang tidak sengaja nempel di ujung path target. */
function normalizeTargetPath(raw: string): { target: string; gluedGit: boolean } {
  if (raw.endsWith("--git")) {
    return { target: raw.slice(0, -"--git".length), gluedGit: true }
  }
  return { target: raw, gluedGit: false }
}

const USAGE = `Pakai:
  ./new --target ../kopi-jaya --git
  ./new --target=../kopi-jaya --git
  ./new --config <client.config.json> --target <folder> [--git]

Penting: spasi antara --target dan path, serta antara path dan --git.
  Benar:  ./new --target ../erp-minimarket --git
  Salah:  ./new --target../erp-minimarket--git

Tanpa --config: wizard terminal mengisi seluruh info klien.
Tanpa --target: path folder tujuan ditanya di terminal.`

function printUsageAndExit(code = 2): never {
  console.error(USAGE)
  process.exit(code)
}

/** Pembaca baris: TTY → readline; pipe/file → buffer stdin (andal untuk uji & CI). */
interface LineReader {
  question(prompt: string): Promise<string>
  close(): void
}

function createLineReader(): LineReader {
  if (input.isTTY) {
    const rl = createInterface({ input, output })
    return {
      question: (prompt) => rl.question(prompt),
      close: () => rl.close(),
    }
  }
  const lines = readFileSync(0, "utf8").split(/\r?\n/)
  let i = 0
  return {
    async question(prompt: string) {
      output.write(prompt)
      const line = i < lines.length ? (lines[i] ?? "") : ""
      i += 1
      output.write(`${line}\n`)
      return line
    },
    close() {},
  }
}

async function ask(rl: LineReader, prompt: string, fallback?: string): Promise<string> {
  const suffix = fallback !== undefined ? ` [${fallback}]` : ""
  const answer = (await rl.question(`${prompt}${suffix}: `)).trim()
  if (answer === "" && fallback !== undefined) return fallback
  return answer
}

async function askRequired(rl: LineReader, prompt: string, validate?: (v: string) => string | null): Promise<string> {
  for (;;) {
    const v = await ask(rl, prompt)
    if (!v) {
      console.log("  (wajib diisi)")
      continue
    }
    if (validate) {
      const err = validate(v)
      if (err) {
        console.log(`  ${err}`)
        continue
      }
    }
    return v
  }
}

async function askChoice<T extends string>(
  rl: LineReader,
  prompt: string,
  choices: readonly T[],
  fallback: T,
): Promise<T> {
  const list = choices.map((c, i) => `  ${i + 1}. ${c}`).join("\n")
  for (;;) {
    console.log(`${prompt}\n${list}`)
    const raw = await ask(rl, "Pilih nomor atau nilai", fallback)
    const asNum = Number.parseInt(raw, 10)
    if (!Number.isNaN(asNum) && asNum >= 1 && asNum <= choices.length) {
      return choices[asNum - 1]!
    }
    if ((choices as readonly string[]).includes(raw)) return raw as T
    console.log(`  Pilihan tidak valid. Gunakan 1–${choices.length} atau nilai persis.`)
  }
}

async function askYesNo(rl: LineReader, prompt: string, fallback: boolean): Promise<boolean> {
  const def = fallback ? "Y/n" : "y/N"
  for (;;) {
    const raw = (await ask(rl, `${prompt} (${def})`)).toLowerCase()
    if (raw === "") return fallback
    if (raw === "y" || raw === "ya" || raw === "yes") return true
    if (raw === "n" || raw === "tidak" || raw === "no") return false
    console.log("  Jawab y atau n.")
  }
}

async function askModules(rl: LineReader, profile: SolutionProfileId): Promise<string[]> {
  const available = SOLUTION_PROFILE_MODULES[profile]
  if (available.length === 0) {
    console.log("Profil blank: tidak ada modul domain.")
    return []
  }
  const retailDefault = RETAIL_ERP_DEFAULT_MODULES.filter((m) => available.includes(m))
  console.log("\nModul domain tersedia:")
  available.forEach((m, i) => console.log(`  ${i + 1}. ${m}`))
  if (profile === "erp" && retailDefault.length > 0) {
    console.log(`\nDefault ritel/minimarket: ${retailDefault.join(", ")}`)
    const useRetail = await askYesNo(rl, "Pakai paket ritel minimarket (disarankan)?", true)
    if (useRetail) return [...retailDefault]
  }
  const all = await askYesNo(rl, "Aktifkan semua modul profil?", false)
  if (all) return [...available]

  for (;;) {
    const raw = await ask(
      rl,
      "Nomor modul (pisah koma, mis. 1,2,4) atau id (pisah koma)",
      retailDefault.length > 0 ? retailDefault.join(",") : available.join(","),
    )
    const parts = raw.split(/[\s,]+/).filter(Boolean)
    const picked = new Set<string>()
    let ok = true
    for (const p of parts) {
      const n = Number.parseInt(p, 10)
      if (!Number.isNaN(n) && n >= 1 && n <= available.length) {
        picked.add(available[n - 1]!)
        continue
      }
      if (available.includes(p)) {
        picked.add(p)
        continue
      }
      console.log(`  Tidak dikenal: ${p}`)
      ok = false
      break
    }
    if (ok) return [...picked]
  }
}

async function promptClientConfig(rl: LineReader): Promise<ClientConfigFile> {
  console.log("\n=== Wizard konfigurasi klien (Tauri-Expo Kit) ===\n")

  for (;;) {
    const slug = await askRequired(rl, "Slug teknis (huruf kecil/angka/-, mis. kopi-jaya)", (v) =>
      SLUG_RE.test(v) ? null : 'Format: huruf kecil, angka, tanda hubung (mis. "kopi-jaya").',
    )
    const businessName = await askRequired(rl, "Nama usaha (tampil di UI / judul)")
    const legalNameRaw = await ask(rl, "Nama legal (opsional, Enter = kosong)")
    const domainRaw = await ask(rl, "Domain website (opsional)", "")

    const solutionProfile = await askChoice(rl, "Profil solusi", SOLUTION_PROFILES, "erp")
    console.log(
      "  Catatan mode: `lan` = satu build master+slave. Peran diatur di app:\n" +
        "  IP master kosong → perangkat ini master; IP master diisi → slave.",
    )
    const deploymentMode = await askChoice(rl, "Mode deployment", DEPLOYMENT_MODES, "lan")

    let backend = await askChoice(rl, "Backend", CLIENT_BACKENDS, "nest-sqlite")
    while (isLanDeploymentMode(deploymentMode) && backend === "gas") {
      console.log("  Mode LAN tidak boleh backend GAS langsung (ADR-005/006). Pilih nest-sqlite/postgres.")
      backend = await askChoice(rl, "Backend", CLIENT_BACKENDS, "nest-sqlite")
    }

    const publicEnabled = await askYesNo(rl, "Website publik (Next.js landing) aktif?", true)
    let templateId: PublicTemplateId = "template-1"
    if (publicEnabled) {
      templateId = await askChoice(rl, "Template publik (ADR-007, terkunci vendor)", PUBLIC_TEMPLATE_IDS, "template-1")
    }

    const modules = await askModules(rl, solutionProfile)
    const primaryColor = await ask(rl, "Warna primer branding (opsional)", "#7c4a21")
    const logoPath = await ask(rl, "Path logo relatif (opsional)", "branding/logo.png")
    const seedProfile = await askChoice(rl, "Seed data awal", ["blank", "demo"] as const, "blank")

    const draft: ClientConfigFile = {
      client: {
        slug,
        businessName,
        ...(legalNameRaw ? { legalName: legalNameRaw } : {}),
        ...(domainRaw ? { domain: domainRaw } : {}),
      },
      solutionProfile: solutionProfile as SolutionProfileId,
      deploymentMode: deploymentMode as DeploymentMode,
      backend: backend as ClientBackendChoice,
      publicSite: {
        enabled: publicEnabled,
        templateId,
      },
      modules,
      branding: {
        ...(primaryColor ? { primaryColor } : {}),
        ...(logoPath ? { logoPath } : {}),
      },
      seedProfile: seedProfile as SeedProfileId,
    }

    const validation = validateClientConfig(draft)
    if (!validation.ok) {
      console.error("\nKonfigurasi belum valid:")
      for (const e of validation.errors) console.error(`  - ${e}`)
      console.log("\nUlangi pengisian.\n")
      continue
    }

    const config = validation.value!
    const identifier = resolveAppIdentifier(config)
    console.log("\n--- Ringkasan ---")
    console.log(`  Usaha      : ${config.client.businessName}`)
    console.log(`  Slug       : ${config.client.slug}`)
    console.log(`  Identifier : ${identifier}`)
    console.log(`  Profil     : ${config.solutionProfile}`)
    console.log(`  Mode       : ${config.deploymentMode}`)
    console.log(`  Backend    : ${config.backend}`)
    console.log(`  Publik     : ${config.publicSite.enabled ? config.publicSite.templateId : "nonaktif"}`)
    console.log(`  Modul      : ${config.modules.join(", ") || "(tidak ada)"}`)
    console.log(`  Seed       : ${config.seedProfile}`)
    console.log("-----------------\n")

    if (await askYesNo(rl, "Lanjut duplikasi dengan konfigurasi ini?", true)) {
      return config
    }
    console.log("\nMengulang wizard…\n")
  }
}

async function loadOrPromptConfig(configPath: string | undefined, rl: LineReader | null): Promise<ClientConfigFile> {
  if (configPath) {
    const raw = JSON.parse(readFileSync(resolve(configPath), "utf8")) as unknown
    const validation = validateClientConfig(raw)
    if (!validation.ok) {
      console.error("client.config.json TIDAK VALID:")
      for (const e of validation.errors) console.error(`  - ${e}`)
      process.exit(1)
    }
    return validation.value!
  }

  if (!rl) {
    console.error("Tanpa --config diperlukan wizard terminal, atau berikan --config.")
    printUsageAndExit()
  }
  return promptClientConfig(rl)
}

async function main(): Promise<void> {
  const configPath = arg("config")
  let targetArg = arg("target")
  let withGit = process.argv.includes("--git")
  const needsRl = !configPath || !targetArg

  // Tanpa argumen sama sekali di non-TTY → tampilkan cara pakai (hindari hang).
  if (!configPath && !targetArg && !input.isTTY) {
    printUsageAndExit()
  }

  let rl: LineReader | null = null
  if (needsRl) {
    rl = createLineReader()
  }

  try {
    if (!targetArg) {
      if (!rl) {
        console.error("--target wajib bila tidak ada TTY.")
        printUsageAndExit()
      }
      targetArg = await askRequired(rl, "Folder tujuan (relatif/absolut, mis. ../kopi-jaya)")
    }

    const normalized = normalizeTargetPath(targetArg)
    if (normalized.gluedGit) {
      console.warn(
        'Catatan: "--git" nempel di path target — dipisah otomatis. Pakai: --target <folder> --git',
      )
      withGit = true
    }
    targetArg = normalized.target

    const kitRoot = resolve(import.meta.dirname, "..")
    const target = resolve(targetArg)
    if (existsSync(target)) {
      console.error(`Target sudah ada: ${target} — duplikasi tidak menimpa deployment yang ada.`)
      process.exit(1)
    }

    const config = await loadOrPromptConfig(configPath, rl)

    // Tanya --git hanya di wizard (tanpa --config); mode file tetap eksplisit lewat flag.
    if (!configPath && !process.argv.includes("--git") && rl) {
      withGit = await askYesNo(rl, "Inisialisasi repo git baru (--git)?", true)
    }

    const EXCLUDED = new Set([
      ".git", "node_modules", ".pnpm-store", "dist", ".next", "target", ".turbo", ".vercel",
      ".cursor", ".DS_Store",
    ])
    cpSync(kitRoot, target, {
      recursive: true,
      filter: (src) => !EXCLUDED.has(src.split("/").pop() ?? ""),
    })
    console.log(`✓ Tersalin bersih ke ${target}`)

    function patch(relPath: string, replacements: Array<[string, string]>): void {
      const file = resolve(target, relPath)
      let text = readFileSync(file, "utf8")
      for (const [from, to] of replacements) {
        if (!text.includes(from)) {
          console.error(`Jangkar tidak ditemukan di ${relPath}: ${JSON.stringify(from)} — berhenti; ini eskalasi ADR, bukan tambal sulam.`)
          process.exit(1)
        }
        text = text.replace(from, to)
      }
      writeFileSync(file, text)
      console.log(`✓ Identitas diterapkan: ${relPath}`)
    }

    const identifier = resolveAppIdentifier(config)
    patch("package.json", [[`"name": "offline-app-starter"`, `"name": "${config.client.slug}"`]])
    patch("apps/web/index.html", [["<title>Tauri-Expo Kit</title>", `<title>${config.client.businessName}</title>`]])
    patch("apps/web/src-tauri/tauri.conf.json", [
      [`"productName": "Tauri-Expo Kit"`, `"productName": "${config.client.businessName}"`],
      [`"identifier": "com.starter.offlineapp"`, `"identifier": "${identifier}"`],
    ])
    patch("apps/landing/src/lib/public-site.ts", [
      [`storeName: "Tauri-Expo Kit"`, `storeName: "${config.client.businessName}"`],
      [`templateId: "template-1"`, `templateId: "${config.publicSite.templateId}"`],
    ])

    writeFileSync(resolve(target, "client.config.json"), JSON.stringify(config, null, 2) + "\n")
    console.log("✓ client.config.json ditulis")

    const backend = resolveBackendKind(config)
    const deployment = `# Deployment — ${config.client.businessName}

Dihasilkan oleh \`scripts/duplicate-client.ts\` dari Tauri-Expo Kit. Konfigurasi
klien yang mengikat ada di \`client.config.json\` (satu-satunya sumber identitas).

| Aspek | Nilai |
|---|---|
| Slug / identifier | \`${config.client.slug}\` / \`${identifier}\` |
| Profil solusi | ${config.solutionProfile} |
| Mode deployment | ${config.deploymentMode} |
| Backend | ${config.backend} (adapter: ${backend.adapter}${backend.databaseKind ? `, dialek: ${backend.databaseKind}` : ""}) |
| Template publik | ${config.publicSite.enabled ? config.publicSite.templateId : "(website publik nonaktif)"} — terkunci vendor (ADR-007) |
| Seed | ${config.seedProfile} |
| Modul aktif | ${effectiveModules(config).join(", ")} |

## Mode LAN (bila \`deploymentMode\` = lan)

Satu build untuk master dan slave. Peran diatur **di aplikasi** (Settings → Peran LAN):

- **IP master kosong** → perangkat ini master (menjalankan data final / sidecar API).
- **IP master diisi** (mis. \`192.168.1.10\`) → perangkat ini slave (sync ke alamat itu).

Tidak ada installer/build terpisah khusus slave.

## Langkah berikutnya (docs/client-duplication-checklist.md)

1. \`pnpm install\` lalu verifikasi build tiap shell yang dipakai.
2. Perangkat & jaringan (mode LAN): PC master (IP kosong), kasir slave (isi IP master), petakan printer + test print.
3. Cloud/website (bila aktif): deploy relay + Next.js, arahkan domain, uji publish & lead.
4. Lisensi: kirim HWID master ke Lunakeras, impor \`license.key\`.
5. Serah terima: backup awal + uji restore, ganti kata sandi demo, catat di registry vendor.
`
    writeFileSync(resolve(target, "DEPLOYMENT.md"), deployment)
    console.log("✓ DEPLOYMENT.md ditulis")

    if (withGit) {
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: target })
      execFileSync("git", ["add", "-A"], { cwd: target })
      execFileSync("git", ["commit", "-q", "-m", `Deployment awal ${config.client.businessName} (dari Tauri-Expo Kit)`], {
        cwd: target,
      })
      console.log("✓ Repo git baru diinisialisasi dengan commit awal")
    }

    console.log(`\nDuplikasi selesai: ${config.client.businessName} → ${target}`)
    console.log("Ingat: jangan edit arsitektur di deployment klien — kebutuhan di luar titik ekstensi = ADR baru.")
  } finally {
    rl?.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
