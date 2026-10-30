/**
 * Smoke check parse/apply CSV Master Item (tanpa runner test penuh).
 * Jalankan: node apps/web/scripts/inventory-csv-self-check.mjs
 */
import assert from "node:assert/strict"

// Mirror parseInventoryCsvNumber (keep in sync with inventory-store.ts)
function parseInventoryCsvNumber(raw) {
  if (raw === undefined) return null
  let s = String(raw).trim().replace(/\s/g, "")
  if (!s) return null
  const hasDot = s.includes(".")
  const hasComma = s.includes(",")
  if (hasDot && hasComma) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
      s = s.replace(/\./g, "").replace(",", ".")
    } else {
      s = s.replace(/,/g, "")
    }
  } else if (hasComma && !hasDot) {
    if (/^\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, "")
    else s = s.replace(",", ".")
  } else if (hasDot && !hasComma) {
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "")
  }
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

assert.equal(parseInventoryCsvNumber(""), null)
assert.equal(parseInventoryCsvNumber("  "), null)
assert.equal(parseInventoryCsvNumber("5000"), 5000)
assert.equal(parseInventoryCsvNumber("5.000"), 5000)
assert.equal(parseInventoryCsvNumber("5,000"), 5000)
assert.equal(parseInventoryCsvNumber("12,5"), 12.5)
assert.equal(parseInventoryCsvNumber("12.5"), 12.5)
assert.equal(parseInventoryCsvNumber("1.234,56"), 1234.56)
assert.equal(parseInventoryCsvNumber("1,234.56"), 1234.56)

// safe_download_name parity: .csv must be allowed (regression for template download)
const ALLOWED = [".zip", ".json", ".txt", ".csv", ".pdf", ".xlsx", ".tsv"]
function safeName(name) {
  const cleaned = [...name].filter((c) => /[A-Za-z0-9._-]/.test(c)).join("")
  const trimmed = cleaned.replace(/^\.+/, "")
  if (!trimmed || trimmed.length > 120) return null
  const lower = trimmed.toLowerCase()
  return ALLOWED.some((ext) => lower.endsWith(ext)) ? trimmed : null
}
assert.equal(safeName("inventory-import-template.csv"), "inventory-import-template.csv")
assert.equal(safeName("evil.exe"), null)
assert.equal(safeName("../x.csv"), "x.csv")

console.log("inventory-csv-self-check: OK")
