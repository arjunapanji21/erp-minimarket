/**
 * E15: lokasi stok default (Toko/Gudang) dibuat idempoten saat start —
 * instalasi baru & lama, tanpa duplikat, dan lokasi yang dihapus tidak muncul lagi.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const PORT = 22000 + Math.floor(Math.random() * 2000);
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
const ids = (rows: any[]) => (Array.isArray(rows) ? rows.map((r) => r.id).sort() : rows);

async function main() {
  // R9-10: hari bisnis WIB untuk mutasi buatan server.
  const { businessDate } = await import(new URL("../dist/business-day.js", import.meta.url).href);
  check("businessDate: 17.30Z = 00.30 WIB hari berikutnya", businessDate("2026-10-28T17:30:00.000Z") === "2026-10-29");
  check("businessDate: 16.59Z masih hari yang sama (23.59 WIB)", businessDate("2026-10-28T16:59:00.000Z") === "2026-10-28");

  const dir = mkdtempSync(join(tmpdir(), "kit-loc-"));
  try {
    // 1) Instalasi baru.
    const fresh = join(dir, "fresh.db");
    let child = await start(fresh);
    let token = await masterToken();
    const first = await call("GET", "/collections/stock_locations", token);
    check("instalasi baru: lokasi default Toko & Gudang tersedia", first.status === 200 && JSON.stringify(ids(first.body)) === JSON.stringify(["loc-gudang", "loc-toko"]), first.body);
    const pull = await call("GET", "/sync/pull?cursor=0", token);
    const pulled = (pull.body?.changes ?? []).filter((c: any) => c.entity === "stock_locations");
    check("lokasi default ikut /sync/pull (sampai ke slave)", pulled.length === 2, pull.status);
    const sess = await ownerSession(token);
    const code = await call("POST", "/devices/pairing-codes", token, undefined, sess);
    const slave = (await call("POST", "/devices/pair", null, { code: code.body.code, name: "Kasir" })).body.token;
    const slaveAdd = await call("POST", "/collections/stock_locations", slave, { id: "loc-x", name: "X" });
    check("kasir slave tanpa sesi manager tidak bisa menambah lokasi", slaveAdd.status === 403, slaveAdd.status);
    const slaveRead = await call("GET", "/collections/stock_locations", slave);
    check("slave bisa membaca lokasi", slaveRead.status === 200 && slaveRead.body.length === 2, slaveRead.status);
    const add = await call("POST", "/collections/stock_locations", token, { id: "loc-belakang", name: "Gudang Belakang", description: "" });
    const del = await call("DELETE", "/collections/stock_locations/loc-gudang", token);
    check("master menambah & menghapus lokasi", add.status === 201 && del.status === 200, { add: add.status, del: del.status });
    await stop(child);
    child = await start(fresh);
    token = await masterToken();
    const again = await call("GET", "/collections/stock_locations", token);
    check("start ulang idempoten: lokasi yang dihapus tidak dibuat ulang, tanpa duplikat", JSON.stringify(ids(again.body)) === JSON.stringify(["loc-belakang", "loc-toko"]), again.body);
    await stop(child);

    // 2) Instalasi lama (sebelum migrasi): tidak ada lokasi & tidak ada penanda.
    const old = join(dir, "old.db");
    child = await start(old);
    await stop(child);
    let db = new DatabaseSync(old);
    db.exec("DELETE FROM entities WHERE collection IN ('stock_locations', '_migrations')");
    db.close();
    child = await start(old);
    token = await masterToken();
    const migrated = await call("GET", "/collections/stock_locations", token);
    check("instalasi lama tanpa lokasi: default dibuat saat upgrade", JSON.stringify(ids(migrated.body)) === JSON.stringify(["loc-gudang", "loc-toko"]), migrated.body);
    await stop(child);

    // 3) Instalasi lama yang sudah punya lokasi sendiri: tidak ditambah default.
    const custom = join(dir, "custom.db");
    child = await start(custom);
    await stop(child);
    db = new DatabaseSync(custom);
    db.exec("DELETE FROM entities WHERE collection IN ('stock_locations', '_migrations')");
    const at = new Date().toISOString();
    db.prepare("INSERT INTO entities (collection, id, data, version, deleted_at, updated_at) VALUES ('stock_locations', 'loc-cabang', ?, 1, NULL, ?)").run(
      JSON.stringify({ id: "loc-cabang", name: "Cabang", createdAt: at, updatedAt: at, version: 1, deletedAt: null, originDeviceId: "x" }),
      at,
    );
    db.close();
    child = await start(custom);
    token = await masterToken();
    const kept = await call("GET", "/collections/stock_locations", token);
    check("instalasi lama dengan lokasi sendiri: tidak diubah", JSON.stringify(ids(kept.body)) === JSON.stringify(["loc-cabang"]), kept.body);
    await stop(child);

    // 4) R9-04: item baru dengan qty awal → mutasi "saldo awal" (informatif, tanpa ubah qty).
    const ob = join(dir, "opening.db");
    child = await start(ob);
    token = await masterToken();
    const created = await call("POST", "/collections/inventory", token, { id: "itm-ob", sku: "OB-1", name: "Item Saldo Awal", quantity: 25, unit: "pcs", price: 1000 });
    await call("POST", "/collections/inventory", token, { id: "itm-zero", sku: "OB-0", name: "Item Nol", quantity: 0, unit: "pcs", price: 1000 });
    const moves = await call("GET", "/collections/stock_movements", token);
    const opening = (moves.body ?? []).filter((m: any) => m.type === "opening_balance");
    check("item baru qty 25: tercatat 1 mutasi saldo awal qty 25", created.status === 201 && opening.length === 1 && opening[0].itemId === "itm-ob" && Number(opening[0].quantity) === 25, opening);
    const wibToday = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    check("tanggal mutasi saldo awal = hari bisnis WIB (bukan UTC)", opening[0]?.date === wibToday, { date: opening[0]?.date, wibToday });
    const item = await call("GET", "/collections/inventory/itm-ob", token);
    check("saldo awal tidak menggandakan qty (tetap 25)", Number(item.body?.quantity) === 25, item.body?.quantity);
    // Baris saldo awal kembali lewat sync klien → tidak diterapkan sebagai delta.
    const echo = await call("POST", "/sync/push", token, { changes: [{ changeId: "echo-ob", entity: "stock_movements", entityId: opening[0]?.id, operation: "update", payload: opening[0], version: Number(opening[0]?.version ?? 1) + 1, changedAt: new Date().toISOString() }] });
    const after = await call("GET", "/collections/inventory/itm-ob", token);
    check("echo sync baris saldo awal tidak mengubah qty", echo.status < 300 && Number(after.body?.quantity) === 25, { echo: echo.status, qty: after.body?.quantity });
    const pushNew = await call("POST", "/sync/push", token, { changes: [{ changeId: "new-ob", entity: "inventory", entityId: "itm-sync", operation: "insert", payload: { id: "itm-sync", sku: "OB-2", name: "Item Sync", quantity: 7, unit: "pcs", price: 500 }, version: 1, changedAt: new Date().toISOString() }] });
    const moves2 = await call("GET", "/collections/stock_movements", token);
    const op2 = (moves2.body ?? []).filter((m: any) => m.type === "opening_balance" && m.itemId === "itm-sync");
    check("item baru lewat sync juga dapat saldo awal", pushNew.status < 300 && op2.length === 1 && Number(op2[0].quantity) === 7, { push: pushNew.body, op2 });
    await stop(child);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`\nlokasi stok: ${passed} lulus, ${failures.length} gagal`);
  if (failures.length) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
