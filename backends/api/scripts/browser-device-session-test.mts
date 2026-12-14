/**
 * #79 Safari + claim-code cleanup:
 * - browser device token mirrored in a first-party HttpOnly cookie; `POST /devices/browser-session`
 *   restores it after Safari ITP wipes localStorage, and renews it when the page still has the token.
 * - master owner/admin/manager can delete one browser claim code and bulk-clean used/expired/revoked
 *   ones (active pending codes stay), with an audit row for each action.
 * Run: cd backends/api && pnpm build && node scripts/browser-device-session-test.mts
 */
import { spawn, type ChildProcess } from "node:child_process";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { request } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const ck = require("../dist/devices/browser-device-cookie.js") as typeof import("../src/devices/browser-device-cookie");
const svc = require("../dist/devices/devices.service.js") as typeof import("../src/devices/devices.service");
const hard = require("../dist/net/remote-hardening.js") as typeof import("../src/net/remote-hardening");
const ro = require("../dist/net/request-origin.js") as typeof import("../src/net/request-origin");
const red = require("../dist/system/redact.js") as { redactText?: (s: string) => string; redact?: (s: string) => string };

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed += 1;
  else {
    failures.push(name);
    // Never print tokens: only status + message are useful here.
    const d = detail as { status?: number; body?: { message?: unknown } } | undefined;
    console.log(`  FAIL ${name} ${JSON.stringify({ status: d?.status, message: d?.body?.message ?? null }).slice(0, 300)}`);
  }
}

/* ── Unit ─────────────────────────────────────────────────────── */
const sample = "a".repeat(64);
const remoteCookie = ck.serializeBrowserDeviceCookie(sample, true) ?? "";
check("remote cookie __Host- prefix", remoteCookie.startsWith("__Host-kit_device="));
check("remote cookie Secure+HttpOnly+Strict+Path=/", /; Secure/.test(remoteCookie) && /; HttpOnly/.test(remoteCookie) && /SameSite=Strict/.test(remoteCookie) && /Path=\//.test(remoteCookie));
check("remote cookie tanpa Domain", !/Domain=/i.test(remoteCookie));
check("cookie umur 400 hari", remoteCookie.includes(`Max-Age=${400 * 86400}`));
const lanCookie = ck.serializeBrowserDeviceCookie(sample, false) ?? "";
check("LAN cookie tanpa Secure (http)", lanCookie.startsWith("kit_device=") && !/Secure/.test(lanCookie) && /HttpOnly/.test(lanCookie));
check("token bukan hex 64 ditolak", ck.serializeBrowserDeviceCookie("abc", true) === null);
check("clear cookie Max-Age=0", /Max-Age=0/.test(ck.clearBrowserDeviceCookie(true)));
check("baca cookie remote", ck.readBrowserDeviceCookie(`x=1; __Host-kit_device=${sample}; y=2`, true) === sample);
check("cookie LAN tidak dipakai di remote", ck.readBrowserDeviceCookie(`kit_device=${sample}`, true) === null);
check("cookie remote tidak dipakai di LAN", ck.readBrowserDeviceCookie(`__Host-kit_device=${sample}`, false) === null);
check("cookie rusak diabaikan", ck.readBrowserDeviceCookie("__Host-kit_device=zz", true) === null);
check("browser-session = jalur kredensial (rate limit ketat)", hard.isCredentialPath("/devices/browser-session"));
check("browser-session tidak diblok remote", ro.remoteDenyReason("POST", "/devices/browser-session") === null);
check("cleanup/delete claim tidak diblok kebijakan (dijaga master+manager)", ro.remoteDenyReason("POST", "/devices/browser-registers/cleanup") === null);
const redactFn = red.redactText ?? red.redact;
if (redactFn) check("cookie disensor di log", !redactFn(`cookie: __Host-kit_device=${sample}`).includes(sample));

const now = Date.parse("2026-12-14T00:00:00.000Z");
const future = new Date(now + 60_000).toISOString();
const past = new Date(now - 60_000).toISOString();
check("pending aktif tidak stale", !svc.isStaleBrowserRegister({ status: "pending", expiresAt: future }, now));
check("pending kedaluwarsa stale", svc.isStaleBrowserRegister({ status: "pending", expiresAt: past }, now));
check("pending expiresAt rusak stale", svc.isStaleBrowserRegister({ status: "pending", expiresAt: "x" }, now));
check("claimed stale", svc.isStaleBrowserRegister({ status: "claimed", expiresAt: future }, now));
check("revoked stale", svc.isStaleBrowserRegister({ status: "revoked", expiresAt: future }, now));
check("expired hanya untuk pending", !svc.isBrowserClaimExpired({ status: "claimed", expiresAt: past }, now));

/* ── Integrasi ───────────────────────────────────────────────── */
const CODE = "M" + randomBytes(6).toString("hex");
const LAN = 30000 + Math.floor(Math.random() * 1500);
const REMOTE = LAN + 1600;
type Res = { status: number; body: any; setCookie: string[] };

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
          let parsed: any = Buffer.concat(chunks).toString("utf8");
          try {
            parsed = JSON.parse(parsed);
          } catch {
            /* teks */
          }
          const sc = res.headers["set-cookie"];
          resolve({ status: res.statusCode ?? 0, body: parsed, setCookie: Array.isArray(sc) ? sc : sc ? [sc] : [] });
        });
      },
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}
const xff = (ip: string) => ({ "x-forwarded-for": `${ip}, 172.18.0.5` });
const ok2xx = (r: Res) => r.status === 200 || r.status === 201;

const dir = mkdtempSync(join(tmpdir(), "kit-browser-session-"));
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
      KIT_REMOTE_INGRESS: "1",
      KIT_REMOTE_PORT: String(REMOTE),
      KIT_REMOTE_RATE_AUTH_PER_MIN: "200",
    },
    stdio: ["ignore", "ignore", "ignore"],
  });
  const until = Date.now() + 15000;
  for (;;) {
    if (Date.now() > until || server.exitCode !== null) throw new Error("server did not start");
    const up = await raw(REMOTE, "GET", "/health").then((r) => r.status === 200, () => false);
    if (up) break;
    await new Promise((r) => setTimeout(r, 150));
  }

  // Bootstrap LAN: master token, owner + kasir, sesi owner.
  const master = (await raw(LAN, "POST", "/devices/pair", {}, { code: CODE, name: "Master" })).body.token as string;
  const mk = (id: string, username: string, role: string, password: string) => {
    const salt = randomBytes(16).toString("hex");
    const hash = pbkdf2Sync(password, Buffer.from(salt, "utf8"), 100_000, 32, "sha256").toString("hex");
    return { id, email: `${username}@toko.id`, username, name: username, role, salt, hash };
  };
  check("bootstrap owner", (await raw(LAN, "POST", "/collections/auth_accounts", { "x-device-token": master }, mk("acc-owner", "owner", "owner", "rahasia123"))).status === 201);
  const lanOwner = await raw(LAN, "POST", "/auth/verify", { "x-device-token": master }, { login: "owner", password: "rahasia123" });
  check("login owner LAN", ok2xx(lanOwner), lanOwner);
  const mgr = { "x-device-token": master, "x-user-session": lanOwner.body.sessionToken as string };
  check("bootstrap kasir", (await raw(LAN, "POST", "/collections/auth_accounts", mgr, mk("acc-kasir", "kasir1", "cashier", "kasir12345"))).status === 201);
  const lanKasir = await raw(LAN, "POST", "/auth/verify", { "x-device-token": master }, { login: "kasir1", password: "kasir12345" });
  const kasir = { "x-device-token": master, "x-user-session": lanKasir.body.sessionToken as string };

  /* ── Task 1: cookie perangkat browser ── */
  const regA = await raw(LAN, "POST", "/devices/browser-registers", mgr, { label: "HP Owner" });
  check("terbitkan register A", typeof regA.body?.claimCode === "string", regA);
  const paired = await raw(REMOTE, "POST", "/devices/pair-browser", xff("203.0.113.10"), { claimCode: regA.body.claimCode });
  check("pair-browser via tunnel", typeof paired.body?.token === "string", paired);
  const token = paired.body.token as string;
  const pairCookie = paired.setCookie.find((c) => c.startsWith("__Host-kit_device=")) ?? "";
  check("pair-browser memasang cookie __Host- Secure HttpOnly", pairCookie.includes(token) && /Secure/.test(pairCookie) && /HttpOnly/.test(pairCookie), paired);
  const cookieHeader = { cookie: `__Host-kit_device=${token}` };

  // Safari menghapus localStorage: tanpa header, cookie saja → token dikembalikan.
  const restored = await raw(REMOTE, "POST", "/devices/browser-session", { ...cookieHeader, ...xff("203.0.113.10") }, {});
  check("restore dari cookie → token sama", ok2xx(restored) && restored.body.token === token && restored.body.deviceId === paired.body.deviceId, restored);
  check("restore memperbarui cookie", restored.setCookie.some((c) => c.startsWith("__Host-kit_device=") && c.includes("Max-Age=34560000")), restored);
  // Halaman masih punya token: hanya perpanjang cookie, token tidak dikirim ulang.
  const refreshed = await raw(REMOTE, "POST", "/devices/browser-session", { "x-device-token": token, ...xff("203.0.113.10") }, {});
  check("refresh dengan header → tanpa token di body", ok2xx(refreshed) && refreshed.body.token === undefined, refreshed);
  check("refresh dengan header → cookie dipasang (migrasi pairing lama)", refreshed.setCookie.some((c) => c.includes(token)), refreshed);
  // Header basi + cookie sah → cookie menang dan token baru dikembalikan.
  const staleHeader = await raw(REMOTE, "POST", "/devices/browser-session", { "x-device-token": "b".repeat(64), ...cookieHeader, ...xff("203.0.113.10") }, {});
  check("header basi + cookie sah → restore", ok2xx(staleHeader) && staleHeader.body.token === token, staleHeader);
  // Tanpa apa-apa / cookie palsu → 401 + cookie dihapus.
  const none = await raw(REMOTE, "POST", "/devices/browser-session", xff("203.0.113.10"), {});
  check("tanpa cookie → 401 DEVICE_TOKEN_INVALID", none.status === 401 && none.body.code === "DEVICE_TOKEN_INVALID", none);
  check("401 menghapus cookie", none.setCookie.some((c) => /Max-Age=0/.test(c)), none);
  const fake = await raw(REMOTE, "POST", "/devices/browser-session", { cookie: `__Host-kit_device=${"c".repeat(64)}`, ...xff("203.0.113.10") }, {});
  check("cookie palsu → 401", fake.status === 401, fake);
  // Nama cookie LAN tidak berlaku di tunnel.
  const wrongName = await raw(REMOTE, "POST", "/devices/browser-session", { cookie: `kit_device=${token}`, ...xff("203.0.113.10") }, {});
  check("cookie LAN di tunnel → 401", wrongName.status === 401, wrongName);
  // Token master (EXE) tidak pernah mendapat cookie browser.
  const masterSess = await raw(LAN, "POST", "/devices/browser-session", { "x-device-token": master }, {});
  check("token master → 401 (bukan klien browser)", masterSess.status === 401, masterSess);
  // Cookie saja tidak membuka endpoint data (guard tetap header).
  const dataByCookie = await raw(REMOTE, "GET", "/devices/me", { ...cookieHeader, ...xff("203.0.113.10") });
  check("cookie tidak menggantikan x-device-token di guard", dataByCookie.status === 401, dataByCookie);
  // LAN: cookie tanpa Secure.
  const regL = await raw(LAN, "POST", "/devices/browser-registers", mgr, { label: "Tablet LAN" });
  const pairedL = await raw(LAN, "POST", "/devices/pair-browser", {}, { claimCode: regL.body.claimCode });
  const lanSet = pairedL.setCookie.find((c) => c.startsWith("kit_device=")) ?? "";
  check("LAN pair-browser cookie tanpa Secure", lanSet.length > 0 && !/Secure/.test(lanSet), pairedL);
  const lanRestore = await raw(LAN, "POST", "/devices/browser-session", { cookie: `kit_device=${pairedL.body.token}` }, {});
  check("LAN restore dari cookie", ok2xx(lanRestore) && lanRestore.body.token === pairedL.body.token, lanRestore);

  /* ── Task 2: hapus & bersihkan kode klaim ── */
  const regB = await raw(LAN, "POST", "/devices/browser-registers", mgr, { label: "Aktif" });
  const regC = await raw(LAN, "POST", "/devices/browser-registers", mgr, { label: "Dihapus" });
  check("terbitkan B & C", typeof regB.body?.id === "string" && typeof regC.body?.id === "string");
  const listBefore = await raw(LAN, "GET", "/devices/browser-registers", { "x-device-token": master });
  check("list punya field expired", Array.isArray(listBefore.body) && listBefore.body.every((r: any) => typeof r.expired === "boolean"), listBefore);

  const delNoSess = await raw(LAN, "DELETE", `/devices/browser-registers/${regC.body.id}`, { "x-device-token": master });
  check("hapus tanpa sesi manager → 403", delNoSess.status === 403, delNoSess);
  const delKasir = await raw(LAN, "DELETE", `/devices/browser-registers/${regC.body.id}`, kasir);
  check("hapus oleh kasir → 403", delKasir.status === 403, delKasir);
  const remoteOwner = await raw(REMOTE, "POST", "/auth/verify", { "x-device-token": token, ...xff("203.0.113.10") }, { login: "owner", password: "rahasia123" });
  const delFromBrowser = await raw(REMOTE, "DELETE", `/devices/browser-registers/${regC.body.id}`, { "x-device-token": token, "x-user-session": String(remoteOwner.body?.sessionToken ?? ""), ...xff("203.0.113.10") });
  check("hapus dari perangkat browser (bukan master) → 403", delFromBrowser.status === 403, delFromBrowser);
  const cleanNoSess = await raw(LAN, "POST", "/devices/browser-registers/cleanup", { "x-device-token": master }, {});
  check("cleanup tanpa sesi manager → 403", cleanNoSess.status === 403, cleanNoSess);

  const delC = await raw(LAN, "DELETE", `/devices/browser-registers/${regC.body.id}`, mgr);
  check("hapus C oleh owner", ok2xx(delC) && delC.body.deleted === true, delC);
  const delAgain = await raw(LAN, "DELETE", `/devices/browser-registers/${regC.body.id}`, mgr);
  check("hapus ulang → 404", delAgain.status === 404, delAgain);
  const del404 = await raw(LAN, "DELETE", "/devices/browser-registers/tidak-ada", mgr);
  check("hapus id tak dikenal → 404", del404.status === 404, del404);
  const claimC = await raw(LAN, "POST", "/devices/pair-browser", {}, { claimCode: regC.body.claimCode });
  check("kode C yang dihapus tidak bisa diklaim", claimC.status === 401, claimC);

  const cleaned = await raw(LAN, "POST", "/devices/browser-registers/cleanup", mgr, {});
  check("cleanup hapus yang terpakai (A & L)", ok2xx(cleaned) && cleaned.body.removed === 2, cleaned);
  const listAfter = await raw(LAN, "GET", "/devices/browser-registers", { "x-device-token": master });
  const ids = new Set((listAfter.body as any[]).map((r) => r.id));
  check("B aktif tetap ada", ids.has(regB.body.id), listAfter);
  check("A, L, C hilang dari daftar", !ids.has(regA.body.id) && !ids.has(regL.body.id) && !ids.has(regC.body.id), listAfter);
  const cleanedAgain = await raw(LAN, "POST", "/devices/browser-registers/cleanup", mgr, {});
  check("cleanup kedua → 0", ok2xx(cleanedAgain) && cleanedAgain.body.removed === 0, cleanedAgain);
  // Perangkat yang sudah klaim A tetap terpasang setelah kodenya dibersihkan.
  const stillPaired = await raw(REMOTE, "POST", "/devices/browser-session", { ...cookieHeader, ...xff("203.0.113.10") }, {});
  check("perangkat A tetap terpasang setelah cleanup", ok2xx(stillPaired), stillPaired);
  // Kode B masih bisa diklaim.
  const claimB = await raw(LAN, "POST", "/devices/pair-browser", {}, { claimCode: regB.body.claimCode });
  check("kode aktif B masih bisa diklaim", ok2xx(claimB), claimB);

  const audit = await raw(LAN, "GET", "/collections/audit_logs", mgr);
  const rows = (Array.isArray(audit.body) ? audit.body : (audit.body?.items ?? audit.body?.rows ?? [])) as any[];
  check("audit hapus tercatat", rows.some((r) => r.action === "browser-register-delete" && r.actor?.role === "owner"), { status: audit.status });
  check("audit cleanup tercatat", rows.some((r) => r.action === "browser-register-cleanup"), { status: audit.status });
  check("audit tidak memuat kode klaim", !JSON.stringify(rows).includes(String(regC.body.claimCode)));

  // Cabut perangkat A → cookie tidak bisa memulihkan lagi.
  const revoke = await raw(LAN, "DELETE", `/devices/${paired.body.deviceId}`, mgr);
  check("cabut perangkat A", ok2xx(revoke), revoke);
  const afterRevoke = await raw(REMOTE, "POST", "/devices/browser-session", { ...cookieHeader, ...xff("203.0.113.10") }, {});
  check("setelah dicabut → 401", afterRevoke.status === 401, afterRevoke);
} finally {
  if (server && server.exitCode === null) {
    server.kill();
    await new Promise((r) => server!.once("exit", r));
  }
  rmSync(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`browser-device-session-test: ${failures.length} FAIL (${passed} ok)`);
  process.exit(1);
}
console.log(`browser-device-session-test: ok (${passed} checks)`);
