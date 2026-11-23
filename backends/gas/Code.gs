/**
 * LUNAKERAS ERP — Cloud relay Google Apps Script (ADR-005/007)
 * + Dashboard Owner HTML (pola UI mirip shell ERP desktop).
 *
 * SETUP (urutan: Apps Script dulu — jangan buat Spreadsheet manual):
 * 1) Buka https://script.google.com → New project
 *    (disarankan: di Google Drive buat folder "LUNAKERAS ERP Cloud" dulu,
 *     lalu New → More → Google Apps Script di dalam folder itu)
 * 2) Tempel seluruh isi file Code.gs ini; rename project "LUNAKERAS ERP Relay"
 * 3) Pilih fungsi setupInitial → Run (izinkan OAuth Drive + Spreadsheet sekali)
 *    Fungsi ini otomatis:
 *      - membuat Spreadsheet data di folder yang sama dengan project script
 *      - membuat subfolder "LUNAKERAS Backups" di lokasi yang sama
 *      - menyiapkan tab public_site / leads / commands / publish_log
 *      - mengisi PUBLISH_SECRET bila belum ada
 *    Cek hasil di View → Logs (URL Spreadsheet, folder backup, secret)
 * 4) Login owner website: akun ERP ikut publish (sheet owner_auth) —
 *    jangan tulis username/password di Script Properties.
 *    (Opsional legacy HTML dashboard: OWNER_DASHBOARD_TOKEN)
 * 5) Deploy → New deployment → Web app
 *      Execute as: Me · Who has access: Anyone
 * 6) Salin URL Web App + PUBLISH_SECRET ke Settings ERP → Relay Cloud
 *
 * Disaster recovery: file backup dari master ada di Drive folder
 * "LUNAKERAS Backups" (satu lokasi dengan Apps Script). Bila PC master rusak,
 * unduh backup dari folder itu.
 *
 * URL:
 *   GET  ?action=site              → JSON proyeksi publik (katalog)
 *   GET  ?action=owner-summary     → JSON ringkasan owner (wajib secret publish / token dashboard)
 *   GET  ?action=owner-auth        → JSON akun login owner (wajib x-publish-secret / ?secret=)
 *   GET  ?action=dashboard[&token=]→ HTML dashboard owner
 *   POST ?signature=<hmac>         → publish | backup | lead | command
 *
 * ownerAuth (salt+hash PBKDF2) disimpan terpisah dari public_site — jangan digabung ke action=site.
 */

var SHEET_PUBLIC = "public_site";
var SHEET_OWNER_AUTH = "owner_auth";
var SHEET_OWNER_DETAIL = "owner_detail";
var SHEET_LEADS = "leads";
var SHEET_COMMANDS = "commands";
var SHEET_LOG = "publish_log";

var PROP_SPREADSHEET_ID = "SPREADSHEET_ID";
var PROP_BACKUP_FOLDER_ID = "BACKUP_FOLDER_ID";
var PROP_PROJECT_FOLDER_ID = "PROJECT_FOLDER_ID";
var BACKUP_FOLDER_NAME = "LUNAKERAS Backups";
var SPREADSHEET_NAME = "LUNAKERAS ERP — Cloud Data";

/* ── helpers ── */

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

function prop_(key) {
  return PropertiesService.getScriptProperties().getProperty(key) || "";
}

function setProp_(key, value) {
  PropertiesService.getScriptProperties().setProperty(key, String(value || ""));
}

function secret_() {
  // Trim wajib: Script Properties sering kebawa spasi/newline saat paste →
  // EXE v1.0.18 (tanpa trim di klien lama) menandatangani secret "bersih"
  // sementara GAS memverifikasi secret berkotoran → bad-signature palsu.
  return String(prop_("PUBLISH_SECRET") || "").trim();
}

function ownerToken_() {
  return prop_("OWNER_DASHBOARD_TOKEN");
}

/** Folder Drive tempat file project Apps Script disimpan (atau My Drive). */
function scriptParentFolder_() {
  var file = DriveApp.getFileById(ScriptApp.getScriptId());
  var parents = file.getParents();
  return parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
}

/**
 * Spreadsheet SoT cloud (standalone script — tidak bound).
 * Wajib jalankan setupInitial() sekali sebelum publish/backup.
 */
function openSpreadsheet_() {
  var id = String(prop_(PROP_SPREADSHEET_ID) || "").trim();
  if (!id) {
    throw new Error(
      "SPREADSHEET_ID belum ada. Jalankan setupInitial() di editor Apps Script, lalu Deploy versi baru.",
    );
  }
  try {
    return SpreadsheetApp.openById(id);
  } catch (err) {
    throw new Error(
      "Gagal buka Spreadsheet (" +
        id +
        "): " +
        String((err && err.message) || err) +
        " — jalankan setupInitial() ulang.",
    );
  }
}

function sheet(name) {
  var ss = openSpreadsheet_();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function ensureTabs_(ss) {
  var names = [
    SHEET_PUBLIC,
    SHEET_OWNER_AUTH,
    SHEET_OWNER_DETAIL,
    SHEET_LEADS,
    SHEET_COMMANDS,
    SHEET_LOG,
  ];
  for (var i = 0; i < names.length; i++) {
    if (!ss.getSheetByName(names[i])) ss.insertSheet(names[i]);
  }
  // Hapus Sheet1 default kosong bila masih ada dan kita punya tab lain
  var def = ss.getSheetByName("Sheet1");
  if (def && ss.getSheets().length > 1) {
    try {
      ss.deleteSheet(def);
    } catch (err) {
      /* abaikan bila satu-satunya sheet */
    }
  }
}

function ensureBackupFolder_() {
  var id = prop_(PROP_BACKUP_FOLDER_ID);
  if (id) {
    try {
      return DriveApp.getFolderById(id);
    } catch (err) {
      /* folder terhapus — buat ulang */
    }
  }
  var parent = scriptParentFolder_();
  var existing = parent.getFoldersByName(BACKUP_FOLDER_NAME);
  var folder = existing.hasNext()
    ? existing.next()
    : parent.createFolder(BACKUP_FOLDER_NAME);
  setProp_(PROP_BACKUP_FOLDER_ID, folder.getId());
  setProp_(PROP_PROJECT_FOLDER_ID, parent.getId());
  return folder;
}

function ensureSpreadsheet_() {
  var id = prop_(PROP_SPREADSHEET_ID);
  if (id) {
    try {
      var existing = SpreadsheetApp.openById(id);
      ensureTabs_(existing);
      return existing;
    } catch (err) {
      /* spreadsheet terhapus — buat ulang */
    }
  }
  var parent = scriptParentFolder_();
  var ss = SpreadsheetApp.create(SPREADSHEET_NAME);
  var file = DriveApp.getFileById(ss.getId());
  parent.addFile(file);
  try {
    DriveApp.getRootFolder().removeFile(file);
  } catch (err) {
    /* ok jika bukan di root */
  }
  ensureTabs_(ss);
  setProp_(PROP_SPREADSHEET_ID, ss.getId());
  setProp_(PROP_PROJECT_FOLDER_ID, parent.getId());
  return ss;
}

function generateHexSecret_() {
  return (
    Utilities.getUuid().replace(/-/g, "") +
    Utilities.getUuid().replace(/-/g, "")
  );
}

function ensurePublishSecret_() {
  var current = secret_();
  if (current) return current;
  var generated = generateHexSecret_();
  setProp_("PUBLISH_SECRET", generated);
  return generated;
}

/**
 * SETUP AWAL — jalankan sekali dari editor (dropdown fungsi → Run).
 * Membuat Spreadsheet + folder backup di lokasi Drive yang sama dengan Apps Script.
 * Idempotent: aman dijalankan ulang.
 */
function setupInitial() {
  var parent = scriptParentFolder_();
  var ss = ensureSpreadsheet_();
  var backupFolder = ensureBackupFolder_();
  var publishSecret = ensurePublishSecret_();

  var result = {
    ok: true,
    projectFolder: parent.getName(),
    projectFolderUrl: parent.getUrl(),
    spreadsheetId: ss.getId(),
    spreadsheetUrl: ss.getUrl(),
    backupFolderId: backupFolder.getId(),
    backupFolderUrl: backupFolder.getUrl(),
    backupFolderName: BACKUP_FOLDER_NAME,
    publishSecret: publishSecret,
    nextSteps: [
      "Deploy → New deployment → Web app (Execute as: Me, Anyone)",
      "Salin URL Web App + PUBLISH_SECRET ke Settings ERP → Relay Cloud",
      "Login website: publish akun dari ERP (sheet owner_auth). Vercel: PUBLIC_GAS_URL + PUBLIC_PUBLISH_SECRET",
      "Di master: Publikasi & Backup — file masuk folder LUNAKERAS Backups",
    ],
  };

  Logger.log("=== LUNAKERAS setupInitial OK ===");
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

/**
 * Untuk EXE yang sudah terpasang (v1.0.18) — TANPA build/install ulang.
 * 1) Tempel Code.gs terbaru → Deploy → Manage deployments → Edit → Version: New → Deploy
 *    (atau New deployment bila belum pernah).
 * 2) Jalankan fungsi ini (Run) → View → Logs → salin publishSecret.
 * 3) Di ERP: Pengaturan → Publikasi Cloud → tempel PUBLISH_SECRET (sama persis).
 * 4) Klik Publikasi & Backup.
 *
 * Secret baru = 64 hex (cocok HMAC WebCrypto EXE ↔ Utilities.Charset.UTF_8).
 */
function installSecretForExeV118() {
  var secret = generateHexSecret_();
  setProp_("PUBLISH_SECRET", secret);
  var result = {
    ok: true,
    publishSecret: secret,
    secretLength: secret.length,
    pasteIntoErp: "Pengaturan → Publikasi Cloud → PUBLISH_SECRET",
    exeCompat: "v1.0.18 menandatangani body JSON mentah + query ?signature=HMAC-SHA256",
    nextSteps: [
      "Pastikan Code.gs ini sudah di-deploy (versi baru).",
      "Tempel publishSecret di atas ke field PUBLISH_SECRET di EXE (tanpa spasi).",
      "Publikasi & Backup dari PC master.",
    ],
  };
  Logger.log("=== installSecretForExeV118 OK ===");
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

function hmacHex_(bodyText, secret) {
  // 2-arg = perilaku lama (kompatibel EXE v1.0.18). 3-arg UTF_8 dicoba dulu
  // bila runtime mendukung — fallback jika Charset tidak ada / error.
  var digest;
  try {
    digest = Utilities.computeHmacSha256Signature(
      bodyText,
      secret,
      Utilities.Charset.UTF_8,
    );
  } catch (err) {
    digest = Utilities.computeHmacSha256Signature(bodyText, secret);
  }
  return digest
    .map(function (b) {
      var v = b < 0 ? b + 256 : b;
      return ("0" + v.toString(16)).slice(-2);
    })
    .join("");
}

function verifyHmac(bodyText, signatureHex) {
  var secret = secret_();
  if (!secret) return false;
  if (!bodyText) return false;
  var hex = hmacHex_(bodyText, secret);
  var got = String(signatureHex || "")
    .trim()
    .toLowerCase()
    .replace(/^sha256=/i, "");
  return hex === got;
}

/** Baca body POST — beberapa Content-Type membuat postData.contents kosong. */
function readPostRaw_(e) {
  if (!e) return "";
  try {
    if (e.postData && e.postData.contents != null && e.postData.contents !== "") {
      return String(e.postData.contents);
    }
  } catch (err) {
    /* ignore */
  }
  // Fallback jarang: beberapa klien mengirim payload sebagai parameter form.
  if (e.parameter) {
    if (e.parameter.payload) return String(e.parameter.payload);
    if (e.parameter.body) return String(e.parameter.body);
  }
  return "";
}

/**
 * Body bisa:
 * - legacy: JSON aksi langsung + ?signature=HMAC(body)
 * - envelope: {"payload":"<json aksi>","signature":"<hmac>"} (+ query opsional)
 * Envelope tahan bila query signature terpotong oleh infrastruktur Google.
 */
function parseSignedPost_(e) {
  var raw = readPostRaw_(e);
  var signature =
    (e && e.parameter && (e.parameter.signature || e.parameter.sig)) || "";
  var bodyText = raw;
  try {
    var outer = JSON.parse(raw);
    if (outer && typeof outer.payload === "string") {
      bodyText = outer.payload;
      if (outer.signature) signature = String(outer.signature);
    }
  } catch (err) {
    /* legacy: raw = payload */
  }
  return {
    raw: raw,
    bodyText: bodyText,
    signature: String(signature || "").trim(),
    contentType: (e && e.postData && e.postData.type) || "",
  };
}

function buildOwnerSummary_(site) {
  var products = (site && site.products) || [];
  var promos = (site && site.promos) || [];
  var metrics = (site && site.ownerMetrics) || {};
  var available = 0;
  var low = 0;
  var out = 0;
  for (var i = 0; i < products.length; i++) {
    var s = products[i].stockStatus;
    if (s === "available") available++;
    else if (s === "low") low++;
    else if (s === "out") out++;
  }
  return {
    publishedAt: (site && site.publishedAt) || null,
    storeName:
      (site && site.config && site.config.storeName) ||
      "LUNAKERAS ERP - POS & Back Office",
    productCount: products.length,
    availableCount: available,
    lowCount: low,
    outCount: out,
    promoCount: promos.length,
    revenueToday: Number(metrics.revenueToday || 0),
    transactionsToday: Number(metrics.transactionsToday || 0),
    voidCountToday: Number(metrics.voidCountToday || 0),
    refundCountToday: Number(metrics.refundCountToday || 0),
    currency: metrics.currency || "IDR",
    serverTime: new Date().toISOString(),
  };
}

function emptySummary_() {
  return {
    publishedAt: null,
    storeName: "LUNAKERAS ERP - POS & Back Office",
    productCount: 0,
    availableCount: 0,
    lowCount: 0,
    outCount: 0,
    promoCount: 0,
    revenueToday: 0,
    transactionsToday: 0,
    voidCountToday: 0,
    refundCountToday: 0,
    currency: "IDR",
    serverTime: new Date().toISOString(),
  };
}

/** Perbandingan string tanpa short-circuit (#195). */
function safeEq_(a, b) {
  a = String(a || "");
  b = String(b || "");
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function authorizeDashboard_(e) {
  // #195: tanpa OWNER_DASHBOARD_TOKEN dashboard HTML legacy DITUTUP (dulu terbuka untuk siapa pun).
  var expected = ownerToken_();
  if (!expected) return false;
  var got =
    (e && e.parameter && (e.parameter.token || e.parameter.key)) || "";
  return safeEq_(got, expected);
}

/** Baca secret publish dari header (via query fallback — Apps Script jarang meneruskan custom header). */
function requestPublishSecret_(e) {
  var fromQuery =
    (e && e.parameter && (e.parameter.secret || e.parameter.publishSecret)) ||
    "";
  return String(fromQuery || "").trim();
}

function authorizePublishSecret_(e) {
  var expected = secret_();
  if (!expected) return false;
  return safeEq_(requestPublishSecret_(e), expected);
}

/* ── HTTP ── */

/**
 * Endpoint baca:
 *   ?action=health            → JSON tanpa Drive (uji Anyone / URL)
 *   ?action=site
 *   ?action=owner-summary | owner
 *   ?action=dashboard[&token=]
 *
 * Semua error diubah ke JSON — HTML error Google sering terdeteksi palsu
 * sebagai "halaman login" di EXE desktop.
 */
function doGet(e) {
  try {
    return doGet_(e);
  } catch (err) {
    var msg = String((err && err.message) || err);
    // EXE v1.0.18 hanya menampilkan field error — sisipkan detail di sini.
    return jsonOut({
      error: "doGet-exception: " + msg,
      message: msg,
    });
  }
}

function doGet_(e) {
  var action = (e && e.parameter && e.parameter.action) || "site";

  // Tanpa Spreadsheet/Drive — untuk uji akses anonim di Incognito.
  if (action === "health" || action === "ping") {
    return jsonOut({
      ok: true,
      health: true,
      secretConfigured: !!secret_(),
      spreadsheetConfigured: !!prop_(PROP_SPREADSHEET_ID),
      at: new Date().toISOString(),
    });
  }

  if (action === "dashboard" || action === "owner-dashboard") {
    if (!authorizeDashboard_(e)) {
      return HtmlService.createHtmlOutput(loginGateHtml_()).setTitle(
        "Owner — LUNAKERAS ERP",
      );
    }
    var site = readSite_();
    var summary = site ? buildOwnerSummary_(site) : emptySummary_();
    var products = (site && site.products) || [];
    return HtmlService.createHtmlOutput(
      ownerDashboardHtml_(summary, products),
    )
      .setTitle((summary.storeName || "LUNAKERAS") + " — Owner")
      .addMetaTag("viewport", "width=device-width, initial-scale=1")
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  }

  var siteJson = readSite_();
  if (action === "site") {
    if (!siteJson) return jsonOut({ status: "not-published" });
    // #253: public, unauthenticated — never return owner metrics/dashboard/nav.
    return jsonOut(publicSiteView_(siteJson));
  }
  if (action === "owner-summary" || action === "owner") {
    // #195: omzet/void/refund hari ini hanya untuk pemegang secret publish (atau token dashboard).
    if (!authorizePublishSecret_(e) && !authorizeDashboard_(e)) {
      return jsonOut({ error: "unauthorized" });
    }
    if (!siteJson) return jsonOut(emptySummary_());
    return jsonOut(buildOwnerSummary_(siteJson));
  }
  if (action === "owner-detail") {
    if (!authorizePublishSecret_(e)) {
      return jsonOut({ error: "unauthorized" });
    }
    var detail = readOwnerDetail_();
    // #253: snapshots published before the split kept the dashboard inside the site row.
    if (!detail && siteJson && siteJson.ownerDashboard && typeof siteJson.ownerDashboard === "object") {
      detail = Object.assign({}, siteJson.ownerDashboard, { ownerNav: siteJson.ownerNav });
    }
    if (!detail) return jsonOut({ status: "not-published" });
    return jsonOut(detail);
  }
  if (action === "owner-revs" || action === "owner-rows") {
    if (!authorizePublishSecret_(e)) {
      return jsonOut({ error: "unauthorized" });
    }
    var params = (e && e.parameter) || {};
    if (action === "owner-revs") {
      return jsonOut(ownerCloudRevs_(params.collection, params.month));
    }
    return jsonOut(
      ownerCloudRows_(
        params.collection,
        params.month,
        params.offset,
        params.limit,
        params.q,
        params.kind,
      ),
    );
  }
  if (action === "owner-auth") {
    if (!authorizePublishSecret_(e)) {
      return jsonOut({ error: "unauthorized" });
    }
    var auth = readOwnerAuth_();
    if (!auth) {
      return jsonOut({
        version: 0,
        publishedAt: null,
        algo: "pbkdf2-sha256-100k",
        accounts: [],
      });
    }
    return jsonOut(auth);
  }
  return jsonOut({ error: "unknown-action" });
}

/**
 * Endpoint tulis (?signature=<hex HMAC-SHA256 body>):
 * POST {action:"publish", site:{...}, ownerAuth?:{accounts:[...]}}
 * POST {action:"backup", name, contentBase64}
 * POST {action:"lead", lead:{...}}
 * POST {action:"command", command:{...}}
 */
function doPost(e) {
  try {
    return doPost_(e);
  } catch (err) {
    var msg = String((err && err.message) || err);
    // EXE v1.0.18 hanya menampilkan field error — sisipkan detail di sini.
    return jsonOut({
      error: "doPost-exception: " + msg,
      message: msg,
    });
  }
}

/** Simpan snapshot site; sel Spreadsheet max ~50k karakter. */
function savePublicSite_(site) {
  var json = JSON.stringify(site || {});
  var cellLimit = 49000;
  if (json.length <= cellLimit) {
    sheet(SHEET_PUBLIC).getRange("A1").setValue(json);
    return { storage: "sheet", bytes: json.length };
  }
  // Payload gemuk (katalog besar) → file Drive, sel hanya pointer.
  var folder = ensureBackupFolder_();
  var name = "public_site_latest.json";
  var blob = Utilities.newBlob(json, "application/json", name);
  var existing = folder.getFilesByName(name);
  while (existing.hasNext()) {
    existing.next().setTrashed(true);
  }
  var file = folder.createFile(blob);
  sheet(SHEET_PUBLIC)
    .getRange("A1")
    .setValue(
      JSON.stringify({
        _storage: "drive",
        fileId: file.getId(),
        bytes: json.length,
        publishedAt: (site && site.publishedAt) || null,
      }),
    );
  return { storage: "drive", fileId: file.getId(), bytes: json.length };
}

/**
 * #253: fields the unauthenticated storefront may read (allowlist). Owner-only data
 * (ownerMetrics, ownerDashboard, ownerNav, or anything added later) stays server-side.
 */
var PUBLIC_SITE_KEYS = ["version", "publishedAt", "updatedAt", "config", "products", "promos"];

function publicSiteView_(site) {
  var out = {};
  for (var i = 0; i < PUBLIC_SITE_KEYS.length; i++) {
    var key = PUBLIC_SITE_KEYS[i];
    if (Object.prototype.hasOwnProperty.call(site, key)) out[key] = site[key];
  }
  return out;
}

function readSite_() {
  var cell = sheet(SHEET_PUBLIC).getRange("A1").getValue();
  if (!cell) return null;
  try {
    var parsed = JSON.parse(String(cell));
    if (parsed && parsed._storage === "drive" && parsed.fileId) {
      var file = DriveApp.getFileById(parsed.fileId);
      return JSON.parse(file.getBlob().getDataAsString());
    }
    return parsed;
  } catch (err) {
    return null;
  }
}

/** Simpan verifier login owner (terpisah dari katalog publik). */
function saveOwnerAuth_(ownerAuth) {
  var json = JSON.stringify(ownerAuth || { accounts: [] });
  sheet(SHEET_OWNER_AUTH).getRange("A1").setValue(json);
  return { bytes: json.length };
}

/** Cuplikan modul owner — terpisah dari katalog publik. Sel atau file Drive. */
function saveOwnerDetail_(detail) {
  var json = JSON.stringify(detail || {});
  var cellLimit = 49000;
  if (json.length <= cellLimit) {
    sheet(SHEET_OWNER_DETAIL).getRange("A1").setValue(json);
    return { storage: "sheet", bytes: json.length };
  }
  var folder = ensureBackupFolder_();
  var name = "owner_detail_latest.json";
  var blob = Utilities.newBlob(json, "application/json", name);
  var existing = folder.getFilesByName(name);
  while (existing.hasNext()) existing.next().setTrashed(true);
  var file = folder.createFile(blob);
  sheet(SHEET_OWNER_DETAIL)
    .getRange("A1")
    .setValue(
      JSON.stringify({
        _storage: "drive",
        fileId: file.getId(),
        bytes: json.length,
        publishedAt: (detail && detail.publishedAt) || null,
      }),
    );
  return { storage: "drive", fileId: file.getId(), bytes: json.length };
}

function readOwnerDetail_() {
  try {
    var cell = sheet(SHEET_OWNER_DETAIL).getRange("A1").getValue();
    if (!cell) return null;
    var parsed = JSON.parse(String(cell));
    if (parsed && parsed._storage === "drive" && parsed.fileId) {
      var file = DriveApp.getFileById(parsed.fileId);
      return JSON.parse(file.getBlob().getDataAsString());
    }
    return parsed;
  } catch (err) {
    return null;
  }
}

var OWNER_FILE_COLLECTIONS = {
  items: true,
  parties: true,
  finance: true,
  procurement: true,
  sales: true,
  movements: true,
  shifts: true,
};

function ownerCloudMonthly_(collection) {
  return collection === "sales" || collection === "movements" || collection === "shifts";
}

function ownerCloudFileName_(collection, month) {
  if (!OWNER_FILE_COLLECTIONS[collection]) return "";
  if (ownerCloudMonthly_(collection)) {
    if (!/^\d{4}-\d{2}$/.test(String(month || ""))) return "";
    return "owner_" + collection + "_" + month + ".json";
  }
  if (month) return "";
  return "owner_" + collection + ".json";
}

function readOwnerCloudFile_(name) {
  if (!name) return { rows: {} };
  var folder = ensureBackupFolder_();
  var files = folder.getFilesByName(name);
  var best = null;
  var bestTime = 0;
  while (files.hasNext()) {
    var file = files.next();
    var updated = file.getLastUpdated().getTime();
    if (!best || updated >= bestTime) {
      best = file;
      bestTime = updated;
    }
  }
  if (!best) return { rows: {} };
  try {
    var parsed = JSON.parse(best.getBlob().getDataAsString() || "{}");
    if (!parsed || typeof parsed.rows !== "object" || !parsed.rows) return { rows: {} };
    return parsed;
  } catch (err) {
    return { rows: {} };
  }
}

function writeOwnerCloudFile_(name, doc) {
  var folder = ensureBackupFolder_();
  var json = JSON.stringify(doc);
  var created = folder.createFile(Utilities.newBlob(json, "application/json", name));
  var existing = folder.getFilesByName(name);
  while (existing.hasNext()) {
    var file = existing.next();
    if (file.getId() !== created.getId()) file.setTrashed(true);
  }
  return json.length;
}

function ownerCloudRevs_(collection, month) {
  var name = ownerCloudFileName_(collection, month);
  if (!name) return { error: "bad-collection" };
  var doc = readOwnerCloudFile_(name);
  var revs = {};
  var ids = Object.keys(doc.rows);
  for (var i = 0; i < ids.length; i++) {
    var row = doc.rows[ids[i]];
    if (row && row.id) revs[String(row.id)] = String(row.rev || "");
  }
  return { ok: true, collection: collection, month: month || "", count: ids.length, revs: revs };
}

function ownerCloudDelta_(body) {
  var collection = String((body && body.collection) || "");
  var month = body && body.month ? String(body.month) : "";
  var name = ownerCloudFileName_(collection, month);
  if (!name) return { error: "bad-collection" };
  var upserts = body && body.upserts;
  var deleteIds = body && body.deleteIds;
  if (!Array.isArray(upserts)) upserts = [];
  if (!Array.isArray(deleteIds)) deleteIds = [];
  if (upserts.length > 200 || deleteIds.length > 200) return { error: "chunk-too-large" };
  var allowDelete = body && body.allowDelete === true && !ownerCloudMonthly_(collection);
  var doc = readOwnerCloudFile_(name);
  var applied = 0;
  var skipped = 0;
  for (var i = 0; i < upserts.length; i++) {
    var row = upserts[i];
    if (!row || !row.id) continue;
    var id = String(row.id);
    var prev = doc.rows[id];
    if (prev && String(prev.rev || "") === String(row.rev || "")) {
      skipped++;
      continue;
    }
    row.id = id;
    doc.rows[id] = row;
    applied++;
  }
  var deleted = 0;
  if (allowDelete) {
    for (var d = 0; d < deleteIds.length; d++) {
      var drop = String(deleteIds[d] || "");
      if (drop && doc.rows[drop]) {
        delete doc.rows[drop];
        deleted++;
      }
    }
  }
  if (applied > 0 || deleted > 0) {
    doc.collection = collection;
    doc.month = month || null;
    doc.updatedAt = new Date().toISOString();
    writeOwnerCloudFile_(name, doc);
  }
  return {
    ok: true,
    collection: collection,
    month: month || "",
    applied: applied,
    skipped: skipped,
    deleted: deleted,
    count: Object.keys(doc.rows).length,
  };
}

function ownerCloudRows_(collection, month, offset, limit, query, kind) {
  var name = ownerCloudFileName_(collection, month);
  if (!name) return { error: "bad-collection" };
  var doc = readOwnerCloudFile_(name);
  var q = String(query || "").trim().toLowerCase();
  var wantKind = String(kind || "").trim();
  var list = [];
  var ids = Object.keys(doc.rows);
  for (var i = 0; i < ids.length; i++) {
    var row = doc.rows[ids[i]];
    if (!row) continue;
    if (wantKind && String(row.kind || "") !== wantKind) continue;
    if (q) {
      var hay = [row.name, row.number, row.sku, row.party, row.code, row.vendor]
        .join(" ")
        .toLowerCase();
      if (hay.indexOf(q) < 0) continue;
    }
    list.push(row);
  }
  list.sort(function (a, b) {
    var ad = String(a.completedAt || a.date || a.closedOn || a.name || "");
    var bd = String(b.completedAt || b.date || b.closedOn || b.name || "");
    if (a.completedAt || a.date || a.closedOn) return ad < bd ? 1 : ad > bd ? -1 : 0;
    return ad < bd ? -1 : ad > bd ? 1 : 0;
  });
  var start = Math.max(0, Number(offset) || 0);
  var size = Math.min(100, Math.max(1, Number(limit) || 50));
  return {
    ok: true,
    collection: collection,
    month: month || "",
    total: list.length,
    offset: start,
    rows: list.slice(start, start + size),
  };
}

function readOwnerAuth_() {
  try {
    var cell = sheet(SHEET_OWNER_AUTH).getRange("A1").getValue();
    if (!cell) return null;
    return JSON.parse(String(cell));
  } catch (err) {
    return null;
  }
}

/**
 * #196: anti-replay untuk POST bertanda tangan. Klien baru menyertakan `ts` (epoch ms) dan `nonce`
 * di dalam payload yang ditandatangani. Bila ada: harus dalam ±REPLAY_WINDOW_MS dan nonce belum pernah
 * dipakai (CacheService). Bila tidak ada: klien lama tetap diterima, kecuali Script Property
 * REQUIRE_TS = "true" (aktifkan setelah semua EXE toko diperbarui).
 * Mengembalikan kode error, atau "" bila lolos.
 */
var REPLAY_WINDOW_MS = 10 * 60 * 1000;
function checkReplay_(body) {
  var hasTs = body && body.ts !== undefined && body.ts !== null;
  if (!hasTs) {
    return prop_("REQUIRE_TS") === "true" ? "timestamp-required" : "";
  }
  var ts = Number(body.ts);
  if (!isFinite(ts) || Math.abs(Date.now() - ts) > REPLAY_WINDOW_MS) return "stale-request";
  var nonce = String(body.nonce || "");
  if (!nonce || nonce.length > 100) return "nonce-required";
  var cache = CacheService.getScriptCache();
  var key = "nonce:" + nonce;
  if (cache.get(key)) return "replayed-request";
  cache.put(key, "1", 21600); // 6 jam >= 2x jendela
  return "";
}

function doPost_(e) {
  var parsed = parseSignedPost_(e);
  var bodyText = parsed.bodyText;
  var signature = parsed.signature;
  if (!secret_()) {
    return jsonOut({
      error: "secret-not-configured",
      bodyLength: parsed.raw.length,
      secretConfigured: false,
    });
  }
  if (!parsed.raw) {
    return jsonOut({
      error: "empty-body",
      bodyLength: 0,
      secretConfigured: true,
    });
  }
  if (!verifyHmac(bodyText, signature)) {
    return jsonOut({
      error: "bad-signature",
      bodyLength: parsed.raw.length,
      payloadLength: bodyText.length,
      signatureLength: String(signature || "").length,
      contentType: parsed.contentType || "",
      secretConfigured: true,
      secretLength: secret_().length,
    });
  }
  var body;
  try {
    body = JSON.parse(bodyText);
  } catch (err) {
    return jsonOut({ error: "bad-json" });
  }

  var replay = checkReplay_(body);
  if (replay) return jsonOut({ error: replay });

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (body.action === "ping") {
      return jsonOut({ ok: true, pong: true, at: new Date().toISOString() });
    }
    if (body.action === "owner-revs") {
      return jsonOut(ownerCloudRevs_(body.collection, body.month));
    }
    if (body.action === "owner-delta") {
      return jsonOut(ownerCloudDelta_(body));
    }
    if (body.action === "publish") {
      var saved = savePublicSite_(body.site || {});
      var authSaved = null;
      if (body.ownerAuth) {
        authSaved = saveOwnerAuth_(body.ownerAuth);
      }
      var detailSaved = null;
      if (body.ownerDetail) {
        detailSaved = saveOwnerDetail_(body.ownerDetail);
      }
      sheet(SHEET_LOG).appendRow([
        new Date().toISOString(),
        "publish",
        (body.site && body.site.version) || "",
        saved.storage || "",
        saved.bytes || "",
      ]);
      return jsonOut({
        ok: true,
        storage: saved.storage,
        bytes: saved.bytes,
        ownerAuthBytes: authSaved ? authSaved.bytes : 0,
        ownerDetailBytes: detailSaved ? detailSaved.bytes : 0,
      });
    }
    if (body.action === "backup") {
      // Snapshot dari PC master (JSON penjualan/metrik). Disimpan di folder Drive
      // yang sama dengan lokasi Apps Script → disaster recovery bila master rusak.
      var fileName = body.name || "backup.json";
      var mime = /\.gz$/i.test(fileName)
        ? "application/gzip"
        : "application/json";
      var blob = Utilities.newBlob(
        Utilities.base64Decode(body.contentBase64 || ""),
        mime,
        fileName,
      );
      var target = ensureBackupFolder_();
      var saved = target.createFile(blob);
      sheet(SHEET_LOG).appendRow([
        new Date().toISOString(),
        "backup",
        fileName,
        saved.getUrl(),
      ]);
      return jsonOut({
        ok: true,
        fileId: saved.getId(),
        fileUrl: saved.getUrl(),
        folderId: target.getId(),
        folderUrl: target.getUrl(),
      });
    }
    if (body.action === "lead") {
      sheet(SHEET_LEADS).appendRow([new Date().toISOString(), JSON.stringify(body.lead || {})]);
      return jsonOut({ ok: true });
    }
    if (body.action === "command") {
      sheet(SHEET_COMMANDS).appendRow([
        new Date().toISOString(),
        JSON.stringify(body.command || {}),
      ]);
      return jsonOut({ ok: true });
    }
    return jsonOut({ error: "unknown-action" });
  } finally {
    lock.releaseLock();
  }
}

/* ── Dashboard HTML (pola shell ERP: chrome gelap + kartu putih) ── */

function esc_(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatIdr_(n, currency) {
  var code = currency || "IDR";
  var num = Number(n) || 0;
  try {
    return Utilities.formatString(
      "%s %s",
      code,
      num.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, "."),
    );
  } catch (err) {
    return code + " " + String(Math.round(num));
  }
}

function formatWhen_(iso) {
  if (!iso) return "Belum ada publikasi dari toko";
  try {
    var d = new Date(iso);
    return (
      "Data per " +
      Utilities.formatDate(d, "Asia/Jakarta", "d MMM yyyy HH:mm") +
      " WIB (snapshot terakhir)"
    );
  } catch (err) {
    return String(iso);
  }
}

function stockLabel_(status) {
  if (status === "available") return "Tersedia";
  if (status === "low") return "Menipis";
  if (status === "out") return "Habis";
  return status || "—";
}

function stockClass_(status) {
  if (status === "available") return "ok";
  if (status === "low") return "warn";
  if (status === "out") return "bad";
  return "";
}

function loginGateHtml_() {
  return (
    "<!DOCTYPE html><html lang=\"id\"><head><meta charset=\"utf-8\"/>" +
    "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"/>" +
    "<title>Owner — LUNAKERAS ERP</title>" +
    "<style>" +
    "body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif;" +
    "background:#262629;color:#fafafa}" +
    ".card{width:min(420px,92vw);background:#fff;color:#0a0a0a;border-radius:12px;padding:28px;box-shadow:0 20px 50px #0006}" +
    "h1{font-size:1.15rem;margin:0 0 6px}p{margin:0 0 16px;color:#737373;font-size:.875rem}" +
    "label{display:block;font-size:.8rem;font-weight:600;margin-bottom:6px}" +
    "input{width:100%;box-sizing:border-box;border:1px solid #e5e5e5;border-radius:8px;padding:10px 12px;font:inherit}" +
    "button{margin-top:14px;width:100%;border:0;border-radius:8px;padding:11px 14px;background:#9f1239;color:#fff;font-weight:600;cursor:pointer}" +
    "</style></head><body><form class=\"card\" method=\"get\">" +
    "<input type=\"hidden\" name=\"action\" value=\"dashboard\"/>" +
    "<h1>Dashboard Owner</h1>" +
    "<p>Masukkan token akses (Script Property <code>OWNER_DASHBOARD_TOKEN</code>).</p>" +
    "<label for=\"token\">Token</label>" +
    "<input id=\"token\" name=\"token\" type=\"password\" autocomplete=\"current-password\" required/>" +
    "<button type=\"submit\">Buka dashboard</button>" +
    "</form></body></html>"
  );
}

function ownerDashboardHtml_(summary, products) {
  var s = summary || emptySummary_();
  var list = products || [];
  var attention = Number(s.lowCount || 0) + Number(s.outCount || 0);
  var rows = "";
  var maxRows = Math.min(list.length, 40);
  for (var i = 0; i < maxRows; i++) {
    var p = list[i] || {};
    rows +=
      "<tr>" +
      "<td><div class=\"item-name\">" +
      esc_(p.name || "—") +
      "</div><div class=\"item-meta\">" +
      esc_(p.category || "") +
      "</div></td>" +
      "<td class=\"num\">" +
      esc_(formatIdr_(p.sellPrice, s.currency)) +
      "</td>" +
      "<td><span class=\"badge " +
      stockClass_(p.stockStatus) +
      "\">" +
      esc_(stockLabel_(p.stockStatus)) +
      "</span></td>" +
      "</tr>";
  }
  if (!rows) {
    rows =
      "<tr><td colspan=\"3\" class=\"empty\">Belum ada produk di snapshot. Publikasikan dari PC master (Pengaturan → Relay Cloud).</td></tr>";
  }

  var dataJson = JSON.stringify({
    summary: s,
    productPreview: list.slice(0, 40).map(function (p) {
      return {
        name: p.name,
        category: p.category,
        sellPrice: p.sellPrice,
        stockStatus: p.stockStatus,
      };
    }),
  });

  return (
    "<!DOCTYPE html><html lang=\"id\"><head><meta charset=\"utf-8\"/>" +
    "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"/>" +
    "<meta name=\"robots\" content=\"noindex,nofollow\"/>" +
    "<title>" +
    esc_(s.storeName) +
    " — Owner</title>" +
    "<style>" +
    ":root{" +
    "--root-background:#262629;" +
    "--primary:#9f1239;" +
    "--primary-foreground:#fafafa;" +
    "--background:#ffffff;" +
    "--foreground:#0a0a0a;" +
    "--muted:#f5f5f5;" +
    "--muted-foreground:#737373;" +
    "--border:#e5e5e5;" +
    "--card:#ffffff;" +
    "--radius:0.625rem;" +
    "--ok:#059669;--warn:#d97706;--bad:#e7000b;" +
    "}" +
    "*{box-sizing:border-box}" +
    "body{margin:0;font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;" +
    "background:var(--root-background);color:var(--primary-foreground);min-height:100vh}" +
    ".shell{display:grid;grid-template-columns:240px 1fr;min-height:100vh}" +
    "@media(max-width:900px){.shell{grid-template-columns:1fr}.sidebar{display:none}}" +
    ".sidebar{padding:20px 16px;border-right:1px solid #ffffff14;display:flex;flex-direction:column;gap:18px}" +
    ".brand{display:flex;gap:10px;align-items:center}" +
    ".brand-mark{width:36px;height:36px;border-radius:8px;background:var(--primary);display:grid;place-items:center;font-weight:700;font-size:12px}" +
    ".brand h1{margin:0;font-size:14px;line-height:1.25}.brand p{margin:2px 0 0;font-size:11px;opacity:.7}" +
    ".nav{display:grid;gap:4px;margin-top:8px}" +
    ".nav span{display:block;padding:8px 10px;border-radius:8px;font-size:13px;opacity:.75}" +
    ".nav span.active{background:#ffffff24;opacity:1;font-weight:600}" +
    ".side-foot{margin-top:auto;font-size:11px;opacity:.55;line-height:1.4}" +
    ".main{background:#f4f4f5;color:var(--foreground);min-width:0}" +
    ".topbar{height:52px;background:#fff;border-bottom:1px solid var(--border);display:flex;align-items:center;" +
    "justify-content:space-between;padding:0 20px;font-size:13px;color:var(--muted-foreground)}" +
    ".crumb strong{color:var(--foreground)}" +
    ".content{padding:20px;display:grid;gap:20px;max-width:1100px}" +
    ".hero h2{margin:0;font-size:1.125rem;font-weight:600;letter-spacing:-.01em}" +
    ".hero p{margin:4px 0 0;font-size:.875rem;color:var(--muted-foreground)}" +
    ".actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}" +
    ".btn{appearance:none;border:1px solid var(--border);background:#fff;color:var(--foreground);" +
    "border-radius:8px;padding:8px 12px;font-size:13px;font-weight:600;cursor:pointer;text-decoration:none}" +
    ".btn-primary{background:var(--primary);border-color:var(--primary);color:#fff}" +
    ".grid{display:grid;gap:16px;grid-template-columns:repeat(4,minmax(0,1fr))}" +
    "@media(max-width:1100px){.grid{grid-template-columns:repeat(2,minmax(0,1fr))}}" +
    "@media(max-width:560px){.grid{grid-template-columns:1fr}}" +
    ".card{background:var(--card);border:1px solid var(--border);border-radius:var(--radius);padding:16px}" +
    ".card .label{font-size:12px;color:var(--muted-foreground);margin:0 0 8px}" +
    ".card .value{font-size:1.5rem;font-weight:600;letter-spacing:-.02em;margin:0;font-variant-numeric:tabular-nums}" +
    ".card .foot{margin-top:10px;font-size:12px;color:var(--muted-foreground)}" +
    ".section-title{margin:0;font-size:14px;font-weight:600}" +
    ".panel{background:#fff;border:1px solid var(--border);border-radius:var(--radius);overflow:hidden}" +
    ".panel-h{padding:14px 16px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;gap:12px;align-items:start}" +
    ".panel-h p{margin:4px 0 0;font-size:12px;color:var(--muted-foreground)}" +
    "table{width:100%;border-collapse:collapse;font-size:13px}" +
    "th,td{padding:10px 14px;border-top:1px solid var(--border);text-align:left;vertical-align:top}" +
    "th{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted-foreground);font-weight:600;border-top:0;background:#fafafa}" +
    "td.num{font-variant-numeric:tabular-nums;white-space:nowrap}" +
    ".item-name{font-weight:500}.item-meta{font-size:11px;color:var(--muted-foreground);margin-top:2px}" +
    ".badge{display:inline-flex;align-items:center;border-radius:999px;padding:2px 8px;font-size:11px;font-weight:600;border:1px solid var(--border)}" +
    ".badge.ok{background:#ecfdf5;color:var(--ok);border-color:#a7f3d0}" +
    ".badge.warn{background:#fffbeb;color:var(--warn);border-color:#fde68a}" +
    ".badge.bad{background:#fef2f2;color:var(--bad);border-color:#fecaca}" +
    ".empty{color:var(--muted-foreground);text-align:center;padding:28px 14px!important}" +
    ".note{font-size:12px;color:var(--muted-foreground);padding-bottom:8px}" +
    "</style></head><body>" +
    "<div class=\"shell\">" +
    "<aside class=\"sidebar\">" +
    "<div class=\"brand\"><div class=\"brand-mark\">LK</div><div>" +
    "<h1>" +
    esc_(s.storeName) +
    "</h1><p>Outlet · Cloud snapshot</p></div></div>" +
    "<nav class=\"nav\">" +
    "<span class=\"active\">Dashboard Owner</span>" +
    "<span>Penjualan hari ini</span>" +
    "<span>Stok publik</span>" +
    "<span>Katalog terbit</span>" +
    "</nav>" +
    "<div class=\"side-foot\">LUNAKERAS ERP<br/>Relay GAS · bukan DB operasional<br/>© " +
    new Date().getFullYear() +
    "</div>" +
    "</aside>" +
    "<div class=\"main\">" +
    "<header class=\"topbar\"><div class=\"crumb\">Beranda / <strong>Dashboard Owner</strong></div>" +
    "<div id=\"clock\"></div></header>" +
    "<div class=\"content\">" +
    "<div class=\"hero\">" +
    "<h2>Selamat datang kembali</h2>" +
    "<p>" +
    esc_(formatWhen_(s.publishedAt)) +
    ". Pengelolaan operasional tetap di aplikasi desktop toko.</p>" +
    "<div class=\"actions\">" +
    "<button class=\"btn btn-primary\" type=\"button\" onclick=\"location.reload()\">Muat ulang</button>" +
    "</div></div>" +
    "<section>" +
    "<p class=\"section-title\" style=\"margin-bottom:12px\">Penjualan hari ini</p>" +
    "<div class=\"grid\">" +
    card_("Omzet hari ini", formatIdr_(s.revenueToday, s.currency), "Net penjualan POS (snapshot)") +
    card_("Transaksi", String(s.transactionsToday || 0), "Nota selesai hari ini") +
    card_("Void", String(s.voidCountToday || 0), "Transaksi dibatalkan") +
    card_("Refund", String(s.refundCountToday || 0), "Pengembalian") +
    "</div></section>" +
    "<section>" +
    "<p class=\"section-title\" style=\"margin-bottom:12px\">Stok (proyeksi publik)</p>" +
    "<div class=\"grid\">" +
    card_("Produk terpublikasi", String(s.productCount || 0), "SKU di website / snapshot") +
    card_("Tersedia", String(s.availableCount || 0), "Status available") +
    card_("Stok menipis", String(s.lowCount || 0), attention ? "Perlu perhatian" : "Aman") +
    card_("Habis", String(s.outCount || 0), "Out of stock") +
    "</div></section>" +
    "<section class=\"panel\">" +
    "<div class=\"panel-h\"><div><div class=\"section-title\">Katalog terbit</div>" +
    "<p>Cuplikan hingga 40 produk dari snapshot terakhir (tanpa HPP / qty persis).</p></div>" +
    "<span class=\"badge\">" +
    esc_(String(Math.min(list.length, 40))) +
    " / " +
    esc_(String(list.length)) +
    "</span></div>" +
    "<table><thead><tr><th>Item</th><th>Harga jual</th><th>Status</th></tr></thead><tbody>" +
    rows +
    "</tbody></table></section>" +
    "<p class=\"note\">Halaman ini hanya memantau. Backup Drive &amp; publish dikirim dari PC master lewat Settings → Relay Cloud. " +
    "SQLite master tetap sumber kebenaran.</p>" +
    "</div></div></div>" +
    "<script>window.__OWNER__=" +
    dataJson.replace(/</g, "\\u003c") +
    ";" +
    "function tick(){var el=document.getElementById('clock');if(!el)return;" +
    "el.textContent=new Date().toLocaleString('id-ID',{dateStyle:'full',timeStyle:'short'});}" +
    "tick();setInterval(tick,30000);</script>" +
    "</body></html>"
  );
}

function card_(label, value, foot) {
  return (
    "<article class=\"card\"><p class=\"label\">" +
    esc_(label) +
    "</p><p class=\"value\">" +
    esc_(value) +
    "</p><p class=\"foot\">" +
    esc_(foot) +
    "</p></article>"
  );
}
