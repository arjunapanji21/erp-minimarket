/**
 * Self-check #79: mode browser server-only dikenali di domain publik HTTPS lewat
 * penanda runtime dari master; LAN/Tauri/deployment lain tidak berubah.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  hasServerOnlyMarker,
  isBrowserLanOrigin,
  isBrowserPublicOrigin,
  isBrowserServerOnly,
  resolveClientKind,
} from "../src/lib/runtime-mode.ts"

const g = globalThis as Record<string, unknown>

function setEnv(opts: { href: string; marker?: boolean; tauri?: boolean }) {
  const url = new URL(opts.href)
  const win: Record<string, unknown> = { location: { hostname: url.hostname, protocol: url.protocol, origin: url.origin } }
  if (opts.tauri) win.__TAURI_INTERNALS__ = {}
  g.window = win
  g.sessionStorage = { getItem: () => null }
  g.document = {
    querySelector: (sel: string) =>
      opts.marker && sel.includes('name="kit-runtime"')
        ? { getAttribute: (k: string) => (k === "content" ? "server-only" : null) }
        : null,
  }
}

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
}

ok("domain publik HTTPS + penanda → server-only browser", () => {
  setEnv({ href: "https://toko1.lnkrs.cloud/login", marker: true })
  assert.equal(hasServerOnlyMarker(), true)
  assert.equal(isBrowserLanOrigin(), false)
  assert.equal(isBrowserPublicOrigin(), true)
  assert.equal(isBrowserServerOnly(), true)
  assert.equal(resolveClientKind(), "browser")
})

ok("domain publik tanpa penanda (Vercel/GAS) → tidak berubah", () => {
  setEnv({ href: "https://alfarizqimart.lunakeras.com/", marker: false })
  assert.equal(isBrowserServerOnly(), false)
  assert.equal(resolveClientKind(), "desktop")
})

ok("domain publik HTTP polos + penanda → tidak (wajib HTTPS)", () => {
  setEnv({ href: "http://toko1.lnkrs.cloud/", marker: true })
  assert.equal(isBrowserPublicOrigin(), false)
  assert.equal(isBrowserServerOnly(), false)
})

ok("LAN IP privat tetap server-only (dengan/tanpa penanda)", () => {
  setEnv({ href: "http://192.168.1.10:8787/", marker: false })
  assert.equal(isBrowserServerOnly(), true)
  setEnv({ href: "http://192.168.1.10:8787/", marker: true })
  assert.equal(isBrowserServerOnly(), true)
  assert.equal(isBrowserPublicOrigin(), false)
})

ok("loopback + penanda tetap perilaku lama (bukan server-only)", () => {
  setEnv({ href: "http://127.0.0.1:8787/", marker: true })
  assert.equal(isBrowserServerOnly(), false)
  setEnv({ href: "https://localhost/", marker: true })
  assert.equal(isBrowserServerOnly(), false)
})

ok("Tauri desktop tidak pernah server-only", () => {
  setEnv({ href: "https://tauri.localhost/", marker: true, tauri: true })
  assert.equal(isBrowserServerOnly(), false)
  assert.equal(resolveClientKind(), "desktop")
})

ok("API base same-origin untuk semua klien server-only", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..")
  const lan = readFileSync(join(root, "src/lib/lan-role-store.ts"), "utf8")
  assert.match(lan, /if \(isBrowserServerOnly\(\)\) \{\s*return window\.location\.origin/)
  const auth = readFileSync(join(root, "src/lib/auth-accounts.ts"), "utf8")
  assert.match(auth, /res\.status === 403/)
})

delete g.window
delete g.document
delete g.sessionStorage
console.log(`runtime-mode-public-self-check: ${n} ok`)
