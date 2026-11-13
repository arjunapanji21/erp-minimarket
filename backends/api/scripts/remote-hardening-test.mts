/**
 * #78: hardening akses online — login remote hanya owner/admin/manager, lockout
 * per (login, IP) tanpa mengunci owner secara global, rate limit per IP asli,
 * umur sesi remote, security headers & kompresi hanya untuk listener tunnel.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { request } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const hard = require("../dist/net/remote-hardening.js") as typeof import("../src/net/remote-hardening");
const sess = require("../dist/auth/user-sessions.service.js") as typeof import("../src/auth/user-sessions.service");
const authMod = require("../dist/auth/auth.controller.js") as typeof import("../src/auth/auth.controller");

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed += 1;
  else {
    failures.push(name);
    console.log(`  FAIL ${name} ${JSON.stringify(detail ?? "").slice(0, 400)}`);
  }
}

/* ── Unit ─────────────────────────────────────────────────────── */
{
  const lim = new hard.WindowLimiter(3, 1000);
  const t = 1_000_000;
  check("limiter 1-3 ok", [1, 2, 3].every(() => lim.hit("a", t).ok));
  const blocked = lim.hit("a", t + 10);
  check("limiter ke-4 diblok + retry-after", !blocked.ok && blocked.retryAfterSec >= 1);
  check("limiter kunci lain bebas", lim.hit("b", t + 10).ok);
  check("limiter reset setelah window", lim.hit("a", t + 1001).ok);
  const small = new hard.WindowLimiter(1, 1000, 10);
  for (let i = 0; i < 50; i += 1) small.hit(`k${i}`, t);
  check("limiter memori terbatas", (small as unknown as { buckets: Map<string, unknown> }).buckets.size <= 10);
  check("credential path", hard.isCredentialPath("/auth/verify") && hard.isCredentialPath("/AUTH/verify/") && hard.isCredentialPath("/pos/pins/verify?x=1") && !hard.isCredentialPath("/collections/items"));
  check("csp tanpa unsafe-inline script", /script-src 'self'(;|$)/.test(hard.REMOTE_CSP) && hard.REMOTE_CSP.includes("frame-ancestors 'none'"));
  const policy = { maxAgeMs: 1000, idleMs: 500, touchEveryMs: 100 };
  const now = Date.parse("2026-11-12T00:00:10.000Z");
  check("sesi muda ok", sess.remoteSessionAllowed({ createdAt: "2026-11-12T00:00:09.800Z" }, now, policy));
  check("sesi tua ditolak", !sess.remoteSessionAllowed({ createdAt: "2026-11-12T00:00:08.000Z", lastSeenAt: "2026-11-12T00:00:09.900Z" }, now, policy));
  check("sesi idle ditolak", !sess.remoteSessionAllowed({ createdAt: "2026-11-12T00:00:09.300Z", lastSeenAt: "2026-11-12T00:00:09.400Z" }, now, policy));
  check("sesi tanpa createdAt ditolak", !sess.remoteSessionAllowed({}, now, policy));
  const def = sess.remoteSessionPolicy({});
  check("default sesi remote 7 hari / idle 12 jam", def.maxAgeMs === 7 * 86_400_000 && def.idleMs === 12 * 3_600_000);
  check("lock key LAN = login (perilaku lama)", authMod.loginLockKey("owner", { remote: false, clientIp: "192.168.1.5" }) === "owner");
  check("lock key remote per IP", authMod.loginLockKey("owner", { remote: true, clientIp: "203.0.113.1" }) !== authMod.loginLockKey("owner", { remote: true, clientIp: "203.0.113.2" }));
}

/* ── Integrasi ───────────────────────────────────────────────── */
const CODE = "M" + randomBytes(6).toString("hex");
const LAN = 28000 + Math.floor(Math.random() * 1500);
const REMOTE = LAN + 1600;
const SESSION_MAX_AGE_MS = 6000;
type Res = { status: number; body: any; headers: Record<string, string | string[] | undefined>; bytes: number };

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
          const buf = Buffer.concat(chunks);
          let parsed: any = buf.toString("utf8");
          try {
            parsed = JSON.parse(parsed);
          } catch {
            /* teks / biner */
          }
          resolve({ status: res.statusCode ?? 0, body: parsed, headers: res.headers, bytes: buf.length });
        });
      },
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}
const xff = (ip: string) => ({ "x-forwarded-for": `${ip}, 172.18.0.5` });

const dir = mkdtempSync(join(tmpdir(), "kit-remote-hard-"));
const web = join(dir, "web");
mkdirSync(join(web, "assets"), { recursive: true });
writeFileSync(join(web, "index.html"), `<!doctype html><html><head><script type="module" src="/assets/app.js"></script></head><body><div id="root"></div></body></html>`);
writeFileSync(join(web, "assets", "app.js"), `console.log(${JSON.stringify("x".repeat(40))});\n`.repeat(2000));

let server: ChildProcess | null = null;
try {
  server = spawn(process.execPath, ["dist/main.js"], {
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
      KIT_WEB_DIST: web,
      KIT_REMOTE_INGRESS: "1",
      KIT_REMOTE_PORT: String(REMOTE),
      KIT_REMOTE_RATE_AUTH_PER_MIN: "30",
      KIT_REMOTE_SESSION_MAX_AGE_MS: String(SESSION_MAX_AGE_MS),
    },
    stdio: ["ignore", "ignore", "ignore"],
  });
  const until = Date.now() + 15000;
  for (;;) {
    if (Date.now() > until || server.exitCode !== null) throw new Error("server did not start");
    const ok = await raw(REMOTE, "GET", "/health").then((r) => r.status === 200, () => false);
    if (ok) break;
    await new Promise((r) => setTimeout(r, 150));
  }

  // Bootstrap di LAN: token master, akun owner + kasir, sesi owner LAN.
  const master = (await raw(LAN, "POST", "/devices/pair", {}, { code: CODE, name: "Master" })).body.token as string;
  const mk = (id: string, username: string, role: string, password: string) => {
    const salt = randomBytes(16).toString("hex");
    const hash = pbkdf2Sync(password, Buffer.from(salt, "utf8"), 100_000, 32, "sha256").toString("hex");
    return { id, email: `${username}@toko.id`, username, name: username, role, salt, hash };
  };
  const ownerAcc = await raw(LAN, "POST", "/collections/auth_accounts", { "x-device-token": master }, mk("acc-owner", "owner", "owner", "rahasia123"));
  check("bootstrap owner", ownerAcc.status === 201, ownerAcc);
  const lanOwner = await raw(LAN, "POST", "/auth/verify", { "x-device-token": master }, { login: "owner", password: "rahasia123" });
  check("login owner LAN", lanOwner.status === 201 || lanOwner.status === 200, lanOwner);
  const mgr = { "x-device-token": master, "x-user-session": lanOwner.body.sessionToken as string };
  check("sesi LAN tetap tanpa kedaluwarsa", lanOwner.body.sessionExpiresAt === "", lanOwner.body.sessionExpiresAt);
  const kasirAcc = await raw(LAN, "POST", "/collections/auth_accounts", mgr, mk("acc-kasir", "kasir1", "cashier", "kasir12345"));
  check("bootstrap kasir", kasirAcc.status === 201, kasirAcc);

  // Register browser di master → klaim lewat tunnel.
  const reg = await raw(LAN, "POST", "/devices/browser-registers", mgr, { label: "HP Owner" });
  check("register browser", typeof reg.body?.claimCode === "string", reg);
  const paired = await raw(REMOTE, "POST", "/devices/pair-browser", xff("203.0.113.10"), { claimCode: reg.body.claimCode });
  check("pair-browser via tunnel", typeof paired.body?.token === "string", paired);
  const dev = { "x-device-token": paired.body.token as string };

  // Pra-login: hanya /devices/me; data butuh sesi manager.
  const me = await raw(REMOTE, "GET", "/devices/me", { ...dev, ...xff("203.0.113.10") });
  check("remote /devices/me tanpa sesi ok", me.status === 200, me);
  const noSess = await raw(REMOTE, "GET", "/collections/items", { ...dev, ...xff("203.0.113.10") });
  check("remote data tanpa sesi manager → 403", noSess.status === 403, noSess);
  const lanNoSess = await raw(LAN, "GET", "/collections/inventory", dev);
  check("LAN katalog tanpa sesi tetap terbuka (level kasir)", lanNoSess.status === 200, lanNoSess);
  // #22: PIN lewat tunnel wajib sesi login (token perangkat saja bukan oracle PIN).
  for (const path of ["/pos/pins/verify", "/pos/approvals/verify"]) {
    const r = await raw(REMOTE, "POST", path, { ...dev, ...xff("203.0.113.10"), "content-type": "application/json" }, { username: "owner", pin: "0000", approverUsername: "owner", requestedByUsername: "x", action: "a", targetId: "t" });
    check(`#22 remote ${path} tanpa sesi ditolak (401/403)`, r.status === 401 || r.status === 403, r);
  }
  // #18: allow-list baca — back-office & koleksi tak dikenal tertutup untuk kasir tanpa sesi manager.
  for (const name of ["vendors", "goods_receipts", "cash_bank", "payroll", "items", "stock_movements"]) {
    const r = await raw(LAN, "GET", `/collections/${name}`, dev);
    check(`#18 kasir tanpa sesi tidak bisa baca ${name}`, r.status === 403, r);
  }
  for (const path of ["/system/migration/archive/summary", "/system/migration/archive/docs", "/system/migration/jobs/x"]) {
    const r = await raw(LAN, "GET", path, dev);
    check(`#18 arsip migrasi ${path} tertutup untuk slave tanpa sesi manager`, r.status === 403 || r.status === 401, r);
  }

  // Login remote: kasir ditolak, owner diterima.
  const kasirRemote = await raw(REMOTE, "POST", "/auth/verify", { ...dev, ...xff("203.0.113.10") }, { login: "kasir1", password: "kasir12345" });
  check("remote login kasir → 403", kasirRemote.status === 403, kasirRemote);
  const kasirLan = await raw(LAN, "POST", "/auth/verify", dev, { login: "kasir1", password: "kasir12345" });
  check("LAN login kasir tetap boleh", kasirLan.status === 201 || kasirLan.status === 200, kasirLan);
  const kasirSessRemote = await raw(REMOTE, "GET", "/collections/items", { ...dev, "x-user-session": kasirLan.body.sessionToken, ...xff("203.0.113.10") });
  check("sesi kasir (terbit di LAN) dipakai remote → 403", kasirSessRemote.status === 403, kasirSessRemote);

  // Lockout per (login, IP): IP A dikunci, IP B & LAN tetap bisa login owner.
  let lastA: Res | null = null;
  for (let i = 0; i < 5; i += 1) {
    lastA = await raw(REMOTE, "POST", "/auth/verify", { ...dev, ...xff("198.51.100.1") }, { login: "owner", password: "salah" });
  }
  check("5 gagal → 401", lastA?.status === 401, lastA);
  const lockedA = await raw(REMOTE, "POST", "/auth/verify", { ...dev, ...xff("198.51.100.1") }, { login: "owner", password: "rahasia123" });
  check("IP A terkunci walau sandi benar → 429", lockedA.status === 429, lockedA);
  const ownerB = await raw(REMOTE, "POST", "/auth/verify", { ...dev, ...xff("198.51.100.2") }, { login: "owner", password: "rahasia123" });
  check("IP B login owner tetap bisa", ownerB.status === 201 || ownerB.status === 200, ownerB);
  check("sesi remote punya kedaluwarsa", typeof ownerB.body?.sessionExpiresAt === "string" && ownerB.body.sessionExpiresAt.length > 0, ownerB.body);
  const lanAfterLock = await raw(LAN, "POST", "/auth/verify", { "x-device-token": master }, { login: "owner", password: "rahasia123" });
  check("LAN login owner tidak ikut terkunci", lanAfterLock.status === 201 || lanAfterLock.status === 200, lanAfterLock);

  const remoteSess = { ...dev, "x-user-session": ownerB.body.sessionToken as string, ...xff("198.51.100.2") };
  const data = await raw(REMOTE, "GET", "/collections/items", remoteSess);
  check("remote data dengan sesi owner → 200", data.status === 200, data);

  // Rate limit endpoint kredensial per IP asli (limit 30/menit di test).
  let rate: Res | null = null;
  for (let i = 0; i < 31; i += 1) rate = await raw(REMOTE, "POST", "/pos/pins/verify", xff("192.0.2.50"), { username: "x", pin: "0000" });
  check("rate limit kredensial → 429 + retry-after", rate?.status === 429 && Boolean(rate.headers["retry-after"]) && rate.body?.message === hard.REMOTE_RATE_MESSAGE, rate);
  const otherIp = await raw(REMOTE, "POST", "/pos/pins/verify", xff("192.0.2.51"), { username: "x", pin: "0000" });
  check("IP lain tidak kena rate limit", otherIp.status !== 429, otherIp);
  let lanRate: Res | null = null;
  for (let i = 0; i < 31; i += 1) lanRate = await raw(LAN, "POST", "/pos/pins/verify", {}, { username: "x", pin: "0000" });
  check("LAN tidak kena rate limit remote", lanRate?.status !== 429 || lanRate.body?.message !== hard.REMOTE_RATE_MESSAGE, lanRate);

  // Security headers & kompresi hanya remote.
  const rIndex = await raw(REMOTE, "GET", "/", xff("198.51.100.2"));
  check("remote index CSP + HSTS + XFO", String(rIndex.headers["content-security-policy"] ?? "").includes("frame-ancestors 'none'") && String(rIndex.headers["strict-transport-security"] ?? "").startsWith("max-age=") && rIndex.headers["x-frame-options"] === "DENY" && rIndex.headers["x-content-type-options"] === "nosniff", rIndex.headers);
  const lIndex = await raw(LAN, "GET", "/");
  // #79: penanda runtime server-only di index.html (LAN & tunnel, "/", "/index.html", rute SPA).
  const marker = '<meta name="kit-runtime" content="server-only">';
  check("remote index berpenanda", typeof rIndex.body === "string" && rIndex.body.includes(marker) && String(rIndex.headers["content-type"]).includes("text/html"), rIndex.body);
  check("LAN index berpenanda", typeof lIndex.body === "string" && lIndex.body.includes(marker), lIndex.body);
  const explicitIndex = await raw(LAN, "GET", "/index.html");
  check("/index.html berpenanda", typeof explicitIndex.body === "string" && explicitIndex.body.includes(marker), explicitIndex.body);
  const spaRoute = await raw(REMOTE, "GET", "/login", xff("198.51.100.2"));
  check("rute SPA berpenanda", typeof spaRoute.body === "string" && spaRoute.body.includes(marker) && spaRoute.body.includes("/assets/app.js"), spaRoute.body);
  const headIndex = await raw(LAN, "HEAD", "/");
  check("HEAD / ok tanpa body", headIndex.status === 200 && headIndex.bytes === 0, headIndex);
  check("LAN tanpa HSTS (CSP UI lama tetap)", lIndex.headers["strict-transport-security"] === undefined && lIndex.headers["content-security-policy"] === hard.REMOTE_CSP, lIndex.headers);
  const rHealth = await raw(REMOTE, "GET", "/health", xff("198.51.100.2"));
  const lHealth = await raw(LAN, "GET", "/health");
  check("remote API juga dapat header keamanan", rHealth.headers["x-frame-options"] === "DENY" && rHealth.headers["x-powered-by"] === undefined && Boolean(rHealth.headers["content-security-policy"]), rHealth.headers);
  check("LAN API header tidak berubah", lHealth.headers["x-frame-options"] === undefined && lHealth.headers["content-security-policy"] === undefined, lHealth.headers);
  const rAsset = await raw(REMOTE, "GET", "/assets/app.js", { "accept-encoding": "gzip", ...xff("198.51.100.2") });
  const lAsset = await raw(LAN, "GET", "/assets/app.js", { "accept-encoding": "gzip" });
  check("remote aset terkompresi", rAsset.status === 200 && rAsset.headers["content-encoding"] === "gzip" && rAsset.bytes < lAsset.bytes / 5, { h: rAsset.headers, r: rAsset.bytes, l: lAsset.bytes });
  check("LAN aset tidak dikompresi (perilaku lama)", lAsset.status === 200 && lAsset.headers["content-encoding"] === undefined, lAsset.headers);

  // Sesi LAN dipakai lewat tunnel tunduk umur maksimum remote (B4).
  const lanIssued = await raw(LAN, "POST", "/auth/verify", dev, { login: "owner", password: "rahasia123" });
  const lanIssuedRemote = { ...dev, "x-user-session": lanIssued.body.sessionToken as string, ...xff("198.51.100.3") };
  const young = await raw(REMOTE, "GET", "/collections/items", lanIssuedRemote);
  check("sesi LAN muda bisa dipakai remote", young.status === 200, young);
  await new Promise((r) => setTimeout(r, SESSION_MAX_AGE_MS + 500));
  const old = await raw(REMOTE, "GET", "/collections/items", lanIssuedRemote);
  check("sesi lewat umur maksimum ditolak remote", old.status === 403, old);
  const oldLan = await raw(LAN, "GET", "/devices/me", { ...dev, "x-user-session": lanIssued.body.sessionToken });
  check("sesi yang sama tetap jalan di LAN", oldLan.status === 200, oldLan);
} finally {
  if (server && server.exitCode === null) {
    server.kill();
    await new Promise((r) => server!.once("exit", r));
  }
  rmSync(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`remote-hardening-test: ${failures.length} FAIL (${passed} ok)`);
  process.exit(1);
}
console.log(`remote-hardening-test: ok (${passed} checks)`);
