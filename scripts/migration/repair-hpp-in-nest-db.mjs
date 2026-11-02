#!/usr/bin/env node
/**
 * Isi `valuations.costs` di Nest SQLite backup dari:
 * 1) catalog-alfarizqi.csv (kolom hpp)
 * 2) migration-pack batches.unitCost (rata-rata tertimbang)
 * 3) historical/offline sales unitCost
 * 4) fuzzy SKU / nama katalog
 *
 * Usage:
 *   node scripts/migration/repair-hpp-in-nest-db.mjs \
 *     --db ~/Downloads/backup_….db \
 *     --out ~/Downloads/backup_….hpp_fixed.db
 */
import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, "../..")

function arg(name, fallback = "") {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : fallback
}

function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/)
  const parseLine = (line) => {
    const cols = []
    let cur = ""
    let inQ = false
    for (let i = 0; i < line.length; i++) {
      const c = line[i]
      if (c === '"') {
        inQ = !inQ
        continue
      }
      if (c === "," && !inQ) {
        cols.push(cur)
        cur = ""
        continue
      }
      cur += c
    }
    cols.push(cur)
    return cols
  }
  const hdr = parseLine(lines[0]).map((h) => h.trim().toLowerCase())
  return lines.slice(1).map((line) => {
    const cols = parseLine(line)
    const row = {}
    hdr.forEach((h, i) => {
      row[h] = cols[i] ?? ""
    })
    return row
  })
}

const norm = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "")

const dbIn = path.resolve(arg("--db"))
const dbOut = path.resolve(
  arg("--out", dbIn.replace(/\.db$/i, ".hpp_fixed.db")),
)
const catalogPath = path.resolve(
  arg("--catalog", path.join(__dirname, "out/catalog-alfarizqi.csv")),
)
const packPath = path.resolve(
  arg("--pack", path.join(__dirname, "out/migration-pack-alfarizqi.json")),
)

if (!fs.existsSync(dbIn)) {
  console.error("DB not found:", dbIn)
  process.exit(1)
}

const catalogRows = parseCsv(fs.readFileSync(catalogPath, "utf8"))
const bySku = new Map()
const byNorm = new Map()
const byName = new Map()
for (const r of catalogRows) {
  const sku = String(r.sku || "").trim()
  const hpp = Number(String(r.hpp || "").replace(/,/g, ""))
  if (!sku || !(hpp > 0)) continue
  bySku.set(sku.toUpperCase(), hpp)
  byNorm.set(norm(sku), hpp)
  const name = String(r.name || "").trim().toUpperCase()
  if (name) byName.set(name, hpp)
}

const pack = JSON.parse(fs.readFileSync(packPath, "utf8"))
const batchAgg = new Map()
for (const b of pack.batches || []) {
  const sku = String(b.sku || "").trim().toUpperCase()
  const cost = Number(b.unitCost)
  const qty = Math.max(0, Number(b.qty) || 0)
  if (!sku || !(cost > 0)) continue
  const prev = batchAgg.get(sku) || { costSum: 0, qtySum: 0, max: 0 }
  if (qty > 0) {
    prev.costSum += cost * qty
    prev.qtySum += qty
  }
  prev.max = Math.max(prev.max, cost)
  batchAgg.set(sku, prev)
}
const batchCost = new Map()
for (const [sku, v] of batchAgg) {
  batchCost.set(sku, v.qtySum > 0 ? v.costSum / v.qtySum : v.max)
}

const saleCost = new Map()
for (const sale of [...(pack.historicalSales || []), ...(pack.offlineSales || [])]) {
  for (const line of sale.lines || []) {
    const sku = String(line.sku || "").trim().toUpperCase()
    const c = Number(line.unitCost)
    if (sku && c > 0) saleCost.set(sku, c)
  }
}

const inv = JSON.parse(
  execFileSync(
    "sqlite3",
    [
      "-json",
      dbIn,
      "SELECT id, json_extract(data,'$.sku') AS sku, json_extract(data,'$.name') AS name, json_extract(data,'$.quantity') AS qty FROM entities WHERE collection='inventory' AND deleted_at IS NULL",
    ],
    { encoding: "utf8" },
  ),
)

const costs = {}
const source = { catalog: 0, batch: 0, sales: 0, normSku: 0, name: 0, none: 0 }
const missing = []
for (const row of inv) {
  const skuU = String(row.sku || "").trim().toUpperCase()
  const nameU = String(row.name || "").trim().toUpperCase()
  let hpp = bySku.get(skuU)
  let src = "catalog"
  if (!(hpp > 0)) {
    hpp = batchCost.get(skuU)
    src = "batch"
  }
  if (!(hpp > 0)) {
    hpp = saleCost.get(skuU)
    src = "sales"
  }
  if (!(hpp > 0)) {
    hpp = byNorm.get(norm(row.sku))
    src = "normSku"
  }
  if (!(hpp > 0) && nameU) {
    hpp = byName.get(nameU)
    src = "name"
  }
  if (hpp > 0) {
    costs[row.id] = Math.round(hpp * 100) / 100
    source[src] += 1
  } else {
    source.none += 1
    missing.push(row)
  }
}

fs.copyFileSync(dbIn, dbOut)
const costsPath = path.join(path.dirname(dbOut), "hpp-costs-tmp.json")
fs.writeFileSync(costsPath, JSON.stringify(costs))

const py = `
import json, sqlite3, uuid
from datetime import datetime, timezone
db = ${JSON.stringify(dbOut)}
costs = json.load(open(${JSON.stringify(costsPath)}))
conn = sqlite3.connect(db)
cur = conn.cursor()
row = cur.execute("SELECT data, version FROM entities WHERE collection='valuations' AND id='valuation_current'").fetchone()
if not row: raise SystemExit('valuation_current missing')
data = json.loads(row[0])
data['costs'] = {k: float(v) for k,v in {**(data.get('costs') or {}), **costs}.items() if float(v) > 0}
data['method'] = data.get('method') or 'average'
now = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3] + 'Z'
data['updatedAt'] = now
data['version'] = int(data.get('version') or row[1] or 0) + 1
payload = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
cur.execute('UPDATE entities SET data=?, version=version+1, updated_at=? WHERE collection=? AND id=?', (payload, now, 'valuations', 'valuation_current'))
cur.execute('''INSERT INTO sync_log(change_id, collection, entity_id, operation, payload, version, origin_device_id, changed_at)
VALUES (?,?,?,?,?,?,?,?)''', (str(uuid.uuid4()), 'valuations', 'valuation_current', 'update', payload, data['version'], data.get('originDeviceId') or 'hpp-repair', now))
conn.commit()
print(len(data['costs']))
`
execFileSync("python3", ["-c", py], { stdio: "inherit" })
fs.unlinkSync(costsPath)

console.log(
  JSON.stringify(
    {
      dbIn,
      dbOut,
      inventory: inv.length,
      costsWritten: Object.keys(costs).length,
      source,
      stillMissing: missing.length,
      stockedMissing: missing.filter((m) => Number(m.qty) > 0).length,
    },
    null,
    2,
  ),
)
