// #195: owner-summary / dashboard authorization. Runs Code.gs in a vm with Apps Script stubs.
// Jalankan: node backends/gas/auth-check.mjs
import { readFileSync } from "node:fs"
import { createHmac } from "node:crypto"
import { runInNewContext } from "node:vm"
import assert from "node:assert/strict"

const cacheStore = (() => { const m = new Map(); return { get: (k) => m.get(k) ?? null, put: (k, v) => void m.set(k, v) } })()

function load(props) {
  const out = (obj) => ({ body: JSON.parse(obj), setMimeType() { return this } })
  const ctx = {
    console, JSON, Date, String, Number, Array, Math, parseInt,
    ContentService: { createTextOutput: (text) => ({ text, setMimeType() { return this } }), MimeType: { JSON: "json" } },
    HtmlService: { createHtmlOutput: (html) => ({ html, setTitle() { return this }, addMetaTag() { return this }, setXFrameOptionsMode() { return this } }), XFrameOptionsMode: { ALLOWALL: 1 } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v } }) },
    Logger: { log() {} },
    Utilities: {
      Charset: { UTF_8: "UTF-8" },
      computeHmacSha256Signature: (text, key) => [...createHmac("sha256", key).update(text).digest()].map((b) => (b > 127 ? b - 256 : b)),
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => cacheStore },
    SpreadsheetApp: { openById: () => ({ getSheetByName: () => ({ getRange: () => ({ getValue: () => JSON.stringify({ publishedAt: "x", config: { storeName: "T" }, products: [], promos: [], ownerMetrics: { revenueToday: 123456 }, ownerDashboard: { currency: "IDR", finance: { cashTotal: 777 } }, ownerNav: [{ id: "g" }] }) }) }), getSheets: () => [1, 2] }) },
    DriveApp: {},
  }
  runInNewContext(readFileSync(new URL("./Code.gs", import.meta.url), "utf8"), ctx)
  const post = (bodyObj, secret = "s3cret") => {
    const body = JSON.stringify(bodyObj)
    const signature = createHmac("sha256", secret).update(body).digest("hex")
    const res = ctx.doPost({ parameter: { signature }, postData: { contents: body, type: "application/json" } })
    return JSON.parse(res.text)
  }
  const get = (params) => {
    const res = ctx.doGet({ parameter: params })
    return res.text ? JSON.parse(res.text) : { html: res.html }
  }
  get.post = post
  return get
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
// #253: public site (explicit and default action) never carries owner data
for (const params of [{ action: "site" }, {}]) {
  const site = get(params)
  ok(site.publishedAt === "x" && Array.isArray(site.products) && site.config.storeName === "T", "public site keeps catalog")
  ok(!("ownerMetrics" in site) && !("ownerDashboard" in site) && !("ownerNav" in site), "public site hides owner data")
  ok(!JSON.stringify(site).includes("123456") && !JSON.stringify(site).includes("777"), "public site has no owner figures")
}

const dash = get({ action: "dashboard" })
ok(typeof dash.html === "string" && dash.html.includes("Masukkan token") && !dash.html.includes("Omzet hari ini"), "dashboard is closed without OWNER_DASHBOARD_TOKEN (login gate)")
props.OWNER_DASHBOARD_TOKEN = "tok"
const get2 = load(props)
ok(get2({ action: "dashboard", token: "bad" }).html.includes("Masukkan token"), "wrong dashboard token → login gate")
ok(get2({ action: "owner-summary", token: "tok" }).revenueToday === 123456, "dashboard token also unlocks the summary")
// ---- #196 replay protection
const now = Date.now()
const fresh = { action: "ping", ts: now, nonce: "n-1" }
ok(get.post({ action: "ping" }).pong === true, "legacy payload without ts is still accepted (rollout)")
ok(get.post(fresh).pong === true, "fresh ts + nonce accepted")
ok(get.post(fresh).error === "replayed-request", "same nonce is rejected as replay")
ok(get.post({ action: "ping", ts: now - 3_600_000, nonce: "n-2" }).error === "stale-request", "old timestamp rejected")
ok(get.post({ action: "ping", ts: now }).error === "nonce-required", "ts without nonce rejected")
// #253 A12: a bad signature reveals nothing about the configured secret.
const bad = get.post({ action: "ping" }, "not-the-secret")
ok(bad.error === "bad-signature", "wrong HMAC key is rejected")
ok(!("secretLength" in bad) && !JSON.stringify(bad).includes("s3cret"), "bad-signature response has no secret length or secret")
props.REQUIRE_TS = "true"
ok(get2.post({ action: "ping" }).error === "timestamp-required", "REQUIRE_TS rejects payloads without ts")
ok(get2.post({ action: "ping", ts: Date.now(), nonce: "n-3" }).pong === true, "REQUIRE_TS accepts stamped payloads")
console.log(`gas-auth-check: ${n} checks passed`)
