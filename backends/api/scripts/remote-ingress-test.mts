/**
 * #77: listener tunnel (KIT_REMOTE_INGRESS) — request remote tidak pernah dianggap
 * loopback/PC master, rute lokal ditolak, XFF hanya dipercaya di listener tunnel,
 * throttle per IP klien asli. Listener LAN 8787 tidak berubah.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { request } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash as __ch } from "node:crypto";
const adminKey = (c: string) => __ch("sha256").update(`kit-admin:${c}`).digest("hex");

const require = createRequire(import.meta.url);
const ro = require("../dist/net/request-origin.js") as typeof import("../src/net/request-origin");

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    passed += 1;
  } else {
    failures.push(name);
    console.log(`  FAIL ${name} ${JSON.stringify(detail ?? "").slice(0, 400)}`);
  }
}

/* ── Unit: parseForwardedClientIp ─────────────────────────────── */
check("xff hops2", ro.parseForwardedClientIp("203.0.113.10, 172.18.0.5", 2) === "203.0.113.10");
check("xff hops2 spoof kiri diabaikan", ro.parseForwardedClientIp("127.0.0.1, 203.0.113.10, 172.18.0.5", 2) === "203.0.113.10");
check("xff hops1", ro.parseForwardedClientIp("1.1.1.1, 203.0.113.10", 1) === "203.0.113.10");
check("xff pendek", ro.parseForwardedClientIp("203.0.113.10", 2) === "203.0.113.10");
check("xff kosong", ro.parseForwardedClientIp("", 2) === null && ro.parseForwardedClientIp(undefined, 2) === null);
check("xff invalid", ro.parseForwardedClientIp("evil, 172.18.0.5", 2) === null);
check("xff mapped", ro.parseForwardedClientIp("::ffff:203.0.113.9, 172.18.0.5", 2) === "203.0.113.9");
check("xff port", ro.parseForwardedClientIp("203.0.113.9:5555, 172.18.0.5", 2) === "203.0.113.9");
check("xff array", ro.parseForwardedClientIp(["203.0.113.7", "172.18.0.5"], 2) === "203.0.113.7");

/* ── Unit: kebijakan rute remote ──────────────────────────────── */
const denied: Array<[string, string]> = [
  ["POST", "/admin/shutdown"],
  ["POST", "/ADMIN/shutdown"],
  ["POST", "//admin//shutdown/"],
  ["POST", "/%61dmin/backup"],
  ["POST", "/%2561dmin/backup"],
  ["POST", "/foo/../admin/shutdown"],
  ["GET", "/system/emergency/status"],
  ["GET", "/system/Emergency/status"],
  ["POST", "/system/migration/legacy?y=1"],
  ["POST", "/system/factory-reset"],
  ["GET", "/system/replica/snapshot"],
  ["GET", "/system/Replica/manifest"],
  ["POST", "/system/emergency/restore"],
  ["POST", "/devices/pair"],
  ["POST", "/Devices/Pair/"],
  ["POST", "/public/publish"],
  ["GET", "/%E0%A4%A"],
  ["POST", "/system/finance-anomalies"],
  ["POST", "/system/Finance-Anomalies/"],
  ["POST", "/system/support-bundle"],
  ["POST", "/system/Support-Bundle/"],
];
for (const [m, p] of denied) check(`deny ${m} ${p}`, ro.remoteDenyReason(m, p) !== null);
const allowed: Array<[string, string]> = [
  ["POST", "/system/restore"],
  ["GET", "/system/backups"],
  ["GET", "/devices/me"],
  ["GET", "/devices/pair"],
  ["GET", "/health"],
  ["POST", "/auth/verify"],
  ["GET", "/system/settings"],
  ["GET", "/"],
  ["GET", "/assets/index-abc.js"],
  ["GET", "/administrasi"],
];
for (const [m, p] of allowed) check(`allow ${m} ${p}`, ro.remoteDenyReason(m, p) === null);

/* ── Unit: requestOrigin ─────────────────────────────────────── */
const cfg = { enabled: true, port: 8790, xffHops: 2 };
const lanReq = { headers: { "x-forwarded-for": "8.8.8.8" }, socket: { remoteAddress: "127.0.0.1", localPort: 8787 } };
const lanOrigin = ro.requestOrigin(lanReq, cfg);
check("lan loopback tetap lokal", lanOrigin.loopback && !lanOrigin.remote && lanOrigin.clientIp === "127.0.0.1");
const tunReq = { headers: { "x-forwarded-for": "127.0.0.1" }, socket: { remoteAddress: "127.0.0.1", localPort: 8790 } };
const tunOrigin = ro.requestOrigin(tunReq, cfg);
check("tunnel tidak pernah loopback", tunOrigin.remote && !tunOrigin.loopback);
check("tunnel disabled → tidak remote", !ro.requestOrigin(tunReq, { ...cfg, enabled: false }).remote);
const marked = { socket: { remoteAddress: "127.0.0.1", localPort: 8787 }, kitRemote: true, kitClientIp: "203.0.113.1" };
check("ditandai remote tetap remote", ro.requestOrigin(marked, cfg).remote && !ro.requestOrigin(marked, cfg).loopback);
check("tanpa xff → tunnel-unknown", ro.requestOrigin({ socket: { remoteAddress: "127.0.0.1", localPort: 8790 } }, cfg).clientIp === ro.REMOTE_UNKNOWN_IP);
check("config default", ro.remoteIngressConfig({}).enabled === false && ro.remoteIngressConfig({}).port === 8790 && ro.remoteIngressConfig({}).xffHops === 2);
check("config on", ro.remoteIngressConfig({ KIT_REMOTE_INGRESS: "1", KIT_REMOTE_PORT: "9999" }).enabled && ro.remoteIngressConfig({ KIT_REMOTE_PORT: "9999" }).port === 9999);

/* ── Integrasi ───────────────────────────────────────────────── */
const CODE = "M" + randomBytes(6).toString("hex");
const LAN = 26000 + Math.floor(Math.random() * 1500);
const REMOTE = LAN + 1600;
type Res = { status: number; body: any };

function raw(port: number, method: string, path: string, headers: Record<string, string> = {}, body?: unknown): Promise<Res> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = request(
      {
        host: "127.0.0.1",
        port,
        method,
        path,
        headers: {
          ...(payload ? { "content-type": "application/json", "content-length": String(Buffer.byteLength(payload)) } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed: any = text;
          try {
            parsed = JSON.parse(text);
          } catch {
            /* teks */
          }
          resolve({ status: res.statusCode ?? 0, body: parsed });
        });
      },
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function start(dir: string, env: Record<string, string>): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["dist/main.js"], {
    env: {
      ...process.env,
      PORT: String(LAN),
      REQUIRE_DEVICE_TOKEN: "true",
      PAIRING_CODE: CODE,
      DATABASE_FILE: join(dir, "db.sqlite"),
      DATABASE_KIND: "sqlite",
      KIT_LOG_STDOUT: "false",
      KIT_LOG_DIR: dir,
      KIT_BACKUPS_DIR: join(dir, "backups"),
      KIT_APP_VERSION: "remote-test",
      ...env,
    },
    stdio: ["ignore", "ignore", "ignore"],
  });
  const until = Date.now() + 15000;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error("server exited early");
    try {
      const r = await raw(LAN, "GET", "/health");
      if (r.status === 200) {
        if (env.KIT_REMOTE_INGRESS !== "1") return child;
        const rr = await raw(REMOTE, "GET", "/health").catch(() => null);
        if (rr?.status === 200) return child;
      }
    } catch {
      /* belum siap */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server did not start");
}
async function stop(child: ChildProcess | null) {
  if (!child || child.exitCode !== null) return;
  child.kill();
  await new Promise((r) => child.once("exit", r));
}

const dir = mkdtempSync(join(tmpdir(), "kit-remote-"));
let server: ChildProcess | null = null;
try {
  server = await start(dir, { KIT_REMOTE_INGRESS: "1", KIT_REMOTE_PORT: String(REMOTE), KIT_REMOTE_XFF_HOPS: "2" });

  // a) LAN tidak berubah
  const lanHealth = await raw(LAN, "GET", "/health");
  check("lan health version", lanHealth.status === 200 && lanHealth.body.version === "remote-test", lanHealth);
  const lanEmerg = await raw(LAN, "GET", "/system/emergency/status");
  check("lan emergency 200", lanEmerg.status === 200, lanEmerg);
  const lanSpoof = await raw(LAN, "GET", "/system/emergency/status", { "x-forwarded-for": "8.8.8.8" });
  check("lan xff spoof tetap lokal", lanSpoof.status === 200, lanSpoof);
  const lanPair = await raw(LAN, "POST", "/devices/pair", {}, { code: CODE, name: "Master" });
  check("lan pair master", (lanPair.status === 201 || lanPair.status === 200) && lanPair.body.role === "master", lanPair);
  // Paket support lewat PC master/LAN: lolos kebijakan ingress (bukan 403 tunnel); tanpa sesi pemilik ditolak auth.
  const lanBundle = await raw(LAN, "POST", "/system/support-bundle", {}, {});
  check("lan support-bundle tidak diblokir kebijakan tunnel", lanBundle.status !== 403 && lanBundle.status !== 404, lanBundle);
  const lanEmergBundle = await raw(LAN, "POST", "/system/emergency/support-bundle", {}, {});
  check("lan emergency support-bundle tidak diblokir kebijakan tunnel", lanEmergBundle.status !== 403 && lanEmergBundle.status !== 404, lanEmergBundle);

  // b) Remote
  const rHealth = await raw(REMOTE, "GET", "/health", { "x-forwarded-for": "203.0.113.5, 172.18.0.5" });
  check("remote health tanpa detail", rHealth.status === 200 && rHealth.body.version === undefined && Array.isArray(rHealth.body.lanAddresses) && rHealth.body.lanAddresses.length === 0, rHealth);
  for (const [m, p, h, b] of [
    ["GET", "/system/emergency/status", {}, undefined],
    ["GET", "/system/emergency/status", { "x-forwarded-for": "127.0.0.1" }, undefined],
    ["GET", "/system/Emergency/status", {}, undefined],
    ["POST", "/admin/shutdown", { "x-kit-admin": adminKey(CODE) }, undefined],
    ["POST", "//admin//shutdown/", { "x-kit-admin": adminKey(CODE) }, undefined],
    ["POST", "/%61dmin/shutdown", { "x-kit-admin": adminKey(CODE) }, undefined],
    ["POST", "/admin/backup", { "x-kit-admin": adminKey(CODE) }, { path: "/tmp/backup_x.db" }],
    ["POST", "/system/migration/legacy/import", {}, {}],
    ["POST", "/devices/pair", { "x-forwarded-for": "127.0.0.1" }, { code: CODE, name: "Master" }],
    ["POST", "/system/factory-reset", {}, {}],
    ["POST", "/public/publish", {}, {}],
    ["POST", "/system/finance-anomalies", {}, {}],
    ["POST", "/system/support-bundle", {}, { includeFinanceSnapshot: true }],
    ["POST", "/system/emergency/support-bundle", {}, {}],
  ] as Array<[string, string, Record<string, string>, unknown]>) {
    const r = await raw(REMOTE, m, p, h, b);
    check(`remote 403 ${m} ${p}`, r.status === 403, r);
  }
  // Restore non-darurat: lolos kebijakan remote (bukan 403), tanpa token → ditolak auth (401).
  const remoteRestore = await raw(REMOTE, "POST", "/system/restore", {}, { name: "x.db", ownerPin: "0000" });
  check("remote restore non-darurat tidak 403", remoteRestore.status !== 403, remoteRestore);
  check("remote restore tanpa token → 401", remoteRestore.status === 401, remoteRestore);
  const stillUp = await raw(LAN, "GET", "/health");
  check("server tetap hidup setelah shutdown remote", stillUp.status === 200);

  // d) throttle per IP klien asli: login salah via tunnel (penanda browser) → 401 lalu 429
  const BR = { "x-device-token": "browser" };
  const wrong = { login: "tidak-ada", password: "salah", browserId: "ingress-test-browser-1" };
  let got429 = false;
  for (let i = 0; i < 12 && !got429; i += 1) {
    const r = await raw(REMOTE, "POST", "/auth/verify", { ...BR, "x-forwarded-for": "203.0.113.10, 172.18.0.5" }, wrong);
    if (r.status === 429) got429 = true;
    else check(`login salah via tunnel 401 #${i}`, r.status === 401, r);
  }
  check("ip A kena 429", got429);
  const other = await raw(REMOTE, "POST", "/auth/verify", { ...BR, "x-forwarded-for": "198.51.100.20, 172.18.0.5" }, wrong);
  check("ip B tidak ikut terkunci", other.status === 401, other);
  const lanAfter = await raw(LAN, "POST", "/auth/verify", BR, wrong);
  check("LAN tidak ikut terkunci", lanAfter.status === 401, lanAfter);
  // Penanda browser tanpa sesi lewat tunnel: data ditolak (login diwajibkan), rute lokal tetap 403.
  const anonData = await raw(REMOTE, "GET", "/collections/inventory", { ...BR, "x-forwarded-for": "203.0.113.30, 172.18.0.5" });
  check("tunnel penanda browser tanpa sesi → 401 LOGIN_REQUIRED", anonData.status === 401 && anonData.body?.code === "LOGIN_REQUIRED", anonData);
  const removedPairBrowser = await raw(REMOTE, "POST", "/devices/pair-browser", { "x-forwarded-for": "203.0.113.31, 172.18.0.5" }, { claimCode: "ZZZZZZ" });
  check("endpoint kode klaim sudah tidak ada", removedPairBrowser.status === 404, removedPairBrowser);
  await stop(server);
  server = null;

  // e) tanpa KIT_REMOTE_INGRESS → port tunnel tidak listen
  server = await start(dir, {});
  const refused = await raw(REMOTE, "GET", "/health").then(() => false, () => true);
  check("remote port tidak listen tanpa flag", refused);
} finally {
  await stop(server);
  rmSync(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`remote-ingress-test: ${failures.length} FAIL (${passed} ok)`);
  process.exit(1);
}
assert.ok(passed > 40);
console.log(`remote-ingress-test: ok (${passed} checks)`);
