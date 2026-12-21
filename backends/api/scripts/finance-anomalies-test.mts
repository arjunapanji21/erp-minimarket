/**
 * Detektor anomali keuangan (read-only): data bersih → 0 temuan; anomali yang disengaja terdeteksi;
 * keluaran tidak memuat nama/telepon/alamat/memo.
 */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.KIT_LOG_STDOUT = "false";
delete process.env.ALLOW_NEGATIVE_STOCK;
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { detectFinanceAnomalies } = require("../dist/system/finance-anomalies.js");
const { redactValue } = require("../dist/system/redact.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d === undefined ? "" : JSON.stringify(d).slice(0, 400))));

const now = new Date().toISOString();
const base = { version: 1, deletedAt: null, createdAt: now, updatedAt: now, originDeviceId: "seed" };
const SECRET_NAME = "Budi Santoso";
const SECRET_PHONE = "081234567890";
const SECRET_ADDR = "Jl. Rahasia 99";

async function freshDb() {
  process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "fin-anom-")), "t.db");
  return createDataStore();
}

let n = 0;
const uid = (p: string) => `${p}-${(n += 1)}`;
const journal = (db: any, saleNo: string, lines: Array<[string, number, number]>, extra: Record<string, unknown> = {}, tag = `POS-SALE ${saleNo}`) => {
  const number = `JE-${tag.toUpperCase().replace(/[^A-Z0-9]+/g, "-")}`;
  return db.put("gl", {
    ...base, id: uid("glj"), _kind: "journal", number, date: "2026-12-01", memo: `[${tag}] Penjualan POS`, status: "posted",
    lines: lines.map(([accountId, debit, credit], i) => ({ id: `l${i}`, accountId, debit, credit })), ...extra,
  });
};
const sale = (db: any, saleNo: string, extra: Record<string, unknown> = {}) =>
  db.put("pos_sales", {
    ...base, id: `sale-${saleNo}`, registerCode: "K1", saleNo, status: "completed", total: 10_000, tax: 0,
    customerName: SECRET_NAME, customerPhone: SECRET_PHONE, customerAddress: SECRET_ADDR, ...extra,
  });
const account = (db: any, id: string, balance: number, extra: Record<string, unknown> = {}) =>
  db.put("cash_bank", { ...base, id, _kind: "account", name: `Akun ${SECRET_NAME}`, type: "cash", currency: "IDR", balance, status: "active", ...extra });
const movement = (db: any, id: string, accountId: string, type: string, amount: number, memo = "Setoran") =>
  db.put("cash_bank", { ...base, id, _kind: "movement", accountId, type, amount, memo: `${memo} ${SECRET_NAME}`, date: "2026-12-01" });
const byKode = (r: any, kode: string) => r.hasil.find((x: any) => x.kode === kode);

// ───────── data bersih → nol temuan ─────────
{
  const db = await freshDb();
  await account(db, "cba_clean", 8_000, { openingBalance: 5_000 });
  await movement(db, "mv-c1", "cba_clean", "deposit", 10_000);
  await movement(db, "mv-c2", "cba_clean", "withdrawal", 7_000);
  await sale(db, "S-1");
  await journal(db, "S-1", [["gla_sys_cash", 10_000, 0], ["gla_sys_sales", 0, 10_000]]);
  await sale(db, "S-2", { status: "voided" });
  await journal(db, "S-2", [["gla_sys_cash", 10_000, 0], ["gla_sys_sales", 0, 10_000]]);
  await journal(db, "S-2", [["gla_sys_sales", 10_000, 0], ["gla_sys_cash", 0, 10_000]], {}, "POS-REFUND S-2 c1000000");
  await db.put("pos_shifts", { ...base, id: "sh-ok", status: "closed", variance: -500, ledgerIncomplete: false });
  await journal(db, "sh-ok", [["gla_sys_cash_variance", 500, 0], ["gla_sys_cash", 0, 500]], {}, "POS-SHIFT-VAR sh-ok");
  await db.put("pos_shifts", { ...base, id: "sh-zero", status: "closed", variance: 0 });
  await db.put("pos_shifts", { ...base, id: "sh-inc", status: "closed", variance: 900, ledgerIncomplete: true });
  await db.put("inventory", { ...base, id: "item-ok", name: "Barang", quantity: 5 });
  await db.put("pos_cash_movements", { ...base, id: "cm-1", shiftId: "sh-ok", kind: "cash-out", amount: 100, reason: "A", at: now });
  await db.put("pos_cash_movements", { ...base, id: "cm-2", shiftId: "sh-ok", kind: "cash-out", amount: 200, reason: "B", at: now });
  const report = await detectFinanceAnomalies(db);
  check("data bersih: 8 detektor, tanpa error", report.hasil.length === 8 && report.hasil.every((r: any) => !r.error), report.hasil.map((r: any) => r.error).filter(Boolean));
  check("data bersih: nol temuan", report.totalTemuan === 0 && report.tingkatTertinggi === "info", report.hasil.filter((r: any) => r.jumlah));
}

// ───────── anomali disengaja ─────────
{
  const db = await freshDb();
  // a. jurnal tidak seimbang
  await journal(db, "S-U", [["gla_sys_cash", 10_000, 0], ["gla_sys_sales", 0, 9_000]]);
  await sale(db, "S-U");
  // b. nota tanpa jurnal
  await sale(db, "S-NOJ");
  // c. jurnal ganda
  await sale(db, "S-DUP");
  await journal(db, "S-DUP", [["gla_sys_cash", 10_000, 0], ["gla_sys_sales", 0, 10_000]]);
  await journal(db, "S-DUP", [["gla_sys_cash", 10_000, 0], ["gla_sys_sales", 0, 10_000]]);
  // d. saldo tidak cocok (dengan saldo awal tercatat) + tanpa saldo awal
  await account(db, "cba_bad", 99_999, { openingBalance: 1_000 });
  await movement(db, "mv-b1", "cba_bad", "deposit", 5_000);
  await account(db, "cba_noopen", 3_000);
  // e. void tanpa pembalik
  await sale(db, "S-VOID", { status: "voided" });
  await journal(db, "S-VOID", [["gla_sys_cash", 10_000, 0], ["gla_sys_sales", 0, 10_000]]);
  // f. shift berselisih tanpa jurnal
  await db.put("pos_shifts", { ...base, id: "sh-bad", status: "closed", variance: -2_500 });
  // g. stok negatif (diizinkan secara default → dilewati)
  await db.put("inventory", { ...base, id: "item-neg", name: "Barang", quantity: -3 });
  // h. duplikat: dua nota dengan register+nomor sama (id beda), mutasi laci identik
  await sale(db, "S-SAMA");
  await db.put("pos_sales", { ...base, id: "sale-S-SAMA-2", registerCode: "K1", saleNo: "S-SAMA", status: "completed", total: 10_000 });
  await journal(db, "S-SAMA", [["gla_sys_cash", 10_000, 0], ["gla_sys_sales", 0, 10_000]]);
  await db.put("pos_cash_movements", { ...base, id: "cm-a", shiftId: "sh-bad", kind: "cash-out", amount: 100, reason: "X", at: "2026-12-01T00:00:00.000Z" });
  await db.put("pos_cash_movements", { ...base, id: "cm-b", shiftId: "sh-bad", kind: "cash-out", amount: 100, reason: "X", at: "2026-12-01T00:00:00.000Z" });

  const report = await detectFinanceAnomalies(db);
  const k = (kode: string) => byKode(report, kode);
  check("tanpa error detektor", report.hasil.every((r: any) => !r.error), report.hasil.map((r: any) => r.error).filter(Boolean));
  check("a: jurnal tidak seimbang terdeteksi (kritis, selisih 1000)", k("gl-tidak-seimbang").jumlah === 1 && k("gl-tidak-seimbang").tingkat === "kritis" && k("gl-tidak-seimbang").nominal === 1_000, k("gl-tidak-seimbang"));
  check("b: nota tanpa jurnal terdeteksi", k("nota-tanpa-jurnal").contoh.includes("sale-S-NOJ") && !k("nota-tanpa-jurnal").contoh.includes("sale-S-DUP"), k("nota-tanpa-jurnal"));
  check("c: jurnal penjualan ganda terdeteksi hanya untuk S-DUP", k("jurnal-penjualan-ganda").jumlah === 1 && k("jurnal-penjualan-ganda").contoh[0] === "JE-POS-SALE-S-DUP", k("jurnal-penjualan-ganda"));
  const saldo = k("saldo-kas-bank");
  check("d: saldo tidak cocok dilaporkan per akun (selisih 93999) + catatan tanpa saldo awal", saldo.jumlah === 2 && saldo.tingkat === "peringatan" && saldo.rincian.some((r: any) => r.akun === "cba_bad" && r.selisih === 93_999) && /tidak punya saldo awal/.test(saldo.catatan), saldo);
  check("e: void tanpa pembalik terdeteksi", k("void-tanpa-pembalik").contoh.includes("sale-S-VOID"), k("void-tanpa-pembalik"));
  check("f: shift berselisih tanpa jurnal terdeteksi", k("shift-selisih-tanpa-jurnal").contoh[0] === "sh-bad" && k("shift-selisih-tanpa-jurnal").nominal === 2_500, k("shift-selisih-tanpa-jurnal"));
  check("g: stok negatif dilewati bila stok minus diizinkan", k("stok-negatif").dilewati === true && k("stok-negatif").jumlah === 0, k("stok-negatif"));
  check("h: nota dan mutasi laci ganda terdeteksi", k("duplikat").jumlah === 4 && k("duplikat").rincian[0].notaGanda === 1 && k("duplikat").rincian[0].mutasiLaciGanda === 1, k("duplikat"));
  check("contoh dibatasi 20", report.hasil.every((r: any) => r.contoh.length <= 20));

  // g. stok negatif aktif bila dimatikan lewat pengaturan POS
  await db.put("pos_server_settings", { ...base, id: "default", allowNegativeStock: false });
  const strict = await detectFinanceAnomalies(db);
  check("g: stok negatif terdeteksi bila stok minus dimatikan", byKode(strict, "stok-negatif").jumlah === 1 && byKode(strict, "stok-negatif").contoh[0] === "item-neg", byKode(strict, "stok-negatif"));

  // keluaran aman: tanpa nama/telepon/alamat/memo, juga setelah disaring paket support
  const out = JSON.stringify(redactValue(strict));
  check("keluaran tanpa nama/telepon/alamat/memo pelanggan", ![SECRET_NAME, SECRET_PHONE, SECRET_ADDR, "Penjualan POS", "Setoran"].some((s) => out.includes(s)), out.slice(0, 300));

  // read-only: tidak ada penulisan
  const before = await db.latestCursor();
  await detectFinanceAnomalies(db);
  check("read-only: sync_log tidak bertambah", (await db.latestCursor()) === before);
}

// ───────── detektor gagal → hanya detektor itu yang error ─────────
{
  const db = await freshDb();
  const broken = Object.create(db);
  broken.find = async (collection: string, ...rest: unknown[]) => {
    if (collection === "pos_shifts") throw new Error("boom");
    return db.find(collection, ...rest);
  };
  const report = await detectFinanceAnomalies(broken);
  const errs = report.hasil.filter((r: any) => r.error);
  check("kegagalan satu koleksi tidak menggagalkan seluruh laporan", errs.length === 1 && errs[0].kode === "shift-selisih-tanpa-jurnal" && report.hasil.length === 8, errs);
}

if (failures.length) {
  console.log(`\n${failures.length} gagal, ${passed} lulus: ${failures.join("; ")}`);
  process.exit(1);
}
console.log(`finance-anomalies-test: ${passed} pemeriksaan lulus`);
process.exit(0);
