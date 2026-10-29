/**
 * Migrasi idempoten token master dobel (data lama sebelum pairing master idempoten).
 * DB lama: beberapa token master aktif (tiap pairing loopback membuat token baru)
 * + slave. Setelah start: hanya token master terbaru yang aktif, slave tetap aktif,
 * dan start ulang tidak mengubah apa-apa.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const PORT = 20000 + Math.floor(Math.random() * 2000);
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
const sha = (t: string) => createHash("sha256").update(t).digest("hex");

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
async function me(token: string) {
  const r = await fetch(`${BASE}/devices/me`, { headers: { "x-device-token": token } });
  return { status: r.status, body: r.ok ? await r.json() : null };
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "kit-dev-mig-"));
  const dbFile = join(dir, "old.db");
  let child = await start(dbFile); // buat skema
  await stop(child);

  // Simulasikan data lama: 4 token master (K1..K4) + 1 slave (K5).
  const db = new DatabaseSync(dbFile);
  const tokens: Record<string, string> = {};
  const add = (id: string, role: string, reg: string, minute: number) => {
    const token = randomBytes(32).toString("hex");
    tokens[id] = token;
    const at = new Date(Date.UTC(2026, 9, 1, 8, minute)).toISOString();
    const devName = role === "master" ? "Master" : role === "master-tool" ? "Alat Admin" : "Kasir";
    db.prepare("INSERT INTO devices (id, name, token_hash, created_at, revoked_at) VALUES (?, ?, ?, ?, NULL)").run(id, devName, sha(token), at);
    const meta = { id, role: role === "master-tool" ? "master" : role, registerCode: reg, name: id, createdAt: at, updatedAt: at, version: 1, deletedAt: null, originDeviceId: "server" };
    db.prepare("INSERT INTO entities (collection, id, data, version, deleted_at, updated_at) VALUES ('_device_meta', ?, ?, 1, NULL, ?)").run(id, JSON.stringify(meta), at);
  };
  add("m-1", "master", "K1", 1);
  add("m-2", "master", "K2", 2);
  add("s-1", "slave", "K3", 3);
  add("m-3", "master", "K4", 4);
  add("m-4", "master", "K5", 5);
  add("tool-1", "master-tool", "K6", 6);
  db.close();

  child = await start(dbFile);
  try {
    const newest = await me(tokens["m-4"]);
    check("token master terbaru tetap aktif sebagai master", newest.status === 200 && newest.body.role === "master", newest);
    for (const id of ["m-1", "m-2", "m-3"]) {
      const r = await me(tokens[id]);
      check(`token master lama ${id} dicabut saat migrasi (401)`, r.status === 401, r.status);
    }
    const slave = await me(tokens["s-1"]);
    check("slave tidak tersentuh migrasi", slave.status === 200 && slave.body.role === "slave" && slave.body.registerCode === "K3", slave);
    const list = await (await fetch(`${BASE}/devices`, { headers: { "x-device-token": tokens["m-4"] } })).json();
    const activeMasters = list.filter((d: any) => d.role === "master" && !d.revoked_at).map((d: any) => d.id).sort();
    check("satu token master aktif per nama (Master → m-4, Alat Admin tetap)", JSON.stringify(activeMasters) === JSON.stringify(["m-4", "tool-1"]), activeMasters);
    check("kode register master dipertahankan", newest.body?.registerCode === "K5", newest.body);
  } finally {
    await stop(child);
  }

  child = await start(dbFile);
  try {
    const again = await me(tokens["m-4"]);
    check("start ulang (migrasi idempoten): master tetap aktif", again.status === 200 && again.body.role === "master", again);
    const slave = await me(tokens["s-1"]);
    check("start ulang: slave tetap aktif", slave.status === 200, slave.status);
    const pair = await fetch(`${BASE}/devices/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: CODE, name: "Master" }) });
    const body = await pair.json();
    check("pairing master baru mewarisi register master (K5)", pair.status === 201 && body.registerCode === "K5", body.registerCode);
    check("token master sebelumnya digantikan", (await me(tokens["m-4"])).status === 401);
  } finally {
    await stop(child);
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`\nmigrasi perangkat: ${passed} lulus, ${failures.length} gagal`);
  if (failures.length) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
