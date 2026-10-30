#!/usr/bin/env node
/**
 * Dry-run QA for Alfarizqi ETL catalog CSV (no UI; pure Node).
 *
 * Usage:
 *   node scripts/migration/alfarizqi-qa.mjs
 *   node scripts/migration/alfarizqi-qa.mjs --catalog=scripts/migration/out/catalog-alfarizqi.csv
 *
 * Checks: SKU counts, HPP coverage, barcode collisions, multi-UOM merge,
 * sell/qty sanity — mirrors what Item Master import + POS scan + valuation need.
 */

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function parseArgs(argv) {
  const out = {
    catalog: path.join(__dirname, "out", "catalog-alfarizqi.csv"),
    vendors: path.join(__dirname, "out", "vendors-alfarizqi.json"),
    report: path.join(__dirname, "out", "qa-report.json"),
  }
  for (const arg of argv) {
    if (arg.startsWith("--catalog=")) out.catalog = path.resolve(arg.slice(10))
    else if (arg.startsWith("--vendors=")) out.vendors = path.resolve(arg.slice(10))
    else if (arg.startsWith("--report=")) out.report = path.resolve(arg.slice(9))
  }
  return out
}

function headerKey(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_")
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

function num(v) {
  const n = Number(String(v ?? "").replace(/,/g, "").trim())
  return Number.isFinite(n) ? n : null
}

function analyzeCatalog(csvPath) {
  const text = fs.readFileSync(csvPath, "utf8")
  const records = parseCsv(text).filter((r) => r.some((c) => String(c).trim()))
  if (records.length < 2) {
    throw new Error(`Catalog empty or missing header: ${csvPath}`)
  }
  const headers = records[0].map(headerKey)
  const idx = (names) => {
    for (const n of names) {
      const i = headers.indexOf(n)
      if (i >= 0) return i
    }
    return -1
  }
  const col = {
    sku: idx(["sku", "kode"]),
    name: idx(["name", "nama"]),
    qty: idx(["quantity", "qty", "stock"]),
    sell: idx(["sell_price", "harga", "price"]),
    unit: idx(["unit", "satuan"]),
    barcode: idx(["barcode"]),
    hpp: idx(["hpp", "average_cost", "cost", "unit_cost"]),
    convUnit: idx(["conversion_unit", "alt_unit"]),
    convFactor: idx(["conversion_factor", "factor_to_base"]),
    convSell: idx(["conversion_sell_price", "alt_sell_price"]),
    convBarcode: idx(["conversion_barcode", "alt_barcode"]),
  }
  if (col.sku < 0 || col.name < 0) {
    throw new Error("Catalog missing sku/name headers")
  }
  if (col.hpp < 0) {
    throw new Error("Catalog missing hpp/average_cost — ETL did not wire HPP")
  }

  /** @type {Map<string, any>} */
  const bySku = new Map()
  const barcodeOwners = new Map()
  const barcodeCollisions = []
  const issues = []

  const trackBarcode = (code, sku, line) => {
    const b = String(code || "").trim()
    if (!b) return
    const prev = barcodeOwners.get(b)
    if (prev && prev.sku !== sku) {
      barcodeCollisions.push({ barcode: b, skus: [prev.sku, sku], lines: [prev.line, line] })
    } else {
      barcodeOwners.set(b, { sku, line })
    }
  }

  for (let r = 1; r < records.length; r++) {
    const line = r + 1
    const cells = records[r]
    const sku = String(cells[col.sku] ?? "").trim().toUpperCase()
    const name = String(cells[col.name] ?? "").trim()
    if (!sku && !name) continue
    if (!sku) {
      issues.push({ line, message: "SKU kosong" })
      continue
    }
    if (!name) {
      issues.push({ line, message: `SKU ${sku}: nama kosong` })
      continue
    }

    const qty = col.qty >= 0 ? num(cells[col.qty]) : null
    const sell = col.sell >= 0 ? num(cells[col.sell]) : null
    const hpp = col.hpp >= 0 ? num(cells[col.hpp]) : null
    const unit = col.unit >= 0 ? String(cells[col.unit] ?? "").trim() || "pcs" : "pcs"
    const barcode = col.barcode >= 0 ? String(cells[col.barcode] ?? "").trim() : ""
    trackBarcode(barcode, sku, line)

    const convUnit =
      col.convUnit >= 0 ? String(cells[col.convUnit] ?? "").trim() : ""
    const convFactor = col.convFactor >= 0 ? num(cells[col.convFactor]) : null
    const convSell = col.convSell >= 0 ? num(cells[col.convSell]) : null
    const convBarcode =
      col.convBarcode >= 0 ? String(cells[col.convBarcode] ?? "").trim() : ""
    trackBarcode(convBarcode, sku, line)

    let draft = bySku.get(sku)
    if (!draft) {
      draft = {
        sku,
        name,
        unit,
        quantity: qty,
        sellPrice: sell,
        hpp,
        barcode: barcode || null,
        conversions: [],
        lines: [line],
      }
      bySku.set(sku, draft)
    } else {
      draft.lines.push(line)
      if ((draft.hpp == null || draft.hpp <= 0) && hpp != null && hpp > 0) {
        draft.hpp = hpp
      }
      if (draft.quantity == null && qty != null) draft.quantity = qty
      if (draft.sellPrice == null && sell != null) draft.sellPrice = sell
      if (!draft.barcode && barcode) draft.barcode = barcode
    }

    if (convUnit && convFactor && convFactor > 0) {
      draft.conversions.push({
        unit: convUnit,
        factorToBase: convFactor,
        sellPrice: convSell,
        barcode: convBarcode || null,
      })
    }
  }

  const drafts = [...bySku.values()]
  const withHpp = drafts.filter((d) => d.hpp != null && d.hpp > 0)
  const withQty = drafts.filter((d) => d.quantity != null && d.quantity > 0)
  const qtyWithHpp = withQty.filter((d) => d.hpp != null && d.hpp > 0)
  const multiUom = drafts.filter((d) => d.conversions.length > 0)
  const missingSell = drafts.filter((d) => d.sellPrice == null || d.sellPrice <= 0)
  const scanSamples = drafts
    .flatMap((d) => {
      const codes = []
      if (d.barcode) codes.push({ sku: d.sku, barcode: d.barcode, kind: "base" })
      for (const c of d.conversions) {
        if (c.barcode) codes.push({ sku: d.sku, barcode: c.barcode, kind: "conversion", unit: c.unit })
      }
      return codes
    })
    .slice(0, 20)

  const valuationSample = qtyWithHpp
    .slice(0, 10)
    .map((d) => ({
      sku: d.sku,
      quantity: d.quantity,
      hpp: d.hpp,
      inventoryValue: Math.round((d.quantity || 0) * (d.hpp || 0)),
    }))

  const uniqueCollisions = []
  const seen = new Set()
  for (const c of barcodeCollisions) {
    if (seen.has(c.barcode)) continue
    seen.add(c.barcode)
    uniqueCollisions.push(c)
  }

  return {
    file: csvPath,
    headers,
    rowCount: records.length - 1,
    skuCount: drafts.length,
    hppSkuCount: withHpp.length,
    hppCoveragePct: drafts.length
      ? Math.round((withHpp.length / drafts.length) * 1000) / 10
      : 0,
    qtySkuCount: withQty.length,
    qtyWithHppCount: qtyWithHpp.length,
    qtyWithHppPct: withQty.length
      ? Math.round((qtyWithHpp.length / withQty.length) * 1000) / 10
      : 0,
    multiUomSkuCount: multiUom.length,
    missingSellPriceCount: missingSell.length,
    barcodeCount: barcodeOwners.size,
    barcodeCollisionCount: uniqueCollisions.length,
    barcodeCollisions: uniqueCollisions.slice(0, 30),
    issueCount: issues.length,
    issues: issues.slice(0, 40),
    posScanSamples: scanSamples,
    valuationSamples: valuationSample,
    pass:
      drafts.length > 0 &&
      col.hpp >= 0 &&
      qtyWithHpp.length / Math.max(withQty.length, 1) >= 0.95 &&
      uniqueCollisions.length < Math.max(10, drafts.length * 0.01),
  }
}

function analyzeVendors(vendorsPath) {
  if (!fs.existsSync(vendorsPath)) {
    return { present: false, count: 0 }
  }
  const raw = JSON.parse(fs.readFileSync(vendorsPath, "utf8"))
  const list = Array.isArray(raw) ? raw : raw.vendors || []
  const codes = new Set()
  const names = new Set()
  let dupCode = 0
  let dupName = 0
  for (const v of list) {
    const code = String(v.code || "").trim().toLowerCase()
    const name = String(v.name || "").trim().toLowerCase()
    if (code) {
      if (codes.has(code)) dupCode += 1
      codes.add(code)
    }
    if (name) {
      if (names.has(name)) dupName += 1
      names.add(name)
    }
  }
  return {
    present: true,
    count: list.length,
    duplicateCodes: dupCode,
    duplicateNames: dupName,
    pass: list.length >= 0 && dupCode === 0,
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!fs.existsSync(args.catalog)) {
    throw new Error(
      `Catalog not found: ${args.catalog}\nRun: node scripts/migration/alfarizqi-etl.mjs`,
    )
  }
  const catalog = analyzeCatalog(args.catalog)
  const vendors = analyzeVendors(args.vendors)
  const report = {
    generatedAt: new Date().toISOString(),
    historyLane: "archive-only",
    catalog,
    vendors,
    recommendations: [
      catalog.pass
        ? "Catalog QA pass — safe to dry-run import on master PC Item Master (mode: skip or replace)."
        : "Catalog QA failed thresholds — review barcode collisions / HPP coverage before cutover.",
      "POS: after import, scan posScanSamples barcodes; confirm line unit + price.",
      "Valuation: open Stock Valuation report; totals should reflect quantity × hpp.",
      "Do NOT import historical sales/GRN into live ledger (archive-only).",
    ],
    overallPass: Boolean(catalog.pass && (vendors.pass ?? true)),
  }
  fs.mkdirSync(path.dirname(args.report), { recursive: true })
  fs.writeFileSync(args.report, `${JSON.stringify(report, null, 2)}\n`, "utf8")
  console.log(`SKU: ${catalog.skuCount}; HPP on qty>0: ${catalog.qtyWithHppPct}%`)
  console.log(
    `Barcode collisions: ${catalog.barcodeCollisionCount}; multi-UOM: ${catalog.multiUomSkuCount}`,
  )
  console.log(`Vendors: ${vendors.count ?? 0}`)
  console.log(`Overall: ${report.overallPass ? "PASS" : "FAIL"}`)
  console.log(`Wrote ${args.report}`)
  if (!report.overallPass) process.exitCode = 2
}

try {
  main()
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
}
