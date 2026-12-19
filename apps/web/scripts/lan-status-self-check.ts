// Self-check: one slow/failed probe must not flag the cashier offline; two in a row do; one
// success is online again and counts as a reconnect (auto-flush + sync resume).
// Jalankan: node --import ./scripts/register-alias.mjs scripts/lan-status-self-check.ts
import assert from "node:assert/strict"

const win = new EventTarget() as EventTarget & { location?: unknown }
;(globalThis as unknown as { window: unknown }).window = win
const reconnects: number[] = []
win.addEventListener("starter:lan-reconnected", () => reconnects.push(Date.now()))

const lan = await import("../src/lib/lan-status.ts")

let n = 0
const ok = (cond: unknown, name: string) => {
  assert.ok(cond, name)
  n++
  console.log("  ✓", name)
}

// 1) Hysteresis from online.
lan.resetLanStatusForTests()
lan.noteMasterReachable()
ok(lan.getLanStatus() === "online", "satu sukses → online")
lan.noteMasterUnreachable()
ok(lan.getLanStatus() === "online", "satu kegagalan → tetap online (tidak langsung banner offline)")
lan.noteMasterUnreachable()
ok(lan.getLanStatus() === "offline", "dua kegagalan berurutan → offline")
const before = reconnects.length
lan.noteMasterReachable()
ok(lan.getLanStatus() === "online" && reconnects.length === before + 1, "sukses berikutnya → online + event reconnect (outbox dikirim)")

// 2) A success between failures resets the counter.
lan.noteMasterUnreachable()
lan.noteMasterReachable()
lan.noteMasterUnreachable()
ok(lan.getLanStatus() === "online", "gagal-sukses-gagal → tetap online")

// 3) Boot: first probe fails while "connecting", later success must still fire reconnect.
lan.resetLanStatusForTests()
lan.setLanStatus("connecting")
lan.noteMasterUnreachable()
ok(lan.getLanStatus() === "connecting", "boot: satu kegagalan → masih 'menghubungkan'")
const bootBefore = reconnects.length
lan.noteMasterReachable()
ok(lan.getLanStatus() === "online" && reconnects.length === bootBefore + 1, "boot: sukses setelah gagal → reconnect (sinkron jalan)")

// 4) Normal boot success does not double-fire reconnect.
lan.resetLanStatusForTests()
lan.setLanStatus("connecting")
const cleanBefore = reconnects.length
lan.noteMasterReachable()
ok(reconnects.length === cleanBefore, "boot sukses langsung → tanpa reconnect ganda")

// 5) probeMaster: slow master within 4 s is online; timeouts recorded for support bundles.
ok(lan.PROBE_TIMEOUT_MS >= 4_000, "timeout probe ≥ 4 detik")
lan.resetLanStatusForTests()
const realFetch = globalThis.fetch
globalThis.fetch = (async (_url: string, init?: { signal?: AbortSignal }) => {
  await new Promise((resolve, reject) => {
    const t = setTimeout(resolve, 60)
    init?.signal?.addEventListener("abort", () => {
      clearTimeout(t)
      reject(new Error("aborted"))
    })
  })
  return new Response(JSON.stringify({ time: new Date().toISOString() }), { status: 200 })
}) as typeof fetch
ok((await lan.probeMaster()) && lan.getLanStatus() === "online", "master lambat (60 ms) → online")
ok((await lan.probeMaster(10)) === false && lan.getLanStatus() === "online", "satu timeout → masih online")
await lan.probeMaster(10)
ok(lan.getLanStatus() === "offline", "dua timeout → offline")
const diag = lan.lanDiagnostics()
ok(diag.probes.length === 3 && /timeout/.test(diag.lastProbe?.detail ?? "") && diag.changes.some((c) => c.status === "offline"), "riwayat probe & status tersimpan untuk paket support")
globalThis.fetch = realFetch

console.log(`lan-status self-check: ${n} lulus`)
