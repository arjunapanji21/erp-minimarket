/**
 * Cash returns reduce omzet and the drawer of the shift open at return time:
 * - a return that reaches the master after its shift closed is accepted (no 409 dead letter), stays
 *   on that shift (stored figures untouched) and is flagged;
 * - a shift id the master does not know falls back to the shift open on the paying PC;
 * - no open shift at all → no drawer, flagged on Pengecualian POS;
 * - repair of returns stored without a drawer before this rule: idempotent, closed shifts untouched.
 */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "return-drawer-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { PosService } = require("../dist/pos/pos.service.js");
const { applyReturnDrawerRepair, planReturnDrawerRepair } = require("../dist/system/return-drawer-repair.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));

const db = await createDataStore();
const pos = new PosService(db, {});
const device = { id: "dev-master", name: "Master", role: "master", registerCode: "K1" };
const t0 = Date.now();
const iso = (offsetMin: number) => new Date(t0 + offsetMin * 60_000).toISOString();
const base = { version: 1, deletedAt: null, createdAt: iso(-600), updatedAt: iso(-600), originDeviceId: device.id };
const exceptions = async () => (await db.find("pos_exceptions", {})) as Array<Record<string, any>>;

// ---- repair of records stored before the rule (legacy data, written directly)
await db.put("pos_shifts", { ...base, id: "sh-open-x", registerCode: "K2", deviceId: "dev-x", cashierUsername: "kasir2", openingCash: 100_000, status: "open", openedAt: iso(-120) });
await db.put("pos_shifts", {
  ...base, id: "sh-closed-y", registerCode: "K3", deviceId: "dev-y", cashierUsername: "kasir3", openingCash: 100_000, status: "closed",
  openedAt: iso(-300), closedAt: iso(-200), expectedCash: 100_000, countedCash: 95_000, variance: -5_000,
});
const legacyReturn = (id: string, deviceId: string, at: string, amount: number) => ({
  ...base, id, createdAt: at, updatedAt: at, saleId: `sale-of-${id}`, saleNo: `S-${id}`, shiftId: null, deviceId,
  paymentMethod: "cash", refundMethod: "cash", amount, lines: [],
});
await db.put("pos_returns", legacyReturn("r-open", "dev-x", iso(-60), 7_000));
await db.put("pos_returns", legacyReturn("r-closed", "dev-y", iso(-250), 5_000));
await db.put("pos_returns", legacyReturn("r-none", "dev-z", iso(-60), 2_000));
await db.put("pos_returns", { ...legacyReturn("r-card", "dev-x", iso(-60), 9_000), paymentMethod: "card", refundMethod: "original" });
await db.put("pos_sales", {
  ...base, id: "legacy-refund", saleNo: "S-LR", registerCode: "K9", shiftId: "sh-gone", status: "refunded", paymentMethod: "cash",
  total: 3_000, subtotal: 3_000, lines: [], refundedInShiftId: null, statusUpdatedAt: iso(-30), statusUpdatedByDeviceId: "dev-x",
});

const plan = await planReturnDrawerRepair(db);
check("plan: 4 cash refunds without drawer (card refund ignored)", plan.candidates === 4 && plan.amount === 17_000, plan);
check("plan: 2 to an open shift, 1 to a closed shift, 1 unresolved", plan.toOpenShift === 2 && plan.toClosedShift === 1 && plan.unresolved === 1, plan);
const openBefore = (await pos.shiftSummary("sh-open-x")).expectedCash;

const first = await applyReturnDrawerRepair(db);
check("apply: linked 3, 1 adjustment, 1 unresolved reported", first.linked === 3 && first.adjustments === 1 && first.unresolved === 1 && first.unresolvedReported === 1, first);
check("open shift expected cash now reduced by return + refund", (await pos.shiftSummary("sh-open-x")).expectedCash === openBefore - 7_000 - 3_000, await pos.shiftSummary("sh-open-x"));
const closedShift = await db.get("pos_shifts", "sh-closed-y");
check("closed shift stored figures untouched", closedShift.expectedCash === 100_000 && closedShift.variance === -5_000 && closedShift.version === 1, closedShift);
const adj = (await exceptions()).find((e) => e.type === "refund-drawer-adjustment" && e.shiftId === "sh-closed-y");
check("closed shift gets an adjustment record with corrected figures", adj?.correctedExpectedCash === 95_000 && adj?.correctedVariance === 0 && adj?.amount === 5_000, adj);
check("unresolved return left untouched + reported once", !(await db.get("pos_returns", "r-none")).shiftId && (await exceptions()).filter((e) => e.type === "refund-drawer-unresolved").length === 1);
check("linked records carry the repair marker", (await db.get("pos_returns", "r-open")).drawerRepair?.shiftId === "sh-open-x" && (await db.get("pos_sales", "legacy-refund")).refundedInShiftId === "sh-open-x");

const excCount = (await exceptions()).length;
const second = await applyReturnDrawerRepair(db);
check("re-run is idempotent (nothing linked, no new exception)", second.linked === 0 && second.adjustments === 0 && second.unresolvedReported === 0 && (await exceptions()).length === excCount, second);
check("re-run keeps versions", (await db.get("pos_returns", "r-open")).version === 2 && (await db.get("pos_sales", "legacy-refund")).version === 2);
const after = await planReturnDrawerRepair(db);
check("plan after repair: only the reported unresolved one remains", after.candidates === 1 && after.unresolved === 1 && after.unresolvedReported === 1, after);

// ---- live path
for (const [id, price] of [["a", 10_000], ["b", 5_000]] as const) {
  await db.put("inventory", { ...base, id: `item-${id}`, name: `Item ${id}`, sku: id.toUpperCase(), unit: "pcs", sellPrice: price, quantity: 50 });
}
await db.put("pos_shifts", { ...base, id: "sh1", registerCode: "K1", deviceId: device.id, cashierUsername: "kasir", cashierName: "Kasir", openingCash: 0, status: "open", openedAt: iso(-10) });
let n = 0;
async function sell(shiftId: string) {
  n += 1;
  return pos.submitSale(device, {
    id: `sale-${n}`, registerCode: "K1", saleNo: `S-${n}`, shiftId, status: "completed", completedAt: new Date().toISOString(),
    cashierUsername: "kasir", cashierName: "Kasir", paymentMethod: "cash", tendered: 15_000, total: 15_000, tax: 0,
    promoDiscount: 0, pointsRedeemValue: 0, discount: 0,
    lines: [
      { productId: "item-a", sku: "A", name: "Item a", unit: "pcs", quantity: 1, unitPrice: 10_000, lineTotal: 10_000 },
      { productId: "item-b", sku: "B", name: "Item b", unit: "pcs", quantity: 1, unitPrice: 5_000, lineTotal: 5_000 },
    ],
  });
}
const s1 = await sell("sh1");
const s2 = await sell("sh1");
const s3 = await sell("sh1");
const s4 = await sell("sh1");
const revenueBefore = (await pos.salesReportDigest({})).revenue;

// Return made while sh1 was open on the cashier PC, synced after sh1 closed (was a 409 dead letter).
const closed = await pos.closeShift(device, "sh1", { countedCash: 45_000, closedByUsername: "kasir" });
const late = await pos.returnSaleLines(device, s1.id, { id: "ret-late", lines: [{ lineIndex: 0, quantity: 1 }], reason: "rusak", refundShiftId: "sh1" });
check("late return accepted on its own (closed) shift", late.return.shiftId === "sh1" && late.return.lateAfterShiftClose === true, late.return);
check("late return reduces omzet", (await pos.salesReportDigest({})).revenue === revenueBefore - 10_000);
const sh1 = await db.get("pos_shifts", "sh1");
check("closed shift figures untouched by late return", sh1.expectedCash === closed.expectedCash && sh1.variance === closed.variance, sh1);
check("late cash return flagged for review", (await exceptions()).some((e) => e.type === "refund-late-drawer" && e.returnId === "ret-late" && e.shiftId === "sh1"));

// Unknown cashier-PC shift id → the shift open on this PC now.
await db.put("pos_shifts", { ...base, id: "sh2", registerCode: "K1", deviceId: device.id, cashierUsername: "kasir", cashierName: "Kasir", openingCash: 50_000, status: "open", openedAt: iso(-1) });
const fallback = await pos.returnSaleLines(device, s2.id, { id: "ret-fallback", lines: [{ lineIndex: 1, quantity: 1 }], reason: "x", refundShiftId: "local-shift-unknown" });
check("unknown requested shift falls back to the open shift of this PC", fallback.return.shiftId === "sh2" && fallback.return.requestedShiftId === "local-shift-unknown", fallback.return);
const noTarget = await pos.returnSaleLines(device, s3.id, { id: "ret-no-target", lines: [{ lineIndex: 1, quantity: 1 }], reason: "x" });
check("return without target on a closed-shift sale uses the open shift", noTarget.return.shiftId === "sh2", noTarget.return);
check("open shift expected cash reduced by both returns", (await pos.shiftSummary("sh2")).expectedCash === 50_000 - 5_000 - 5_000, await pos.shiftSummary("sh2"));
const refund = await pos.updateSaleStatus(device, s4.id, "refunded");
check("full refund of a closed-shift sale uses the open shift", refund.refundedInShiftId === "sh2", refund);
check("refund reduces the open shift too", (await pos.shiftSummary("sh2")).expectedCash === 50_000 - 10_000 - 15_000, await pos.shiftSummary("sh2"));

// No open shift at all → stored without drawer, flagged.
await pos.closeShift(device, "sh2", { countedCash: 25_000, closedByUsername: "kasir" });
const orphan = await pos.returnSaleLines(device, s2.id, { id: "ret-orphan", lines: [{ lineIndex: 0, quantity: 1 }], reason: "x" });
check("no open shift → no drawer, flagged", orphan.return.shiftId === null && (await exceptions()).some((e) => e.type === "refund-no-drawer" && e.returnId === "ret-orphan"), orphan.return);
const finalPlan = await planReturnDrawerRepair(db);
check("live no-drawer return is not reported twice by the repair", finalPlan.unresolved === finalPlan.unresolvedReported, finalPlan);

// ---- return date: omzet drops on the return day, the receipt's own day is not rewritten
const { businessDate } = require("../dist/business-day.js");
const daysAgo = (d: number) => new Date(t0 - d * 24 * 60 * 60_000).toISOString();
await db.put("pos_shifts", { ...base, id: "sh3", registerCode: "K1", deviceId: device.id, cashierUsername: "kasir", cashierName: "Kasir", openingCash: 0, status: "open", openedAt: daysAgo(4) });
async function sellAt(at: string) {
  n += 1;
  return pos.submitSale(device, {
    id: `sale-${n}`, registerCode: "K1", saleNo: `S-${n}`, shiftId: "sh3", status: "completed", completedAt: at,
    cashierUsername: "kasir", cashierName: "Kasir", paymentMethod: "cash", tendered: 15_000, total: 15_000, tax: 0,
    promoDiscount: 0, pointsRedeemValue: 0, discount: 0,
    lines: [
      { productId: "item-a", sku: "A", name: "Item a", unit: "pcs", quantity: 1, unitPrice: 10_000, lineTotal: 10_000, unitCost: 6_000 },
      { productId: "item-b", sku: "B", name: "Item b", unit: "pcs", quantity: 1, unitPrice: 5_000, lineTotal: 5_000, unitCost: 3_000 },
    ],
  });
}
const saleDay = businessDate(daysAgo(3));
const today = businessDate(new Date());
const old1 = await sellAt(daysAgo(3));
const old2 = await sellAt(daysAgo(3));
// Items carry no purchase history here: give the stored lines a known HPP.
for (const id of [old1.id, old2.id]) {
  const row = await db.get("pos_sales", id);
  await db.put("pos_sales", { ...row, lines: row.lines.map((l: any, i: number) => ({ ...l, unitCost: i === 0 ? 6_000 : 3_000 })) });
}
const dayBefore = await pos.salesReportDigest({ from: saleDay, to: saleDay });
const todayBefore = await pos.salesReportDigest({ from: today, to: today });
const stockA = Number((await db.get("inventory", "item-a")).quantity);
const exch = await pos.returnSaleLines(device, old1.id, { id: "ret-exchange", lines: [{ lineIndex: 0, quantity: 1 }], reason: "tukar", refundShiftId: "sh3" });
await pos.updateSaleStatus(device, old2.id, "refunded", undefined, "sh3");
const dayAfter = await pos.salesReportDigest({ from: saleDay, to: saleDay });
const todayAfter = await pos.salesReportDigest({ from: today, to: today });
check("sale day omzet unchanged by a later return / refund", dayAfter.revenue === dayBefore.revenue && dayAfter.revenue === 30_000 && dayAfter.transactions === 2, { dayBefore, dayAfter });
check("sale day HPP unchanged by a later return", dayAfter.cogs === dayBefore.cogs && dayAfter.cogs === 18_000, dayAfter);
check("return day omzet drops by return + refund", todayAfter.revenue === todayBefore.revenue - 10_000 - 15_000, { todayBefore, todayAfter });
check("return day HPP + qty drop at return date", todayAfter.cogs === Math.max(0, todayBefore.cogs - 6_000 - 9_000) && todayAfter.itemsSold === Math.max(0, todayBefore.itemsSold - 1 - 2), { todayBefore, todayAfter });
check("return day transaction count unchanged (return is not a new sale)", todayAfter.transactions === todayBefore.transactions, todayAfter);
const oldSale = await db.get("pos_sales", old1.id);
check("original receipt keeps its date and total", oldSale.completedAt === old1.completedAt && oldSale.total === 15_000, oldSale);
check("return linked to the receipt and dated now", exch.return.saleId === old1.id && businessDate(exch.return.createdAt) === today, exch.return);
check("sale carries the dated return event", Array.isArray(oldSale.returnEvents) && oldSale.returnEvents[0]?.id === "ret-exchange" && oldSale.returnEvents[0]?.at === exch.return.createdAt && oldSale.returnEvents[0]?.amount === 10_000, oldSale.returnEvents);
check("returned goods back in stock at return time", Number((await db.get("inventory", "item-a")).quantity) === stockA + 1 + 1);
// The repair links drawers only: it never re-dates a return or a refund.
await db.put("pos_returns", { ...legacyReturn("r-legacy-day", "dev-x", daysAgo(2), 4_000) });
const legacyDay = businessDate(daysAgo(2));
const legacyBefore = await pos.salesReportDigest({ from: legacyDay, to: legacyDay });
await applyReturnDrawerRepair(db);
const legacyRow = await db.get("pos_returns", "r-legacy-day");
const legacyAfter = await pos.salesReportDigest({ from: legacyDay, to: legacyDay });
check("repair keeps the return date (createdAt) and its report day", legacyRow.createdAt === daysAgo(2) && legacyAfter.revenue === legacyBefore.revenue && legacyBefore.revenue === -4_000, { legacyRow, legacyBefore, legacyAfter });

// Tukar barang: the return settles through the drawer; the replacement receipt pays the difference.
const old3 = await sellAt(daysAgo(1));
const drawerBefore = (await pos.shiftSummary("sh3")).expectedCash;
const exchange = await pos.returnSaleLines(device, old3.id, { id: "ret-tukar", lines: [{ lineIndex: 0, quantity: 1 }], reason: "tukar", refundShiftId: "sh3", refundMethod: "exchange" });
check("exchange return stored as refundMethod exchange", exchange.return.refundMethod === "exchange", exchange.return);
n += 1;
const replacement = await pos.submitSale(device, {
  id: `sale-${n}`, registerCode: "K1", saleNo: `S-${n}`, shiftId: "sh3", status: "completed", completedAt: new Date().toISOString(),
  cashierUsername: "kasir", cashierName: "Kasir", paymentMethod: "cash", total: 15_000, tax: 0, promoDiscount: 0, pointsRedeemValue: 0, discount: 0,
  tendered: 5_000 + 10_000, exchangeReturnId: "ret-tukar", exchangeFromSaleNo: old3.saleNo, exchangeCredit: 10_000,
  lines: [
    { productId: "item-a", sku: "A", name: "Item a", unit: "pcs", quantity: 1, unitPrice: 10_000, lineTotal: 10_000 },
    { productId: "item-b", sku: "B", name: "Item b", unit: "pcs", quantity: 1, unitPrice: 5_000, lineTotal: 5_000 },
  ],
});
check("replacement receipt keeps the exchange link", replacement.exchangeReturnId === "ret-tukar" && replacement.exchangeCredit === 10_000 && replacement.change === 0, replacement);
check("drawer moves only by the difference paid", (await pos.shiftSummary("sh3")).expectedCash === drawerBefore + 15_000 - 10_000, await pos.shiftSummary("sh3"));

// Legacy line return without a dated event on its receipt: backfilled at the stored return date.
const { applyReturnEventBackfill, planReturnEventBackfill } = require("../dist/system/return-event-backfill.js");
await db.put("pos_sales", {
  ...base, id: "legacy-lines", saleNo: "S-LL", registerCode: "K1", shiftId: "sh3", status: "completed", paymentMethod: "cash",
  completedAt: daysAgo(6), total: 15_000, subtotal: 15_000, returnMode: "lines", returnedQuantities: [1, 0], returnedAmount: 10_000,
  lines: [{ quantity: 1, lineTotal: 10_000 }, { quantity: 1, lineTotal: 5_000 }],
});
await db.put("pos_returns", { ...legacyReturn("r-legacy-lines", "dev-master", daysAgo(5), 10_000), saleId: "legacy-lines", shiftId: "sh3", lines: [{ lineIndex: 0, quantity: 1, amount: 10_000, costReversed: 0 }] });
const bfPlan = await planReturnEventBackfill(db);
check("backfill plan finds the legacy return", bfPlan.returns >= 1, bfPlan);
await applyReturnEventBackfill(db);
const ll = await db.get("pos_sales", "legacy-lines");
const llEvent = (ll.returnEvents ?? []).find((e: any) => e.id === "r-legacy-lines");
check("legacy return on its receipt at the stored return date", llEvent?.at === daysAgo(5) && llEvent?.amount === 10_000 && ll.completedAt === daysAgo(6) && ll.total === 15_000, ll);
check("backfill idempotent", (await planReturnEventBackfill(db)).returns === 0 && (await applyReturnEventBackfill(db)).returns === 0);

if (failures.length) {
  console.log(`return-drawer: ${failures.length} failed`);
  process.exit(1);
}
console.log(`return-drawer: ${passed} checks passed`);
process.exit(0);
