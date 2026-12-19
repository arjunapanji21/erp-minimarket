/**
 * ADR-014: browser tanpa pairing/kode klaim.
 * - Penanda `x-device-token: browser`; perangkat browser dibuat otomatis saat login per `browserId`.
 * - B1/B2 berurutan, login ulang memakai perangkat yang sama, perangkat browser lama diadopsi.
 * - Tanpa sesi: GET hanya di LAN (level kasir), selain itu 401 LOGIN_REQUIRED; lewat tunnel semua
 *   data wajib sesi, semua peran boleh login, rute lokal/admin tetap 403.
 * - Sesi perangkat EXE ditolak di jalur browser; kuota perangkat EXE tidak terpengaruh.
 * - Sesi tunnel tidak kedaluwarsa.
 * Run: cd backends/api && pnpm build && node scripts/browser-login-test.mts
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, pbkdf2Sync, randomBytes } from "node:crypto";
import { request } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed += 1;
  else {
    failures.push(name);
    const d = detail as { status?: number; body?: { message?: unknown; code?: unknown } } | undefined;
    // Never print tokens: status + message + code are enough.
    console.log(`  FAIL ${name} ${JSON.stringify({ status: d?.status, message: d?.body?.message ?? null, code: d?.body?.code ?? null }).slice(0, 300)}`);
  }
}

const CODE = "M" + randomBytes(6).toString("hex");
const LAN = 31000 + Math.floor(Math.random() * 1500);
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
const xff = (ip: string) => ({ "x-forwarded-for": `${ip}, 172.18.0.5` });
const BR = { "x-device-token": "browser" };
const ok2xx = (r: Res) => r.status === 200 || r.status === 201;

async function start(dir: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["dist/main.js"], {
    env: {
      ...process.env,
      PORT: String(LAN),
      REQUIRE_DEVICE_TOKEN: "true",
      PAIRING_CODE: CODE,
      MAX_PAIRED_DEVICES: "2",
      DATABASE_FILE: join(dir, "db.sqlite"),
      DATABASE_KIND: "sqlite",
      KIT_LOG_STDOUT: "false",
      KIT_LOG_DIR: dir,
      KIT_BACKUPS_DIR: join(dir, "backups"),
      KIT_REMOTE_INGRESS: "1",
      KIT_REMOTE_PORT: String(REMOTE),
    },
    stdio: ["ignore", "ignore", "ignore"],
  });
  const until = Date.now() + 15000;
  for (;;) {
    if (Date.now() > until || child.exitCode !== null) throw new Error("server did not start");
    const ok = await raw(REMOTE, "GET", "/health").then((r) => r.status === 200, () => false);
    if (ok) return child;
    await new Promise((r) => setTimeout(r, 150));
  }
}
async function stop(child: ChildProcess | null) {
  if (!child || child.exitCode !== null) return;
  child.kill();
  await new Promise((r) => child.once("exit", r));
}

const mkAccount = (id: string, username: string, role: string, password: string) => {
  const salt = randomBytes(16).toString("hex");
  const hash = pbkdf2Sync(password, Buffer.from(salt, "utf8"), 100_000, 32, "sha256").toString("hex");
  return { id, email: `${username}@toko.id`, username, name: username, role, salt, hash };
};
const BID1 = "11111111-aaaa-bbbb-cccc-000000000001";
const BID2 = "22222222-aaaa-bbbb-cccc-000000000002";
const BID3 = "33333333-aaaa-bbbb-cccc-000000000003";
const LEGACY_ID = "legacy-browser-device-0001";
const login = (port: number, browserId: string | undefined, who = "owner", pass = "rahasia123", headers: Record<string, string> = BR) =>
  raw(port, "POST", "/auth/verify", headers, { login: who, password: pass, browserId, deviceLabel: "HP Test" });

const dir = mkdtempSync(join(tmpdir(), "kit-browser-login-"));
let server: ChildProcess | null = null;
try {
  server = await start(dir);

  // Bootstrap: token master, akun owner + kasir.
  const master = (await raw(LAN, "POST", "/devices/pair", {}, { code: CODE, name: "Master" })).body.token as string;
  const M = { "x-device-token": master };
  check("bootstrap owner", ok2xx(await raw(LAN, "POST", "/collections/auth_accounts", M, mkAccount("acc-owner", "owner", "owner", "rahasia123"))));
  const ownerExe = await raw(LAN, "POST", "/auth/verify", M, { login: "owner", password: "rahasia123" });
  check("login owner dengan token master", ok2xx(ownerExe), ownerExe);
  const mgr = { ...M, "x-user-session": ownerExe.body.sessionToken as string };
  check("bootstrap kasir", ok2xx(await raw(LAN, "POST", "/collections/auth_accounts", mgr, mkAccount("acc-kasir", "kasir1", "cashier", "kasir12345"))));

  // ── B1/B2 + login ulang ──────────────────────────────────────
  const l1 = await login(LAN, BID1);
  check("login browser 1 (LAN) berhasil", ok2xx(l1), l1);
  check("perangkat browser pertama = B1", l1.body?.device?.registerCode === "B1" && l1.body?.device?.clientKind === "browser", l1.body?.device);
  const l2 = await login(LAN, BID2, "kasir1", "kasir12345");
  check("login browser 2 (kasir, LAN) berhasil", ok2xx(l2), l2);
  check("perangkat browser kedua = B2, beda perangkat", l2.body?.device?.registerCode === "B2" && l2.body?.device?.id !== l1.body?.device?.id, l2.body?.device);
  const l1again = await login(LAN, BID1);
  check("login ulang browser sama memakai perangkat sama", l1again.body?.device?.id === l1.body?.device?.id && l1again.body?.device?.registerCode === "B1", l1again.body?.device);
  check("login ulang menendang sesi lama browser itu (satu sesi per browser)", (await raw(LAN, "POST", "/collections/promos", { ...BR, "x-user-session": l1.body.sessionToken }, {})).status === 401);
  const noId = await login(LAN, undefined);
  check("login browser tanpa browserId → 400", noId.status === 400, noId);
  const badId = await login(LAN, "bad id!");
  check("login browser browserId tidak valid → 400", badId.status === 400, badId);
  check("login salah → 401 dan tidak membuat perangkat", (await login(LAN, BID3, "owner", "salah")).status === 401);

  // ── Sesi menentukan identitas ─────────────────────────────────
  const S1 = { ...BR, "x-user-session": l1again.body.sessionToken as string };
  const S2 = { ...BR, "x-user-session": l2.body.sessionToken as string };
  const me1 = await raw(LAN, "GET", "/devices/me", S1);
  check("/devices/me dengan sesi → perangkat B1", me1.status === 200 && me1.body.registerCode === "B1" && me1.body.clientKind === "browser" && me1.body.role === "slave", me1);
  const me2 = await raw(LAN, "GET", "/devices/me", S2);
  check("/devices/me sesi kasir → perangkat B2", me2.status === 200 && me2.body.registerCode === "B2", me2);
  const meAnon = await raw(LAN, "GET", "/devices/me", BR);
  check("/devices/me tanpa sesi → anonim browser (tanpa register)", meAnon.status === 200 && meAnon.body.registerCode === null && meAnon.body.role === "slave", meAnon);

  // ── Tanpa sesi: GET hanya LAN, selain itu LOGIN_REQUIRED ──────
  const lanGet = await raw(LAN, "GET", "/collections/inventory", BR);
  check("LAN GET anonim level kasir diizinkan", lanGet.status === 200, lanGet);
  const lanBackOffice = await raw(LAN, "GET", "/collections/cash_bank", BR);
  check("LAN GET anonim koleksi back-office tetap 403", lanBackOffice.status === 403, lanBackOffice);
  const lanPost = await raw(LAN, "POST", "/collections/promos", BR, { id: "p1" });
  check("LAN POST tanpa sesi → 401 LOGIN_REQUIRED", lanPost.status === 401 && lanPost.body?.code === "LOGIN_REQUIRED", lanPost);
  const bogus = await raw(LAN, "POST", "/collections/promos", { ...BR, "x-user-session": "sesi-palsu" }, { id: "p1" });
  check("sesi tidak dikenal → 401 LOGIN_REQUIRED", bogus.status === 401 && bogus.body?.code === "LOGIN_REQUIRED", bogus);
  const remoteGetAnon = await raw(REMOTE, "GET", "/collections/inventory", { ...BR, ...xff("203.0.113.10") });
  check("tunnel GET tanpa sesi → 401 LOGIN_REQUIRED", remoteGetAnon.status === 401 && remoteGetAnon.body?.code === "LOGIN_REQUIRED", remoteGetAnon);
  const remoteMe = await raw(REMOTE, "GET", "/devices/me", { ...BR, ...xff("203.0.113.10") });
  check("tunnel /devices/me tanpa sesi tetap boleh (pra-login)", remoteMe.status === 200, remoteMe);

  // ── Tunnel: semua peran boleh login ───────────────────────────
  const rKasir = await login(REMOTE, BID2, "kasir1", "kasir12345", { ...BR, ...xff("203.0.113.20") });
  check("kasir boleh login lewat tunnel", ok2xx(rKasir), rKasir);
  check("login tunnel memakai perangkat browser yang sama (B2)", rKasir.body?.device?.registerCode === "B2", rKasir.body?.device);
  check("sesi tunnel tidak kedaluwarsa", rKasir.body?.sessionExpiresAt === "", rKasir.body?.sessionExpiresAt);
  const RK = { ...BR, "x-user-session": rKasir.body.sessionToken as string, ...xff("203.0.113.20") };
  const rData = await raw(REMOTE, "GET", "/collections/inventory", RK);
  check("kasir via tunnel baca data dengan sesi → 200", rData.status === 200, rData);
  const rBackOffice = await raw(REMOTE, "GET", "/collections/cash_bank", RK);
  check("kasir via tunnel koleksi back-office tetap 403 (ACL peran)", rBackOffice.status === 403, rBackOffice);
  const rManagerOnly = await raw(REMOTE, "POST", "/devices/pairing-codes", RK, {});
  check("kasir via tunnel tidak bisa buat kode pairing (403)", rManagerOnly.status === 403, rManagerOnly);
  for (const [m, p] of [["POST", "/devices/pair"], ["POST", "/admin/shutdown"], ["GET", "/system/emergency/status"], ["POST", "/system/factory-reset"]] as const) {
    const r = await raw(REMOTE, m, p, RK, m === "POST" ? {} : undefined);
    check(`tunnel ${m} ${p} tetap 403`, r.status === 403, r);
  }
  const rOwner = await login(REMOTE, BID1, "owner", "rahasia123", { ...BR, ...xff("203.0.113.21") });
  check("owner login lewat tunnel", ok2xx(rOwner) && rOwner.body?.device?.registerCode === "B1", rOwner);

  // ── Sesi perangkat EXE ditolak di jalur browser ───────────────
  const exeAsBrowser = await raw(LAN, "POST", "/collections/promos", { ...BR, "x-user-session": ownerExe.body.sessionToken as string }, { id: "p-exe" });
  check("sesi perangkat EXE di jalur browser POST → 401 LOGIN_REQUIRED", exeAsBrowser.status === 401 && exeAsBrowser.body?.code === "LOGIN_REQUIRED", exeAsBrowser);
  const exeAsBrowserMe = await raw(LAN, "GET", "/devices/me", { ...BR, "x-user-session": ownerExe.body.sessionToken as string });
  check("sesi perangkat EXE di jalur browser tidak menjadikan master", exeAsBrowserMe.status === 200 && exeAsBrowserMe.body.role === "slave" && exeAsBrowserMe.body.id === "browser-anonymous", exeAsBrowserMe);
  const browserOnExe = await raw(LAN, "GET", "/devices/me", { ...M, "x-user-session": l1again.body.sessionToken as string });
  check("sesi browser dengan token master tidak berlaku (bukan master sesi)", browserOnExe.status === 200 && browserOnExe.body.role === "master", browserOnExe);
  const browserSessUserOnMaster = await raw(LAN, "POST", "/devices/pairing-codes", { ...M, "x-user-session": l1again.body.sessionToken as string }, {});
  check("sesi browser tidak memberi hak manager di token master", browserSessUserOnMaster.status === 403, browserSessUserOnMaster);

  // ── Kuota perangkat EXE (maks 2) tidak terpengaruh browser ────
  const pairedExe: Res[] = [];
  for (let i = 0; i < 3; i += 1) {
    const codeRes = await raw(LAN, "POST", "/devices/pairing-codes", mgr, {});
    pairedExe.push(await raw(LAN, "POST", "/devices/pair", {}, { code: codeRes.body.code, name: `Kasir ${i + 1}` }));
  }
  check("slave EXE ke-1 & ke-2 lolos walau sudah ada 2 perangkat browser", ok2xx(pairedExe[0]!) && ok2xx(pairedExe[1]!), pairedExe.map((r) => r.status));
  check("slave EXE ke-3 ditolak kuota (browser tidak dihitung)", pairedExe[2]!.status === 403, pairedExe[2]);
  const l3 = await login(LAN, BID3);
  check("browser baru tetap bisa login setelah kuota EXE penuh (B3)", ok2xx(l3) && l3.body?.device?.registerCode === "B3", l3);

  // ── Daftar perangkat + cabut = paksa logout ───────────────────
  const list = await raw(LAN, "GET", "/devices", M);
  const browsers = (list.body as any[]).filter((d) => d.clientKind === "browser");
  check("daftar perangkat memuat 3 browser (B1..B3)", browsers.length === 3 && browsers.every((d) => d.role === "slave"), browsers.map((d) => d.registerCode));
  const b3 = browsers.find((d) => d.registerCode === "B3");
  const revoke = await raw(LAN, "DELETE", `/devices/${b3.id}`, mgr);
  check("master mencabut perangkat browser", revoke.status === 200, revoke);
  const afterRevoke = await raw(LAN, "POST", "/collections/promos", { ...BR, "x-user-session": l3.body.sessionToken as string }, { id: "p3" });
  check("setelah dicabut sesi browser itu → 401 LOGIN_REQUIRED", afterRevoke.status === 401 && afterRevoke.body?.code === "LOGIN_REQUIRED", afterRevoke);
  const l3b = await login(LAN, BID3);
  check("login lagi setelah dicabut membuat perangkat baru", ok2xx(l3b) && l3b.body?.device?.id !== l3.body?.device?.id, l3b);

  // ── Adopsi perangkat browser lama (hasil pairing kode klaim) ──
  await stop(server);
  server = null;
  const db = new DatabaseSync(join(dir, "db.sqlite"));
  const at = new Date().toISOString();
  db.prepare("INSERT INTO devices (id, name, token_hash, created_at, revoked_at) VALUES (?, ?, ?, ?, NULL)").run(LEGACY_ID, "HP lama", createHash("sha256").update("legacy-token").digest("hex"), at);
  const legacyMeta = { id: LEGACY_ID, role: "slave", clientKind: "browser", registerCode: "B9", name: "HP lama", createdAt: at, updatedAt: at, version: 1, deletedAt: null, originDeviceId: "server" };
  db.prepare("INSERT INTO entities (collection, id, data, version, deleted_at, updated_at) VALUES ('_device_meta', ?, ?, 1, NULL, ?)").run(LEGACY_ID, JSON.stringify(legacyMeta), at);
  db.close();
  server = await start(dir);
  const adopted = await login(LAN, LEGACY_ID);
  check("browserId = id perangkat lama → perangkat & register lama dipakai (B9)", ok2xx(adopted) && adopted.body?.device?.id === LEGACY_ID && adopted.body?.device?.registerCode === "B9", adopted.body?.device);
  const adoptedAgain = await login(LAN, LEGACY_ID);
  check("adopsi idempoten (tidak membuat perangkat kedua)", adoptedAgain.body?.device?.id === LEGACY_ID, adoptedAgain.body?.device);
  const after = await raw(LAN, "GET", "/devices", M);
  check("jumlah perangkat browser aktif setelah adopsi = 4 (B1, B2, B3 baru, B9)", (after.body as any[]).filter((d) => d.clientKind === "browser" && !d.revoked_at).length === 4, (after.body as any[]).map((d) => d.registerCode));
  // Sesi tetap sah setelah server dimulai ulang (tanpa idle/umur maksimum).
  const stillOk = await raw(REMOTE, "GET", "/collections/inventory", RK);
  check("sesi tunnel tetap sah setelah server restart", stillOk.status === 200, stillOk);
} finally {
  await stop(server);
  rmSync(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`browser-login-test: ${failures.length} FAIL (${passed} ok)`);
  process.exit(1);
}
console.log(`browser-login-test: ok (${passed} checks)`);
