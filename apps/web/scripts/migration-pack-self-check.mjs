/**
 * Smoke check parse + shape of Alfarizqi migration pack (tanpa DOM/localStorage).
 * Jalankan: node apps/web/scripts/migration-pack-self-check.mjs
 */
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")
const fixture = path.join(
  root,
  "scripts/migration/fixtures/migration-pack-alfarizqi-sample.json",
)
const raw = JSON.parse(fs.readFileSync(fixture, "utf8"))

assert.equal(raw.format, "lunakeras-migration-pack")
assert.equal(raw.version, 1)
assert.ok(typeof raw.catalogCsv === "string" && raw.catalogCsv.includes("sku,"))
assert.ok(Array.isArray(raw.vendors) && raw.vendors.length >= 1)
assert.ok(Array.isArray(raw.batches) && raw.batches.length >= 2)
assert.equal(raw.batches[0].sku, "SKU-TEH-01")
assert.ok(raw.batches.reduce((s, b) => s + Number(b.qty), 0) === 120)
assert.ok(Array.isArray(raw.purchaseOrders) && raw.purchaseOrders[0].lines.length >= 1)
assert.ok(Array.isArray(raw.goodsReceipts) && raw.goodsReceipts[0].status === "posted")
assert.ok(raw.catalogCsv.includes("hpp"))
assert.ok(Array.isArray(raw.historicalSales) && raw.historicalSales.length >= 1)
assert.equal(raw.historicalSales[0].stockEffect, "none")
assert.ok(Number(raw.historicalSales[0].lines[0].unitCost) > 0)
assert.ok(Array.isArray(raw.shifts) && raw.shifts.length >= 1)
assert.ok(Array.isArray(raw.offlineSales))

console.log("migration-pack-self-check: ok")
