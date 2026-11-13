// Pembaruan aplikasi: penahan shift/antrean + bentuk latest.json publik.
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import {
  UPDATER_ENDPOINT,
  buildLatestJson,
  publicReleaseNotes,
} from "../../../scripts/updater-manifest.mjs"
import { appUpdateInstallBlock, downloadThenInstall } from "../src/lib/app-update-policy.ts"

let pass = 0
const eq = (actual: unknown, expected: unknown) => {
  assert.equal(actual, expected)
  pass++
}

const openShift = appUpdateInstallBlock({ shiftOpen: true, pendingOutbox: 0 })
assert.equal(openShift.ok, false)
assert.match(openShift.ok ? "" : openShift.reason, /Shift kasir masih terbuka/)
pass++

const pending = appUpdateInstallBlock({ shiftOpen: false, pendingOutbox: 2 })
assert.equal(pending.ok, false)
assert.match(pending.ok ? "" : pending.reason, /2 nota masih menunggu/)
pass++

const both = appUpdateInstallBlock({ shiftOpen: true, pendingOutbox: 1 })
assert.equal(both.ok, false)
if (!both.ok) {
  assert.match(both.reason, /Shift kasir/)
  assert.match(both.reason, /1 nota/)
  pass++
}

eq(appUpdateInstallBlock({ shiftOpen: false, pendingOutbox: 0 }).ok, true)
eq(appUpdateInstallBlock({ shiftOpen: false, pendingOutbox: -3 }).ok, true)

// #27: penahan dicek ulang SETELAH unduhan; installer tidak jalan bila shift dibuka saat mengunduh.
{
  let shiftOpen = false
  const calls: string[] = []
  let release: () => void = () => {}
  const gate = new Promise<void>((r) => (release = r))
  const update = {
    download: async () => { calls.push("download"); await gate },
    install: async () => { calls.push("install") },
  }
  const run = downloadThenInstall(update, () => appUpdateInstallBlock({ shiftOpen, pendingOutbox: 0 }))
  shiftOpen = true // kasir membuka shift selama unduhan tertahan
  release()
  const blockedAfter = await run
  assert.equal(blockedAfter.ok, false)
  assert.deepEqual(calls, ["download"])
  pass += 2
  shiftOpen = false
  calls.length = 0
  const okRun = await downloadThenInstall({ download: async () => { calls.push("download") }, install: async () => { calls.push("install") } }, () => appUpdateInstallBlock({ shiftOpen, pendingOutbox: 0 }))
  assert.equal(okRun.ok, true)
  assert.deepEqual(calls, ["download", "install"])
  pass += 2
  const boom = downloadThenInstall({ download: async () => { throw new Error("net") }, install: async () => { calls.push("x") } }, () => ({ ok: true }))
  await assert.rejects(boom, /net/)
  pass++
}

const notes = publicReleaseNotes("v1.2.3")
assert.ok(notes.indexOf("PC master") !== -1 && notes.indexOf("PC master") < notes.indexOf("PC kasir"))
assert.equal(/github\.com\/[^/\s]+\/[^/\s]+\/commit\/|Full Changelog/i.test(notes), false)
pass += 2

const manifest = buildLatestJson({
  version: "1.2.3",
  notes,
  pubDate: "2026-11-07T00:00:00Z",
  signature: "untrusted comment: signature from tauri secret key\r\nRWRSIGTEST\r\n",
  fileName: "LUNAKERAS-ERP-Setup-1.2.3-x64.exe",
})
eq(manifest.version, "1.2.3")
eq(manifest.pub_date, "2026-11-07T00:00:00.000Z")
eq(
  manifest.platforms["windows-x86_64"].url,
  "https://github.com/arjunapanji21/erp-minimarket-releases/releases/download/v1.2.3/LUNAKERAS-ERP-Setup-1.2.3-x64.exe",
)
eq(manifest.platforms["windows-x86_64"].signature, "untrusted comment: signature from tauri secret key\nRWRSIGTEST")
eq(manifest.notes.includes("PC master"), true)
assert.throws(() => buildLatestJson({
  version: "1.2.3",
  notes: "Full Changelog\nhttps://github.com/arjunapanji21/erp-minimarket/commit/abcdef1",
  pubDate: "2026-11-07T00:00:00Z",
  signature: "RWRSIGTEST",
  fileName: "LUNAKERAS-ERP-Setup-1.2.3-x64.exe",
}))
pass++

const webRoot = path.resolve(import.meta.dirname, "..")
const readWeb = (rel: string) => fs.readFileSync(path.join(webRoot, rel), "utf8")

const conf = JSON.parse(readWeb("src-tauri/tauri.conf.json")) as {
  bundle: { createUpdaterArtifacts?: boolean }
  plugins: { updater: { pubkey: string; endpoints: string[]; windows: { installMode: string } } }
}
eq(conf.bundle.createUpdaterArtifacts, true)
eq(conf.plugins.updater.windows.installMode, "passive")
eq(conf.plugins.updater.endpoints[0], UPDATER_ENDPOINT)
eq(conf.plugins.updater.pubkey.startsWith("dW50cnVzdGVk"), true)

const caps = JSON.parse(readWeb("src-tauri/capabilities/default.json")) as {
  permissions: string[]
}
assert.ok(caps.permissions.includes("updater:default"))
assert.ok(caps.permissions.includes("process:allow-restart"))
pass += 2

const cargo = readWeb("src-tauri/Cargo.toml")
assert.match(cargo, /tauri-plugin-updater = "2"/)
assert.match(cargo, /tauri-plugin-process = "2"/)
assert.match(cargo, /tauri-plugin-single-instance = "2"/)
pass += 3

const libRs = readWeb("src-tauri/src/lib.rs")
assert.match(libRs, /tauri_plugin_single_instance::init/)
assert.match(libRs, /show_main_window/)
pass += 2

const i18n = readWeb("src/lib/i18n.tsx")
assert.match(i18n, /"settings\.tab\.updates": "Pembaruan aplikasi"/)
assert.match(i18n, /"settings\.tab\.updates": "App updates"/)
pass += 2

const hooks = readWeb("src-tauri/windows/installer-hooks.nsh")
assert.match(hooks, /%APPDATA%\\LUNAKERAS ERP/)
assert.doesNotMatch(hooks, /RMDir[^\n]*LUNAKERAS ERP/)
pass += 2

console.log(`app-update self-check: ${pass} lulus`)
