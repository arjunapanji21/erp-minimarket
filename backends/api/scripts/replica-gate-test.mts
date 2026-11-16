/**
 * #116 fase 2: hanya perangkat bertanda "replika" boleh mengambil snapshot DB (e2e, server sungguhan).
 * Slave biasa → 403; slave replika → manifest + snapshot gzip dengan SHA-256 cocok.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import assert from "node:assert/strict";

const PORT = 22000 + Math.floor(Math.random() * 2000);
const BASE = `http://127.0.0.1:${PORT}`;
const sha = (t: string | Buffer) => createHash("sha256").update(t).digest("hex");
const dir = mkdtempSync(join(tmpdir(), "kit-replica-gate-"));
const dbFile = join(dir, "m.db");

async function start(): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["dist/main.js"], {
    env: { ...process.env, PORT: String(PORT), REQUIRE_DEVICE_TOKEN: "true", PAIRING_CODE: "M" + randomBytes(6).toString("hex"), DATABASE_FILE: dbFile, DATABASE_KIND: "sqlite", KIT_BACKUPS_DIR: join(dir, "backups"), KIT_LOG_STDOUT: "false" },
    stdio: ["ignore", "ignore", "ignore"],
  });
  const until = Date.now() + 15000;
  while (Date.now() < until) {
    try { if ((await fetch(`${BASE}/health`)).ok) return child; } catch { /* belum siap */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server did not start");
}
async function stop(child: ChildProcess) { child.kill(); await new Promise((r) => child.once("exit", r)); }

let child = await start();
await stop(child);
const db = new DatabaseSync(dbFile);
const tok = { master: randomBytes(32).toString("hex"), slave: randomBytes(32).toString("hex") };
const at = new Date().toISOString();
for (const [id, role] of [["m-1", "master"], ["s-1", "slave"]] as const) {
  db.prepare("INSERT INTO devices (id, name, token_hash, created_at, revoked_at) VALUES (?, ?, ?, ?, NULL)").run(id, id, sha(tok[role]), at);
  const meta = { id, role, registerCode: id, name: id, createdAt: at, updatedAt: at, version: 1, deletedAt: null, originDeviceId: "server" };
  db.prepare("INSERT INTO entities (collection, id, data, version, deleted_at, updated_at) VALUES ('_device_meta', ?, ?, 1, NULL, ?)").run(id, JSON.stringify(meta), at);
}
db.close();

const get = (path: string, token: string) => fetch(`${BASE}${path}`, { headers: { "x-device-token": token } });
try {
  child = await start();
  assert.equal((await get("/system/replica/manifest", tok.slave)).status, 403, "slave tanpa flag ditolak (manifest)");
  assert.equal((await get("/system/replica/snapshot", tok.slave)).status, 403, "slave tanpa flag ditolak (snapshot)");
  assert.equal((await get("/system/replica/manifest", "salah")).status, 401, "tanpa token valid ditolak");
  await stop(child);

  const w = new DatabaseSync(dbFile);
  const row = JSON.parse((w.prepare("SELECT data FROM entities WHERE collection='_device_meta' AND id='s-1'").get() as { data: string }).data);
  w.prepare("UPDATE entities SET data=? WHERE collection='_device_meta' AND id='s-1'").run(JSON.stringify({ ...row, replica: true }));
  w.close();

  child = await start();
  const manifest = await get("/system/replica/manifest", tok.slave);
  assert.equal(manifest.status, 200, "slave replika boleh baca manifest");
  const snap = await get("/system/replica/snapshot", tok.slave);
  assert.equal(snap.status, 200, "slave replika boleh unduh snapshot");
  const body = Buffer.from(await snap.arrayBuffer());
  assert.equal(sha(body), snap.headers.get("x-snapshot-sha256"), "SHA-256 cocok");
  assert.ok(gunzipSync(body).subarray(0, 15).toString() === "SQLite format 3", "isi gzip = berkas SQLite");
  const list = await (await get("/devices", tok.master)).json() as { id: string; replica: boolean }[];
  assert.equal(list.find((d) => d.id === "s-1")?.replica, true, "daftar perangkat menampilkan flag replika");
  assert.equal(list.find((d) => d.id === "m-1")?.replica, false);
  console.log("replika gerbang: semua lulus");
} finally {
  child.kill();
  rmSync(dir, { recursive: true, force: true });
}
