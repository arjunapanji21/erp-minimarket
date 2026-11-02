#!/usr/bin/env node
/**
 * Perbaiki shift tutup tanpa transaksi yang countedCash=0 → variance = −modal.
 *
 *   node scripts/migration/repair-zero-sales-shift-variance.mjs --db path/to/nest.db
 */
import fs from "node:fs"
import { execFileSync } from "node:child_process"
import path from "node:path"

const db = path.resolve(
  process.argv.includes("--db")
    ? process.argv[process.argv.indexOf("--db") + 1]
    : "",
)
if (!db || !fs.existsSync(db)) {
  console.error("Usage: node repair-zero-sales-shift-variance.mjs --db <nest.db>")
  process.exit(1)
}

const py = `
import json, sqlite3, uuid
from datetime import datetime, timezone
db = ${JSON.stringify(db)}
conn = sqlite3.connect(db)
cur = conn.cursor()
now = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3] + 'Z'
fixed = 0
for id_, data_s, ver in cur.execute(
  "SELECT id, data, version FROM entities WHERE collection='pos_shifts' AND deleted_at IS NULL"
):
  data = json.loads(data_s)
  if data.get('status') != 'closed': continue
  opening = float(data.get('openingCash') or 0)
  sales = float(data.get('serverCashSales') or 0)
  cin = float(data.get('serverCashIn') or 0)
  cout = float(data.get('serverCashOut') or 0)
  ref = float(data.get('serverCashRefunds') or 0)
  counted = data.get('countedCash')
  variance = data.get('variance')
  if not (opening > 0 and sales == 0 and cin == 0 and cout == 0 and ref == 0): continue
  if counted not in (0, 0.0): continue
  if variance is None: continue
  data['countedCash'] = opening
  data['expectedCash'] = opening
  data['variance'] = 0
  data['clientExpectedCash'] = opening
  data['clientVariance'] = 0
  data['updatedAt'] = now
  data['version'] = int(data.get('version') or ver or 1) + 1
  data['repairNote'] = 'zero-sales countedCash 0 → modal; variance cleared'
  payload = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
  cur.execute('UPDATE entities SET data=?, version=version+1, updated_at=? WHERE collection=? AND id=?',
              (payload, now, 'pos_shifts', id_))
  cur.execute('''INSERT INTO sync_log(change_id, collection, entity_id, operation, payload, version, origin_device_id, changed_at)
                 VALUES (?,?,?,?,?,?,?,?)''',
              (str(uuid.uuid4()), 'pos_shifts', id_, 'update', payload, data['version'],
               data.get('originDeviceId') or 'shift-repair', now))
  fixed += 1
  print('fixed', id_)
conn.commit()
print('fixed_count', fixed)
`
execFileSync("python3", ["-c", py], { stdio: "inherit" })
