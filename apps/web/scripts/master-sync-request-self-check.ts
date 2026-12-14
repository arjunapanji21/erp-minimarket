// Self-check: master "Sinkronkan sekarang" → cashier PCs sync once per request id. Run: node scripts/master-sync-request-self-check.ts
import assert from "node:assert/strict"
import { parseMasterSyncRequest, shouldHandleMasterSyncRequest } from "../src/lib/master-sync-request.ts"

let n = 0
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("  ✓", name) }

ok("request from /sync/cursor parsed; junk ignored", () => {
  assert.deepEqual(parseMasterSyncRequest({ id: "r1", at: "2026-12-13T01:00:00.000Z" }), { id: "r1", at: "2026-12-13T01:00:00.000Z" })
  assert.equal(parseMasterSyncRequest(null), null)
  assert.equal(parseMasterSyncRequest({ id: "", at: "x" }), null)
  assert.equal(parseMasterSyncRequest({ id: "r1" }), null)
})
ok("new request id → sync; same id → nothing (no loop)", () => {
  const req = { id: "r2", at: "2026-12-13T01:00:00.000Z" }
  assert.equal(shouldHandleMasterSyncRequest(null, req), true)
  assert.equal(shouldHandleMasterSyncRequest("r1", req), true)
  assert.equal(shouldHandleMasterSyncRequest("r2", req), false)
  assert.equal(shouldHandleMasterSyncRequest("r2", null), false)
})

console.log(`master-sync-request self-check: ${n} lulus`)
