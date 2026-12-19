// Pembaruan aplikasi: penahan (keranjang/simpan/sinkron) + bentuk latest.json publik.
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

const safe = { cartItems: 0, saleSaving: false, syncRunning: false, shiftOpen: false, pendingOutbox: 0 }
const block = (over: Partial<typeof safe>) => appUpdateInstallBlock({ ...safe, ...over })

// Keputusan pemilik: shift terbuka + nota di antrean TIDAK menahan; hanya jadi peringatan.
eq(block({}).ok, true)
const shiftAndQueue = block({ shiftOpen: true, pendingOutbox: 2 })
eq(shiftAndQueue.ok, true)
assert.match((shiftAndQueue.warnings ?? []).join(" "), /Shift kasir masih terbuka/)
assert.match((shiftAndQueue.warnings ?? []).join(" "), /2 nota masih menunggu/)
pass += 2
eq(block({ pendingOutbox: -3 }).ok, true)

// Yang menahan: keranjang terisi, transaksi sedang disimpan, sinkron berjalan.
const cart = block({ cartItems: 1, shiftOpen: true })
eq(cart.ok, false)
assert.match(cart.ok ? "" : cart.reason, /Keranjang kasir masih berisi/)
pass++
const saving = block({ saleSaving: true })
eq(saving.ok, false)
assert.match(saving.ok ? "" : saving.reason, /Transaksi sedang disimpan/)
pass++
const syncing = block({ syncRunning: true, pendingOutbox: 5 })
eq(syncing.ok, false)
assert.match(syncing.ok ? "" : syncing.reason, /Sinkronisasi sedang berjalan/)
assert.match((syncing.warnings ?? []).join(" "), /5 nota/)
pass += 2
const all = block({ cartItems: 2, saleSaving: true, syncRunning: true })
assert.ok(!all.ok && /Keranjang/.test(all.reason) && /disimpan/.test(all.reason) && /Sinkronisasi/.test(all.reason) && /kondisi aman/.test(all.reason))
pass++

// #27: penahan dicek ulang SETELAH unduhan; installer tidak jalan bila transaksi dimulai saat mengunduh.
{
  let cartItems = 0
  const calls: string[] = []
  let release: () => void = () => {}
  const gate = new Promise<void>((r) => (release = r))
  const update = {
    download: async () => { calls.push("download"); await gate },
    install: async () => { calls.push("install") },
  }
  const run = downloadThenInstall(update, () => block({ cartItems }))
  cartItems = 1 // kasir mulai mengisi keranjang selama unduhan tertahan
  release()
  const blockedAfter = await run
  assert.equal(blockedAfter.ok, false)
  assert.deepEqual(calls, ["download"])
  pass += 2
  cartItems = 0
  calls.length = 0
  const okRun = await downloadThenInstall({ download: async () => { calls.push("download") }, install: async () => { calls.push("install") } }, () => block({ cartItems, shiftOpen: true, pendingOutbox: 3 }))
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
// Uninstall also runs on update / folder move: the LAN firewall rule must survive it.
assert.doesNotMatch(hooks, /firewall delete rule/)
assert.match(hooks, /firewall show rule name="\$\{KIT_FW_RULE\}"/)
pass += 4

console.log(`app-update self-check: ${pass} lulus`)
