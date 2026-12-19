#!/usr/bin/env node
// Pemeriksaan E2E akses online (#85) terhadap alamat toko yang sudah online (atau listener remote lokal).
//   node scripts/tunnel-e2e-check.mjs https://toko1.lnkrs.cloud [--samples 30] [--bruteforce] [--json]
// Aman dijalankan di toko pilot: hanya GET/POST uji yang tidak mengubah data. `--bruteforce` sengaja memicu
// rate limit untuk IP PEMANGGIL (terkunci beberapa menit) — jalankan terakhir dan jangan dari IP kasir/owner.
// Exit code 1 bila ada pemeriksaan wajib yang gagal. Ukuran latensi hanya informasi (tidak membuat gagal).
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

const args = process.argv.slice(2);
const base = args.find((a) => /^https?:\/\//.test(a));
const flag = (n) => args.includes(n);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
if (!base) {
  console.error("Pemakaian: node scripts/tunnel-e2e-check.mjs <https://toko.domain> [--samples 30] [--bruteforce] [--json]");
  process.exit(2);
}
const SAMPLES = Math.max(5, Number(opt("--samples", 30)) || 30);
const url = new URL(base);
const req = url.protocol === "https:" ? httpsRequest : httpRequest;

function call(method, path, { headers = {}, body, timeout = 15000 } = {}) {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const r = req(
      {
        hostname: url.hostname, port: url.port || (url.protocol === "https:" ? 443 : 80), method, path, timeout,
        headers: { "user-agent": "tunnel-e2e-check/1", ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}), ...headers },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const buf = Buffer.concat(chunks);
          const text = buf.toString("utf8");
          let json = null;
          try { json = JSON.parse(text); } catch { /* bukan JSON */ }
          resolve({ status: res.statusCode, headers: res.headers, text, json, bytes: buf.length, ms: Number(process.hrtime.bigint() - started) / 1e6 });
        });
      },
    );
    r.on("timeout", () => { r.destroy(); resolve({ status: 0, headers: {}, text: "timeout", json: null, bytes: 0, ms: timeout }); });
    r.on("error", (e) => resolve({ status: 0, headers: {}, text: String(e.message), json: null, bytes: 0, ms: 0 }));
    if (payload) r.write(payload);
    r.end();
  });
}

const results = [];
function check(name, ok, detail, { required = true } = {}) {
  results.push({ name, ok: Boolean(ok), required, detail: detail === undefined ? "" : String(detail).slice(0, 200) });
}
const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };

// 1) Dapat dijangkau & /health minimal (tanpa bocor IP LAN / versi).
const health = await call("GET", "/health");
check("GET /health → 200", health.status === 200, `status ${health.status} ${health.status === 0 ? health.text : ""}`);
if (health.status === 200 && health.json) {
  check("/health remote tanpa versi", health.json.version === undefined, JSON.stringify(health.json).slice(0, 120));
  check("/health remote tanpa IP LAN", !Array.isArray(health.json.lanAddresses) || health.json.lanAddresses.length === 0, JSON.stringify(health.json.lanAddresses));
}

// 2) Rute lokal/darurat WAJIB 403 dari internet (termasuk spoof XFF loopback).
const denied = [
  ["GET", "/system/emergency/status"],
  ["GET", "/system/Emergency/status"],
  ["POST", "/system/emergency/restore"],
  ["POST", "/system/emergency/factory-reset"],
  ["POST", "/system/factory-reset"],
  ["POST", "/admin/shutdown"],
  ["POST", "/admin/backup"],
  ["POST", "/migration/legacy/import"],
  ["POST", "/system/migration/legacy/import"],
  ["POST", "/devices/pair"],
  ["POST", "/public/publish"],
];
for (const [m, p] of denied) {
  const plain = await call(m, p, { body: m === "POST" ? {} : undefined });
  check(`403 ${m} ${p}`, plain.status === 403, `status ${plain.status}`);
}
for (const spoof of ["127.0.0.1", "::1", "192.168.1.10, 127.0.0.1"]) {
  const r = await call("GET", "/system/emergency/status", { headers: { "x-forwarded-for": spoof, "x-real-ip": "127.0.0.1" } });
  check(`spoof XFF "${spoof}" tetap 403`, r.status === 403, `status ${r.status}`);
}

// 3) Restore non-darurat: lolos kebijakan remote (butuh sesi → 401), bukan 403.
const restore = await call("POST", "/system/restore", { body: { name: "backup_x.db", ownerPin: "0000" } });
check("restore non-darurat tidak diblokir kebijakan (401, bukan 403)", restore.status === 401, `status ${restore.status}`);

// 4) Data tidak terbuka tanpa token perangkat.
const noAuth = await call("GET", "/sync/changes?since=0");
check("data tanpa token perangkat ditolak (401/403/404)", [401, 403, 404].includes(noAuth.status), `status ${noAuth.status}`);

// 4b) Penanda browser tanpa sesi login: data ditolak (401 LOGIN_REQUIRED), tanpa pairing.
const noSession = await call("GET", "/collections/inventory", { headers: { "x-device-token": "browser" } });
check("data dengan penanda browser tanpa sesi → 401", noSession.status === 401, `status ${noSession.status}`);

// 5) SPA + header keamanan + kompresi.
const spa = await call("GET", "/", { headers: { "accept-encoding": "gzip, br" } });
check("SPA / → 200", spa.status === 200, `status ${spa.status}`);
check("header X-Content-Type-Options", String(spa.headers["x-content-type-options"] ?? "").toLowerCase() === "nosniff", spa.headers["x-content-type-options"]);
check("header anti-framing", Boolean(spa.headers["x-frame-options"] || /frame-ancestors/i.test(String(spa.headers["content-security-policy"] ?? ""))), spa.headers["x-frame-options"] ?? spa.headers["content-security-policy"]);
if (url.protocol === "https:") check("HSTS (Traefik)", Boolean(spa.headers["strict-transport-security"]), spa.headers["strict-transport-security"], { required: false });
check("kompresi gzip/br pada SPA", Boolean(spa.headers["content-encoding"]), spa.headers["content-encoding"] ?? "tidak ada");

// 6) Latensi /health (informasi).
const lat = [];
for (let i = 0; i < SAMPLES; i += 1) { const r = await call("GET", "/health"); if (r.status === 200) lat.push(r.ms); }
check(`latensi /health (${lat.length}/${SAMPLES} sukses)`, lat.length >= Math.ceil(SAMPLES * 0.9), lat.length ? `p50 ${pct(lat, 50).toFixed(0)} ms, p95 ${pct(lat, 95).toFixed(0)} ms, maks ${Math.max(...lat).toFixed(0)} ms` : "tidak ada sampel");

// 7) Brute force login (penanda browser) → 429 (opsional, mengunci IP pemanggil sementara).
if (flag("--bruteforce")) {
  let got429 = false;
  for (let i = 0; i < 15 && !got429; i += 1) {
    const r = await call("POST", "/auth/verify", {
      headers: { "x-device-token": "browser" },
      body: { login: "uji-tunnel", password: "salah", browserId: "tunnel-e2e-check-0001" },
    });
    if (r.status === 429) got429 = true;
  }
  check("brute force login → 429", got429, got429 ? "ok" : "tidak pernah 429");
}

const failed = results.filter((r) => r.required && !r.ok);
if (flag("--json")) {
  console.log(JSON.stringify({ base, at: new Date().toISOString(), samples: SAMPLES, ok: failed.length === 0, results }, null, 2));
} else {
  for (const r of results) console.log(`${r.ok ? "✔" : r.required ? "✖" : "•"} ${r.name}${r.detail ? ` — ${r.detail}` : ""}`);
  console.log(failed.length ? `\nGAGAL: ${failed.length} pemeriksaan wajib` : `\nOK: ${results.length} pemeriksaan`);
}
process.exit(failed.length ? 1 : 0);
