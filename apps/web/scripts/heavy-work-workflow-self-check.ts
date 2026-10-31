/**
 * Smoke workflow logic: async sync plan yields + migration fixture shape + pack apply async.
 * Jalankan: node scripts/heavy-work-workflow-self-check.ts
 */
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  fieldHashes,
  planSyncFromBaseAsync,
  type BaseSnapshot,
} from "../src/lib/collection-sync-plan.ts"

let n = 0
const ok = (name: string, fn: () => void | Promise<void>) => {
  const run = async () => {
    await fn()
    n++
    console.log("  ✓", name)
  }
  return run()
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")
const fixturePath = path.join(root, "scripts/migration/fixtures/migration-pack-alfarizqi-sample.json")
const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as {
  format: string
  historicalSales?: Array<{ stockEffect?: string; lines?: Array<{ unitCost?: number }> }>
  shifts?: unknown[]
  offlineSales?: unknown[]
}

await ok("fixture migration pack punya historicalSales + shifts", () => {
  assert.equal(fixture.format, "lunakeras-migration-pack")
  assert.ok(Array.isArray(fixture.historicalSales) && fixture.historicalSales.length >= 1)
  assert.equal(fixture.historicalSales![0].stockEffect, "none")
  assert.ok(Number(fixture.historicalSales![0].lines?.[0]?.unitCost) > 0)
  assert.ok(Array.isArray(fixture.shifts) && fixture.shifts.length >= 1)
  assert.ok(Array.isArray(fixture.offlineSales))
})

await ok("planSyncFromBaseAsync yield antar chunk (katalog besar)", async () => {
  const rows = Array.from({ length: 250 }, (_, i) => ({
    id: `i${i}`,
    name: `Item ${i}`,
    quantity: i,
    sellPrice: 1000 + i,
  }))
  const base: BaseSnapshot = Object.fromEntries(rows.map((r) => [r.id, fieldHashes({ ...r, name: "old" })]))
  let yields = 0
  const ops = await planSyncFromBaseAsync(
    { collection: "inventory", rows, base },
    {
      chunkSize: 50,
      yieldFn: async () => {
        yields += 1
      },
    },
  )
  assert.ok(yields >= 4, `expected >=4 yields, got ${yields}`)
  assert.ok(ops.length >= 200, `expected many updates, got ${ops.length}`)
  assert.ok(ops.every((o) => o.kind === "update"))
})

await ok("planSyncFromBaseAsync tanpa perubahan → 0 op", async () => {
  const rows = [
    { id: "a", name: "Teh", price: 3000, quantity: 10 },
    { id: "b", name: "Kopi", price: 5000, quantity: 4 },
  ]
  const base: BaseSnapshot = Object.fromEntries(rows.map((r) => [r.id, fieldHashes(r)]))
  const ops = await planSyncFromBaseAsync({ collection: "inventory", rows, base }, { chunkSize: 10 })
  assert.deepEqual(ops, [])
})

console.log(`heavy-work-workflow self-check: ${n} lulus`)
