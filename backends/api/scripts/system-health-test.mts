/**
 * R10: ketahanan & "Cek & Perbaiki Sistem" — backup berotasi terverifikasi, pemulihan
 * dengan PIN pemilik, simulasi database rusak (mode darurat), idempotensi antrean
 * saat master mati di tengah penjualan, jam mundur/selisih, rekonsiliasi kartu stok,
 * paket support tanpa rahasia, dan target backup tambahan.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, openSync, writeSync, closeSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { inflateRawSync, crc32 } from "node:zlib";

const PORT = 24000 + Math.floor(Math.random() * 2000);
const BASE = `http://127.0.0.1:${PORT}`;
const CODE = "M" + randomBytes(6).toString("hex");
const OWNER_PIN = "864213";
let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    passed += 1;
    console.log(`  ok  ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name} ${JSON.stringify(detail ?? "").slice(0, 500)}`);
  }
}

async function start(dbFile: string, extraEnv: Record<string, string> = {}): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["dist/main.js"], {
    env: {
      ...process.env,
      PORT: String(PORT),
      REQUIRE_DEVICE_TOKEN: "true",
      PAIRING_CODE: CODE,
      DATABASE_FILE: dbFile,
      DATABASE_KIND: "sqlite",
      KIT_LOG_STDOUT: "false",
      KIT_BACKUP_INITIAL_DELAY_MS: "300",
      KIT_APP_VERSION: "r10-test",
      ...extraEnv,
    },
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
  if (child.exitCode !== null) return;
  child.kill();
  await new Promise((r) => child.once("exit", r));
}
async function call(
  method: string,
  path: string,
  token: string | null,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { "x-device-token": token } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let parsed: any = buf;
  if (!(res.headers.get("content-type") ?? "").includes("zip")) {
    const text = buf.toString("utf8");
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
  }
  return { status: res.status, body: parsed, headers: res.headers };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn: () => boolean, ms = 6000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (fn()) return true;
    await sleep(100);
  }
  return fn();
}

/** Baca entri ZIP (central directory) + validasi CRC. */
function readZip(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i += 1) {
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString("utf8");
    const lnlen = buf.readUInt16LE(off + 26);
    const lelen = buf.readUInt16LE(off + 28);
    const data = inflateRawSync(buf.subarray(off + 30 + lnlen + lelen, off + 30 + lnlen + lelen + csize));
    if ((crc32(data) >>> 0) !== crc) throw new Error(`CRC salah: ${name}`);
    out.set(name, data.toString("utf8"));
    p += 46 + nlen + elen + clen;
  }
  return out;
}

function sale(id: string, register: string, shiftId: string, itemId: string, qty: number, completedAt = new Date().toISOString()) {
  const unitPrice = 1000;
  return {
    id,
    saleNo: `TRX-${register}-${id}`,
    registerCode: register,
    shiftId,
    cashierUsername: "kasir1",
    cashierName: "Kasir 1",
    completedAt,
    lines: [{ productId: itemId, name: itemId, sku: itemId.toUpperCase(), quantity: qty, unit: "pcs", unitPrice, lineTotal: qty * unitPrice }],
    itemCount: 1,
    subtotal: qty * unitPrice,
    discount: 0,
    tax: 0,
    total: qty * unitPrice,
    paymentMethod: "cash",
    tendered: qty * unitPrice,
    change: 0,
    status: "completed",
  };
}

async function main() {
  const backups = await import(new URL("../dist/system/backups.js", import.meta.url).href);
  const { redactText, redactValue } = await import(new URL("../dist/system/redact.js", import.meta.url).href);
  const { buildZip } = await import(new URL("../dist/system/zip.js", import.meta.url).href);
  const { rotateIfNeeded } = await import(new URL("../dist/system/logger.js", import.meta.url).href);

  console.log("Unit: rotasi backup, minggu ISO, penyaring rahasia, zip, rotasi log");
  const names = [
    ...Array.from({ length: 9 }, (_, i) => `backup_auto-daily_202610${String(10 + i)}.db`),
    ...Array.from({ length: 6 }, (_, i) => `backup_auto-weekly_2026-W${String(30 + i)}.db`),
    "backup_20260101-manual.db",
    "pre_restore_1.db",
  ];
  const drop = backups.planRotation(names);
  check("rotasi: harian simpan 7 terbaru (hapus 2 terlama)", drop.filter((n: string) => n.includes("daily")).join() === "backup_auto-daily_20261010.db,backup_auto-daily_20261011.db", drop);
  check("rotasi: mingguan simpan 4 terbaru", drop.filter((n: string) => n.includes("weekly")).length === 2 && !drop.includes("backup_auto-weekly_2026-W35.db"), drop);
  check("rotasi: backup manual & pre_restore tunggal tidak dihapus", !drop.includes("backup_20260101-manual.db") && !drop.includes("pre_restore_1.db"), drop);
  const repairs = Array.from({ length: 12 }, (_, i) => `backup_pre-repair_20261201-0900${String(10 + i)}-000.db`);
  const migrations = Array.from({ length: 12 }, (_, i) => `backup_pre-migration_20261201-0800${String(10 + i)}-000.db`);
  const dropRepair = backups.planRotation([...repairs, ...migrations], new Set([repairs[0]]));
  check("rotasi: backup pre-migration tidak pernah dihapus", !dropRepair.some((n: string) => n.includes("pre-migration")), dropRepair);
  check("rotasi: pre-repair yang di-pin (sebelum impor lama) tidak dihapus", !dropRepair.includes(repairs[0]) && dropRepair.join() === repairs[1], dropRepair);
  check("jenis backup pre-migration dikenali", backups.backupKindOf(migrations[0]) === "pre-migration");
  check("minggu ISO 2026-10-29 = 2026-W44", backups.isoWeekOf("2026-10-29") === "2026-W44", backups.isoWeekOf("2026-10-29"));
  check("minggu ISO 2027-01-01 = 2026-W53", backups.isoWeekOf("2027-01-01") === "2026-W53", backups.isoWeekOf("2027-01-01"));
  check("nama backup harian memakai hari bisnis WIB (17.30Z → besok)", backups.dailyName(new Date("2026-10-28T17:30:00Z")) === "backup_auto-daily_20261029.db");
  const secretText = `token=abcd x-device-token: ${"Z".repeat(43)} pin:"864213" email budi@toko.id hp 081234567890 LIC1.eyJhIjoxfQ.c2lnbmF0dXJl`;
  const red = redactText(secretText);
  check("redaksi: token/PIN/email/telepon/lisensi disensor", !/864213|budi@toko\.id|081234567890|LIC1\.eyJ|ZZZZZZZZZZ/.test(red), red);
  const rv = JSON.stringify(redactValue({ pinHash: "aa", nested: { licenseKey: "LIC1.x.y", phone: "0812", name: "Budi" } }));
  check("redaksi objek: kunci rahasia & data pribadi", !rv.includes('"aa"') && !rv.includes("LIC1.x.y") && !rv.includes("0812") && rv.includes("Budi"), rv);
  const frpLog = 'metadatas.token = "short-tunnel-tok" KIT_FRP_AUTH_TOKEN=glob-secret privilege_key: pk123abc auth.token = "g1"';
  const frpRed = redactText(frpLog);
  check("redaksi: rahasia tunnel/frpc disensor", !/short-tunnel-tok|glob-secret|pk123abc|g1"/.test(frpRed), frpRed);
  const backupName = "backup_pre-upgrade_20261103-140818-060_v1.0.15.db";
  check("redaksi: nama backup tidak jadi [TOKEN?]", redactText(backupName) === backupName, redactText(backupName));
  const needsPinObj = JSON.stringify(redactValue({ needsPin: true, fix: { action: "reconcile", needsPin: false } }));
  check("redaksi: needsPin boolean tetap boolean", needsPinObj.includes('"needsPin":true') && needsPinObj.includes('"needsPin":false'), needsPinObj);
  const z = readZip(buildZip([{ name: "a.txt", data: "halo" }, { name: "log/b.jsonl", data: "x".repeat(5000) }]));
  check("zip: entri terbaca & CRC valid", z.get("a.txt") === "halo" && z.get("log/b.jsonl")?.length === 5000);

  const dir = mkdtempSync(join(tmpdir(), "kit-sys-"));
  const logF = join(dir, "rot.jsonl");
  writeFileSync(logF, "x".repeat(200));
  rotateIfNeeded(logF, 100, 3);
  writeFileSync(logF, "y".repeat(200));
  rotateIfNeeded(logF, 100, 3);
  check("rotasi log: file lama bergeser ke .1/.2", existsSync(`${logF}.1`) && existsSync(`${logF}.2`) && !existsSync(logF));

  const dataDir = join(dir, "data");
  mkdirSync(dataDir, { recursive: true });
  const dbFile = join(dataDir, "kit-master.db");
  const bdir = join(dataDir, "backups");
  let child: ChildProcess | null = null;
  try {
    child = await start(dbFile);
    const master = (await call("POST", "/devices/pair", null, { code: CODE, name: "Master" })).body.token as string;

    console.log("Backup otomatis (harian + mingguan) terverifikasi");
    const auto = await waitFor(() => existsSync(bdir) && readdirSync(bdir).some((n) => n.startsWith("backup_auto-daily_")) && readdirSync(bdir).some((n) => n.startsWith("backup_auto-weekly_")));
    check("backup harian & mingguan dibuat otomatis saat start", auto, existsSync(bdir) ? readdirSync(bdir) : null);
    const daily = readdirSync(bdir).find((n) => n.startsWith("backup_auto-daily_")) as string;
    check("backup otomatis lolos verifikasi (integrity_check)", backups.verifyBackupFile(join(bdir, daily)).ok);

    console.log("Otorisasi pemilik");
    check("tanpa token sistem → 401", (await call("POST", "/system/check", master, {})).status === 401);
    // P1 #15: sesi manager wajib untuk /pos/users & pairing-codes.
    const salt = randomBytes(16).toString("hex");
    const hash = pbkdf2Sync("rahasia123", Buffer.from(salt, "utf8"), 100_000, 32, "sha256").toString("hex");
    await call("POST", "/collections/auth_accounts", master, {
      id: "acc-owner",
      email: "owner@toko.id",
      username: "owner",
      name: "Pemilik",
      role: "owner",
      salt,
      hash,
    });
    const ownerSess = (
      await call("POST", "/auth/verify", master, { login: "owner", password: "rahasia123" })
    ).body.sessionToken as string;
    const mgrHeaders = { "x-user-session": ownerSess };
    await call("POST", "/pos/users", master, { username: "owner", name: "Pemilik", role: "owner", pin: OWNER_PIN }, mgrHeaders);
    await call("POST", "/pos/users", master, { username: "kasir1", name: "Kasir 1", role: "cashier", pin: "1111" }, mgrHeaders);
    const wrong = await call("POST", "/system/auth", master, { ownerUsername: "owner", ownerPin: "000000" });
    check("PIN pemilik salah → 401", wrong.status === 401, wrong);
    const cashier = await call("POST", "/system/auth", master, { ownerUsername: "kasir1", ownerPin: "1111" });
    check("kasir tidak boleh menjalankan Cek & Perbaiki → 403", cashier.status === 403, cashier);
    const auth = await call("POST", "/system/auth", master, { ownerUsername: "owner", ownerPin: OWNER_PIN });
    check("PIN pemilik benar → token sesi", auth.status === 200 && typeof auth.body.token === "string", auth);
    const sys = { "x-system-token": auth.body.token as string };
    const sessFile = join(dataDir, "system-sessions.json");
    check("#30 file sesi tidak memuat token mentah", existsSync(sessFile) && !readFileSync(sessFile, "utf8").includes(auth.body.token as string));
    const noDevice = await call("POST", "/system/check", null, {}, sys);
    check("jalur Pengaturan tetap wajib token perangkat", noDevice.status === 401, noDevice.status);

    const first = await call("POST", "/system/check", master, { clientTime: new Date().toISOString() }, sys);
    const byId = (r: any, id: string) => (r.body?.results ?? []).find((x: any) => x.id === id);
    check("cek: database sehat", byId(first, "db")?.status === "ok", first.body);
    check("cek: backup segar (hijau)", byId(first, "backup")?.status !== "error", byId(first, "backup"));
    check("cek: backup hijau tidak menawarkan 'Backup sekarang' (auto-fix tidak membuat salinan kedua)", byId(first, "backup")?.status !== "ok" || !byId(first, "backup")?.fix, byId(first, "backup"));
    check("cek: jam sesuai", byId(first, "clock")?.status === "ok", byId(first, "clock"));

    console.log("Antrean idempoten: master mati di tengah penjualan");
    await call("POST", "/collections/inventory", master, { id: "itm-a", sku: "A-1", name: "Barang A", quantity: 50, unit: "pcs", price: 1000 });
    const pc = await call("POST", "/devices/pairing-codes", master, undefined, mgrHeaders);
    const sl = await call("POST", "/devices/pair", null, { code: pc.body.code, name: "Kasir 1" });
    const slave = sl.body.token as string;
    const reg = sl.body.registerCode as string;
    await call("POST", "/pos/shifts/open", slave, { id: "shift-r10", registerCode: reg, cashierUsername: "kasir1", cashierName: "Kasir 1", openingCash: 0 });
    const s1 = sale("sale-r10-1", reg, "shift-r10", "itm-a", 3);
    const sent = await call("POST", "/pos/sales", slave, s1);
    check("penjualan diterima", sent.status === 201, sent);
    // Master mati sebelum kasir menerima respons → outbox kirim ulang setelah master hidup.
    await stop(child);
    child = await start(dbFile);
    const again = await call("POST", "/pos/sales", slave, s1);
    const qtyA = (await call("GET", "/collections/inventory/itm-a", master)).body.quantity;
    const salesA = (await call("GET", "/collections/pos_sales", master)).body.filter((s: any) => s.id === "sale-r10-1");
    check("kirim ulang setelah master hidup: tidak dobel (1 nota, stok −3 sekali)", again.status === 201 && salesA.length === 1 && qtyA === 47, { s: again.status, n: salesA.length, qtyA });
    const st1 = await call("POST", "/pos/sales/sale-r10-1/status", master, { status: "voided" });
    const st2 = await call("POST", "/pos/sales/sale-r10-1/status", master, { status: "voided" });
    const qtyVoid = (await call("GET", "/collections/inventory/itm-a", master)).body.quantity;
    check("void dikirim ulang: idempoten, stok kembali sekali", st1.status < 300 && st2.status < 300 && qtyVoid === 50, { st1: st1.status, st2: st2.status, qtyVoid });

    console.log("Jam: transaksi bercap waktu di depan master, jam mundur, selisih kasir");
    const future = await call("POST", "/pos/sales", slave, sale("sale-r10-future", reg, "shift-r10", "itm-a", 1, new Date(Date.now() + 2 * 3_600_000).toISOString()));
    const exc = (await call("GET", "/pos/exceptions", master)).body ?? [];
    check("penjualan dengan jam kasir maju 2 jam → diterima + ditandai 'clock-skew'", future.status === 201 && exc.some((e: any) => e.type === "clock-skew" && e.saleId === "sale-r10-future"), { s: future.status, types: exc.map((e: any) => e.type) });
    const sys2 = { "x-system-token": (await call("POST", "/system/auth", master, { ownerUsername: "owner", ownerPin: OWNER_PIN })).body.token };
    const skewed = await call("POST", "/system/check", master, { clientTime: new Date(Date.now() - 12 * 60_000).toISOString() }, sys2);
    check("cek: jam kasir 12 menit lambat → kuning dengan pesan kasir", byId(skewed, "clock")?.status === "warn" && /lebih lambat dari PC master/.test(byId(skewed, "clock")?.message), byId(skewed, "clock"));
    await stop(child);
    const stateFile = join(dataDir, "system-state.json");
    const st = JSON.parse(readFileSync(stateFile, "utf8"));
    st.lastSeenAt = new Date(Date.now() + 25 * 3_600_000).toISOString();
    writeFileSync(stateFile, JSON.stringify(st));
    child = await start(dbFile);
    const sys3 = { "x-system-token": (await call("POST", "/system/auth", master, { ownerUsername: "owner", ownerPin: OWNER_PIN })).body.token };
    const jumped = await call("POST", "/system/check", master, { clientTime: new Date().toISOString() }, sys3);
    check("jam PC master mundur > 1 hari → merah + tombol 'Jam sudah benar'", byId(jumped, "clock")?.status === "error" && byId(jumped, "clock")?.fix?.action === "clock-ack", byId(jumped, "clock"));
    await call("POST", "/system/clock/ack", master, {}, sys3);
    const acked = await call("POST", "/system/check", master, { clientTime: new Date().toISOString() }, sys3);
    check("setelah konfirmasi pemilik → jam hijau", byId(acked, "clock")?.status === "ok", byId(acked, "clock"));
    await stop(child);
    const stJump = JSON.parse(readFileSync(stateFile, "utf8"));
    stJump.lastSeenAt = new Date(Date.now() + 30 * 60_000).toISOString();
    writeFileSync(stateFile, JSON.stringify(stJump));
    child = await start(dbFile);
    const sys4 = { "x-system-token": (await call("POST", "/system/auth", master, { ownerUsername: "owner", ownerPin: OWNER_PIN })).body.token };
    const small = await call("POST", "/system/check", master, { clientTime: new Date().toISOString() }, sys4);
    check("jam PC master mundur 30 menit → kuning (bukan merah) + tombol 'Jam sudah benar'", byId(small, "clock")?.status === "warn" && byId(small, "clock")?.fix?.action === "clock-ack", byId(small, "clock"));
    await call("POST", "/system/clock/ack", master, {}, sys4);
    sys3["x-system-token"] = sys4["x-system-token"]; // server dijalankan ulang → token lama tidak berlaku

    console.log("Riwayat sync: jumlah baris, bukan cursor");
    {
      const d1 = (await call("GET", "/system/diagnostics", master, undefined, sys3)).body;
      const raw = new DatabaseSync(dbFile);
      raw.exec("PRAGMA busy_timeout = 5000");
      const count = () => Number((raw.prepare("SELECT COUNT(*) AS n FROM sync_log").get() as { n: number }).n);
      const before = count();
      check("diagnostik: baris sync_log = COUNT(*)", d1.counts.syncLogRows === before && d1.counts.syncCursor >= before, { counts: d1.counts, before });
      const cut = Number((raw.prepare("SELECT MIN(seq) + 5 AS s FROM sync_log").get() as { s: number }).s);
      raw.prepare("DELETE FROM sync_log WHERE seq < ?").run(cut);
      const after = count();
      raw.close();
      const d2 = (await call("GET", "/system/diagnostics", master, undefined, sys3)).body;
      check("setelah pangkas: angka baris turun, cursor tetap", d2.counts.syncLogRows === after && after < before && d2.counts.syncCursor === d1.counts.syncCursor, { d2: d2.counts, after });
    }

    console.log("Rekonsiliasi stok vs kartu stok");
    const plan0 = await call("POST", "/system/reconcile", master, {}, sys3);
    check("data konsisten: tidak ada selisih", plan0.body.lines?.length === 0, plan0.body);
    await call("POST", "/collections/inventory", master, { id: "itm-b", sku: "B-1", name: "Barang B", quantity: 10, unit: "pcs", price: 500 });
    await call("POST", "/collections/inventory", master, { id: "itm-c", sku: "C-1", name: "Barang C", quantity: 5, unit: "pcs", price: 500 });
    {
      // Isi kartu stok (ledger) = qty awal, lalu ubah qty di luar kartu → selisih vs riwayat.
      const raw = new DatabaseSync(dbFile);
      raw.exec("PRAGMA busy_timeout = 5000");
      const now = new Date().toISOString();
      raw.prepare("DELETE FROM entities WHERE collection='_stock_ledger' AND json_extract(data,'$.itemId') IN ('itm-b','itm-c')").run();
      for (const [id, q0] of [["itm-b", 10], ["itm-c", 5]] as const) {
        const lid = `led-${id}`;
        const payload = JSON.stringify({
          id: lid,
          itemId: id,
          delta: q0,
          status: "opening-balance",
          createdAt: now,
          updatedAt: now,
          version: 1,
          deletedAt: null,
        });
        raw.prepare(
          "INSERT INTO entities(collection, id, data, version, updated_at, deleted_at) VALUES('_stock_ledger', ?, ?, 1, ?, NULL)",
        ).run(lid, payload, now);
      }
      for (const [id, q] of [["itm-b", 13], ["itm-c", 105]] as const) {
        const row = raw.prepare("SELECT data FROM entities WHERE collection='inventory' AND id=?").get(id) as { data: string };
        const data = JSON.parse(row.data);
        data.quantity = q;
        raw.prepare("UPDATE entities SET data=? WHERE collection='inventory' AND id=?").run(JSON.stringify(data), id);
      }
      raw.close();
    }
    const plan1 = await call("POST", "/system/reconcile", master, {}, sys3);
    const diffs = Object.fromEntries((plan1.body.lines ?? []).map((l: any) => [l.itemId, l.diff]));
    check("selisih terdeteksi (B +3, C +100)", diffs["itm-b"] === 3 && diffs["itm-c"] === 100, plan1.body);
    check("selisih vs riwayat kartu → wajib PIN", plan1.body.needsPin === true, plan1.body);
    const noPin = await call("POST", "/system/reconcile", master, { apply: true }, sys3);
    check("terapkan tanpa PIN konfirmasi → 403 PIN_REQUIRED", noPin.status === 403 && JSON.stringify(noPin.body).includes("PIN_REQUIRED"), noPin);
    const applied = await call("POST", "/system/reconcile", master, { apply: true, ownerPin: OWNER_PIN }, sys3);
    const plan2 = await call("POST", "/system/reconcile", master, {}, sys3);
    const qb = (await call("GET", "/collections/inventory/itm-b", master)).body.quantity;
    const mv = ((await call("GET", "/collections/stock_movements", master)).body ?? []).filter((m: any) => m.type === "stock_reconcile");
    check("rekonsiliasi diterapkan: 2 mutasi informatif, selisih jadi 0, qty barang TIDAK berubah", applied.body.applied === 2 && plan2.body.lines.length === 0 && qb === 13 && mv.length === 2, { a: applied.body, rest: plan2.body.lines, qb, mv: mv.length });
    const audits = (await call("GET", "/collections/audit_logs", master)).body ?? [];
    check("jejak audit perbaikan tercatat (append-only)", audits.some((a: any) => a.action === "system-reconcile"), audits.map((a: any) => a.action));
    const delAudit = await call("DELETE", `/collections/audit_logs/${audits[0]?.id}`, master);
    check("audit log tidak bisa dihapus", delAudit.status >= 400, delAudit.status);

    console.log("Backup → pemulihan (roundtrip) dengan PIN pemilik");
    for (let i = 0; i < 9; i += 1) copyFileSync(join(bdir, daily), join(bdir, `backup_auto-daily_2020010${i}.db`));
    const bk = await call("POST", "/system/backup", master, { reason: "uji" }, sys3);
    check("backup sebelum perbaikan dibuat & diverifikasi", bk.status === 200 && bk.body.kind === "pre-repair" && bk.body.entities > 0, bk);
    const filesBeforeReuse = readdirSync(bdir).length;
    const reuse = await call("POST", "/system/backup", master, { reuseRecent: true }, sys3);
    check("cek ulang < 30 menit: backup terverifikasi dipakai lagi, tidak menulis salinan baru", reuse.status === 200 && reuse.body.reused === true && readdirSync(bdir).length === filesBeforeReuse, reuse.body);
    check("rotasi diterapkan: maksimal 7 backup harian", readdirSync(bdir).filter((n) => n.startsWith("backup_auto-daily_")).length === 7, readdirSync(bdir));
    await call("POST", "/collections/inventory", master, { id: "itm-after", sku: "AFTER", name: "Setelah backup", quantity: 1, unit: "pcs", price: 1 });
    const badPin = await call("POST", "/system/emergency/restore", null, { name: bk.body.name, ownerPin: "000000" }, sys3);
    check("pulihkan dengan PIN salah → 401", badPin.status === 401, badPin);
    const restored = await call("POST", "/system/emergency/restore", null, { name: bk.body.name, ownerPin: OWNER_PIN }, sys3);
    check("pulihkan dengan PIN benar → ok + cadangan pre_restore", restored.status === 200 && restored.body.ok && existsSync(join(bdir, restored.body.preRestore)), restored);
    const after = await call("GET", "/collections/inventory/itm-after", master);
    const keptB = await call("GET", "/collections/inventory/itm-b", master);
    check("data setelah backup hilang, data sebelum backup ada", after.status === 404 && keptB.body?.quantity === 13, { after: after.status, b: keptB.body?.quantity });
    const audits2 = (await call("GET", "/collections/audit_logs", master)).body ?? [];
    check("pemulihan tercatat di audit log database hasil pulih", audits2.some((a: any) => a.action === "system-restore"));

    console.log("Target backup tambahan (flashdisk)");
    const usb = join(dir, "usb");
    mkdirSync(usb);
    const setExtra = await call("PUT", "/system/settings", master, { extraBackupDir: usb }, sys3);
    const bk2 = await call("POST", "/system/backup", master, {}, sys3);
    check("backup disalin ke flashdisk & lolos verifikasi", setExtra.status === 200 && bk2.body.extraCopy === "ok" && existsSync(join(usb, "LUNAKERAS-ERP-backup", bk2.body.name)), { set: setExtra.body, bk2: bk2.body });
    rmSync(usb, { recursive: true, force: true });
    await sleep(1100);
    const bk3 = await call("POST", "/system/backup", master, {}, sys3);
    const afterUsb = await call("POST", "/system/check", master, { clientTime: new Date().toISOString() }, sys3);
    check("flashdisk dicabut → backup lokal tetap jadi, cek backup kuning", bk3.status === 200 && bk3.body.extraCopy === "failed" && byId(afterUsb, "backup")?.status === "warn", { bk3: bk3.body, b: byId(afterUsb, "backup") });
    await call("PUT", "/system/settings", master, { extraBackupDir: null }, sys3);

    console.log("Paket support tanpa rahasia");
    const logsDir = join(dataDir, "logs");
    mkdirSync(logsDir, { recursive: true });
    appendFileSync(join(logsDir, "api-sidecar.log"), `x-device-token: ${master}\nPAIRING_CODE=${CODE}\npelanggan budi@toko.id 081234567890 LIC1.eyJhIjoxfQ.c2lnbmF0dXJl\n`);
    const bundle = await call("POST", "/system/support-bundle", master, { client: { role: "master", ownerPin: OWNER_PIN, outbox: 0 } }, sys3);
    const files = bundle.status === 200 ? readZip(bundle.body as Buffer) : new Map();
    const all = [...files.values()].join("\n");
    check("paket support: zip berisi versi, diagnostik, hasil cek, log", ["versi.json", "diagnostik.json", "hasil-cek-server.json", "log/kit-api.jsonl", "log/api-sidecar.log"].every((n) => files.has(n)), [...files.keys()]);
    check("paket support: tanpa token, kode pairing, PIN, email, telepon, lisensi", !all.includes(master) && !all.includes(CODE) && !all.includes(OWNER_PIN) && !all.includes("budi@toko.id") && !all.includes("081234567890") && !all.includes("LIC1.eyJ"), all.slice(0, 300));
    check("paket support: berisi anomali-keuangan.json valid (tanpa error)", (() => { try { const r = JSON.parse(files.get("anomali-keuangan.json") ?? ""); return Array.isArray(r.hasil) && r.hasil.length === 8 && !r.error; } catch { return false; } })(), (files.get("anomali-keuangan.json") ?? "").slice(0, 300));
    const fa = await call("POST", "/system/finance-anomalies", master, {}, sys3);
    check("POST /system/finance-anomalies: 200 + 8 detektor; tanpa sesi owner ditolak", fa.status === 200 && Array.isArray(fa.body?.hasil) && fa.body.hasil.length === 8 && (await call("POST", "/system/finance-anomalies", master, {})).status === 401, { s: fa.status });
    check("paket support: tanpa file database/backup", ![...files.keys()].some((n) => n.endsWith(".db")));
    check("paket support master: nama file & BACA-SAYA menandai sumber master", /-master\.zip"/.test(bundle.headers.get("content-disposition") ?? "") && /Sumber: PC MASTER/.test(files.get("BACA-SAYA.txt") ?? ""), bundle.headers.get("content-disposition"));
    const kasirBundle = await call("POST", "/system/support-bundle", master, { client: { source: "kasir", role: "slave", registerCode: "K02", appVersion: "1.0.77", masterHost: "192.168.1.10" } }, sys3);
    const kasirFiles = kasirBundle.status === 200 ? readZip(kasirBundle.body as Buffer) : new Map();
    check("paket support kasir: ditandai PC kasir + register, data server dari master", /-kasir\.zip"/.test(kasirBundle.headers.get("content-disposition") ?? "") && /PC KASIR \(register K02, versi 1\.0\.77\)/.test(kasirFiles.get("BACA-SAYA.txt") ?? "") && /192\.168\.1\.10/.test(kasirFiles.get("perangkat-ini.json") ?? ""), kasirFiles.get("BACA-SAYA.txt"));
    const jsonl = files.get("log/kit-api.jsonl") ?? "";
    check("log terstruktur JSON Lines (backup & restore tercatat)", jsonl.split("\n").filter(Boolean).every((l: string) => { try { JSON.parse(l); return true; } catch { return false; } }) && jsonl.includes("backup.created") && jsonl.includes("system.restore"));
    await stop(child);

    console.log("Simulasi database rusak → mode darurat → pulihkan");
    // (a) kerusakan halaman di tengah file.
    const healthy = readdirSync(bdir).filter((n) => n.startsWith("backup_pre-repair_")).sort().pop() as string;
    {
      const size = statSync(dbFile).size;
      const fd = openSync(dbFile, "r+");
      writeSync(fd, randomBytes(Math.min(16384, size - 8192)), 0, Math.min(16384, size - 8192), 4096);
      closeSync(fd);
      for (const s of ["-wal", "-shm"]) rmSync(dbFile + s, { force: true });
    }
    child = await start(dbFile, { KIT_BACKUP_INITIAL_DELAY_MS: "-1" });
    const h1 = (await call("GET", "/health", null)).body;
    check("database rusak: server tetap hidup (mode darurat)", h1?.status === "degraded" && h1?.db !== "ok", h1);
    const eAuth = await call("POST", "/system/emergency/auth", null, { ownerUsername: "owner", ownerPin: OWNER_PIN });
    check("darurat: PIN pemilik diverifikasi dari backup sehat", eAuth.status === 200 && eAuth.body.token, eAuth);
    const eSys = { "x-system-token": eAuth.body.token as string };
    const eCheck = await call("POST", "/system/emergency/check", null, { clientTime: new Date().toISOString() }, eSys);
    check("darurat: cek melaporkan database merah + tawaran pulihkan", byId(eCheck, "db")?.status === "error" && byId(eCheck, "db")?.fix?.action === "restore", byId(eCheck, "db"));
    const eRestore = await call("POST", "/system/emergency/restore", null, { name: healthy, ownerPin: OWNER_PIN }, eSys);
    const h2 = (await call("GET", "/health", null)).body;
    const backB = await call("GET", "/collections/inventory/itm-b", master);
    check("darurat: pulihkan → sehat lagi & data kembali", eRestore.status === 200 && h2?.status === "ok" && backB.body?.quantity === 13, { r: eRestore.body, h2, b: backB.status });
    await stop(child);
    // (b) file bukan database sama sekali (header hancur).
    writeFileSync(dbFile, Buffer.concat([Buffer.from("BUKAN DATABASE"), randomBytes(4096)]));
    for (const s of ["-wal", "-shm"]) rmSync(dbFile + s, { force: true });
    child = await start(dbFile, { KIT_BACKUP_INITIAL_DELAY_MS: "-1" });
    const h3 = (await call("GET", "/health", null)).body;
    check("file bukan database: mode darurat 'unreadable'", h3?.status === "degraded" && h3?.db === "unreadable", h3);
    const e2 = await call("POST", "/system/emergency/auth", null, { ownerUsername: "owner", ownerPin: OWNER_PIN });
    const r2 = await call("POST", "/system/emergency/restore", null, { name: healthy, ownerPin: OWNER_PIN }, { "x-system-token": e2.body.token });
    check("pulihkan dari mode 'unreadable' berhasil + salinan forensik pre_restore", r2.status === 200 && (await call("GET", "/health", null)).body?.status === "ok" && existsSync(join(bdir, r2.body.preRestore)), r2.body);
    const lan = await fetch(`${BASE}/system/emergency/status`, { headers: { "x-forwarded-for": "192.168.1.9" } });
    check("menu darurat menjawab dari loopback", lan.status === 200, lan.status);
  } finally {
    if (child) await stop(child);
    rmSync(dir, { recursive: true, force: true });
  }

  console.log(`\nsistem & pemulihan: ${passed} lulus, ${failures.length} gagal`);
  if (failures.length) {
    console.log("Failures:\n - " + failures.join("\n - "));
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
