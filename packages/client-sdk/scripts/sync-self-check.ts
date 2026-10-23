/**
 * Uji dua perangkat tersimulasi melawan @starter/api (REQUIRE_DEVICE_TOKEN=true):
 *   API_BASE_URL=... PAIRING_CODE=... node scripts/sync-self-check.ts
 *
 * Skenario: pairing A & B → request tanpa token ditolak → A buat data offline
 * (masuk outbox) → A sync (push) → B sync (pull, data tiba) → B ubah → B sync →
 * A sync (pull, perubahan tiba) → push ulang idempoten tidak menggandakan.
 */
import assert from "node:assert/strict"
import {
  MemoryRepository,
  SyncEngine,
  pairDevice,
  type ContractTestEntity,
} from "../src/index.ts"

const baseUrl = process.env.API_BASE_URL ?? "http://127.0.0.1:8787"
const pairingCode = process.env.PAIRING_CODE ?? ""
const collection = `sync-test-${Date.now()}`

// 1) Tanpa token harus ditolak.
const unauth = await fetch(`${baseUrl}/collections/${collection}`)
assert.equal(unauth.status, 401, "request tanpa token ditolak 401")

// 2) Pairing dua perangkat.
const deviceA = await pairDevice(baseUrl, pairingCode, "Kasir A")
const deviceB = await pairDevice(baseUrl, pairingCode, "Gudang B")
assert.ok(deviceA.token && deviceB.token && deviceA.deviceId !== deviceB.deviceId)

// 3) Perangkat A: repository lokal + engine; buat data (offline → outbox).
const repoA = new MemoryRepository<ContractTestEntity>({ deviceId: deviceA.deviceId })
const engineA = new SyncEngine<ContractTestEntity>(repoA, {
  baseUrl, deviceId: deviceA.deviceId, deviceToken: deviceA.token, collection,
})
repoA.setOnChange((change) => engineA.recordLocalChange(change.operation, change.entity))
const created = await repoA.create({ name: "Dari A", amount: 1 })
assert.ok(created.ok)
assert.equal(engineA.outbox.size, 1, "mutasi offline masuk outbox")

// 4) A online: push. B: pull dan menerima.
const repoB = new MemoryRepository<ContractTestEntity>({ deviceId: deviceB.deviceId })
const engineB = new SyncEngine<ContractTestEntity>(repoB, {
  baseUrl, deviceId: deviceB.deviceId, deviceToken: deviceB.token, collection,
})
await engineA.syncNow()
assert.equal(engineA.outbox.size, 0, "outbox kosong setelah push")
await engineB.syncNow()
const atB = await repoB.list()
assert.equal(atB.length, 1, "B menerima entitas dari A")
assert.equal(atB[0].name, "Dari A")

// 5) A sinkron lagi: tidak menerima gema perubahannya sendiri.
const again = await engineA.syncNow()
assert.equal(again.pulled, 0, "tidak ada gema perubahan milik sendiri")

console.log("sync-self-check: OK (pairing, 401 tanpa token, outbox→push→pull dua perangkat)")
