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
