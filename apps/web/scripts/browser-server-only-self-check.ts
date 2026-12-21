/**
 * Self-check #67/#69 + ADR-014: browser without pairing + server-only data path.
 */
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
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

ok("runtime-mode + lan helpers (no pairing)", () => {
  const rt = read("src/lib/runtime-mode.ts")
  assert.match(rt, /isBrowserServerOnly/)
  const lan = read("src/lib/lan-role-store.ts")
  assert.match(lan, /BROWSER_DEVICE_MARKER = "browser"/)
  assert.match(lan, /if \(isBrowserServerOnly\(\)\) return BROWSER_DEVICE_MARKER/)
  assert.match(lan, /export function loadOrCreateBrowserId/)
  assert.match(lan, /if \(isBrowserServerOnly\(\)\) return "slave"/)
  for (const gone of [
    "pairBrowserDevice",
    "createBrowserRegister",
    "needsBrowserPairing",
    "syncBrowserDeviceSession",
    "persistBrowserPairing",
    "listBrowserRegisters",
  ]) {
    assert.doesNotMatch(lan, new RegExp(gone), `${gone} must be removed (ADR-014)`)
  }
})

ok("no pair page, claim card, or pairing redirects", () => {
  assert.equal(existsSync(join(root, "src/pages/browser-pair-page.tsx")), false)
  assert.equal(existsSync(join(root, "src/components/lan-browser-registers-card.tsx")), false)
  const app = read("src/App.tsx")
  assert.doesNotMatch(app, /BrowserPairPage/)
  // Old links to the pairing page land on the login page.
  assert.match(app, /path="\/pair-browser" element=\{<Navigate to="\/login" replace \/>\}/)
  assert.doesNotMatch(read("src/pages/app-shell.tsx"), /needsBrowserPairing|pair-browser/)
  assert.doesNotMatch(read("src/pages/login-page.tsx"), /needsBrowserPairing|pair-browser/)
  assert.doesNotMatch(read("src/components/lan-role-settings-panel.tsx"), /LanBrowserRegistersCard/)
})

ok("login sends browserId; server device is stored; no offline login for browser", () => {
  const auth = read("src/lib/auth-accounts.ts")
  assert.match(auth, /browserId: loadOrCreateBrowserId\(\)/)
  assert.match(auth, /persistBrowserLoginDevice/)
  assert.match(auth, /Tidak dapat terhubung ke server toko/)
  assert.match(read("src/components/login-form.tsx"), /window\.location\.replace\(home\)/)
})

ok("LOGIN_REQUIRED handled in one place; boot hydrates only with a login session", () => {
  const guard = read("src/lib/browser-login-guard.ts")
  assert.match(guard, /LOGIN_REQUIRED/)
  assert.match(guard, /globalThis\.fetch = /)
  const boot = read("src/app-main.tsx")
  assert.match(boot, /installBrowserLoginGuard\(\)/)
  assert.ok(
    boot.indexOf("installBrowserLoginGuard()") < boot.indexOf("const canHydrate"),
    "guard must be installed before the hydrate decision",
  )
  assert.match(boot, /activeLanUserSession\(\)/)
  assert.doesNotMatch(boot, /syncBrowserDeviceSession/)
})

ok("hydrate keepPending off + offline banner + module gate", () => {
  assert.match(read("src/lib/business-collections.ts"), /!isBrowserServerOnly\(\)/)
  assert.match(
    read("src/components/lan-status-banner.tsx"),
    /jangan hapus data browser/,
  )
  // Klien jarak jauh (browser & slave EXE) tidak punya tombol lanjut dengan salinan lama.
  const gate = read("src/components/module-data-gate.tsx")
  assert.doesNotMatch(gate, /Lanjut dengan cache/)
  assert.match(gate, /\{ strict: isLanSlaveDevice\(\) \}/)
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
