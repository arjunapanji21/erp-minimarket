#!/usr/bin/env node
/**
 * Pastikan versi aplikasi = versi tag rilis (v1.2.3 / v1.2.3-rc.1).
 *   node scripts/check-release-version.mjs v1.0.0-rc.1      (atau env RELEASE_TAG / GITHUB_REF_NAME)
 *   node scripts/check-release-version.mjs --set 1.0.0-rc.2 (ubah semua file versi sekaligus)
 * Sumber versi installer: apps/web/src-tauri/tauri.conf.json; Cargo.toml (KIT_APP_VERSION di
 * sidecar) dan package.json root harus sama agar laporan/backup mencatat versi yang benar.
 */
import { readFileSync, writeFileSync } from "node:fs"

const files = {
  tauri: "apps/web/src-tauri/tauri.conf.json",
  cargo: "apps/web/src-tauri/Cargo.toml",
  root: "package.json",
  web: "apps/web/package.json",
}
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/

function read() {
  return {
    tauri: JSON.parse(readFileSync(files.tauri, "utf8")).version,
    cargo: (readFileSync(files.cargo, "utf8").match(/^version\s*=\s*"([^"]+)"/m) ?? [])[1],
    root: JSON.parse(readFileSync(files.root, "utf8")).version,
    web: JSON.parse(readFileSync(files.web, "utf8")).version,
  }
}

const args = process.argv.slice(2)
if (args[0] === "--set") {
  const v = String(args[1] ?? "").replace(/^v/, "")
  if (!SEMVER.test(v)) throw new Error(`Versi tidak valid: ${v}`)
  for (const key of ["tauri", "root", "web"]) {
    const f = files[key]
    writeFileSync(f, readFileSync(f, "utf8").replace(/("version"\s*:\s*")[^"]+(")/, `$1${v}$2`))
  }
  writeFileSync(files.cargo, readFileSync(files.cargo, "utf8").replace(/^(version\s*=\s*")[^"]+(")/m, `$1${v}$2`))
  console.log(`Versi diset ke ${v}:`, read())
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
