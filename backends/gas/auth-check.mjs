// #195: owner-summary / dashboard authorization. Runs Code.gs in a vm with Apps Script stubs.
// Jalankan: node backends/gas/auth-check.mjs
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import assert from "node:assert/strict"

function load(props) {
  const out = (obj) => ({ body: JSON.parse(obj), setMimeType() { return this } })
  const ctx = {
    console, JSON, Date, String, Number, Array, Math, parseInt,
    ContentService: { createTextOutput: (text) => ({ text, setMimeType() { return this } }), MimeType: { JSON: "json" } },
    HtmlService: { createHtmlOutput: (html) => ({ html, setTitle() { return this }, addMetaTag() { return this }, setXFrameOptionsMode() { return this } }), XFrameOptionsMode: { ALLOWALL: 1 } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v } }) },
    Logger: { log() {} },
    Utilities: {},
    SpreadsheetApp: { openById: () => ({ getSheetByName: () => ({ getRange: () => ({ getValue: () => JSON.stringify({ publishedAt: "x", products: [], ownerMetrics: { revenueToday: 123456 } }) }) }), getSheets: () => [1, 2] }) },
    DriveApp: {},
  }
  runInNewContext(readFileSync(new URL("./Code.gs", import.meta.url), "utf8"), ctx)
  return (params) => {
    const res = ctx.doGet({ parameter: params })
    return res.text ? JSON.parse(res.text) : { html: res.html }
  }
}

let n = 0
const ok = (cond, label) => { assert.equal(cond, true, label); n += 1 }

const props = { PUBLISH_SECRET: "s3cret", SPREADSHEET_ID: "x" }
const get = load(props)
ok(get({ action: "owner-summary" }).error === "unauthorized", "owner-summary without secret is rejected")
ok(get({ action: "owner" }).error === "unauthorized", "owner alias without secret is rejected")
ok(get({ action: "owner-summary", secret: "wrong" }).error === "unauthorized", "wrong secret is rejected")
ok(get({ action: "owner-summary", secret: "s3cret" }).revenueToday === 123456, "valid secret gets the summary")
ok(get({ action: "health" }).health === true, "health stays public")

const dash = get({ action: "dashboard" })
ok(typeof dash.html === "string" && dash.html.includes("Masukkan token") && !dash.html.includes("Omzet hari ini"), "dashboard is closed without OWNER_DASHBOARD_TOKEN (login gate)")
props.OWNER_DASHBOARD_TOKEN = "tok"
const get2 = load(props)
ok(get2({ action: "dashboard", token: "bad" }).html.includes("Masukkan token"), "wrong dashboard token → login gate")
ok(get2({ action: "owner-summary", token: "tok" }).revenueToday === 123456, "dashboard token also unlocks the summary")
console.log(`gas-auth-check: ${n} checks passed`)
