/**
 * latest.json untuk Tauri updater (repo rilis publik, artefak statis).
 * Catatan rilis dibuat di sini — bukan dari git log repo privat.
 */
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

export const RELEASES_REPO = "arjunapanji21/erp-minimarket-releases"

export const UPDATER_ENDPOINT =
  "https://github.com/arjunapanji21/erp-minimarket-releases/releases/latest/download/latest.json"

const VERSION_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/
const FILE_RE = /^[A-Za-z0-9._-]+\.exe$/

export function normalizeReleaseVersion(version) {
  const ver = String(version ?? "").trim().replace(/^v/i, "")
  if (!VERSION_RE.test(ver)) {
    throw new Error(`Versi rilis tidak valid: ${version}`)
  }
  return ver
}

/** Ringkasan singkat untuk GitHub Release publik dan kolom `notes` updater. */
export function publicReleaseNotes(version) {
  const ver = normalizeReleaseVersion(version)
  return [
    `LUNAKERAS ERP ${ver} untuk Windows.`,
    "",
    "Pasang pembaruan di PC master terlebih dahulu, lalu di setiap PC kasir.",
    "Tutup shift kasir dan kirim nota yang masih menunggu sebelum memasang.",
    "Folder data %APPDATA%\\LUNAKERAS ERP (database, backup, pairing) tidak dihapus.",
  ].join("\n")
}

export function updaterDownloadUrl(version, fileName) {
  const ver = normalizeReleaseVersion(version)
  const name = String(fileName ?? "")
  if (!FILE_RE.test(name)) {
    throw new Error("Nama file pemasang tidak valid")
  }
  return `https://github.com/${RELEASES_REPO}/releases/download/v${ver}/${name}`
}

function assertPublicNotes(notes) {
  const text = String(notes ?? "").trim()
  if (!text) throw new Error("Catatan rilis kosong")
  if (/github\.com\/[^/\s]+\/[^/\s]+\/commit\/|Full Changelog/i.test(text)) {
    throw new Error("Catatan rilis berisi riwayat commit")
  }
  const masterAt = text.indexOf("PC master")
  const cashierAt = text.indexOf("PC kasir")
  if (masterAt === -1 || cashierAt === -1 || masterAt > cashierAt) {
    throw new Error("Catatan rilis harus memasang PC master sebelum PC kasir")
  }
  return text
}

export function normalizeSignature(signature) {
  const text = String(signature ?? "").replace(/\r\n/g, "\n").trim()
  if (!text) throw new Error("Tanda tangan updater kosong")
  return text
}

/**
 * @param {{ version: string, notes: string, pubDate: string, signature: string, fileName: string }} input
 */
export function buildLatestJson(input) {
  const version = normalizeReleaseVersion(input.version)
  const notes = assertPublicNotes(input.notes)
  const pubDate = String(input.pubDate ?? "").trim()
  if (Number.isNaN(Date.parse(pubDate))) {
    throw new Error("pub_date bukan tanggal RFC 3339")
  }
  const signature = normalizeSignature(input.signature)
  const url = updaterDownloadUrl(version, input.fileName)
  return {
    version,
    notes,
    pub_date: new Date(pubDate).toISOString(),
    platforms: {
      "windows-x86_64": {
        signature,
        url,
      },
    },
  }
}

function arg(name) {
  const index = process.argv.indexOf(name)
  const value = index === -1 ? "" : process.argv[index + 1]
  if (!value || value.startsWith("--")) {
    console.error(`Argumen ${name} wajib diisi`)
    process.exit(1)
  }
  return value
}

function main() {
  const version = arg("--version")
  const fileName = arg("--file")
  const signature = fs.readFileSync(arg("--signature-file"), "utf8")
  const out = arg("--out")
  const notesOut = arg("--notes-out")
  const notes = publicReleaseNotes(version)
  const manifest = buildLatestJson({
    version,
    notes,
    pubDate: new Date().toISOString(),
    signature,
    fileName,
  })
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true })
  fs.mkdirSync(path.dirname(path.resolve(notesOut)), { recursive: true })
  fs.writeFileSync(notesOut, `${notes}\n`)
  fs.writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`latest.json ${manifest.version} → ${manifest.platforms["windows-x86_64"].url}`)
}

const invoked =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href

if (invoked) main()
