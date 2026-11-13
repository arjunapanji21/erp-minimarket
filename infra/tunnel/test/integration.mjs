// Integrasi: frps + tunnel-auth + frpc + server dummy (semua proses lokal, tanpa Docker/Traefik).
// Menjalankan biner frp ASLI agar kontrak plugin (Login/NewProxy/NewUserConn) terbukti, bukan ditebak.
//   FRPS_BIN=/path/frps FRPC_BIN=/path/frpc node infra/tunnel/test/integration.mjs
// Tanpa FRPS_BIN/FRPC_BIN → dilewati (exit 0). Transport tcp (wss+Traefik dibuktikan di spike #76).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer, request } from "node:http";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { createServer as netServer } from "node:net";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { addClient, activate, createStore, serve, setEnabled } from "../tunnel-auth.mjs";

const FRPS = process.env.FRPS_BIN;
const FRPC = process.env.FRPC_BIN;
if (!FRPS || !FRPC || !existsSync(FRPS) || !existsSync(FRPC)) {
  console.log("integration: dilewati (set FRPS_BIN dan FRPC_BIN)");
  process.exit(0);
}

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "tunnel-it-"));
const procs = [];
let passed = 0;
const check = (name, ok, detail) => {
  if (!ok) { console.error(`FAIL ${name} ${detail ? JSON.stringify(detail).slice(0, 300) : ""}`); process.exitCode = 1; } else passed += 1;
};
const freePort = () => new Promise((resolve) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = "tunnel.test";
const HW = "HWID-INTEGRATION-1";
const SECRET = "integration-plugin-secret-0123456789";
const FRP_TOKEN = "integration-global-token";

function start(cmd, args, name, env = {}) {
  const p = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  p.stdout.on("data", (c) => (log += c));
  p.stderr.on("data", (c) => (log += c));
  procs.push(p);
  return { p, name, get log() { return log; } };
}

function get(port, host, path = "/") {
  return new Promise((resolve) => {
    const req = request({ host: "127.0.0.1", port, path, headers: { host }, timeout: 4000 }, (res) => {
      let body = ""; res.on("data", (c) => (body += c)); res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("timeout", () => { req.destroy(); resolve({ status: 0, body: "timeout" }); });
    req.on("error", () => resolve({ status: 0, body: "error" }));
    req.end();
  });
}
async function waitFor(fn, ms = 8000, step = 150) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); }
  return null;
}

async function main() {
  // Server dummy "ERP toko".
  const dummy = createServer((req, res) => { res.end(`ERP-DUMMY ${req.headers.host}`); });
  await new Promise((r) => dummy.listen(0, "127.0.0.1", r));
  const dummyPort = dummy.address().port;

  // tunnel-auth (plugin + activate) in-process.
  const pluginPort = await freePort();
  const activatePort = await freePort();
  const registry = join(dir, "clients.json");
  const env = { REGISTRY_FILE: registry, TUNNEL_PLUGIN_SECRET: SECRET, FRP_AUTH_TOKEN: FRP_TOKEN, PLUGIN_PORT: String(pluginPort), ACTIVATE_PORT: String(activatePort), TUNNEL_PUBLIC_HOST: "127.0.0.1", TUNNEL_BASE_DOMAIN: BASE };
  const svc = serve(env);
  const store = createStore(registry);
  const a1 = activate(store, { code: addClient(store, { id: "toko1" }).code, hwid: HW }, env);
  const a2 = activate(store, { code: addClient(store, { id: "toko2" }).code, hwid: "HWID-INTEGRATION-2" }, env);
  check("aktivasi dua toko", a1 && a2);

  // frps nyata.
  const bindPort = await freePort();
  const vhostPort = await freePort();
  writeFileSync(join(dir, "frps.toml"), `
bindAddr = "127.0.0.1"
bindPort = ${bindPort}
vhostHTTPPort = ${vhostPort}
subDomainHost = "${BASE}"
auth.method = "token"
auth.token = "${FRP_TOKEN}"
custom404Page = "${join(here, "..", "offline.html")}"
detailedErrorsToClient = false
maxPortsPerClient = 1
transport.heartbeatTimeout = 30
log.to = "console"
log.level = "info"

[[httpPlugins]]
name = "tunnel-auth"
addr = "127.0.0.1:${pluginPort}"
path = "/frp/${SECRET}"
ops = ["Login", "NewProxy", "Ping", "NewWorkConn", "NewUserConn"]
`);
  const frps = start(FRPS, ["-c", join(dir, "frps.toml")], "frps");
  assert.ok(await waitFor(() => /frps started successfully/.test(frps.log)), `frps tidak start: ${frps.log}`);

  function frpc(name, client, extraProxies = "") {
    const file = join(dir, `${name}.toml`);
    writeFileSync(file, `
serverAddr = "127.0.0.1"
serverPort = ${bindPort}
user = "${client.clientId}"
auth.method = "token"
auth.token = "${client.frpAuthToken}"
metadatas.token = "${client.token}"
metadatas.hwid = "${client.hwid ?? HW}"
loginFailExit = false
transport.heartbeatInterval = 5
transport.heartbeatTimeout = 15
log.to = "console"
log.level = "info"
${extraProxies || `
[[proxies]]
name = "erp"
type = "http"
localIP = "127.0.0.1"
localPort = ${dummyPort}
subdomain = "${client.subdomain}"
`}`);
    return start(FRPC, ["-c", file], name);
  }

  // 1) Klien sah → request lewat vhost sampai ke dummy.
  const c1 = frpc("toko1", { ...a1, hwid: HW });
  const ok = await waitFor(async () => { const r = await get(vhostPort, `toko1.${BASE}`); return r.status === 200 ? r : null; });
  check("toko1 online → request sampai ke ERP", ok && ok.body.startsWith("ERP-DUMMY"), { body: ok?.body, log: c1.log.slice(-400) });

  // 2) toko1 mencoba subdomain toko2 → proxy ditolak, host toko2 tidak ada.
  const evil = frpc("toko1-evil", { ...a1, hwid: HW }, `
[[proxies]]
name = "erp"
type = "http"
localIP = "127.0.0.1"
localPort = ${dummyPort}
subdomain = "toko2"
`);
  await sleep(2500);
  const hijack = await get(vhostPort, `toko2.${BASE}`);
  check("toko1 tidak bisa membajak subdomain toko2", hijack.status !== 200 || !hijack.body.startsWith("ERP-DUMMY"), hijack);
  evil.p.kill();

  // 3) Proxy tcp ditolak (tidak membuka port di frps).
  const tcpPort = await freePort();
  const tcp = frpc("toko1-tcp", { ...a1, hwid: HW }, `
[[proxies]]
name = "erp"
type = "tcp"
localIP = "127.0.0.1"
localPort = ${dummyPort}
remotePort = ${tcpPort}
`);
  await sleep(2500);
  const tcpOpen = await new Promise((resolve) => { const s = netServer(); s.once("error", () => resolve(true)); s.listen(tcpPort, "127.0.0.1", () => s.close(() => resolve(false))); });
  check("proxy tcp tidak membuka port", tcpOpen === false);
  tcp.p.kill();

  // 4) Token salah / HWID salah ditolak saat login.
  const bad = frpc("toko1-badtoken", { ...a1, token: "token-palsu", hwid: HW });
  const badHw = frpc("toko1-badhwid", { ...a1, hwid: "HWID-PALSU-0000" });
  await sleep(2500);
  check("login token salah ditolak", !/login to server success/.test(bad.log), bad.log.slice(-300));
  check("login HWID salah ditolak", !/login to server success/.test(badHw.log), badHw.log.slice(-300));
  bad.p.kill(); badHw.p.kill();

  // 5) Halaman offline saat tidak ada proxy untuk host.
  const offline = await get(vhostPort, `tokokosong.${BASE}`);
  check("host tanpa proxy → halaman offline 404", offline.status === 404 && /offline/i.test(offline.body), offline);

  // 6) Revoke: disable → sesi ditutup lewat Ping (heartbeat 5 dtk di tes; 30 dtk produksi) ≤ 60 dtk, tanpa restart frps.
  setEnabled(store, "toko1", false);
  const t0 = Date.now();
  const cut = await waitFor(async () => { const r = await get(vhostPort, `toko1.${BASE}`); return r.status !== 200 ? r : null; }, 40000);
  check("disable memutus akses ≤ 60 dtk", cut !== null && Date.now() - t0 < 60000, { ms: Date.now() - t0 });
  setEnabled(store, "toko1", true);
  const back = await waitFor(async () => { const r = await get(vhostPort, `toko1.${BASE}`); return r.status === 200 ? r : null; }, 40000);
  check("enable memulihkan akses (frpc login ulang otomatis)", back !== null);

  // 7) Registry tidak memuat rahasia plaintext.
  const raw = readFileSync(registry, "utf8");
  check("registry tanpa token plaintext", !raw.includes(a1.token) && !raw.includes(a2.token));

  c1.p.kill();
  svc.plugin.close(); svc.act.close(); dummy.close();
}

try {
  await main();
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  for (const p of procs) { try { p.kill(); } catch { /* ignore */ } }
  console.log(process.exitCode ? `integration: GAGAL (${passed} ok)` : `integration: ${passed} ok`);
  setTimeout(() => process.exit(process.exitCode ?? 0), 200);
}
