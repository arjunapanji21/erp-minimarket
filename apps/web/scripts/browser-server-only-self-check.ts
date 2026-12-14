/**
 * Self-check #68/#69: wiring browser pairing + server-only data path.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const read = (rel: string) => readFileSync(join(root, rel), "utf8")

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log("  ✓", name)
}

ok("runtime-mode + lan helpers", () => {
  const rt = read("src/lib/runtime-mode.ts")
  assert.match(rt, /isBrowserServerOnly/)
  const lan = read("src/lib/lan-role-store.ts")
  assert.match(lan, /pairBrowserDevice/)
  assert.match(lan, /createBrowserRegister/)
  assert.match(lan, /needsBrowserPairing/)
  assert.match(lan, /if \(isBrowserServerOnly\(\)\) return "slave"/)
})

ok("pair page + routes + registers card", () => {
  const pairPage = read("src/pages/browser-pair-page.tsx")
  assert.match(pairPage, /pairBrowserDevice/)
  assert.doesNotMatch(pairPage, /browser-device-name/)
  assert.doesNotMatch(pairPage, /Device name/)
  assert.match(read("src/App.tsx"), /pair-browser/)
  assert.match(read("src/pages/app-shell.tsx"), /needsBrowserPairing/)
  assert.match(read("src/components/lan-browser-registers-card.tsx"), /Issue register/)
  assert.match(read("src/components/lan-browser-registers-card.tsx"), /ManagerCredentialsDialog/)
  assert.match(read("src/components/lan-browser-registers-card.tsx"), /establishManagerLanSession/)
  assert.match(read("src/lib/lan-user-session.ts"), /establishManagerLanSession/)
  assert.match(read("src/lib/lan-user-session.ts"), /isMissingUserSessionError/)
  assert.match(read("src/components/manager-credentials-dialog.tsx"), /Password \/ PIN/)
})

ok("#79 Safari: device cookie restore before pairing", () => {
  const lan = read("src/lib/lan-role-store.ts")
  assert.match(lan, /export function syncBrowserDeviceSession/)
  assert.match(lan, /\/devices\/browser-session/)
  assert.match(lan, /credentials: "same-origin"/)
  // Must never unpair on a failed restore.
  const fn = lan.slice(lan.indexOf("export function syncBrowserDeviceSession"), lan.indexOf("export async function createBrowserRegister"))
  assert.doesNotMatch(fn, /clearLanDeviceCredentials/)
  const boot = read("src/app-main.tsx")
  assert.ok(
    boot.indexOf("syncBrowserDeviceSession()") > -1 &&
      boot.indexOf("syncBrowserDeviceSession()") < boot.indexOf("const canHydrate"),
    "restore must run before the hydrate decision",
  )
  const pairPage = read("src/pages/browser-pair-page.tsx")
  assert.match(pairPage, /syncBrowserDeviceSession/)
  assert.match(pairPage, /window\.location\.replace\("\/login"\)/)
})

ok("claim code delete + cleanup", () => {
  const lan = read("src/lib/lan-role-store.ts")
  assert.match(lan, /export async function deleteBrowserRegister/)
  assert.match(lan, /export async function cleanupBrowserRegisters/)
  assert.match(lan, /\/devices\/browser-registers\/cleanup/)
  const card = read("src/components/lan-browser-registers-card.tsx")
  assert.match(card, /deleteBrowserRegister/)
  assert.match(card, /cleanupBrowserRegisters/)
  assert.match(card, /browser-register-cleanup/)
  assert.match(card, /window\.confirm\(/)
  // Bulk cleanup must leave active pending claims alone.
  assert.match(card, /row\.status === "claimed" \|\| row\.status === "revoked" \|\| row\.expired === true/)
})

ok("hydrate keepPending off + offline banner + module gate", () => {
  assert.match(read("src/lib/business-collections.ts"), /!isBrowserServerOnly\(\)/)
  assert.match(
    read("src/components/lan-status-banner.tsx"),
    /Tidak ada antrean lokal/,
  )
  assert.match(
    read("src/components/module-data-gate.tsx"),
    /!isBrowserServerOnly\(\)/,
  )
})

ok("cutover readiness + runbook", () => {
  assert.match(
    read("src/components/lan-role-settings-panel.tsx"),
    /lan-cutover-readiness/,
  )
  assert.match(read("../../docs/runbook-operator.md"), /Cutover dari slave EXE/)
})

ok("audit identity metadata", () => {
  assert.match(read("src/lib/audit-store.ts"), /identityMetadata/)
  assert.match(read("src/lib/audit-store.ts"), /registerCode/)
  assert.match(read("src/lib/audit-store.ts"), /clientKind/)
})

console.log(`browser-server-only-self-check: ${n} ok`)
