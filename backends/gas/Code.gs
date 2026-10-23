/**
 * @starter/gas — Cloud relay Apps Script (ADR-005/007).
 *
 * Peran (hanya tiga): backup snapshot, serving proyeksi publik, kotak surat
 * (lead website + perintah owner). Bukan database operasional.
 *
 * Setup:
 * 1) Buat Spreadsheet baru; Extensions → Apps Script; tempel file ini.
 * 2) Project Settings → Script Properties: PUBLISH_SECRET=<rahasia bersama master>
 * 3) Deploy → Web app: Execute as Me; Access: Anyone (endpoint baca memang publik,
 *    endpoint tulis dilindungi HMAC).
 *
 * Tab dibuat otomatis: public_site (snapshot JSON), leads, commands, publish_log.
 */

var SHEET_PUBLIC = "public_site";
var SHEET_LEADS = "leads";
var SHEET_COMMANDS = "commands";
var SHEET_LOG = "publish_log";

function jsonOut(obj, status) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

function sheet(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function secret_() {
  return PropertiesService.getScriptProperties().getProperty("PUBLISH_SECRET") || "";
}

function verifyHmac(bodyText, signatureHex) {
  var secret = secret_();
  if (!secret) return false; // tanpa secret terpasang, tulis ditolak
  var digest = Utilities.computeHmacSha256Signature(bodyText, secret);
  var hex = digest
    .map(function (b) {
      var v = b < 0 ? b + 256 : b;
      return ("0" + v.toString(16)).slice(-2);
    })
    .join("");
  return hex === String(signatureHex || "").toLowerCase();
}

/** Endpoint baca publik: ?action=site (proyeksi) | ?action=owner (ringkasan, butuh header tidak tersedia di GET publik — lihat catatan di README). */
function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || "site";
  if (action === "site") {
    var cell = sheet(SHEET_PUBLIC).getRange("A1").getValue();
    if (!cell) return jsonOut({ status: "not-published" });
    return ContentService.createTextOutput(String(cell)).setMimeType(
      ContentService.MimeType.JSON,
    );
  }
  return jsonOut({ error: "unknown-action" });
}

/**
 * Endpoint tulis (header X-Signature: hex HMAC-SHA256 dari body, kunci PUBLISH_SECRET):
 * POST {action:"publish", site:{...PublicSiteData}}  → simpan snapshot publik
 * POST {action:"backup", name, contentBase64}        → simpan snapshot ke Drive
 * POST {action:"lead", lead:{...}}                   → antre lead website
 * POST {action:"command", command:{...}}             → antre perintah owner
 */
function doPost(e) {
  var bodyText = (e && e.postData && e.postData.contents) || "";
  var signature =
    (e && e.parameter && e.parameter.signature) || "";
  // Catatan: header HTTP tidak dapat dibaca Apps Script; tanda tangan dikirim
  // sebagai query parameter ?signature=<hex> oleh pengirim tepercaya.
  if (!verifyHmac(bodyText, signature)) {
    return jsonOut({ error: "bad-signature" });
  }
  var body;
  try {
    body = JSON.parse(bodyText);
  } catch (err) {
    return jsonOut({ error: "bad-json" });
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (body.action === "publish") {
      sheet(SHEET_PUBLIC).getRange("A1").setValue(JSON.stringify(body.site || {}));
      sheet(SHEET_LOG).appendRow([new Date().toISOString(), "publish", (body.site && body.site.version) || ""]);
      return jsonOut({ ok: true });
    }
    if (body.action === "backup") {
      var blob = Utilities.newBlob(
        Utilities.base64Decode(body.contentBase64 || ""),
        "application/gzip",
        body.name || "backup.json.gz",
      );
      var folder = DriveApp.getFoldersByName("Kit Backups");
      var target = folder.hasNext() ? folder.next() : DriveApp.createFolder("Kit Backups");
      target.createFile(blob);
      sheet(SHEET_LOG).appendRow([new Date().toISOString(), "backup", body.name || ""]);
      return jsonOut({ ok: true });
    }
    if (body.action === "lead") {
      sheet(SHEET_LEADS).appendRow([new Date().toISOString(), JSON.stringify(body.lead || {})]);
      return jsonOut({ ok: true });
    }
    if (body.action === "command") {
      sheet(SHEET_COMMANDS).appendRow([new Date().toISOString(), JSON.stringify(body.command || {})]);
      return jsonOut({ ok: true });
    }
    return jsonOut({ error: "unknown-action" });
  } finally {
    lock.releaseLock();
  }
}
