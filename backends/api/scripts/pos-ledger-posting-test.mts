/**
 * ADR-018 step 2: server-side POS → Kas & Bank + Buku Besar posting behind POS_SERVER_LEDGER_POSTING.
 * Switch OFF = nothing written; ON = journals/movements in the same transaction as the POS event,
 * idempotent, never rejecting a paid receipt because of finance configuration.
 */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "pos-ledger-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
delete process.env.POS_SERVER_LEDGER_POSTING;
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { PosService } = require("../dist/pos/pos.service.js");
const rules = require("../dist/finance/pos-posting-rules.js");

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

for (const [id, price] of [["a", 10_000], ["b", 5_000]] as const) {
  await db.put("inventory", { ...base, id: `item-${id}`, name: `Item ${id}`, sku: id.toUpperCase(), unit: "pcs", sellPrice: price, quantity: 500 });
}
// Finance master data the master UI normally syncs: Kas & Bank accounts + standard GL accounts + tax settings.
const putCb = (id: string, name: string, type: "cash" | "bank", status = "active", extra: object = {}) =>
  db.put("cash_bank", { ...base, id, _kind: "account", name, type, currency: "IDR", balance: 0, status, ...extra });
await putCb("cba_pos_drawer", "Kas Laci POS", "cash", "active", { accountRef: "POS-CASH" });
await putCb("cba_bca", "BCA 123", "bank");
const GL_IDS = ["cash", "bank", "sales", "vat_out", "cogs", "inventory", "equity", "cash_variance", "other_expense"].map((k) => rules.DEFAULT_GL_ACCOUNTS[k]);
for (const id of GL_IDS) await db.put("gl", { ...base, id, _kind: "account", code: id, name: id, type: "asset", status: "active" });
await db.put("tax_settings", { ...base, id: "tax", pkp: false });

let shiftN = 0;
async function addShift(deviceId = cashier.id, openingCash = 500_000): Promise<string> {
  shiftN += 1;
  const id = `sh-${shiftN}`;
  await db.put("pos_shifts", { ...base, id, registerCode: "K1", deviceId, cashierUsername: "kasir", cashierName: "Kasir", openingCash, status: "open", openedAt: now });
  return id;
}
let saleN = 0;
function saleInput(shiftId: string, extra: Record<string, unknown> = {}, lines?: unknown[], total = 15_000) {
  saleN += 1;
  return {
    id: `sale-${saleN}`, registerCode: "K1", saleNo: `S-${saleN}`, shiftId, status: "completed", completedAt: now,
    cashierUsername: "kasir", cashierName: "Kasir", paymentMethod: "cash", tendered: total, total, tax: 0,
    promoDiscount: 0, pointsRedeemValue: 0, discount: 0,
    lines: lines ?? [
      { productId: "item-a", sku: "A", name: "Item a", unit: "pcs", quantity: 1, unitPrice: 10_000, lineTotal: 10_000 },
      { productId: "item-b", sku: "B", name: "Item b", unit: "pcs", quantity: 1, unitPrice: 5_000, lineTotal: 5_000 },
    ],
    ...extra,
  };
}
const journals = async () => (await db.find("gl", { _kind: "journal" })) as any[];
const movements = async () => (await db.find("cash_bank", { _kind: "movement" })) as any[];
const pendings = async () => ((await db.find("pos_exceptions")) as any[]).filter((e) => e.type === "finance-posting-pending");
const imbalance = (j: any) => j.lines.reduce((s: number, l: any) => s + l.debit - l.credit, 0);
const glChanges = async () =>
  (await db.changesSince(0, undefined, 5000, ["gl", "cash_bank"])).rows.filter((r: any) => {
    const kind = JSON.parse(r.payload)?._kind;
    return kind === "journal" || kind === "movement";
  });
async function fails(fn: () => Promise<unknown>): Promise<boolean> {
  try { await fn(); return false; } catch { return true; }
}

// ───────── 1) switch OFF: nothing is written, whatever the POS does ─────────
const off = await addShift();
saleN = 500;
const offSale = await pos.submitSale(cashier, saleInput(off));
await pos.updateSaleStatus(master, offSale.id, "voided");
await pos.recordCashMovement(cashier, off, { id: "off-in", kind: "cash-in", amount: 50_000, reason: "Modal" });
await pos.closeShift(cashier, off, { countedCash: 400_000, closedByUsername: "kasir" });
check("OFF: no journal", (await journals()).length === 0);
check("OFF: no movement", (await movements()).length === 0);
check("OFF: no pending exception", (await pendings()).length === 0);
check("OFF: nothing logged to sync_log", (await glChanges()).length === 0);
check("OFF: pos writes still happen", !!(await db.get("pos_sales", offSale.id)) && !!(await db.get("pos_cash_movements", "off-in")));

// ───────── 2) switch ON ─────────
process.env.POS_SERVER_LEDGER_POSTING = "true";
const sh = await addShift();
saleN = 0;

// 2a) slave (non-master) sale: 1 balanced journal + 1 movement; same id again adds nothing
const s1 = saleInput(sh);
const stored1 = await pos.submitSale(cashier, s1);
let js = await journals();
let ms = await movements();
check("slave sale: 1 journal", js.length === 1, js.map((j) => j.number));
check("slave sale: 1 movement", ms.length === 1, ms.map((m) => m.memo));
check("slave sale: journal balanced + deterministic", js[0]?.id === "glj_je-pos-sale-s-1" && js[0]?.number === "JE-POS-SALE-S-1" && imbalance(js[0]) === 0 && js[0]?.memo.startsWith("[POS-SALE S-1]"), js[0]);
check("slave sale: journal date is the sale's business day", /^\d{4}-\d{2}-\d{2}$/.test(js[0]?.date), js[0]?.date);
check("slave sale: movement is a drawer deposit", ms[0]?.accountId === "cba_pos_drawer" && ms[0]?.type === "deposit" && ms[0]?.amount === 15_000 && ms[0]?.id === "cbm_pos-sale-s-1", ms[0]);
check("slave sale: written with sync log", (await glChanges()).length === 2, await glChanges());
check("slave sale: no balance mutation (step 3)", (await db.get("cash_bank", "cba_pos_drawer")).balance === 0);
await pos.submitSale(cashier, s1);
check("resend same id: no new journal/movement", (await journals()).length === 1 && (await movements()).length === 1);
check("resend same id: no new exception", (await pendings()).length === 0);

// 2b) bank sale posts to the bank GL account + a bank movement
const bankSale = await pos.submitSale(cashier, saleInput(sh, { paymentMethod: "card", paymentAccountId: "cba_bca" }));
js = await journals();
const bankJ = js.find((j) => j.number === "JE-POS-SALE-S-2");
check("bank sale: debits gla_sys_bank", !!bankJ && bankJ.lines.some((l: any) => l.accountId === "gla_sys_bank" && l.debit === 15_000), bankJ);
check("bank sale: movement on cba_bca", (await movements()).some((m) => m.id === "cbm_pos-sale-s-2" && m.accountId === "cba_bca"));

// 2c) void: cumulative refund journal + refund withdrawal; void again adds nothing
await pos.updateSaleStatus(master, bankSale.id, "voided");
js = await journals();
const refundJ = js.filter((j) => String(j.memo).startsWith("[POS-REFUND S-2"));
check("void: one refund journal for the full amount", refundJ.length === 1 && refundJ[0].lines.some((l: any) => l.credit === 15_000) && imbalance(refundJ[0]) === 0, refundJ);
check("void: refund withdrawal recorded", (await movements()).filter((m) => m.type === "withdrawal" && String(m.memo).startsWith("POS retur/refund S-2")).length === 1);
const countAfterVoid = [(await journals()).length, (await movements()).length];
await pos.updateSaleStatus(master, bankSale.id, "voided");
check("void twice: idempotent", (await journals()).length === countAfterVoid[0] && (await movements()).length === countAfterVoid[1]);

// 2d) two cumulative partial returns, then the rest
const lines3 = [
  { productId: "item-a", sku: "A", name: "Item a", unit: "pcs", quantity: 2, unitPrice: 10_000, lineTotal: 20_000 },
  { productId: "item-b", sku: "B", name: "Item b", unit: "pcs", quantity: 2, unitPrice: 5_000, lineTotal: 10_000 },
];
const sale3 = await pos.submitSale(cashier, saleInput(sh, {}, lines3, 30_000));
const refunds3 = async () => (await journals()).filter((j) => String(j.memo).startsWith(`[POS-REFUND ${sale3.saleNo}`));
await pos.returnSaleLines(cashier, sale3.id, { id: "ret-a", lines: [{ lineIndex: 0, quantity: 1 }], reason: "rusak", refundShiftId: sh });
let r3 = await refunds3();
check("return #1: refund journal for 10.000", r3.length === 1 && r3[0].lines.some((l: any) => l.credit === 10_000), r3);
await pos.returnSaleLines(cashier, sale3.id, { id: "ret-b", lines: [{ lineIndex: 1, quantity: 1 }], reason: "rusak", refundShiftId: sh });
r3 = await refunds3();
const credits = r3.map((j) => j.lines.reduce((s: number, l: any) => s + l.credit, 0)).sort((a, b) => a - b);
check("return #2: cumulative delta 5.000 as a second journal", r3.length === 2 && credits[0] === 5_000 && credits[1] === 10_000, credits);
check("returns: cash withdrawals add up to the returned amount", (await movements()).filter((m) => m.type === "withdrawal" && String(m.memo).startsWith(`POS retur/refund ${sale3.saleNo}`)).reduce((s, m) => s + m.amount, 0) === 15_000);
const before3 = [(await journals()).length, (await movements()).length];
await pos.returnSaleLines(cashier, sale3.id, { id: "ret-b", lines: [{ lineIndex: 1, quantity: 1 }], reason: "rusak", refundShiftId: sh });
check("return replay (same return id): nothing added", (await journals()).length === before3[0] && (await movements()).length === before3[1]);
await pos.returnSaleLines(cashier, sale3.id, { id: "ret-c", lines: [{ lineIndex: 0, quantity: 1 }, { lineIndex: 1, quantity: 1 }], reason: "sisa", refundShiftId: sh });
r3 = await refunds3();
check("return #3 (rest): total refunded = sale total", r3.reduce((s, j) => s + j.lines.reduce((x: number, l: any) => x + l.credit, 0), 0) === 30_000, r3.length);
check("all journals balanced + unique ids/numbers", (await journals()).every((j) => imbalance(j) === 0) && new Set((await journals()).map((j) => j.id)).size === (await journals()).length);

// 2e) cash-in / cash-out / transfer to a bank account
await pos.updateSettings(master, { cashOutTransferAccounts: [{ accountId: "cba_bca", label: "BCA 123" }] }, owner);
await pos.recordCashMovement(cashier, sh, { id: "m-in", kind: "cash-in", amount: 20_000, reason: "Tambah modal" });
await pos.recordCashMovement(cashier, sh, { id: "m-out", kind: "cash-out", amount: 10_000, reason: "Bayar kurir" });
await pos.recordCashMovement(cashier, sh, { id: "m-trf", kind: "cash-out", amount: 100_000, reason: "Setor", destination: { kind: "bank", accountId: "cba_bca", accountLabel: "x" } });
js = await journals();
ms = await movements();
const j = (n: string) => js.find((x) => x.number === n);
check("cash-in: Dr Kas / Cr Modal", !!j("JE-POS-CASH-IN-M-IN") && j("JE-POS-CASH-IN-M-IN").lines.some((l: any) => l.accountId === "gla_sys_cash" && l.debit === 20_000), j("JE-POS-CASH-IN-M-IN"));
check("cash-out: Dr Beban Lain / Cr Kas", !!j("JE-POS-CASH-OUT-M-OUT") && j("JE-POS-CASH-OUT-M-OUT").lines.some((l: any) => l.accountId === "gla_sys_other_expense" && l.debit === 10_000));
const trf = j("JE-POS-CASH-TRF-M-TRF");
check("transfer: Dr Bank / Cr Kas (not an expense)", !!trf && trf.lines.some((l: any) => l.accountId === "gla_sys_bank" && l.debit === 100_000) && trf.lines.some((l: any) => l.accountId === "gla_sys_cash" && l.credit === 100_000) && !trf.lines.some((l: any) => l.accountId === "gla_sys_other_expense"), trf);
check("transfer: out + in movements on drawer and bank", ms.some((m) => m.type === "transfer_out" && m.accountId === "cba_pos_drawer" && m.counterpartyAccountId === "cba_bca" && m.amount === 100_000) && ms.some((m) => m.type === "transfer_in" && m.accountId === "cba_bca" && m.amount === 100_000));
const beforeCash = [js.length, ms.length];
await pos.recordCashMovement(cashier, sh, { id: "m-trf", kind: "cash-out", amount: 100_000, reason: "Setor", destination: { kind: "bank", accountId: "cba_bca", accountLabel: "x" } });
check("cash movement resend: nothing added", (await journals()).length === beforeCash[0] && (await movements()).length === beforeCash[1]);

// 2f) shift variance
await pos.closeShift(cashier, sh, { countedCash: 100_000, closedByUsername: "kasir" });
const closedShift = await db.get("pos_shifts", sh);
const varJ = (await journals()).find((x) => x.number === `JE-POS-SHIFT-VAR-${sh.toUpperCase()}`);
check("shift variance: shift closed with a variance", Number(closedShift.variance) !== 0, closedShift.variance);
check("shift variance: balanced journal on Selisih Kas", !!varJ && imbalance(varJ) === 0 && varJ.lines.some((l: any) => l.accountId === "gla_sys_cash_variance"), varJ);
check("shift variance: cash adjustment movement", (await movements()).some((m) => String(m.memo).includes(`pos-shift-var:${sh}`) && m.amount === Math.abs(Number(closedShift.variance))));

// 2g) old UI journal (random id, same number) + UI movement are skipped, not posted twice
const sh2 = await addShift();
await db.put("gl", { ...base, id: "glj_8f3c-random", _kind: "journal", number: "JE-POS-SALE-S-9", date: "2026-12-20", memo: "[POS-SALE S-9] Penjualan POS", status: "posted", lines: [{ id: "l1", accountId: "gla_sys_cash", debit: 15_000, credit: 0 }, { id: "l2", accountId: "gla_sys_sales", debit: 0, credit: 15_000 }] });
await db.put("cash_bank", { ...base, id: "cbm_random-ui", _kind: "movement", accountId: "cba_pos_drawer", type: "deposit", amount: 15_000, memo: "POS penjualan S-9 · Kas Laci POS", date: "2026-12-20" });
saleN = 8;
const countsBefore = [(await journals()).length, (await movements()).length];
await pos.submitSale(cashier, saleInput(sh2));
check("old UI journal (random id, same number): skipped", (await journals()).filter((x) => x.number === "JE-POS-SALE-S-9").length === 1 && (await journals()).length === countsBefore[0], (await journals()).filter((x) => x.number === "JE-POS-SALE-S-9").length);
check("old UI movement: skipped", (await movements()).length === countsBefore[1]);
check("old UI sale: still stored", !!(await db.get("pos_sales", "sale-9")));

// ───────── 3) planner error: receipt kept + finance-posting-pending ─────────
const sh3 = await addShift();
const closedAccounts = ["cba_pos_drawer", "cba_bca"];
for (const id of closedAccounts) await db.put("cash_bank", { ...(await db.get("cash_bank", id)), status: "closed" });
const jBefore = (await journals()).length;
const mBefore = (await movements()).length;
const noAcc = await pos.submitSale(cashier, saleInput(sh3));
check("no active account: receipt still stored", !!(await db.get("pos_sales", noAcc.id)) && (await db.get("pos_sales", noAcc.id)).status === "completed");
check("no active account: nothing posted", (await journals()).length === jBefore && (await movements()).length === mBefore);
const pend = await pendings();
check("no active account: finance-posting-pending recorded", pend.length === 1 && pend[0].ref === noAcc.saleNo && pend[0].status === "open" && /akun/i.test(String(pend[0].message)), pend);
for (const id of closedAccounts) await db.put("cash_bank", { ...(await db.get("cash_bank", id)), status: "active" });
// missing GL account: also a pending exception, not a rejected receipt
const salesAcc = await db.get("gl", "gla_sys_sales");
await db.put("gl", { ...salesAcc, deletedAt: now });
const noGl = await pos.submitSale(cashier, saleInput(sh3));
check("missing GL account: receipt stored, nothing posted", !!(await db.get("pos_sales", noGl.id)) && (await journals()).length === jBefore);
check("missing GL account: second pending exception", (await pendings()).length === 2 && /gla_sys_sales/.test(String((await pendings()).find((e) => e.ref === noGl.saleNo)?.message)));
await db.put("gl", { ...salesAcc, deletedAt: null });

// ───────── 4) I/O failure while writing the journal rolls the receipt back ─────────
const sh4 = await addShift();
const stockBefore = Number((await db.get("inventory", "item-a")).quantity);
const original = db.putWithChange.bind(db);
db.putWithChange = async (collection: string, entity: any, change: unknown) => {
  if (collection === "gl" && entity._kind === "journal") throw new Error("simulated disk error");
  return original(collection, entity, change);
};
const rollbackSale = saleInput(sh4);
const failed = await fails(() => pos.submitSale(cashier, rollbackSale));
db.putWithChange = original;
check("journal write error: submitSale throws", failed);
check("journal write error: receipt rolled back", !(await db.get("pos_sales", rollbackSale.id)));
check("journal write error: stock rolled back", Number((await db.get("inventory", "item-a")).quantity) === stockBefore);
check("journal write error: no movement left behind", !(await db.get("cash_bank", `cbm_pos-sale-${rollbackSale.saleNo.toLowerCase()}`)));
const retry = await pos.submitSale(cashier, rollbackSale);
check("after the error a retry posts normally", !!(await db.get("pos_sales", retry.id)) && !!(await db.get("gl", `glj_je-pos-sale-${rollbackSale.saleNo.toLowerCase()}`)));

// ───────── 4b) refund memo prefix: "R-10" must not count for "R-1" ─────────
{
  const poster = require("../dist/finance/pos-ledger-poster.js");
  // Another receipt (R-10) already has a 5.000 cash refund withdrawal in Kas & Bank.
  await db.put("cash_bank", { ...base, id: "cbm_other_r10", _kind: "movement", accountId: "cba_pos_drawer", type: "withdrawal", amount: 5_000, memo: "POS retur/refund R-10", date: now.slice(0, 10) });
  const deps = { db, save: (c: string, r: any) => db.put(c, r), originDeviceId: "pm", digits: 0 };
  const r1 = { id: "sale-r1", saleNo: "R-1", status: "voided", total: 15_000, tax: 0, paymentMethod: "cash", completedAt: now, statusUpdatedAt: now, updatedAt: now, lines: [] };
  await poster.postSaleToLedger(deps, r1);
  const r1Refunds = (await movements()).filter((m) => m.type === "withdrawal" && m.memo === "POS retur/refund R-1");
  check("refund prefix: R-1 gets its own full 15.000 withdrawal (R-10's 5.000 not counted)", r1Refunds.length === 1 && r1Refunds[0].amount === 15_000, r1Refunds.map((m) => m.amount));
  await poster.postSaleToLedger(deps, r1);
  const again = (await movements()).filter((m) => m.type === "withdrawal" && m.memo === "POS retur/refund R-1");
  check("refund prefix: re-posting R-1 stays idempotent", again.length === 1 && again[0].amount === 15_000, again.map((m) => m.amount));
}

// ───────── 5) switch OFF again: back to no writes ─────────
process.env.POS_SERVER_LEDGER_POSTING = "false";
const jOff = (await journals()).length;
const sh5 = await addShift();
await pos.submitSale(cashier, saleInput(sh5));
await pos.recordCashMovement(cashier, sh5, { id: "off-out", kind: "cash-out", amount: 1_000, reason: "Parkir" });
check("switched OFF again: nothing posted", (await journals()).length === jOff);
check("default (unset) is OFF", (() => { delete process.env.POS_SERVER_LEDGER_POSTING; return require("../dist/finance/pos-ledger-poster.js").posLedgerPostingEnabled() === false; })());

if (failures.length) {
  console.log(`pos-ledger-posting: ${failures.length} failed`);
  process.exit(1);
}
console.log(`pos-ledger-posting: ${passed} checks passed`);
process.exit(0);
