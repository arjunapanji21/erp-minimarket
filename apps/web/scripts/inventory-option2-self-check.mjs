/**
 * Option 2 smoke: multi-UOM export rows + barcode→unit mapping.
 * Jalankan: node apps/web/scripts/inventory-option2-self-check.mjs
 */
import assert from "node:assert/strict"

function parseCsvRecords(text) {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n")
  const rows = []
  let row = []
  let cell = ""
  let inQuotes = false
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          cell += '"'
          i += 1
        } else inQuotes = false
      } else cell += ch
      continue
    }
    if (ch === '"') {
      inQuotes = true
      continue
    }
    if (ch === ",") {
      row.push(cell.trim())
      cell = ""
      continue
    }
    if (ch === "\n") {
      row.push(cell.trim())
      cell = ""
      if (row.some((c) => c.length > 0)) rows.push(row)
      row = []
      continue
    }
    cell += ch
  }
  row.push(cell.trim())
  if (row.some((c) => c.length > 0)) rows.push(row)
  return rows
}

const csv = [
  "sku,name,category,quantity,sell_price,unit,low_stock_threshold,show_on_public,status,barcode,brand,description,hpp,conversion_unit,conversion_factor,conversion_sell_price,conversion_barcode",
  "TEH-01,Teh Botol,beverages,100,5000,pcs,10,true,in_stock,8991,TehBotol,desc,3000,dus,24,110000,8992",
  "TEH-01,Teh Botol,beverages,100,5000,pcs,10,true,in_stock,8991,TehBotol,desc,3000,pack,6,28000,8993",
].join("\n")

const records = parseCsvRecords(csv)
assert.equal(records.length, 3)
assert.deepEqual(
  records.slice(1).map((r) => [r[0], r[13], r[16]]),
  [
    ["TEH-01", "dus", "8992"],
    ["TEH-01", "pack", "8993"],
  ],
)

function findScan(items, raw) {
  const upper = raw.trim().toUpperCase()
  for (const item of items) {
    if (item.sku.toUpperCase() === upper) return { item, unit: item.unit }
    if (item.barcode?.toUpperCase() === upper) return { item, unit: item.unit }
    for (const c of item.conversions ?? []) {
      if (c.barcode?.toUpperCase() === upper) return { item, unit: c.unit }
    }
  }
  return null
}

const sample = [
  {
    id: "1",
    sku: "TEH-01",
    unit: "pcs",
    barcode: "8991",
    conversions: [
      { unit: "dus", factorToBase: 24, barcode: "8992" },
      { unit: "pack", factorToBase: 6, barcode: "8993" },
    ],
  },
]
assert.equal(findScan(sample, "8991")?.unit, "pcs")
assert.equal(findScan(sample, "8992")?.unit, "dus")
assert.equal(findScan(sample, "8993")?.unit, "pack")
assert.equal(findScan(sample, "TEH-01")?.unit, "pcs")

console.log("inventory-option2-self-check: OK")
