/**
 * Paket support + snapshot data keuangan (opsional):
 *  - validasi rentang tanggal (default 90 hari, maks 366 hari, format, urutan);
 *  - isi snapshot hanya dalam rentang, header lengkap, redaksi data pribadi, pemotongan per koleksi;
 *  - lewat server nyata: tanpa opsi → tanpa snapshot; dengan opsi → berkas + audit; tanpa sesi owner → ditolak.
 * Jalankan setelah `tsc` (npm test sudah mengompilasi dulu).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";

process.env.DATABASE_KIND = "sqlite";
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const snap = require("../dist/system/finance-snapshot.js");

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
const throws = (fn: () => unknown) => {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

/* ── data uji: rahasia yang HARUS tidak muncul ─────────────────── */
const NAME = "Budi Santoso";
const PHONE = "081234567890";
const EMAIL = "budi.rahasia@toko.id";
const ADDR = "Jl. Rahasia 99";
const NIK = "3171234567890001";
const PIN_IN_ROW = "246810";
const TOKEN_IN_ROW = "tok_" + "Q".repeat(44);
const LICENSE = "LIC1.eyJhIjoxfQ.c2lnbmF0dXJl";
const MEMBER_CODE = "MBR-SECRET-7788";
const PAY_REF = "REF-KARTU-5599";
const FREE_REASON = "Beli rokok untuk Pak Haji Mulyadi";
const CASHIER_USER = "kasir-rahasia-77";
const OWNER_PIN = "864213";
const SECRETS = [NAME, PHONE, EMAIL, ADDR, NIK, PIN_IN_ROW, TOKEN_IN_ROW, LICENSE, MEMBER_CODE, PAY_REF, "Mulyadi", "Haji"];

const FROM = "2026-12-01";
const TO = "2026-12-20";
const IN = "2026-12-10T03:00:00.000Z";
const OLD = "2026-01-05T03:00:00.000Z";
const base = { version: 1, deletedAt: null, createdAt: IN, updatedAt: IN, originDeviceId: "seed" };

const sale = (id: string, saleNo: string, at: string, extra: Record<string, unknown> = {}) => ({
  ...base,
  id,
  saleNo,
  registerCode: "K1",
  shiftId: "sh-in",
  cashierUsername: CASHIER_USER,
  cashierName: NAME,
  completedAt: at,
  lines: [{ productId: "itm-1", name: `Barang ${NAME}`, sku: "SKU1", quantity: 2, unit: "pcs", unitPrice: 5000, lineTotal: 10000, unitCost: 4000 }],
  itemCount: 2,
  subtotal: 10000,
  discount: 0,
  tax: 0,
  total: 10000,
  paymentMethod: "cash",
  tendered: 10000,
  change: 0,
  status: "completed",
  memberId: "mem-1",
  memberName: NAME,
  memberCode: MEMBER_CODE,
  paymentReference: PAY_REF,
  customerName: NAME,
  customerPhone: PHONE,
  customerEmail: EMAIL,
  customerAddress: ADDR,
  nik: NIK,
  pin: PIN_IN_ROW,
  deviceToken: TOKEN_IN_ROW,
  licenseKey: LICENSE,
  notes: `Titipan ${NAME}`,
  ...extra,
});

async function seed(db: any) {
  await db.put("pos_sales", sale("sale-in", "S-IN", IN));
  await db.put("pos_sales", sale("sale-old", "S-OLD", OLD));
  // Nota lama yang di-refund di dalam rentang: ikut (tanggal status berubah masuk rentang).
  await db.put("pos_sales", sale("sale-old-refund", "S-OLD-RF", OLD, { status: "refunded", statusUpdatedAt: "2026-12-12T03:00:00.000Z" }));
  await db.put("pos_returns", {
    ...base,
    id: "ret-in",
    saleId: "sale-in",
    saleNo: "S-IN",
    shiftId: "sh-in",
    amount: 5000,
    paymentMethod: "cash",
    refundMethod: "cash",
    reason: FREE_REASON,
    cashierUsername: CASHIER_USER,
    createdAt: IN,
    lines: [{ lineIndex: 0, productId: "itm-1", name: NAME, sku: "SKU1", quantity: 1, amount: 5000, costReversed: 4000 }],
  });
  await db.put("pos_returns", { ...base, id: "ret-old", saleId: "sale-old", saleNo: "S-OLD", amount: 1, createdAt: OLD, reason: FREE_REASON });
  await db.put("pos_cash_movements", {
    ...base,
    id: "cm-in",
    shiftId: "sh-in",
    kind: "cash-out",
    amount: 7000,
    reason: FREE_REASON,
    actorUsername: CASHIER_USER,
    approverUsername: "owner",
    at: IN,
    destination: { kind: "bank", accountId: "cba_bank", accountLabel: `Rekening ${NAME}` },
  });
  await db.put("pos_cash_movements", { ...base, id: "cm-old", shiftId: "sh-old", kind: "cash-in", amount: 1, reason: FREE_REASON, at: OLD });
  await db.put("pos_shifts", {
    ...base,
    id: "sh-in",
    registerCode: "K1",
    cashierUsername: CASHIER_USER,
    cashierName: NAME,
    status: "closed",
    openingCash: 100000,
    openedAt: IN,
    closedAt: "2026-12-10T10:00:00.000Z",
    expectedCash: 200000,
    countedCash: 199500,
    variance: -500,
    closedByUsername: CASHIER_USER,
  });
  await db.put("pos_shifts", { ...base, id: "sh-old", registerCode: "K1", cashierUsername: CASHIER_USER, status: "closed", openedAt: OLD, closedAt: OLD, variance: 0 });
  await db.put("pos_exceptions", {
    ...base,
    id: "exc-late-cash-in",
    type: "late-cash-movement",
    status: "open",
    shiftId: "sh-in",
    movementId: "cm-in",
    message: `Kas keluar cm-in diterima terlambat; hubungi ${NAME} di ${PHONE} atau ${EMAIL}`,
    resolutionNote: FREE_REASON,
  });
  await db.put("pos_exceptions", { ...base, id: "exc-old", type: "x", status: "open", createdAt: OLD, message: "lama" });
  await db.put("pos_server_settings", { ...base, id: "default", allowNegativeStock: false, cashOutApprovalThreshold: 50000, ownerPin: PIN_IN_ROW, adminToken: TOKEN_IN_ROW });
  await db.put("cash_bank", { ...base, id: "cba_pos_drawer", _kind: "account", name: `Kas ${NAME}`, accountNumber: "1234567890", type: "cash", status: "active", balance: 5000, openingBalance: 0 });
  await db.put("cash_bank", { ...base, id: "mv-in", _kind: "movement", accountId: "cba_pos_drawer", type: "deposit", amount: 10000, date: "2026-12-10", memo: "POS penjualan S-IN · Tunai" });
  await db.put("cash_bank", { ...base, id: "mv-free", _kind: "movement", accountId: "cba_pos_drawer", type: "withdrawal", amount: 3000, date: "2026-12-11", memo: `Bayar utang ${NAME}` });
  await db.put("cash_bank", { ...base, id: "mv-old", _kind: "movement", accountId: "cba_pos_drawer", type: "deposit", amount: 1, date: "2026-01-05", memo: "POS lama" });
  await db.put("gl", {
    ...base,
    id: "glj_je-pos-sale-s-in",
    _kind: "journal",
    number: "JE-POS-SALE-S-IN",
    date: "2026-12-10",
    status: "posted",
    kind: "pos-sale",
    ref: "S-IN",
    memo: `[POS-SALE S-IN] Penjualan POS ${NAME}`,
    lines: [
      { id: "l1", accountId: "gla_sys_cash", debit: 10000, credit: 0, memo: NAME },
      { id: "l2", accountId: "gla_sys_sales", debit: 0, credit: 10000 },
    ],
  });
  await db.put("gl", { ...base, id: "glj_old", _kind: "journal", number: "JE-OLD", date: "2026-01-05", status: "posted", memo: "[POS-SALE S-OLD]", lines: [] });
}

/* ═══════════ A. rentang tanggal ═══════════ */
console.log("Rentang tanggal");
{
  const now = new Date("2026-12-21T05:00:00Z");
  const def = snap.resolveSnapshotRange({}, now);
  check("default = 90 hari terakhir terhadap tanggal server", def.to === "2026-12-21" && def.from === "2026-09-23", def);
  check("hanya dateTo → mundur 90 hari", JSON.stringify(snap.resolveSnapshotRange({ dateTo: "2026-03-31" }, now)) === JSON.stringify({ from: "2026-01-01", to: "2026-03-31" }));
  check("rentang eksplisit dipakai apa adanya", JSON.stringify(snap.resolveSnapshotRange({ dateFrom: FROM, dateTo: TO }, now)) === JSON.stringify({ from: FROM, to: TO }));
  check("366 hari boleh", snap.resolveSnapshotRange({ dateFrom: "2025-12-31", dateTo: "2026-12-31" }, now).from === "2025-12-31");
  check("367 hari ditolak", /terlalu panjang/.test(throws(() => snap.resolveSnapshotRange({ dateFrom: "2025-12-30", dateTo: "2026-12-31" }, now)) ?? ""));
  check("dateFrom setelah dateTo ditolak", /tidak boleh setelah/.test(throws(() => snap.resolveSnapshotRange({ dateFrom: "2026-12-20", dateTo: "2026-12-01" }, now)) ?? ""));
  for (const bad of ["2026-13-01", "2026-02-30", "01-12-2026", "2026-1-1", "kemarin"]) {
    check(`format salah ditolak: ${bad}`, throws(() => snap.resolveSnapshotRange({ dateFrom: bad }, now)) !== null && throws(() => snap.resolveSnapshotRange({ dateTo: bad }, now)) !== null);
  }
  check("bukan string ditolak", throws(() => snap.resolveSnapshotRange({ dateFrom: 20261201 }, now)) !== null);
  check("opsi tanpa includeFinanceSnapshot=true → tidak ada snapshot", snap.parseSnapshotOptions({}) === null && snap.parseSnapshotOptions({ includeFinanceSnapshot: "true" }) === null && snap.parseSnapshotOptions({ includeFinanceSnapshot: 1 }) === null && snap.parseSnapshotOptions(null) === null);
  check("tanggal tidak divalidasi bila snapshot tidak diminta", snap.parseSnapshotOptions({ dateFrom: "sembarang" }) === null);
  check("includeFinanceSnapshot=true memvalidasi rentang", throws(() => snap.parseSnapshotOptions({ includeFinanceSnapshot: true, dateFrom: "sembarang" })) !== null);
}

/* ═══════════ B. isi snapshot ═══════════ */
console.log("Isi snapshot, redaksi, pemotongan");
{
  process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "snap-unit-")), "t.db");
  const db = await createDataStore();
  await seed(db);
  const { entries, summary } = await snap.buildFinanceSnapshot(db, { from: FROM, to: TO });
  const file = entries.find((e: any) => e.name === "snapshot-keuangan.json");
  const text = String(file?.data ?? "");
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* di-check bawah */
  }
  const h = parsed?.header;
  const d = parsed?.data ?? {};
  check("berkas snapshot-keuangan.json valid JSON", Boolean(parsed && h && d));
  check("header: waktu dibuat, rentang, jumlah baris, daftar redaksi, flag terpotong", Boolean(h?.dibuat) && h?.rentangTanggal?.dari === FROM && h?.rentangTanggal?.sampai === TO && h?.terpotong === false && typeof h?.jumlahBaris === "object" && Array.isArray(h?.redaksi?.selaluDibuang) && typeof h?.redaksi?.perKoleksi?.pos_sales === "object", h && Object.keys(h));
  const ids = (name: string) => (d[name] ?? []).map((r: any) => r.id);
  check("nota: hanya dalam rentang (+ nota lama yang di-refund dalam rentang)", ids("pos_sales").includes("sale-in") && ids("pos_sales").includes("sale-old-refund") && !ids("pos_sales").includes("sale-old"), ids("pos_sales"));
  check("retur/kas laci/shift/exception di luar rentang tidak muncul", ids("pos_returns").join() === "ret-in" && ids("pos_cash_movements").join() === "cm-in" && ids("pos_shifts").join() === "sh-in" && ids("pos_exceptions").join() === "exc-late-cash-in", { r: ids("pos_returns"), c: ids("pos_cash_movements"), s: ids("pos_shifts"), e: ids("pos_exceptions") });
  check("mutasi Kas & Bank dan jurnal GL di luar rentang tidak muncul", ids("cash_bank_movements").sort().join() === "mv-free,mv-in" && ids("gl_journals").join() === "glj_je-pos-sale-s-in", { m: ids("cash_bank_movements"), g: ids("gl_journals") });
  check("master tanpa tanggal disertakan utuh (akun Kas & Bank, pengaturan POS)", ids("cash_bank_accounts").join() === "cba_pos_drawer" && ids("pos_server_settings").join() === "default");
  check("jumlahBaris di header = isi data", Object.keys(d).every((k) => h.jumlahBaris[k] === d[k].length) && h.totalBaris === summary.totalRows, h?.jumlahBaris);
  check("angka & struktur nota tetap ada (total, lines, status)", (() => {
    const s = d.pos_sales.find((r: any) => r.id === "sale-in");
    return s.total === 10000 && s.status === "completed" && s.lines?.[0]?.unitPrice === 5000 && s.lines?.[0]?.sku === "SKU1" && s.lines?.[0]?.name === undefined;
  })());
  check("pengaturan POS relevan tersedia, tanpa PIN/token", d.pos_server_settings[0].allowNegativeStock === false && d.pos_server_settings[0].cashOutApprovalThreshold === 50000 && d.pos_server_settings[0].ownerPin === undefined && d.pos_server_settings[0].adminToken === undefined);
  check("akun Kas & Bank tanpa nama/nomor rekening", d.cash_bank_accounts[0].name === undefined && d.cash_bank_accounts[0].accountNumber === undefined && d.cash_bank_accounts[0].balance === 5000);
  check("memo bebas dikosongkan, tag otomatis tetap", d.cash_bank_movements.find((r: any) => r.id === "mv-free").memo === "" && d.cash_bank_movements.find((r: any) => r.id === "mv-in").memo === "POS penjualan S-IN" && d.gl_journals[0].memo === "[POS-SALE S-IN]", { m: d.cash_bank_movements.map((r: any) => r.memo), g: d.gl_journals[0].memo });
  check("username kasir diganti kode samaran yang konsisten", (() => {
    const a = d.pos_sales.find((r: any) => r.id === "sale-in").kasirRef;
    return typeof a === "string" && /^kasir_[0-9a-f]{8}$/.test(a) && a === d.pos_shifts[0].kasirRef && a === d.pos_returns[0].kasirRef && a === d.pos_cash_movements[0].pelakuRef;
  })());
  const leaked = SECRETS.filter((s) => text.includes(s));
  check("tidak ada nama/telepon/email/alamat/NIK/PIN/token/lisensi/alasan bebas di snapshot", leaked.length === 0, leaked);
  check("username kasir asli tidak ada di snapshot", !text.includes(CASHIER_USER) && !text.includes('"owner"'));
  check("exception: jenis dan id tetap ada, teks pesan bebas tidak dibawa", d.pos_exceptions[0].type === "late-cash-movement" && d.pos_exceptions[0].movementId === "cm-in" && d.pos_exceptions[0].message === undefined, d.pos_exceptions[0]);

  // pemotongan: banyak nota, batas kecil → terpotong, tidak melempar
  for (let i = 0; i < 300; i += 1) await db.put("pos_sales", sale(`bulk-${i}`, `B-${i}`, IN));
  const small = await snap.buildFinanceSnapshot(db, { from: FROM, to: TO }, 70 * 1024);
  const smallDoc = JSON.parse(String(small.entries.find((e: any) => e.name === "snapshot-keuangan.json").data));
  check("melewati batas → dipotong per koleksi & ditandai, paket tidak gagal", small.summary.truncated === true && smallDoc.header.terpotong === true && smallDoc.header.koleksiTerpotong.includes("pos_sales") && smallDoc.data.pos_sales.length < 303 && smallDoc.data.pos_sales.length > 0, smallDoc.header.jumlahBaris);
  check("koleksi kecil tetap utuh saat nota dipotong", smallDoc.data.gl_journals.length === 1 && smallDoc.data.pos_shifts.length === 1);
  const zero = await snap.buildFinanceSnapshot(db, { from: FROM, to: TO }, 0);
  check("batas 0 byte: semua dipotong, tetap menghasilkan header", zero.summary.truncated === true && zero.entries.length === 1);
  const split = await snap.buildFinanceSnapshot(db, { from: FROM, to: TO }, 50 * 1024 * 1024, 1024);
  const splitHeader = JSON.parse(String(split.entries[0].data));
  check("ukuran besar → satu berkas per koleksi, header menunjuk berkasnya", split.entries.length > 5 && split.entries.some((e: any) => e.name === "snapshot-keuangan/pos_sales.json") && splitHeader.header.berkas.length === split.entries.length && Array.isArray(JSON.parse(String(split.entries.find((e: any) => e.name === "snapshot-keuangan/pos_sales.json").data))));
  db.close();
}

/* ═══════════ C. lewat server nyata ═══════════ */
console.log("Server: paket support dengan/tanpa snapshot");
const PORT = 25000 + Math.floor(Math.random() * 2000);
const BASE = `http://127.0.0.1:${PORT}`;
const CODE = "M" + randomBytes(6).toString("hex");

async function start(dbFile: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["dist/main.js"], {
    env: {
      ...process.env,
      PORT: String(PORT),
      REQUIRE_DEVICE_TOKEN: "true",
      PAIRING_CODE: CODE,
      DATABASE_FILE: dbFile,
      DATABASE_KIND: "sqlite",
      KIT_LOG_STDOUT: "false",
      KIT_LOG_DIR: join(dbFile, "..", "logs"),
      KIT_BACKUP_INITIAL_DELAY_MS: "-1",
      KIT_APP_VERSION: "snapshot-test",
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
async function call(method: string, path: string, token: string | null, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { "x-device-token": token } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let parsed: any = buf;
  if (!(res.headers.get("content-type") ?? "").includes("zip")) {
    const t = buf.toString("utf8");
    try {
      parsed = t ? JSON.parse(t) : null;
    } catch {
      parsed = t;
    }
  }
  return { status: res.status, body: parsed, headers: res.headers };
}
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

const dir = mkdtempSync(join(tmpdir(), "kit-snap-"));
let child: ChildProcess | null = null;
try {
  const dataDir = join(dir, "data");
  mkdirSync(dataDir, { recursive: true });
  const dbFile = join(dataDir, "kit-master.db");
  {
    process.env.DATABASE_FILE = dbFile;
    const db = await createDataStore();
    await seed(db);
    db.close();
  }
  mkdirSync(join(dataDir, "logs"), { recursive: true });
  writeFileSync(join(dataDir, "logs", "api-sidecar.log"), `x-device-token: ${TOKEN_IN_ROW}\nPAIRING_CODE=${CODE}\npelanggan ${EMAIL} ${PHONE} ${LICENSE}\n`);
  child = await start(dbFile);
  const master = (await call("POST", "/devices/pair", null, { code: CODE, name: "Master" })).body.token as string;
  const salt = randomBytes(16).toString("hex");
  const hash = pbkdf2Sync("rahasia123", Buffer.from(salt, "utf8"), 100_000, 32, "sha256").toString("hex");
  await call("POST", "/collections/auth_accounts", master, { id: "acc-owner", email: "owner@toko.id", username: "owner", name: "Pemilik", role: "owner", salt, hash });
  const ownerSess = (await call("POST", "/auth/verify", master, { login: "owner", password: "rahasia123" })).body.sessionToken as string;
  const mgr = { "x-user-session": ownerSess };
  await call("POST", "/pos/users", master, { username: "owner", name: "Pemilik", role: "owner", pin: OWNER_PIN }, mgr);
  await call("POST", "/pos/users", master, { username: "kasir1", name: "Kasir 1", role: "cashier", pin: "1111" }, mgr);
  const auth = await call("POST", "/system/auth", master, { ownerUsername: "owner", ownerPin: OWNER_PIN });
  const sys = { "x-system-token": auth.body.token as string };

  // tanpa opsi
  const plain = await call("POST", "/system/support-bundle", master, { client: { role: "master" } }, sys);
  const plainFiles = plain.status === 200 ? readZip(plain.body as Buffer) : new Map<string, string>();
  const plainAll = [...plainFiles.values()].join("\n");
  check("tanpa opsi: tidak ada snapshot-keuangan.json", plain.status === 200 && ![...plainFiles.keys()].some((n) => n.startsWith("snapshot-keuangan")), [...plainFiles.keys()]);
  check("tanpa opsi: BACA-SAYA menyatakan tidak ada database dan tidak ada data keuangan", /tidak berisi database/.test(plainFiles.get("BACA-SAYA.txt") ?? "") && /tidak berisi data keuangan/i.test(plainFiles.get("BACA-SAYA.txt") ?? ""), plainFiles.get("BACA-SAYA.txt"));
  check("tanpa opsi: data uji tidak bocor", SECRETS.every((s) => !plainAll.includes(s)) && !plainAll.includes(OWNER_PIN), SECRETS.filter((s) => plainAll.includes(s)));
  const flagOff = await call("POST", "/system/support-bundle", master, { client: { role: "master" }, includeFinanceSnapshot: false, dateFrom: FROM, dateTo: TO }, sys);
  check("includeFinanceSnapshot=false (walau ada tanggal): tanpa snapshot", flagOff.status === 200 && ![...readZip(flagOff.body as Buffer).keys()].some((n) => n.startsWith("snapshot-keuangan")));

  // dengan opsi
  const withSnap = await call("POST", "/system/support-bundle", master, { client: { role: "master" }, includeFinanceSnapshot: true, dateFrom: FROM, dateTo: TO }, sys);
  const files = withSnap.status === 200 ? readZip(withSnap.body as Buffer) : new Map<string, string>();
  const all = [...files.values()].join("\n");
  const doc = (() => {
    try {
      return JSON.parse(files.get("snapshot-keuangan.json") ?? "");
    } catch {
      return null;
    }
  })();
  check("dengan opsi: snapshot-keuangan.json ada, header benar", withSnap.status === 200 && doc?.header?.rentangTanggal?.dari === FROM && doc?.header?.rentangTanggal?.sampai === TO && doc?.header?.terpotong === false && doc?.header?.jumlahBaris?.pos_sales === 2, doc?.header && Object.keys(doc.header));
  const snapText = files.get("snapshot-keuangan.json") ?? "";
  check("dengan opsi: baris di luar rentang tidak muncul", snapText.length > 0 && ["sale-old\"", "S-OLD\"", "mv-old", "glj_old", "cm-old", "ret-old", "sh-old", "exc-old"].every((x) => !snapText.includes(x)) && snapText.includes("sale-in"), snapText.length);
  check("dengan opsi: nama, telepon, email, PIN, token yang ditanam tidak muncul di zip", SECRETS.every((s) => !all.includes(s)) && !all.includes(OWNER_PIN) && !all.includes(CASHIER_USER), SECRETS.filter((s) => all.includes(s)).concat(all.includes(CASHIER_USER) ? [CASHIER_USER] : []));
  const readme = files.get("BACA-SAYA.txt") ?? "";
  check("dengan opsi: BACA-SAYA menjelaskan isi snapshot dan redaksi data pribadi", /SNAPSHOT DATA KEUANGAN/.test(readme) && /DIREDAKSI/.test(readme) && /2026-12-01 s\/d 2026-12-20/.test(readme) && !/tidak berisi data keuangan/i.test(readme), readme);
  check("dengan opsi: tetap tanpa file database/backup", ![...files.keys()].some((n) => /\.db$/.test(n)));
  check("header x-bundle-entries memuat snapshot", /snapshot-keuangan\.json/.test(withSnap.headers.get("x-bundle-entries") ?? ""));
  const audits = ((await call("GET", "/collections/audit_logs", master)).body ?? []) as any[];
  const snapAudit = audits.find((a) => a.action === "system-support-snapshot");
  check("audit mencatat snapshot: rentang + jumlah baris, tanpa isi", Boolean(snapAudit) && snapAudit.metadata?.from === FROM && snapAudit.metadata?.to === TO && snapAudit.metadata?.totalRows === doc?.header?.totalBaris && !JSON.stringify(snapAudit).includes("S-IN"), snapAudit);

  // validasi tanggal lewat HTTP
  const bad1 = await call("POST", "/system/support-bundle", master, { includeFinanceSnapshot: true, dateFrom: "2026-12-20", dateTo: "2026-12-01" }, sys);
  const bad2 = await call("POST", "/system/support-bundle", master, { includeFinanceSnapshot: true, dateFrom: "2024-01-01", dateTo: "2026-12-01" }, sys);
  const bad3 = await call("POST", "/system/support-bundle", master, { includeFinanceSnapshot: true, dateFrom: "bukan-tanggal" }, sys);
  check("rentang terbalik / >366 hari / format salah → 400", bad1.status === 400 && bad2.status === 400 && bad3.status === 400, [bad1.status, bad2.status, bad3.status]);
  const defaulted = await call("POST", "/system/support-bundle", master, { includeFinanceSnapshot: true }, sys);
  const defDoc = JSON.parse(readZip(defaulted.body as Buffer).get("snapshot-keuangan.json") ?? "{}");
  check("tanpa tanggal → default 90 hari terakhir", defaulted.status === 200 && defDoc.header.rentangTanggal.dari < defDoc.header.rentangTanggal.sampai && defDoc.header.rentangTanggal.dari.length === 10, defDoc.header?.rentangTanggal);

  // tanpa sesi owner
  const noSys = await call("POST", "/system/support-bundle", master, { includeFinanceSnapshot: true, dateFrom: FROM, dateTo: TO });
  check("tanpa sesi owner → 401, tidak ada zip", noSys.status === 401 && !Buffer.isBuffer(noSys.body), noSys.status);
  const fakeSys = await call("POST", "/system/support-bundle", master, { includeFinanceSnapshot: true }, { "x-system-token": "palsu" });
  check("token sistem palsu → 401", fakeSys.status === 401, fakeSys.status);
  const cashierAuth = await call("POST", "/system/auth", master, { ownerUsername: "kasir1", ownerPin: "1111" });
  check("kasir tidak bisa mendapat sesi sistem (403) → tidak bisa memicu snapshot", cashierAuth.status === 403 && !cashierAuth.body?.token, cashierAuth.status);
  const noDevice = await call("POST", "/system/support-bundle", null, { includeFinanceSnapshot: true }, sys);
  check("tanpa token perangkat → 401", noDevice.status === 401, noDevice.status);
} finally {
  if (child && child.exitCode === null) {
    child.kill();
    await new Promise((r) => child!.once("exit", r));
  }
  rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${passed} lulus, ${failures.length} gagal`);
if (failures.length > 0) {
  console.log(failures.map((f) => `  - ${f}`).join("\n"));
  process.exit(1);
}
