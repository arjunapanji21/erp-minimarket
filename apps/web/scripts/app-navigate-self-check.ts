// Double klik item menu aktif tidak boleh memicu hard refresh (window.location.assign).
// Jalankan: node --import ./scripts/register-alias.mjs scripts/app-navigate-self-check.ts
import assert from "node:assert/strict"

type Loc = { pathname: string; search: string; origin: string }
const loc: Loc = { pathname: "/sales", search: "", origin: "http://localhost" }
let assigned: string[] = []
let timers: Array<() => void> = []
const g = globalThis as Record<string, unknown>
g.window = {
  location: {
    get pathname() { return loc.pathname },
    get search() { return loc.search },
    get origin() { return loc.origin },
    assign: (url: string) => { assigned.push(url) },
  },
  setTimeout: (fn: () => void) => { timers.push(fn); return timers.length },
}

const { appNavigate } = await import("../src/lib/app-navigate.ts")

let navCalls: string[] = []
const navigate = ((to: string) => {
  navCalls.push(to)
  const u = new URL(to, loc.origin)
  loc.pathname = u.pathname
  loc.search = u.search
}) as never

const flush = () => { const t = timers; timers = []; t.forEach((fn) => fn()) }
let n = 0
const ok = (cond: boolean, label: string) => { assert.equal(cond, true, label); n += 1 }

// 1. Navigasi biasa ke halaman lain: soft navigate, tidak ada hard refresh.
appNavigate(navigate, "/inventory")
flush()
ok(navCalls.length === 1 && loc.pathname === "/inventory", "normal nav changes route")
ok(assigned.length === 0, "normal nav does not hard refresh")

// 2. Double klik item yang sudah aktif: tidak ada navigasi dan tidak ada hard refresh.
navCalls = []
appNavigate(navigate, "/inventory")
appNavigate(navigate, "/inventory")
flush()
ok(navCalls.length === 0, "clicking active item does not navigate")
ok(assigned.length === 0, "double click on active item does not hard refresh")

// 3. Klik cepat dua item berbeda: keduanya soft navigate.
navCalls = []
appNavigate(navigate, "/pos")
appNavigate(navigate, "/sales")
flush()
ok(navCalls.join(",") === "/pos,/sales", "two quick different clicks both navigate")
ok(assigned.length === 0, "quick different clicks do not hard refresh")

// 4. Router gagal berpindah (kasus Tauri): failsafe tetap memaksa pindah.
const stuck = (() => {}) as never
appNavigate(stuck, "/reports")
flush()
ok(assigned.length === 1 && assigned[0] === "http://localhost/reports", "failsafe still works when router does not move")

console.log(`app-navigate self-check: ${n} checks passed`)
