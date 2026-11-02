#!/usr/bin/env node
/**
 * Satu skrip perbaikan Nest SQLite (kit-master.db) tanpa restore penuh:
 *  1) Isi HPP kosong di `valuations.costs` (master item)
 *  2) Backfill `unitCost` di baris `pos_sales` yang masih 0 (agar laba kotor ≠ omzet)
 *  3) Perbaiki shift tutup tanpa transaksi yang countedCash=0 → selisih −modal
 *
 * Sumber HPP item (berurutan, tidak menimpa HPP > 0 yang sudah ada):
 *  - catatan stock_movements opening_balance (`HPP 10400`)
 *  - catalog-alfarizqi.csv (opsional)
 *  - migration-pack batches / sales unitCost (opsional)
 *
 * Usage (disarankan — tulis in-place setelah salinan otomatis):
 *   node scripts/migration/repair-alfarizqi-nest-db.mjs \
 *     --db "%APPDATA%/LUNAKERAS ERP/kit-master.db"
 *
 * Flag:
 *   --force-overwrite-hpp       timpa HPP item yang sudah > 0
 *   --force-overwrite-sale-hpp  timpa unitCost nota yang sudah > 0
 *   --skip-sales-hpp            jangan ubah pos_sales (hanya valuasi + shift)
 *
 * Tutup aplikasi master sebelum menulis ke kit-master.db hidup.
 */
import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function arg(name, fallback = "") {
  const eq = process.argv.find((a) => a.startsWith(`${name}=`))
  if (eq) return eq.slice(name.length + 1)
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : fallback
}

function hasFlag(name) {
  return process.argv.some((a) => a === name || a.startsWith(`${name}=`))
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
  if (lines.length === 0) return []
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
if (!dbIn || !fs.existsSync(dbIn)) {
  console.error(`Usage:
  node scripts/migration/repair-alfarizqi-nest-db.mjs --db <kit-master.db> [--out <file.db>]

Tutup LUNAKERAS ERP (master) dulu. Skrip membuat salinan *.pre_repair_*.db otomatis bila --out tidak diisi.`)
  process.exit(1)
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)
const dbOut = arg("--out")
  ? path.resolve(arg("--out"))
  : dbIn
const inPlace = path.resolve(dbOut) === path.resolve(dbIn)

const catalogPath = path.resolve(
  arg("--catalog", path.join(__dirname, "out/catalog-alfarizqi.csv")),
)
const packPath = path.resolve(
  arg("--pack", path.join(__dirname, "out/migration-pack-alfarizqi.json")),
)

// ── Salinan pengaman ──────────────────────────────────────────────
const preRepair = `${dbIn.replace(/\.db$/i, "")}.pre_repair_${stamp}.db`
fs.copyFileSync(dbIn, preRepair)
console.log("pre_repair_copy", preRepair)
if (!inPlace) {
  fs.copyFileSync(dbIn, dbOut)
  console.log("working_copy", dbOut)
}

const workDb = dbOut

// ── HPP dari catatan opening_balance di DB ─────────────────────────
const obJson = execFileSync(
  "sqlite3",
  [
    "-json",
    workDb,
    `SELECT json_extract(data,'$.itemId') AS itemId,
            json_extract(data,'$.quantity') AS qty,
            json_extract(data,'$.notes') AS notes
     FROM entities
     WHERE collection='stock_movements' AND deleted_at IS NULL
       AND json_extract(data,'$.type')='opening_balance'
       AND json_extract(data,'$.notes') LIKE '%HPP %'`,
  ],
  { encoding: "utf8" },
)
const obRows = JSON.parse(obJson || "[]")
const fromNotes = new Map() // itemId -> {costSum, qtySum, max}
for (const row of obRows) {
  const itemId = String(row.itemId || "").trim()
  const m = String(row.notes || "").match(/\bHPP\s+([0-9]+(?:[.,][0-9]+)?)/i)
  if (!itemId || !m) continue
  const hpp = Number(String(m[1]).replace(",", "."))
  if (!(hpp > 0)) continue
  const qty = Math.max(0, Number(row.qty) || 0)
  const prev = fromNotes.get(itemId) || { costSum: 0, qtySum: 0, max: 0 }
  if (qty > 0) {
    prev.costSum += hpp * qty
    prev.qtySum += qty
  }
  prev.max = Math.max(prev.max, hpp)
  fromNotes.set(itemId, prev)
}
const noteCostById = new Map()
for (const [id, v] of fromNotes) {
  noteCostById.set(id, Math.round((v.qtySum > 0 ? v.costSum / v.qtySum : v.max) * 100) / 100)
}

// ── Katalog / pack (opsional) ─────────────────────────────────────
const bySku = new Map()
const byNorm = new Map()
const byName = new Map()
if (fs.existsSync(catalogPath)) {
  for (const r of parseCsv(fs.readFileSync(catalogPath, "utf8"))) {
    const sku = String(r.sku || "").trim()
    const hpp = Number(String(r.hpp || "").replace(/,/g, ""))
    if (!sku || !(hpp > 0)) continue
    bySku.set(sku.toUpperCase(), hpp)
    byNorm.set(norm(sku), hpp)
    const name = String(r.name || "").trim().toUpperCase()
    if (name) byName.set(name, hpp)
  }
  console.log("catalog_hpp_skus", bySku.size)
} else {
  console.log("catalog_skip", catalogPath)
}

const batchCost = new Map()
const saleCost = new Map()
if (fs.existsSync(packPath)) {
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
  for (const [sku, v] of batchAgg) {
    batchCost.set(sku, v.qtySum > 0 ? v.costSum / v.qtySum : v.max)
  }
  for (const sale of [...(pack.historicalSales || []), ...(pack.offlineSales || [])]) {
    for (const line of sale.lines || []) {
      const sku = String(line.sku || "").trim().toUpperCase()
      const c = Number(line.unitCost)
      if (sku && c > 0) saleCost.set(sku, c)
    }
  }
  console.log("pack_batch_skus", batchCost.size, "pack_sale_skus", saleCost.size)
} else {
  console.log("pack_skip", packPath)
}

const inv = JSON.parse(
  execFileSync(
    "sqlite3",
    [
      "-json",
      workDb,
      "SELECT id, json_extract(data,'$.sku') AS sku, json_extract(data,'$.name') AS name, json_extract(data,'$.quantity') AS qty FROM entities WHERE collection='inventory' AND deleted_at IS NULL",
    ],
    { encoding: "utf8" },
  ) || "[]",
)

const patch = {}
const source = { notes: 0, catalog: 0, batch: 0, sales: 0, normSku: 0, name: 0, none: 0 }
for (const row of inv) {
  const id = row.id
  let hpp = noteCostById.get(id)
  let src = "notes"
  const skuU = String(row.sku || "").trim().toUpperCase()
  const nameU = String(row.name || "").trim().toUpperCase()
  if (!(hpp > 0)) {
    hpp = bySku.get(skuU)
    src = "catalog"
  }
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
    patch[id] = Math.round(hpp * 100) / 100
    source[src] += 1
  } else {
    source.none += 1
  }
}

const patchPath = path.join(path.dirname(workDb), `hpp-patch-${stamp}.json`)
fs.writeFileSync(patchPath, JSON.stringify(patch))

const force = hasFlag("--force-overwrite-hpp")
const forceSale = hasFlag("--force-overwrite-sale-hpp")
const skipSales = hasFlag("--skip-sales-hpp")

const py = `
import json, sqlite3, uuid
from datetime import datetime, timezone

db = ${JSON.stringify(workDb)}
patch = json.load(open(${JSON.stringify(patchPath)}))
force = ${force ? "True" : "False"}
force_sale = ${forceSale ? "True" : "False"}
skip_sales = ${skipSales ? "True" : "False"}
conn = sqlite3.connect(db)
cur = conn.cursor()
now = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3] + 'Z'

def log_change(collection, entity_id, payload, version, origin):
  cur.execute(
    '''INSERT INTO sync_log(change_id, collection, entity_id, operation, payload, version, origin_device_id, changed_at)
       VALUES (?,?,?,?,?,?,?,?)''',
    (str(uuid.uuid4()), collection, entity_id, 'update', payload, version, origin, now),
  )

# ── 1) HPP / valuations ────────────────────────────────────────────
row = cur.execute(
  "SELECT data, version FROM entities WHERE collection='valuations' AND id='valuation_current'"
).fetchone()
hpp_filled = 0
hpp_kept = 0
costs = {}
if not row:
  print('WARN: valuation_current missing — skip HPP')
else:
  data = json.loads(row[0])
  costs = dict(data.get('costs') or {})
  for iid, hpp in patch.items():
    cur_v = float(costs.get(iid) or 0)
    if cur_v > 0 and not force:
      hpp_kept += 1
      continue
    costs[iid] = float(hpp)
    hpp_filled += 1
  data['costs'] = {k: float(v) for k, v in costs.items() if float(v) > 0}
  costs = data['costs']
  data['method'] = data.get('method') or 'average'
  data['updatedAt'] = now
  data['version'] = int(data.get('version') or row[1] or 0) + 1
  data['repairNote'] = 'repair-alfarizqi-nest-db: HPP backfill'
  payload = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
  cur.execute(
    'UPDATE entities SET data=?, version=version+1, updated_at=? WHERE collection=? AND id=?',
    (payload, now, 'valuations', 'valuation_current'),
  )
  log_change('valuations', 'valuation_current', payload, data['version'], data.get('originDeviceId') or 'alfarizqi-repair')

# Map SKU → HPP dari inventory + costs
cost_by_sku = {}
for iid, data_s in cur.execute(
  "SELECT id, data FROM entities WHERE collection='inventory' AND deleted_at IS NULL"
):
  inv = json.loads(data_s)
  sku = str(inv.get('sku') or '').strip().upper()
  c = float(costs.get(iid) or 0)
  if sku and c > 0:
    cost_by_sku[sku] = c

# ── 2) Backfill unitCost pada pos_sales (laba kotor) ────────────────
sales_touched = 0
lines_filled = 0
lines_skipped = 0
sales_still_zero = 0
if not skip_sales:
  # fetchall dulu — jangan UPDATE sambil iterate cursor (SQLite bisa skip baris).
  sale_rows = list(cur.execute(
    "SELECT id, data, version FROM entities WHERE collection='pos_sales' AND deleted_at IS NULL"
  ))
  for sid, data_s, ver in sale_rows:
    data = json.loads(data_s)
    lines = data.get('lines')
    if not isinstance(lines, list) or not lines:
      continue
    changed = False
    for line in lines:
      if not isinstance(line, dict):
        continue
      cur_cost = float(line.get('unitCost') or 0)
      if cur_cost > 0 and not force_sale:
        lines_skipped += 1
        continue
      inv_id = str(line.get('inventoryId') or line.get('productId') or '').strip()
      sku = str(line.get('sku') or '').strip().upper()
      hpp = float(costs.get(inv_id) or 0) if inv_id else 0.0
      if not (hpp > 0) and sku:
        hpp = float(cost_by_sku.get(sku) or 0)
      if hpp > 0:
        line['unitCost'] = round(hpp, 2)
        lines_filled += 1
        changed = True
    if changed:
      data['lines'] = lines
      data['updatedAt'] = now
      data['version'] = int(data.get('version') or ver or 1) + 1
      data['repairNote'] = 'repair-alfarizqi-nest-db: sale line unitCost backfill'
      payload = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
      cur.execute(
        'UPDATE entities SET data=?, version=version+1, updated_at=? WHERE collection=? AND id=?',
        (payload, now, 'pos_sales', sid),
      )
      log_change('pos_sales', sid, payload, data['version'], data.get('originDeviceId') or 'alfarizqi-repair')
      sales_touched += 1
    if str(data.get('status') or '') == 'completed' and any(
      float((ln or {}).get('unitCost') or 0) <= 0 for ln in lines if isinstance(ln, dict)
    ):
      sales_still_zero += 1

# juga fetchall untuk shift
shift_rows = list(cur.execute(
  "SELECT id, data, version FROM entities WHERE collection='pos_shifts' AND deleted_at IS NULL"
))


# ── 3) Shift zero-sales false variance ─────────────────────────────
shift_fixed = []
for id_, data_s, ver in shift_rows:
  data = json.loads(data_s)
  if data.get('status') != 'closed':
    continue
  opening = float(data.get('openingCash') or 0)
  sales = float(data.get('serverCashSales') or 0)
  cin = float(data.get('serverCashIn') or 0)
  cout = float(data.get('serverCashOut') or 0)
  ref = float(data.get('serverCashRefunds') or 0)
  counted = data.get('countedCash')
  variance = data.get('variance')
  if not (opening > 0 and sales == 0 and cin == 0 and cout == 0 and ref == 0):
    continue
  if counted not in (0, 0.0):
    continue
  if variance is None:
    continue
  data['countedCash'] = opening
  data['expectedCash'] = opening
  data['variance'] = 0
  data['clientExpectedCash'] = opening
  data['clientVariance'] = 0
  data['updatedAt'] = now
  data['version'] = int(data.get('version') or ver or 1) + 1
  data['repairNote'] = 'zero-sales countedCash 0 → modal; variance cleared'
  payload = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
  cur.execute(
    'UPDATE entities SET data=?, version=version+1, updated_at=? WHERE collection=? AND id=?',
    (payload, now, 'pos_shifts', id_),
  )
  log_change('pos_shifts', id_, payload, data['version'], data.get('originDeviceId') or 'alfarizqi-repair')
  shift_fixed.append(id_)

conn.commit()
print(json.dumps({
  'db': db,
  'hpp_filled': hpp_filled,
  'hpp_kept_existing': hpp_kept,
  'hpp_cost_keys': len(costs),
  'sales_touched': sales_touched,
  'sale_lines_unitCost_filled': lines_filled,
  'sale_lines_kept': lines_skipped,
  'completed_sales_still_with_zero_line': sales_still_zero,
  'shifts_fixed': shift_fixed,
}, indent=2))
`

execFileSync("python3", ["-c", py], { stdio: "inherit" })
try {
  fs.unlinkSync(patchPath)
} catch {
  /* ignore */
}

console.log(
  JSON.stringify(
    {
      preRepair,
      dbOut: workDb,
      inPlace,
      hppSource: source,
      tip: inPlace
        ? "Restart master app / Nest sidecar, lalu slave: Ulang sync bila perlu."
        : "Ganti kit-master.db dengan file --out saat app master ditutup, atau salin manual.",
    },
    null,
    2,
  ),
)
