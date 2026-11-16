/** #119: status antrean sync. Jalankan: node scripts/sync-queue-status-self-check.ts */
import assert from "node:assert/strict"
import {
  failingSince,
  getFailingCollections,
  markSyncFailing,
  markSyncHealthy,
  resetSyncQueueStatusForTests,
  subscribeSyncQueue,
} from "../src/lib/sync-queue-status.ts"

let calls = 0
const off = subscribeSyncQueue(() => void calls++)
const a = getFailingCollections()
assert.deepEqual(a, [])
markSyncFailing("members", 10)
markSyncFailing("members", 99) // tidak mengubah waktu awal & tidak memicu ulang
markSyncFailing("customers", 20)
assert.deepEqual(getFailingCollections(), ["customers", "members"])
assert.equal(failingSince("members"), 10)
assert.equal(calls, 2)
const b = getFailingCollections()
markSyncHealthy("nope")
assert.equal(getFailingCollections(), b, "identitas stabil bila tidak ada perubahan")
markSyncHealthy("members")
assert.deepEqual(getFailingCollections(), ["customers"])
off()
resetSyncQueueStatusForTests()
assert.deepEqual(getFailingCollections(), [])
console.log("sync-queue-status: ok")
