#!/usr/bin/env node
/**
 * Pastikan / set / bump versi aplikasi = tag rilis (v1.2.3 / v1.2.3-rc.1).
 *
 *   node scripts/check-release-version.mjs v1.0.0-rc.1
 *   node scripts/check-release-version.mjs --set 1.0.0-rc.2
 *   node scripts/check-release-version.mjs --bump auto|rc|patch|minor|major
 *     → naikkan versi di semua file; cetak `version=` dan (jika GITHUB_OUTPUT) tulis output CI
 *
 * Sumber versi installer: apps/web/src-tauri/tauri.conf.json; Cargo.toml + package.json
 * root/web harus sama.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs"

const files = {
  tauri: "apps/web/src-tauri/tauri.conf.json",
  cargo: "apps/web/src-tauri/Cargo.toml",
  root: "package.json",
  web: "apps/web/package.json",
}
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/

function read() {
  return {
    tauri: JSON.parse(readFileSync(files.tauri, "utf8")).version,
    cargo: (readFileSync(files.cargo, "utf8").match(/^version\s*=\s*"([^"]+)"/m) ?? [])[1],
    root: JSON.parse(readFileSync(files.root, "utf8")).version,
    web: JSON.parse(readFileSync(files.web, "utf8")).version,
  }
}

function setVersion(v) {
  if (!SEMVER.test(v)) throw new Error(`Versi tidak valid: ${v}`)
  for (const key of ["tauri", "root", "web"]) {
    const f = files[key]
    writeFileSync(f, readFileSync(f, "utf8").replace(/("version"\s*:\s*")[^"]+(")/, `$1${v}$2`))
  }
  writeFileSync(
    files.cargo,
    readFileSync(files.cargo, "utf8").replace(/^(version\s*=\s*")[^"]+(")/m, `$1${v}$2`),
  )
}

/**
 * @param {string} current
 * @param {"auto"|"rc"|"patch"|"minor"|"major"} kind
 */
function bumpVersion(current, kind) {
  const m = String(current).match(SEMVER)
  if (!m) throw new Error(`Versi saat ini tidak valid: ${current}`)
  let major = Number(m[1])
  let minor = Number(m[2])
  let patch = Number(m[3])
  const pre = m[4] ?? ""

  const resolved =
    kind === "auto" ? (pre ? "rc" : "patch") : kind

  if (resolved === "major") {
    return `${major + 1}.0.0`
  }
  if (resolved === "minor") {
    return `${major}.${minor + 1}.0`
  }
  if (resolved === "patch") {
    if (pre) {
      // Lepas prerelease → rilis stabil patch yang sama (1.0.0-rc.3 → 1.0.0)
      return `${major}.${minor}.${patch}`
    }
    return `${major}.${minor}.${patch + 1}`
  }
  if (resolved === "rc") {
    const rc = /^rc\.(\d+)$/i.exec(pre)
    if (rc) return `${major}.${minor}.${patch}-rc.${Number(rc[1]) + 1}`
    if (!pre) return `${major}.${minor}.${patch + 1}-rc.1`
    // Prerelease lain (beta.1, dll.): ganti ke rc.1 pada patch berikutnya
    return `${major}.${minor}.${patch + 1}-rc.1`
  }
  throw new Error(`Jenis bump tidak dikenal: ${kind}`)
}

function writeCiOutput(version) {
  const tag = `v${version}`
  console.log(`version=${version}`)
  console.log(`tag=${tag}`)
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `version=${version}\ntag=${tag}\n`,
    )
  }
}

const args = process.argv.slice(2)

if (args[0] === "--set") {
  const v = String(args[1] ?? "").replace(/^v/, "")
  setVersion(v)
  console.log(`Versi diset ke ${v}:`, read())
  process.exit(0)
}

if (args[0] === "--bump") {
  const kind = /** @type {"auto"|"rc"|"patch"|"minor"|"major"} */ (args[1] ?? "auto")
  if (!["auto", "rc", "patch", "minor", "major"].includes(kind)) {
    console.error(`Bump harus auto|rc|patch|minor|major (dapat: ${kind})`)
    process.exit(1)
  }
  const got = read()
  const drift = Object.entries(got).filter(([, v]) => v !== got.tauri)
  if (drift.length) {
    console.error(
      `File versi tidak seragam sebelum bump: ${drift.map(([k, v]) => `${files[k]}=${v}`).join(", ")} (tauri=${got.tauri})`,
    )
    process.exit(1)
  }
  const next = bumpVersion(got.tauri, kind)
  setVersion(next)
  console.log(`Bump ${kind}: ${got.tauri} → ${next}`)
  console.log("File:", read())
  writeCiOutput(next)
  process.exit(0)
}

const tag = String(args[0] ?? process.env.RELEASE_TAG ?? process.env.GITHUB_REF_NAME ?? "")
if (!/^v/.test(tag)) {
  console.error(`Tag rilis harus diawali "v" (dapat: "${tag}")`)
  process.exit(1)
}
const want = tag.slice(1)
if (!SEMVER.test(want)) {
  console.error(`Tag ${tag} bukan semver (contoh: v1.0.0 atau v1.0.0-rc.1)`)
  process.exit(1)
}
const got = read()
const bad = Object.entries(got).filter(([, v]) => v !== want)
if (bad.length) {
  console.error(`Versi tidak cocok dengan tag ${tag}: ${bad.map(([k, v]) => `${files[k]}=${v}`).join(", ")}`)
  console.error(`Perbaiki: node scripts/check-release-version.mjs --set ${want} lalu commit sebelum membuat tag.`)
  process.exit(1)
}
console.log(`Versi ${want} cocok di semua file (${Object.keys(got).join(", ")}) untuk tag ${tag}`)
