/** Kas keluar dengan tujuan setor/transfer ke rekening bank pemilik (PR-H). */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "cash-transfer-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { PosService } = require("../dist/pos/pos.service.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));

const db = await createDataStore();
const pos = new PosService(db, {});
const now = new Date().toISOString();
const base = { version: 1, deletedAt: null, createdAt: now, updatedAt: now, originDeviceId: "seed" };

const master = { id: "pm", name: "PC master", role: "master", registerCode: null };
const owner = { accountId: "acc-owner", role: "owner" };
const cashier = { id: "dev-k1", name: "Kasir 1", role: "slave", registerCode: "K1" };
await db.addDevice(cashier.id, cashier.name, "hash-k1");
await db.put("_device_meta", { ...base, id: cashier.id, role: "slave", registerCode: "K1" });

let shiftN = 0;
async function addShift(openingCash = 500_000): Promise<string> {
  shiftN += 1;
  const id = `sh-${shiftN}`;
  await db.put("pos_shifts", { ...base, id, registerCode: "K1", deviceId: cashier.id, cashierUsername: "kasir", cashierName: "Kasir", openingCash, status: "open", openedAt: now });
  return id;
}
async function status(fn: () => Promise<unknown>): Promise<number | "ok"> {
  try {
    await fn();
    return "ok";
  } catch (error) {
    return (error as { getStatus?: () => number }).getStatus?.() ?? 500;
  }
}
const BANK = { kind: "bank", accountId: "cba_bca", accountLabel: "BCA pemilik (dikirim kasir)" };

// 1) Tanpa daftar izin: tujuan ditolak 400; kas keluar biasa tetap jalan.
const s1 = await addShift();
check("no allowlist → destination 400", (await status(() => pos.recordCashMovement(cashier, s1, { id: "t-0", kind: "cash-out", amount: 100_000, reason: "Setor", destination: BANK }))) === 400);
check("rejected transfer wrote nothing", !(await db.get("pos_cash_movements", "t-0")));
check("plain cash-out unaffected", (await status(() => pos.recordCashMovement(cashier, s1, { id: "p-0", kind: "cash-out", amount: 10_000, reason: "Bayar kurir" }))) === "ok");
const settings0 = await pos.settings();
check("default allowlist empty", Array.isArray(settings0.cashOutTransferAccounts) && settings0.cashOutTransferAccounts.length === 0, settings0);

// 2) Daftar izin hanya lewat master + owner/admin.
check("cashier device cannot set list → 403", (await status(() => pos.updateSettings(cashier, { cashOutTransferAccounts: [{ accountId: "cba_bca", label: "BCA" }] }, owner))) === 403);
check("master without owner session → 403", (await status(() => pos.updateSettings(master, { cashOutTransferAccounts: [{ accountId: "cba_bca", label: "BCA" }] }, { accountId: "a", role: "cashier" }))) === 403);
check("non-array list → 400", (await status(() => pos.updateSettings(master, { cashOutTransferAccounts: "cba_bca" }, owner))) === 400);
check("entry without accountId → 400", (await status(() => pos.updateSettings(master, { cashOutTransferAccounts: [{ label: "x" }] }, owner))) === 400);
const saved = await pos.updateSettings(master, { cashOutTransferAccounts: [{ accountId: "cba_bca", label: "BCA 123" }, { accountId: "cba_bca", label: "dobel" }, { accountId: "cba_bri", label: "BRI 456" }] }, owner);
check("list saved + deduped by accountId", saved.cashOutTransferAccounts.length === 2 && saved.cashOutTransferAccounts[0].label === "BCA 123", saved.cashOutTransferAccounts);
const audits = (await db.all("audit_logs")).filter((a: { action?: string }) => a.action === "settings-change");
check("allowlist change audited", audits.some((a: { details?: string }) => String(a.details).includes("cashOutTransferAccounts")), audits.length);

// 3) Rekening di luar daftar ditolak; di dalam daftar tersimpan dengan label resmi.
const s2 = await addShift();
check("account not in list → 400", (await status(() => pos.recordCashMovement(cashier, s2, { id: "t-x", kind: "cash-out", amount: 50_000, reason: "Setor", destination: { kind: "bank", accountId: "cba_lain", accountLabel: "Bebas" } }))) === 400);
check("destination.kind ≠ bank → 400", (await status(() => pos.recordCashMovement(cashier, s2, { id: "t-k", kind: "cash-out", amount: 50_000, reason: "Setor", destination: { kind: "cash", accountId: "cba_bca" } }))) === 400);
check("cash-in with destination → 400", (await status(() => pos.recordCashMovement(cashier, s2, { id: "t-in", kind: "cash-in", amount: 50_000, reason: "Setor", destination: BANK }))) === 400);
const t1 = await pos.recordCashMovement(cashier, s2, { id: "t-1", kind: "cash-out", amount: 200_000, reason: "Setor ke BCA 123", destination: BANK });
check("transfer accepted, kind stays cash-out", t1.kind === "cash-out" && t1.amount === 200_000, t1);
check("destination stored with owner's label", t1.destination?.accountId === "cba_bca" && t1.destination?.kind === "bank" && t1.destination?.accountLabel === "BCA 123", t1.destination);
const stored = await db.get("pos_cash_movements", "t-1");
check("destination persisted in pos_cash_movements", stored?.destination?.accountId === "cba_bca" && stored.destination.accountLabel === "BCA 123", stored);

// 4) Dedup per id: kiriman ulang tidak menulis dua kali; isi berbeda → 409.
const t1b = await pos.recordCashMovement(cashier, s2, { id: "t-1", kind: "cash-out", amount: 200_000, reason: "Setor ke BCA 123", destination: BANK });
check("replay same id → same row", t1b.id === "t-1" && t1b.serverReceivedAt === t1.serverReceivedAt);
check("one row for the id", (await db.all("pos_cash_movements")).filter((r: { id?: string }) => r.id === "t-1").length === 1);
check("same id, other account → 409", (await status(() => pos.recordCashMovement(cashier, s2, { id: "t-1", kind: "cash-out", amount: 200_000, reason: "x", destination: { kind: "bank", accountId: "cba_bri" } }))) === 409);
check("same id, no destination → 409", (await status(() => pos.recordCashMovement(cashier, s2, { id: "t-1", kind: "cash-out", amount: 200_000, reason: "x" }))) === 409);
check("stored row untouched after conflicts", (await db.get("pos_cash_movements", "t-1"))?.destination?.accountId === "cba_bca");
// Daftar diubah sesudahnya: retry id yang sama tetap idempoten (dedup sebelum validasi).
await pos.updateSettings(master, { cashOutTransferAccounts: [{ accountId: "cba_bri", label: "BRI 456" }] }, owner);
check("replay after allowlist change still idempotent", (await status(() => pos.recordCashMovement(cashier, s2, { id: "t-1", kind: "cash-out", amount: 200_000, reason: "Setor ke BCA 123", destination: BANK }))) === "ok");
check("old account now rejected for new movement", (await status(() => pos.recordCashMovement(cashier, s2, { id: "t-2", kind: "cash-out", amount: 10_000, reason: "Setor", destination: BANK }))) === 400);
await pos.updateSettings(master, { cashOutTransferAccounts: [{ accountId: "cba_bca", label: "BCA 123" }] }, owner);

// 5) Ekspektasi kas shift sama persis dengan kas keluar biasa (rumus tidak berubah).
const sA = await addShift(1_000_000);
const sB = await addShift(1_000_000);
await pos.recordCashMovement(cashier, sA, { id: "a-out", kind: "cash-out", amount: 300_000, reason: "Setor ke BCA 123", destination: BANK });
await pos.recordCashMovement(cashier, sB, { id: "b-out", kind: "cash-out", amount: 300_000, reason: "Bayar supplier" });
const eA = await pos.serverExpectedCash(await db.get("pos_shifts", sA));
const eB = await pos.serverExpectedCash(await db.get("pos_shifts", sB));
check("transfer counts as cash-out in expected cash", eA.cashOut === 300_000 && eA.expectedCash === 700_000, eA);
check("expected cash identical to plain cash-out", eA.expectedCash === eB.expectedCash && eA.cashOut === eB.cashOut, { eA, eB });
const closed = await pos.closeShift(cashier, sA, { countedCash: 700_000, expectedCash: 700_000, variance: 0, closedByUsername: "kasir" });
check("close shift with transfer → variance 0", closed.status === "closed" && Number(closed.variance ?? 0) === 0, { status: closed.status, variance: closed.variance });

check("shift report lists transfer breakdown", eA.cashOutTransfers.length === 1 && eA.cashOutTransfers[0].accountId === "cba_bca" && eA.cashOutTransfers[0].amount === 300_000 && eA.cashOutTransfers[0].label === "BCA 123", eA.cashOutTransfers);
check("plain shift has no breakdown", eB.cashOutTransfers.length === 0);
check("closed shift stores transfer breakdown", closed.serverCashOutTransfers?.[0]?.amount === 300_000 && closed.serverCashOut === 300_000, closed.serverCashOutTransfers);
check("plain closed shift has no serverCashOutTransfers", !("serverCashOutTransfers" in (await pos.closeShift(cashier, sB, { countedCash: 700_000, expectedCash: 700_000, variance: 0, closedByUsername: "kasir" }))));

// 6) Ambang PIN supervisor sama dengan kas keluar biasa (tidak ada aturan baru).
await pos.updateSettings(master, { cashOutApprovalThreshold: 100_000 }, owner);
const s3 = await addShift(1_000_000);
check("transfer above PIN threshold w/o approval → 403", (await status(() => pos.recordCashMovement(cashier, s3, { id: "t-big", kind: "cash-out", amount: 150_000, reason: "Setor", destination: BANK }))) === 403);
check("plain cash-out above threshold → 403 too", (await status(() => pos.recordCashMovement(cashier, s3, { id: "p-big", kind: "cash-out", amount: 150_000, reason: "Bayar" }))) === 403);
check("transfer under threshold → ok", (await status(() => pos.recordCashMovement(cashier, s3, { id: "t-small", kind: "cash-out", amount: 90_000, reason: "Setor", destination: BANK }))) === "ok");
check("no rows for rejected-approval transfer", !(await db.get("pos_cash_movements", "t-big")));

console.log(`cash-transfer: ${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
process.exit(0);
