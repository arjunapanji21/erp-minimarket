/** #119: GET /sync/settings-bundle — satu respons + ETag/304; hanya koleksi yang boleh dibaca perangkat. */
import { spawn, type ChildProcess } from "node:child_process";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const PORT = 24000 + Math.floor(Math.random() * 2000);
const BASE = `http://127.0.0.1:${PORT}`;
const CODE = "M" + randomBytes(6).toString("hex");
let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    passed += 1;
    console.log(`  ok  ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name} ${JSON.stringify(detail ?? "").slice(0, 400)}`);
  }
}

async function start(dbFile: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["dist/main.js"], {
    env: { ...process.env, PORT: String(PORT), REQUIRE_DEVICE_TOKEN: "true", PAIRING_CODE: CODE, DATABASE_FILE: dbFile, DATABASE_KIND: "sqlite" },
    stdio: ["ignore", "ignore", "ignore"],
  });
  const until = Date.now() + 15000;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error("server exited early");
    try {
      if ((await fetch(`${BASE}/health`)).ok) return child;
    } catch {
      /* belum siap */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server did not start");
}
async function stop(child: ChildProcess) {
  child.kill();
  await new Promise((r) => child.once("exit", r));
}
async function call(
  method: string,
  path: string,
  token: string | null,
  body?: unknown,
  userSession?: string | null,
) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { "x-device-token": token } : {}),
      ...(userSession ? { "x-user-session": userSession } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    /* teks */
  }
  return { status: res.status, body: parsed };
}
async function masterToken(): Promise<string> {
  return (await call("POST", "/devices/pair", null, { code: CODE, name: "Master" })).body.token;
}
/** Bootstrap owner + sesi manager (P1 #15) untuk pairing-codes. */
async function ownerSession(token: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const hash = pbkdf2Sync("rahasia123", Buffer.from(salt, "utf8"), 100_000, 32, "sha256").toString("hex");
  await call("POST", "/collections/auth_accounts", token, {
    id: "acc-owner",
    email: "owner@toko.id",
    username: "owner",
    name: "Owner",
    role: "owner",
    salt,
    hash,
  });
  const v = await call("POST", "/auth/verify", token, { login: "owner", password: "rahasia123" });
  return v.body.sessionToken as string;
}

async function bundle(token: string | null, inm?: string) {
  const res = await fetch(`${BASE}/sync/settings-bundle`, {
    headers: { ...(token ? { "x-device-token": token } : {}), ...(inm ? { "if-none-match": inm } : {}) },
  });
  const text = await res.text();
  return { status: res.status, etag: res.headers.get("etag"), body: text ? JSON.parse(text) : null };
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "kit-bundle-"));
  try {
    const child = await start(join(dir, "b.db"));
    try {
      const token = await masterToken();
      check("tanpa token ditolak", (await bundle(null)).status === 401);
      const first = await bundle(token);
      check("bundle 200 + ETag", first.status === 200 && Boolean(first.etag), first.status);
      check("memuat daftar koleksi pengaturan", first.body?.collections && "tax_settings" in first.body.collections, Object.keys(first.body?.collections ?? {}));
      const again = await bundle(token, first.etag ?? "");
      check("If-None-Match sama → 304", again.status === 304, again.status);
      const sess = await ownerSession(token);
      const add = await call("POST", "/collections/tax_settings", token, { id: "default", rate: 11 }, sess);
      check("master menulis tax_settings", add.status === 201, add.status);
      const changed = await bundle(token, first.etag ?? "");
      check("setelah perubahan → 200 + ETag baru", changed.status === 200 && changed.etag !== first.etag, changed.status);
      check("etag per koleksi: hanya tax_settings berubah", changed.body.etags.tax_settings !== first.body.etags.tax_settings && changed.body.etags.currency_settings === first.body.etags.currency_settings);
      check("isi memuat baris baru", changed.body.collections.tax_settings.some((r: any) => r.id === "default"));
      const code = await call("POST", "/devices/pairing-codes", token, undefined, sess);
      const slave = (await call("POST", "/devices/pair", null, { code: code.body.code, name: "Kasir" })).body.token;
      const slaveRes = await bundle(slave);
      check("slave bisa membaca bundle", slaveRes.status === 200 && slaveRes.body.collections.tax_settings.length === 1, slaveRes.status);
    } finally {
      await stop(child);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`\nsettings-bundle: ${passed} lulus, ${failures.length} gagal`);
  if (failures.length) process.exit(1);
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
