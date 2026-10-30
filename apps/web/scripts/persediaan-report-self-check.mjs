/**
 * Laporan Persediaan (harga jual) — terpisah dari CSV impor.
 * Jalankan: node apps/web/scripts/persediaan-report-self-check.mjs
 */
import assert from "node:assert/strict"

function categoryLabel(category) {
  const map = {
    beverages: "Minuman",
    food: "Makanan",
    merch: "Merchandise",
    supplies: "Perlengkapan",
    equipment: "Peralatan",
  }
  return map[category] ?? category
}

function statusLabel(status) {
  const map = {
    in_stock: "Tersedia",
    low_stock: "Stok menipis",
    out_of_stock: "Stok habis",
    archived: "Diarsipkan",
  }
  return map[status] ?? status
}

function buildPersediaanReportRows(items, options = {}) {
  const includeArchived = options.includeArchived === true
  return items
    .filter((item) => includeArchived || item.status !== "archived")
    .slice()
    .sort((a, b) => a.sku.localeCompare(b.sku) || a.name.localeCompare(b.name))
    .map((item) => {
      const qty = Number(item.quantity) || 0
      const price = Math.max(0, Number(item.sellPrice) || 0)
      return {
        sku: item.sku,
        name: item.name,
        category: categoryLabel(item.category),
        quantity: qty,
        unit: item.unit,
        sellPrice: price,
        stockValue: qty * price,
        status: statusLabel(item.status),
      }
    })
}

function summarizePersediaanReport(rows) {
  let totalUnits = 0
  let totalSellValue = 0
  for (const row of rows) {
    totalUnits += row.quantity
    totalSellValue += row.stockValue
  }
  return { skuCount: rows.length, totalUnits, totalSellValue }
}

const HEADERS = ["Kode", "Nama", "Kategori", "Stok", "Satuan", "Harga Jual", "Nilai Stok", "Status"]

const sample = [
  {
    sku: "BEV-TEH-350",
    name: "Teh Botol 350ml",
    category: "beverages",
    quantity: 120,
    unit: "pcs",
    sellPrice: 5000,
    status: "in_stock",
  },
  {
    sku: "SNK-01",
    name: "Keripik",
    category: "food",
    quantity: 3,
    unit: "pcs",
    sellPrice: 12_000,
    status: "low_stock",
  },
  {
    sku: "OLD-1",
    name: "Arsip",
    category: "supplies",
    quantity: 10,
    unit: "pcs",
    sellPrice: 1000,
    status: "archived",
  },
]

const rows = buildPersediaanReportRows(sample)
assert.equal(rows.length, 2, "arsip dikecualikan secara default")
assert.equal(rows[0].sku, "BEV-TEH-350")
assert.equal(rows[0].category, "Minuman")
assert.equal(rows[0].status, "Tersedia")
assert.equal(rows[0].stockValue, 120 * 5000)
assert.equal(rows[1].stockValue, 3 * 12_000)

const withArchived = buildPersediaanReportRows(sample, { includeArchived: true })
assert.equal(withArchived.length, 3)

const summary = summarizePersediaanReport(rows)
assert.equal(summary.skuCount, 2)
assert.equal(summary.totalUnits, 123)
assert.equal(summary.totalSellValue, 120 * 5000 + 3 * 12_000)

assert.ok(!HEADERS.includes("sku"), "header laporan harus bahasa manusia, bukan kolom impor")
assert.deepEqual([...HEADERS], [
  "Kode",
  "Nama",
  "Kategori",
  "Stok",
  "Satuan",
  "Harga Jual",
  "Nilai Stok",
  "Status",
])

console.log("persediaan-report-self-check: ok")
