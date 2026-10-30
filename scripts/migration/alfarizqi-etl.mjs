#!/usr/bin/env node
/**
 * Readonly Alfarizqi (erp-master) → erp-minimarket import files.
 *
 * Usage:
 *   node scripts/migration/alfarizqi-etl.mjs
 *   ALFARIZQI_API_ENV=/path/to/erp-master/apps/api/.env node scripts/migration/alfarizqi-etl.mjs
 *   node scripts/migration/alfarizqi-etl.mjs --outlet-id=1 --out=scripts/migration/out
 *
 * Writes (SELECT-only against production):
 *   catalog-alfarizqi.csv            — native inventory CSV (sku…hpp + conversion_*)
 *   vendors-alfarizqi.json           — Vendor[] draft for applyVendorImport
 *   migration-pack-alfarizqi.json    — 1-click pack (catalog + vendors + batches + PO/GR archive)
 *   etl-summary.json                — counts for QA
 *
 * Never writes back to the DigitalOcean DB.
 */

import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, "../..")
const DEFAULT_ENV = "/Users/arjuna/Project/2025/putragroup/erp-master/apps/api/.env"

function parseArgs(argv) {
  const out = {
    envFile: process.env.ALFARIZQI_API_ENV || DEFAULT_ENV,
    outDir: path.join(__dirname, "out"),
    outletId: process.env.ALFARIZQI_OUTLET_ID || null,
    /** 0 = all history; default 730 days for PO/GR archive size. Batches always full remaining. */
    historyDays: Number(process.env.ALFARIZQI_HISTORY_DAYS || 730),
    /** Penjualan + shift historis untuk omzet/laba (default Oktober 2026). */
    salesFrom: process.env.ALFARIZQI_SALES_FROM || "2026-10-01",
    salesTo: process.env.ALFARIZQI_SALES_TO || "2026-11-01",
  }
  for (const arg of argv) {
    if (arg.startsWith("--env=")) out.envFile = arg.slice(6)
    else if (arg.startsWith("--out=")) out.outDir = path.resolve(arg.slice(6))
    else if (arg.startsWith("--outlet-id=")) out.outletId = arg.slice(12)
    else if (arg.startsWith("--history-days=")) out.historyDays = Number(arg.slice(15))
    else if (arg.startsWith("--sales-from=")) out.salesFrom = arg.slice(13)
    else if (arg.startsWith("--sales-to=")) out.salesTo = arg.slice(11)
  }
  if (!Number.isFinite(out.historyDays) || out.historyDays < 0) out.historyDays = 730
  return out
}

function loadLaravelEnv(envFile) {
  if (!fs.existsSync(envFile)) {
    throw new Error(
      `Laravel .env not found: ${envFile}\nSet ALFARIZQI_API_ENV or pass --env=`,
    )
  }
  const env = {}
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const eq = trimmed.indexOf("=")
    if (eq < 0) continue
    const key = trimmed.slice(0, eq).trim()
    let val = trimmed.slice(eq + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    env[key] = val
  }
  const host = env.DB_HOST
  const port = env.DB_PORT || "5432"
  const user = env.DB_USERNAME
  const password = env.DB_PASSWORD
  const database = env.DB_DATABASE
  if (!host || !user || !database) {
    throw new Error(`Incomplete DB_* in ${envFile}`)
  }
  return { host, port, user, password, database }
}

function psql(db, sql) {
  const result = spawnSync(
    "psql",
    [
      "-h",
      db.host,
      "-p",
      String(db.port),
      "-U",
      db.user,
      "-d",
      db.database,
      "-v",
      "ON_ERROR_STOP=1",
      "-q",
      "-t",
      "-A",
    ],
    {
      input: sql,
      encoding: "utf8",
      env: { ...process.env, PGPASSWORD: db.password },
      maxBuffer: 256 * 1024 * 1024,
    },
  )
  if (result.status !== 0) {
    const err = (result.stderr || result.stdout || "").trim()
    throw new Error(`psql failed (${result.status}): ${err}`)
  }
  return result.stdout
}

/** Minimal CSV parser (handles quotes). */
function parseCsv(text) {
  const rows = []
  let row = []
  let cell = ""
  let i = 0
  let inQuotes = false
  const s = text.replace(/^\uFEFF/, "")
  while (i < s.length) {
    const ch = s[i]
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"'
          i += 2
          continue
        }
        inQuotes = false
        i += 1
        continue
      }
      cell += ch
      i += 1
      continue
    }
    if (ch === '"') {
      inQuotes = true
      i += 1
      continue
    }
    if (ch === ",") {
      row.push(cell)
      cell = ""
      i += 1
      continue
    }
    if (ch === "\n") {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ""
      i += 1
      continue
    }
    if (ch === "\r") {
      i += 1
      continue
    }
    cell += ch
    i += 1
  }
  if (cell.length || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

function csvRecordsToObjects(text) {
  const records = parseCsv(text).filter((r) => r.some((c) => String(c).trim()))
  if (records.length === 0) return []
  const headers = records[0].map((h) => String(h).trim())
  const rows = []
  for (let i = 1; i < records.length; i++) {
    const row = {}
    for (let c = 0; c < headers.length; c++) {
      row[headers[c]] = records[i][c] ?? ""
    }
    rows.push(row)
  }
  return rows
}

function loadSql(name, outletId, dateBounds = null) {
  let sql = fs.readFileSync(path.join(__dirname, "sql", name), "utf8")
  if (dateBounds?.from && dateBounds?.to) {
    sql = sql
      .replaceAll("__SALES_FROM__", dateBounds.from.replace(/'/g, ""))
      .replaceAll("__SALES_TO__", dateBounds.to.replace(/'/g, ""))
  }
  if (!outletId) return sql
  const id = Number(outletId)
  // Preserve trailing comma when the next CTE continues the WITH list (catalog).
  return sql.replace(/WITH outlet AS \([\s\S]*?\)(\s*,)?/, (_m, comma) => {
    return `WITH outlet AS (\n  SELECT ${id}::bigint AS id\n)${comma || ""}`
  })
}

function filterByHistoryDays(rows, dateKey, historyDays) {
  if (!historyDays || historyDays <= 0) return rows
  const cut = Date.now() - historyDays * 86_400_000
  return rows.filter((row) => {
    const raw = String(row[dateKey] || "").slice(0, 10)
    const t = Date.parse(`${raw}T12:00:00Z`)
    return Number.isFinite(t) ? t >= cut : true
  })
}

function groupPurchaseOrders(rows) {
  const byId = new Map()
  for (const row of rows) {
    const id = String(row.legacy_po_id || "").trim()
    if (!id) continue
    let order = byId.get(id)
    if (!order) {
      const statusRaw = String(row.status || "").toLowerCase()
      const status =
        statusRaw === "completed" || statusRaw === "approved"
          ? "received"
          : statusRaw === "submitted"
            ? "sent"
            : "closed"
      order = {
        legacyPoId: id,
        number: String(row.po_number || `PO-${id}`).trim(),
        vendor: String(row.vendor_name || "Pemasok").trim(),
        vendorCode: String(row.vendor_code || "").trim() || undefined,
        date: String(row.order_date || "").slice(0, 10),
        status,
        notes: String(row.notes || "").trim() || undefined,
        lines: [],
      }
      byId.set(id, order)
    }
    const qty = Number(row.quantity)
    const unitPrice = Number(row.unit_price)
    order.lines.push({
      legacyLineId: String(row.legacy_line_id || "").trim() || undefined,
      sku: String(row.sku || "").trim(),
      description: String(row.description || "").trim(),
      unit: String(row.unit || "pcs").trim() || "pcs",
      quantity: Number.isFinite(qty) ? qty : 0,
      unitPrice: Number.isFinite(unitPrice) ? unitPrice : 0,
    })
  }
  return [...byId.values()]
}

function groupHistoricalSales(rows) {
  const byId = new Map()
  for (const row of rows) {
    const id = String(row.legacy_sale_id || "").trim()
    if (!id) continue
    let sale = byId.get(id)
    if (!sale) {
      sale = {
        legacyId: id,
        saleNo: String(row.sale_no || `INV-${id}`).trim(),
        completedAt: String(row.completed_at || "").trim(),
        cashierName: String(row.cashier_name || "Kasir").trim(),
        cashierUsername: String(row.cashier_username || "kasir").trim(),
        legacyShiftId: String(row.legacy_shift_id || "").trim() || undefined,
        paymentMethod: String(row.payment_method || "cash").trim().toLowerCase() || "cash",
        subtotal: Number(row.subtotal) || 0,
        discount: Number(row.discount) || 0,
        tax: Number(row.tax) || 0,
        total: Number(row.total) || 0,
        tendered: Number(row.tendered) || Number(row.total) || 0,
        change: Number(row.change) || 0,
        stockEffect: "none",
        lines: [],
      }
      byId.set(id, sale)
    }
    const sku = String(row.sku || "").trim()
    const qty = Number(row.quantity) || 0
    if (!sku || qty <= 0) continue
    sale.lines.push({
      sku,
      name: String(row.name || sku).trim(),
      unit: String(row.unit || "pcs").trim() || "pcs",
      quantity: qty,
      unitPrice: Number(row.unit_price) || 0,
      lineTotal: Number(row.line_total) || 0,
      unitCost: Number(row.unit_cost) || 0,
    })
  }
  return [...byId.values()].filter((s) => s.lines.length > 0)
}

function mapShiftRows(rows) {
  return rows
    .map((row) => {
      const id = String(row.legacy_shift_id || "").trim()
      if (!id) return null
      const openedAt = String(row.opened_at || "").trim()
      const closedAt = String(row.closed_at || "").trim() || openedAt
      const openingCash = Number(row.opening_cash) || 0
      const expectedCash = Number(row.expected_cash) || 0
      const countedRaw = row.counted_cash
      const countedCash =
        countedRaw === "" || countedRaw == null ? null : Number(countedRaw)
      const variance =
        countedCash == null ? null : Number(row.variance) || countedCash - expectedCash
      return {
        legacyShiftId: id,
        cashierName: String(row.cashier_name || "Kasir").trim(),
        cashierUsername: String(row.cashier_username || "kasir").trim(),
        openedAt,
        closedAt,
        openingCash,
        expectedCash,
        countedCash: Number.isFinite(countedCash) ? countedCash : null,
        variance: Number.isFinite(variance) ? variance : null,
        shiftNumber: Number(row.shift_number) || 0,
        status: String(row.status || "closed").trim(),
        notes: String(row.notes || "").trim() || undefined,
      }
    })
    .filter(Boolean)
}

function groupGoodsReceipts(rows) {
  const byId = new Map()
  for (const row of rows) {
    const id = String(row.legacy_grn_id || "").trim()
    if (!id) continue
    let receipt = byId.get(id)
    if (!receipt) {
      const statusRaw = String(row.status || "").toLowerCase()
      receipt = {
        legacyGrnId: id,
        number: String(row.grn_number || `GRN-${id}`).trim(),
        legacyPoId: String(row.legacy_po_id || "").trim() || undefined,
        poNumber: String(row.po_number || "").trim() || undefined,
        vendor: String(row.vendor_name || "Pemasok").trim(),
        date: String(row.receipt_date || "").slice(0, 10),
        status: statusRaw === "completed" ? "posted" : "draft",
        notes: String(row.notes || "").trim() || undefined,
        lines: [],
      }
      byId.set(id, receipt)
    }
    const ordered = Number(row.ordered_qty)
    const received = Number(row.received_qty)
    const unitCost = Number(row.unit_cost)
    receipt.lines.push({
      legacyLineId: String(row.legacy_line_id || "").trim() || undefined,
      sku: String(row.sku || "").trim(),
      description: String(row.description || "").trim(),
      unit: String(row.unit || "pcs").trim() || "pcs",
      orderedQty: Number.isFinite(ordered) ? ordered : 0,
      receivedQty: Number.isFinite(received) ? received : 0,
      unitCost: Number.isFinite(unitCost) ? unitCost : 0,
    })
  }
  return [...byId.values()].filter((r) => r.status === "posted")
}

function mapBatchRows(rows) {
  return rows
    .map((row) => {
      const qty = Number(row.qty)
      const unitCost = Number(row.unit_cost)
      return {
        legacyBatchId: String(row.legacy_batch_id || "").trim(),
        sku: String(row.sku || "").trim().toUpperCase(),
        qty: Number.isFinite(qty) ? qty : 0,
        unitCost: Number.isFinite(unitCost) ? unitCost : 0,
        batchRef: String(row.batch_ref || "").trim(),
        date: String(row.received_date || "").slice(0, 10),
        unit: String(row.unit || "pcs").trim() || "pcs",
        grnNumber: String(row.grn_number || "").trim() || undefined,
        supplierName: String(row.supplier_name || "").trim() || undefined,
      }
    })
    .filter((b) => b.sku && b.qty > 0)
}

function wrapCopyCsv(selectSql) {
  // Strip trailing semicolon / comments-only noise at end for COPY wrap.
  const body = selectSql.replace(/;\s*$/, "").trim()
  return `COPY (\n${body}\n) TO STDOUT WITH (FORMAT csv, HEADER true);\n`
}

function mapVendorRow(row) {
  const status =
    row.status === "on-hold" || row.status === "blacklisted" || row.status === "active"
      ? row.status
      : "active"
  return {
    code: String(row.code || "").trim(),
    name: String(row.name || "").trim(),
    category: String(row.category || "General Trading").trim() || "General Trading",
    contactPerson: String(row.contact_person || "").trim(),
    email: String(row.email || "").trim(),
    phone: String(row.phone || "").trim(),
    city: String(row.city || "").trim(),
    address: String(row.address || "").trim(),
    taxId: String(row.tax_id || "").trim(),
    paymentTerms: String(row.payment_terms || "NET 30").trim() || "NET 30",
    bankName: String(row.bank_name || "").trim() || undefined,
    bankAccount: String(row.bank_account || "").trim() || undefined,
    status,
    rating: 0,
    tags: ["alfarizqi-import"],
    notes: row.notes ? String(row.notes).trim() : `legacy_supplier_id=${row.legacy_id}`,
    legacyId: Number(row.legacy_id) || undefined,
  }
}

function summarizeCatalog(rows) {
  const skus = new Set()
  let withHpp = 0
  let withQty = 0
  let conversionRows = 0
  const barcodes = new Map()
  const barcodeCollisions = []

  for (const row of rows) {
    const sku = String(row.sku || "").trim().toUpperCase()
    if (sku) skus.add(sku)
    const hpp = Number(row.hpp)
    if (Number.isFinite(hpp) && hpp > 0) withHpp += 1
    const qty = Number(row.quantity)
    if (Number.isFinite(qty) && qty > 0) withQty += 1
    if (String(row.conversion_unit || "").trim()) conversionRows += 1

    for (const key of ["barcode", "conversion_barcode"]) {
      const code = String(row[key] || "").trim()
      if (!code) continue
      const prev = barcodes.get(code)
      if (prev && prev !== sku) {
        barcodeCollisions.push({ barcode: code, skus: [prev, sku] })
      } else {
        barcodes.set(code, sku)
      }
    }
  }

  const uniqueCollision = []
  const seen = new Set()
  for (const c of barcodeCollisions) {
    if (seen.has(c.barcode)) continue
    seen.add(c.barcode)
    uniqueCollision.push(c)
  }

  return {
    rowCount: rows.length,
    skuCount: skus.size,
    rowsWithHpp: withHpp,
    rowsWithQty: withQty,
    conversionRows,
    barcodeCount: barcodes.size,
    barcodeCollisions: uniqueCollision.slice(0, 50),
    barcodeCollisionCount: uniqueCollision.length,
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  fs.mkdirSync(args.outDir, { recursive: true })

  const db = loadLaravelEnv(args.envFile)
  console.log(
    `Connecting readonly to ${db.host}/${db.database} (user ${db.user})…`,
  )

  const dateBounds = { from: args.salesFrom, to: args.salesTo }
  const catalogSql = wrapCopyCsv(loadSql("export-catalog.sql", args.outletId))
  const vendorSql = wrapCopyCsv(loadSql("export-vendors.sql", null))
  const batchSql = wrapCopyCsv(loadSql("export-batches.sql", args.outletId))
  const poSql = wrapCopyCsv(loadSql("export-purchase-orders.sql", args.outletId))
  const grSql = wrapCopyCsv(loadSql("export-goods-receipts.sql", args.outletId))
  const salesSql = wrapCopyCsv(
    loadSql("export-sales-october.sql", args.outletId, dateBounds),
  )
  const shiftsSql = wrapCopyCsv(
    loadSql("export-shifts-october.sql", args.outletId, dateBounds),
  )

  const catalogCsv = psql(db, catalogSql)
  const catalogPath = path.join(args.outDir, "catalog-alfarizqi.csv")
  fs.writeFileSync(catalogPath, catalogCsv.endsWith("\n") ? catalogCsv : `${catalogCsv}\n`, "utf8")
  const catalogRows = csvRecordsToObjects(catalogCsv)

  const vendorCsv = psql(db, vendorSql)
  const vendorRows = csvRecordsToObjects(vendorCsv)
  const vendors = vendorRows.map(mapVendorRow).filter((v) => v.name)
  const vendorsPath = path.join(args.outDir, "vendors-alfarizqi.json")
  fs.writeFileSync(vendorsPath, `${JSON.stringify(vendors, null, 2)}\n`, "utf8")

  const batches = mapBatchRows(csvRecordsToObjects(psql(db, batchSql)))
  const poRows = filterByHistoryDays(
    csvRecordsToObjects(psql(db, poSql)),
    "order_date",
    args.historyDays,
  )
  const grRows = filterByHistoryDays(
    csvRecordsToObjects(psql(db, grSql)),
    "receipt_date",
    args.historyDays,
  )
  const purchaseOrders = groupPurchaseOrders(poRows)
  const goodsReceipts = groupGoodsReceipts(grRows)
  const historicalSales = groupHistoricalSales(csvRecordsToObjects(psql(db, salesSql)))
  const shifts = mapShiftRows(csvRecordsToObjects(psql(db, shiftsSql)))

  /** Nota offline yang benar-benar belum ada di DO (stok perlu dipotong saat impor). */
  const offlineSalesPath = path.join(args.outDir, "offline-sales-extra.json")
  let offlineSales = []
  if (fs.existsSync(offlineSalesPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(offlineSalesPath, "utf8"))
      offlineSales = Array.isArray(raw) ? raw : []
    } catch {
      offlineSales = []
    }
  }
  const historicalNos = new Set(historicalSales.map((s) => s.saleNo.toUpperCase()))
  offlineSales = offlineSales.filter((s) => !historicalNos.has(String(s.saleNo || "").toUpperCase()))

  const omzet = historicalSales.reduce((s, x) => s + (Number(x.total) || 0), 0)
  const cogs = historicalSales.reduce(
    (s, sale) =>
      s +
      sale.lines.reduce(
        (ls, line) => ls + (Number(line.unitCost) || 0) * (Number(line.quantity) || 0),
        0,
      ),
    0,
  )

  const pack = {
    format: "lunakeras-migration-pack",
    version: 1,
    source: "alfarizqi-erp-master",
    generatedAt: new Date().toISOString(),
    outletId: args.outletId || "auto",
    historyDays: args.historyDays,
    salesFrom: args.salesFrom,
    salesTo: args.salesTo,
    catalogCsv,
    vendors,
    batches,
    purchaseOrders,
    goodsReceipts,
    historicalSales,
    offlineSales,
    shifts,
    notes: [
      "Live cutover: catalog qty + HPP + vendors.",
      "Batches → opening_balance layers (no stock delta).",
      "PO/GR → archive documents (posted/received) without stock side-effects.",
      `Historical sales ${args.salesFrom}…${args.salesTo}: omzet/laba kotor — tanpa potong stok.`,
      "offlineSales: nota kasir belum sync ke DO — potong stok saat impor.",
    ],
  }
  const packPath = path.join(args.outDir, "migration-pack-alfarizqi.json")
  fs.writeFileSync(packPath, `${JSON.stringify(pack)}\n`, "utf8")

  const catalogSummary = summarizeCatalog(catalogRows)
  const summary = {
    generatedAt: new Date().toISOString(),
    source: { host: db.host, database: db.database, outletId: args.outletId || "auto" },
    catalog: catalogSummary,
    vendors: { count: vendors.length },
    batches: { count: batches.length },
    purchaseOrders: { count: purchaseOrders.length, historyDays: args.historyDays },
    goodsReceipts: { count: goodsReceipts.length, historyDays: args.historyDays },
    historicalSales: {
      count: historicalSales.length,
      from: args.salesFrom,
      to: args.salesTo,
      omzet,
      cogs,
      grossProfit: omzet - cogs,
    },
    offlineSales: { count: offlineSales.length },
    shifts: { count: shifts.length },
    outputs: {
      catalog: path.relative(ROOT, catalogPath),
      vendors: path.relative(ROOT, vendorsPath),
      migrationPack: path.relative(ROOT, packPath),
    },
    historyLane: "historical-sales-no-stock; offline-sales-deduct; po-gr-archive",
    notes: [
      "HPP sourced from inventory_stocks.average_cost (base unit).",
      "Import migration-pack-alfarizqi.json via Pengaturan → Backup & pemulihan (1-klik).",
      "Historical sales feed omzet/laba kotor; do not re-deduct stock for synced DO invoices.",
    ],
  }
  const summaryPath = path.join(args.outDir, "etl-summary.json")
  fs.writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8")

  console.log(`Wrote ${catalogPath} (${catalogSummary.skuCount} SKUs, ${catalogSummary.rowCount} rows)`)
  console.log(`Wrote ${vendorsPath} (${vendors.length} vendors)`)
  console.log(
    `Wrote ${packPath} (batches ${batches.length}, PO ${purchaseOrders.length}, GR ${goodsReceipts.length}, sales ${historicalSales.length}, shifts ${shifts.length}, offline ${offlineSales.length})`,
  )
  console.log(
    `Oktober omzet ${omzet.toLocaleString("id-ID")} · COGS ${cogs.toLocaleString("id-ID")} · laba kotor ${(omzet - cogs).toLocaleString("id-ID")}`,
  )
  console.log(`Wrote ${summaryPath}`)
  console.log(
    `HPP rows>0: ${catalogSummary.rowsWithHpp}; barcode collisions: ${catalogSummary.barcodeCollisionCount}`,
  )
}

try {
  main()
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
}
