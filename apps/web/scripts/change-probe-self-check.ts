// Self-check: change probe (GET /sync/cursor every ~5 s) — fake fetch + fake clock, no network.
// Run: node --import ./scripts/register-alias.mjs scripts/change-probe-self-check.ts
import assert from "node:assert/strict"
import {
  PROBE_BACKOFF_BASE_MS,
  PROBE_BACKOFF_MAX_MS,
  PROBE_INTERVAL_MS,
  PROBE_SALES_MIN_GAP_MS,
  createChangeProbe,
  probeBackoffMs,
  type ChangeProbeDeps,
  type ProbeCursorBody,
} from "../src/lib/change-probe.ts"

let n = 0
const ok = async (name: string, fn: () => Promise<void> | void) => {
  await fn()
  n++
  console.log("  ✓", name)
}

type World = {
  clock: number
  visible: boolean
  offline: boolean
  server: ProbeCursorBody | "fail"
  local: string | null
  epoch: number | null
  salesEnabled: boolean
  /** What refresh() does to the local cursor; default = catch up to the server cursor. */
  refreshImpl: (w: World) => Promise<number>
  calls: { fetch: number; refresh: number; sales: number; invalidate: number; notify: number; notes: unknown[] }
}

function makeWorld(partial: Partial<World> = {}): { w: World; probe: ReturnType<typeof createChangeProbe> } {
  const w: World = {
    clock: 1_000_000,
    visible: true,
    offline: false,
    server: { cursor: "100", epoch: 1 },
    local: "100",
    epoch: 1,
    salesEnabled: true,
    refreshImpl: async (world) => {
      if (world.server !== "fail") world.local = String((world.server as ProbeCursorBody).cursor)
      return 3
    },
    calls: { fetch: 0, refresh: 0, sales: 0, invalidate: 0, notify: 0, notes: [] },
    ...partial,
  }
  const deps: ChangeProbeDeps = {
    now: () => w.clock,
    isVisible: () => w.visible,
    isOffline: () => w.offline,
    fetchCursor: async () => {
      w.calls.fetch++
      if (w.server === "fail") throw new Error("network down")
      return w.server
    },
    localCursor: () => w.local,
    storedEpoch: () => w.epoch,
    refresh: async () => {
      w.calls.refresh++
      return w.refreshImpl(w)
    },
    hydrateSales: async () => {
      w.calls.sales++
      return 5
    },
    salesEnabled: () => w.salesEnabled,
    invalidate: () => {
      w.calls.invalidate++
      w.local = null
    },
    noteSyncRequest: (raw) => w.calls.notes.push(raw),
    notifyChanged: () => {
      w.calls.notify++
    },
  }
  return { w, probe: createChangeProbe(deps) }
}

await ok("interval is ~5 s and receipts are throttled to 10 s", () => {
  assert.equal(PROBE_INTERVAL_MS, 5_000)
  assert.equal(PROBE_SALES_MIN_GAP_MS, 10_000)
})

await ok("same cursor → one cheap request, no refresh, no event", async () => {
  const { w, probe } = makeWorld()
  await probe.tick()
  assert.deepEqual(w.calls, { fetch: 1, refresh: 0, sales: 0, invalidate: 0, notify: 0, notes: [] })
})

await ok("cursor goes up → refresh + receipts + master-changed event", async () => {
  const { w, probe } = makeWorld({ server: { cursor: "130", epoch: 1 } })
  await probe.tick()
  assert.equal(w.calls.refresh, 1)
  assert.equal(w.calls.sales, 1)
  assert.equal(w.calls.notify, 1)
  assert.equal(w.local, "130")
  // Next beat: nothing new → quiet.
  w.clock += PROBE_INTERVAL_MS
  await probe.tick()
  assert.equal(w.calls.refresh, 1)
  assert.equal(w.calls.notify, 1)
})

await ok("receipts hydrate at most once per 10 s; skipped one is picked up later", async () => {
  const { w, probe } = makeWorld({ server: { cursor: "110", epoch: 1 } })
  await probe.tick() // refresh + sales #1
  assert.equal(w.calls.sales, 1)
  w.clock += PROBE_INTERVAL_MS
  w.server = { cursor: "120", epoch: 1 }
  await probe.tick() // refresh again, sales throttled (5 s < 10 s)
  assert.equal(w.calls.refresh, 2)
  assert.equal(w.calls.sales, 1)
  w.clock += PROBE_INTERVAL_MS
  await probe.tick() // cursor unchanged, but pending receipts are due now (10 s since #1)
  assert.equal(w.calls.refresh, 2)
  assert.equal(w.calls.sales, 2)
  w.clock += PROBE_INTERVAL_MS
  await probe.tick() // nothing pending
  assert.equal(w.calls.sales, 2)
})

await ok("cashier-limited session never hydrates receipts", async () => {
  const { w, probe } = makeWorld({ server: { cursor: "140", epoch: 1 }, salesEnabled: false })
  await probe.tick()
  assert.equal(w.calls.refresh, 1)
  assert.equal(w.calls.sales, 0)
  assert.equal(w.calls.notify, 1)
})

await ok("cursor goes DOWN (master restored) → invalidate then refresh", async () => {
  const { w, probe } = makeWorld({ server: { cursor: "50", epoch: 1 }, local: "100" })
  await probe.tick()
  assert.equal(w.calls.invalidate, 1)
  assert.equal(w.calls.refresh, 1)
  assert.equal(w.local, "50")
})

await ok("epoch changed → refresh even when cursor is equal", async () => {
  const { w, probe } = makeWorld({ server: { cursor: "100", epoch: 2 }, epoch: 1 })
  await probe.tick()
  assert.equal(w.calls.refresh, 1)
})

await ok("no stored epoch yet is not treated as a change", async () => {
  const { w, probe } = makeWorld({ server: { cursor: "100", epoch: 2 }, epoch: null })
  await probe.tick()
  assert.equal(w.calls.refresh, 0)
})

await ok("new sync request from master is forwarded every beat (handler dedupes by id)", async () => {
  const req = { id: "r9", at: "2026-12-19T01:00:00.000Z" }
  const { w, probe } = makeWorld({ server: { cursor: "100", epoch: 1, syncRequest: req } })
  await probe.tick()
  assert.deepEqual(w.calls.notes, [req])
})

await ok("hidden page / offline LAN → no request at all", async () => {
  const hidden = makeWorld({ visible: false, server: { cursor: "999", epoch: 1 } })
  await hidden.probe.tick()
  assert.equal(hidden.w.calls.fetch, 0)
  const off = makeWorld({ offline: true, server: { cursor: "999", epoch: 1 } })
  await off.probe.tick()
  assert.equal(off.w.calls.fetch, 0)
  // Back to visible → works again.
  hidden.w.visible = true
  await hidden.probe.tick()
  assert.equal(hidden.w.calls.fetch, 1)
  assert.equal(hidden.w.calls.refresh, 1)
})

await ok("network failure is silent and retried on the next beat", async () => {
  const { w, probe } = makeWorld({ server: "fail" })
  await probe.tick()
  assert.equal(w.calls.refresh, 0)
  assert.equal(w.calls.notify, 0)
  w.server = { cursor: "120", epoch: 1 }
  w.clock += PROBE_INTERVAL_MS
  await probe.tick()
  assert.equal(w.calls.refresh, 1)
})

await ok("overlapping ticks do not stack requests", async () => {
  const { w, probe } = makeWorld({ server: { cursor: "120", epoch: 1 } })
  await Promise.all([probe.tick(), probe.tick(), probe.tick()])
  assert.equal(w.calls.fetch, 1)
  assert.equal(w.calls.refresh, 1)
})

await ok("refresh that cannot catch up backs off (no 5 s hammering), then recovers", async () => {
  const { w, probe } = makeWorld({
    server: { cursor: "200", epoch: 1 },
    refreshImpl: async () => -1,
  })
  await probe.tick()
  assert.equal(w.calls.refresh, 1)
  assert.equal(w.calls.notify, 0)
  w.clock += PROBE_INTERVAL_MS
  await probe.tick() // still inside the 15 s backoff
  assert.equal(w.calls.refresh, 1)
  w.clock += PROBE_BACKOFF_BASE_MS
  w.refreshImpl = async (world) => {
    world.local = "200"
    return 2
  }
  await probe.tick()
  assert.equal(w.calls.refresh, 2)
  assert.equal(w.local, "200")
  // Recovered: backoff reset, next change is handled on the very next beat.
  w.clock += PROBE_INTERVAL_MS
  w.server = { cursor: "210", epoch: 1 }
  await probe.tick()
  assert.equal(w.calls.refresh, 3)
})

await ok("backoff doubles and is capped", () => {
  assert.equal(probeBackoffMs(0), 0)
  assert.equal(probeBackoffMs(1), PROBE_BACKOFF_BASE_MS)
  assert.equal(probeBackoffMs(2), PROBE_BACKOFF_BASE_MS * 2)
  assert.equal(probeBackoffMs(10), PROBE_BACKOFF_MAX_MS)
})

console.log(`change-probe self-check: ${n} lulus`)
