/**
 * Shift reconcile (revised owner rules, sync/shift-reconcile.ts): items stay on their shift, the
 * expected cash is recomputed from the complete data per shift (closed and hanging), counted cash is
 * never rewritten, reports are read-only + audited + idempotent, equal shifts are marked synced.
 * Cases: (a) no shiftId change; (b) per-shift gap correct for closed and hanging shifts; (c) no
 * counted figure changes; (d) idempotent; (e) audit; plus "sama persis" → resolved after ack.
 */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "shift-reconcile-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { PosService } = require("../dist/pos/pos.service.js");
const R = require("../dist/sync/shift-reconcile.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) =>
  ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d === undefined ? "" : JSON.stringify(d).slice(0, 500)));

/* ── Pure module ─────────────────────────────────────────────────── */
const T = (h: number) => new Date(Date.UTC(2026, 11, 6, h)).toISOString();
const sale = (id: string, total: number, at = T(3), paidCash = true, receivedAt?: string) => ({
  id, saleNo: id.toUpperCase(), total, status: "completed", paidCash, completedAt: at, ...(receivedAt ? { receivedAt } : {}),
});
const move = (id: string, kind: "cash-in" | "cash-out", amount: number, at = T(4)) => ({ id, kind, amount, at });
const side = (over: Record<string, unknown> = {}) => ({
  shiftId: "SH", registerCode: "K2", openingCash: 100_000, openedAt: T(1), closing: null,
  sales: [sale("s1", 50_000)], cashMovements: [], ...over,
});
const closing = (countedCash: number, expectedCash?: number) => ({ closedAt: T(10), countedCash, variance: null, expectedCash: expectedCash ?? null });

{
  const p = R.planShiftReconcile({ slave: side(), master: side({ closing: closing(150_000) }) });
  check("pure: equal → in-sync, cashier closes its copy", p.decision === "in-sync" && p.status === "resolved" && p.slaveClosesLocal, p);

  // Hanging: open on the cashier PC, closed on the master; late receipt + cash out on the cashier PC.
  const slave = side({ sales: [sale("s1", 50_000), sale("s2", 30_000, T(12)), sale("s3", 20_000, T(13), false)], cashMovements: [move("c1", "cash-out", 5_000, T(14))] });
  const master = side({ closing: closing(148_000, 150_000) });
  const g = R.planShiftReconcile({ slave, master });
  const r = g.report;
  check("pure (b) gantung: state + review, no auto close", r.state === "gantung" && g.status === "needs-review" && !g.slaveClosesLocal, g);
  check("pure (b) gantung: expected at close / full / gap",
    r.expectedAtClose === 150_000 && r.expectedFull === 175_000 && r.gapVsComplete === 25_000, r);
  check("pure (b) gantung: variance vs counted", r.countedCash === 148_000 && r.varianceAtClose === -2_000 && r.varianceFull === -27_000, r);
  check("pure (b) causes = late items only, with cash effect",
    r.causes.map((c: { id: string; cashEffect: number; late: boolean }) => `${c.id}:${c.cashEffect}:${c.late}`).join() === "s2:30000:true,s3:0:true,c1:-5000:true", r.causes);
  check("pure (b) full sale count/total include late", r.saleCountFull === 3 && r.salesTotalFull === 100_000);

  // Closed on both sides; the master received a receipt after it closed (legacy late acceptance).
  const tSlave = side({ closing: closing(160_000), sales: [sale("s1", 50_000), sale("s2", 10_000, T(9))] });
  const tMaster = side({ closing: closing(150_000, 150_000), sales: [sale("s1", 50_000), sale("s2", 10_000, T(9), true, T(11))] });
  const t = R.planShiftReconcile({ slave: tSlave, master: tMaster }).report;
  check("pure (b) tutup: counted from master, late receipt flagged", t.state === "tutup" && t.countedFrom === "master" && t.causes.length === 1 && t.causes[0].id === "s2" && t.causes[0].source === "both", t);
  check("pure (b) tutup: gap vs complete data", t.expectedAtClose === 150_000 && t.expectedFull === 160_000 && t.gapVsComplete === 10_000 && t.varianceFull === -10_000, t);

  // Hanging the other way: closed on the cashier PC, still open on the master.
  const h2 = R.buildShiftReport(side({ closing: closing(150_000) }), side({ sales: [sale("s1", 50_000), sale("s9", 7_000)] }));
  check("pure (b) gantung (slave closed): counted from slave, master-only item late", h2.state === "gantung" && h2.countedFrom === "slave" && h2.causes[0]?.id === "s9" && h2.gapVsComplete === 7_000, h2);

  const conflict = R.buildShiftReport(side({ sales: [sale("s1", 55_000)] }), side({ closing: closing(150_000) }));
  check("pure: conflicting id listed, master value used", conflict.causes[0]?.conflict === true && conflict.expectedFull === 150_000, conflict.causes);
  check("pure: open on both sides → noop", R.planShiftReconcile({ slave: side(), master: side() }).decision === "noop");
  check("pure (d): deterministic", JSON.stringify(R.planShiftReconcile({ slave, master })) === JSON.stringify(g));
}

/* ── Master I/O (SQLite + PosService) ────────────────────────────── */
const db = await createDataStore();
const pos = new PosService(db, {});
const base = { version: 1, deletedAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), originDeviceId: "seed" };
await db.put("inventory", { ...base, id: "item-a", name: "Item a", sku: "A", unit: "pcs", sellPrice: 10_000, quantity: 5_000 });
await db.addDevice("dev-k2", "Kasir 2", "hash-k2");
await db.put("_device_meta", { ...base, id: "dev-k2", role: "slave", registerCode: "K2" });
await db.addDevice("dev-master", "PC Master", "hash-m");
await db.put("_device_meta", { ...base, id: "dev-master", role: "master", registerCode: "K1" });
const k2Dev = { id: "dev-k2", name: "Kasir 2", role: "slave", registerCode: "K2" };
const masterDev = { id: "dev-master", name: "PC Master", role: "master", registerCode: "K1" };

let n = 0;
function salePayload(shiftId: string, qty = 1, at = new Date().toISOString()) {
  n += 1;
  const total = 10_000 * qty;
  return {
    id: `sale-${n}`, registerCode: "K2", saleNo: `K2-${n}`, shiftId, status: "completed", completedAt: at,
    cashierUsername: "widya", cashierName: "Widya Sari", paymentMethod: "cash", tendered: total, total, tax: 0,
    promoDiscount: 0, pointsRedeemValue: 0, discount: 0,
    lines: [{ productId: "item-a", sku: "A", name: "Item a", unit: "pcs", quantity: qty, unitPrice: 10_000, lineTotal: total }],
  };
}
const ref = (s: ReturnType<typeof salePayload>) => ({ id: s.id, saleNo: s.saleNo, total: s.total, status: "completed", paidCash: true, completedAt: s.completedAt });
const audits = async (shiftId: string) =>
  (await db.all("audit_logs")).filter((a: { action?: string; entity?: string }) => a.action === "shift-reconcile" && a.entity === `Shift ${shiftId}`);
const openK2 = (id: string) => pos.openShift(k2Dev, { id, registerCode: "K2", cashierUsername: "widya", cashierName: "Widya Sari", openingCash: 100_000 });
const closeOnMaster = (id: string, countedCash: number) => pos.closeShift(masterDev, id, { countedCash, closedByUsername: "widya" });
const shiftIds = async () => JSON.stringify((await db.all("pos_sales")).map((s: { id: string; shiftId: string }) => [s.id, s.shiftId]).sort());
const moveIds = async () => JSON.stringify((await db.all("pos_cash_movements")).map((m: { id: string; shiftId: string }) => [m.id, m.shiftId]).sort());

// "Sama persis": equal on both sides → resolved, ack carries the confirmed ids + master closing.
{
  await openK2("SH-A");
  const s1 = salePayload("SH-A");
  await pos.submitSale(k2Dev, s1);
  await closeOnMaster("SH-A", 110_000);
  const shift = await db.get("pos_shifts", "SH-A");
  const body = { registerCode: "K2", openingCash: 100_000, openedAt: shift.openedAt, closing: null, sales: [ref(s1)], cashMovements: [] };
  const r = await pos.reconcileShift(k2Dev, "SH-A", body);
  check("equal → resolved + ack", r.decision === "in-sync" && r.status === "resolved" && r.confirmedSaleIds.join() === s1.id && r.masterClosing?.countedCash === 110_000 && Boolean(r.ackAt), r);
  check("equal → no review exception", !(await db.get("pos_exceptions", "exc-shift-reconcile-SH-A")));
}

// Hanging shift: open on K2, closed on the master; K2 kept selling + a cash movement.
{
  await openK2("SH-G");
  const g1 = salePayload("SH-G");
  await pos.submitSale(k2Dev, g1);
  await closeOnMaster("SH-G", 105_000);
  const before = await db.get("pos_shifts", "SH-G");
  const salesBefore = await shiftIds();
  const movesBefore = await moveIds();
  const g2 = salePayload("SH-G", 3, new Date(Date.now() + 1_000).toISOString());
  const cm = { id: "CASH-G", kind: "cash-in", amount: 25_000, at: new Date(Date.now() + 2_000).toISOString() };
  const body = { registerCode: "K2", openingCash: 100_000, openedAt: before.openedAt, closing: null, sales: [ref(g1), ref(g2)], cashMovements: [cm] };
  const r = await pos.reconcileShift(k2Dev, "SH-G", body);
  check("gantung → needs-review, nothing closed", r.decision === "different" && r.status === "needs-review" && r.report.state === "gantung", r);
  check("(b) gantung report: expected full / at close / variance",
    r.report.expectedAtClose === 110_000 && r.report.expectedFull === 165_000 && r.report.gapVsComplete === 55_000 && r.report.countedCash === 105_000 && r.report.varianceFull === -60_000, r.report);
  check("(b) gantung causes: late receipt + cash", r.report.causes.map((c: { id: string }) => c.id).sort().join() === [g2.id, "CASH-G"].sort().join(), r.report.causes);
  check("(a) no receipt / cash moved or added", (await shiftIds()) === salesBefore && (await moveIds()) === movesBefore);
  const after = await db.get("pos_shifts", "SH-G");
  check("(c) closed shift row unchanged (counted, expected, variance, version)", JSON.stringify(after) === JSON.stringify(before), { before, after });
  const exc = await db.get("pos_exceptions", "exc-shift-reconcile-SH-G");
  check("review flag on Pengecualian POS", exc?.type === "shift-reconcile-review" && exc.status === "open" && exc.gapVsComplete === 55_000, exc);
  const [audit] = await audits("SH-G");
  check("(e) audit: both snapshots + report + time",
    audit?.metadata?.slave?.figures?.expectedCash === 165_000 && audit?.metadata?.master?.figures?.expectedCash === 110_000 && audit.metadata.report?.gapVsComplete === 55_000 && Boolean(audit.metadata.at), audit?.metadata);
  const report = await db.get("_shift_reconciles", "SH-G");
  check("report stored read-only with the cashier snapshot", report?.status === "needs-review" && report.report?.expectedFull === 165_000 && Boolean(report.slaveSnapshot));
  const again = await pos.reconcileShift(k2Dev, "SH-G", body);
  check("(d) re-run: replayed, no new audit, nothing changed",
    again.replayed === true && (await audits("SH-G")).length === 1 && JSON.stringify(await db.get("_shift_reconciles", "SH-G")) === JSON.stringify(report), again);
  const recompute = await pos.recomputeShiftReconcile(masterDev, "SH-G");
  check("(d) recompute on master: same report, nothing written", recompute.replayed === true && recompute.report.expectedFull === 165_000 && (await audits("SH-G")).length === 1);
  let refused = false;
  try {
    await pos.recomputeShiftReconcile(k2Dev, "SH-G");
  } catch (error) {
    refused = (error as { getStatus?: () => number }).getStatus?.() === 403;
  }
  check("recompute only from PC master", refused);
  // Legacy late acceptance still keeps the receipt on its own shift; the next recompute sees it.
  await pos.submitSale(k2Dev, g2);
  check("(a) late receipt lands on its own shift", (await db.get("pos_sales", g2.id))?.shiftId === "SH-G");
  const r2 = await pos.recomputeShiftReconcile(masterDev, "SH-G");
  check("recompute after late arrival: receipt now 'both' but still late", r2.replayed === false && r2.report.causes.some((c: { id: string; source: string; late: boolean }) => c.id === g2.id && c.source === "both" && c.late), r2.report.causes);
  check("(e) changed report → one more audit", (await audits("SH-G")).length === 2);
  check("(c) counted cash still unchanged", (await db.get("pos_shifts", "SH-G")).countedCash === 105_000 && (await db.get("pos_shifts", "SH-G")).variance === before.variance);
  const list = await pos.listShiftReconcileReports();
  check("report list (no snapshot leaked)", list.some((row: { id: string }) => row.id === "SH-G") && list.every((row: Record<string, unknown>) => !("slaveSnapshot" in row)));
}

// Closed on both sides with different counts: report only, both counts kept.
{
  await openK2("SH-T");
  const t1 = salePayload("SH-T");
  await pos.submitSale(k2Dev, t1);
  await closeOnMaster("SH-T", 110_000);
  const before = await db.get("pos_shifts", "SH-T");
  const cm = { id: "CASH-T", kind: "cash-out", amount: 4_000, at: new Date(Date.now() + 1_000).toISOString() };
  const r = await pos.reconcileShift(k2Dev, "SH-T", {
    registerCode: "K2", openingCash: 100_000, openedAt: before.openedAt,
    closing: { closedAt: new Date().toISOString(), countedCash: 106_000, variance: 0, expectedCash: 106_000 },
    sales: [ref(t1)], cashMovements: [cm],
  });
  check("(b) tutup: gap = late cash out, counted from master", r.report.state === "tutup" && r.report.countedFrom === "master" && r.report.gapVsComplete === -4_000 && r.report.varianceFull === 4_000, r.report);
  check("(c) tutup: shift row unchanged", JSON.stringify(await db.get("pos_shifts", "SH-T")) === JSON.stringify(before));
  check("(a) tutup: cash movement not written to the master", !(await db.get("pos_cash_movements", "CASH-T")));
}

// Review flag clears once both sides are equal.
{
  await openK2("SH-R");
  const r1 = salePayload("SH-R");
  await pos.submitSale(k2Dev, r1);
  await closeOnMaster("SH-R", 110_000);
  const shift = await db.get("pos_shifts", "SH-R");
  const r2 = salePayload("SH-R", 1, new Date(Date.now() + 1_000).toISOString());
  const mk = (sales: unknown[]) => ({ registerCode: "K2", openingCash: 100_000, openedAt: shift.openedAt, closing: null, sales, cashMovements: [] });
  await pos.reconcileShift(k2Dev, "SH-R", mk([ref(r1), ref(r2)]));
  await pos.submitSale(k2Dev, r2);
  const done = await pos.reconcileShift(k2Dev, "SH-R", mk([ref(r1), ref(r2)]));
  check("equal after late arrival → resolved, review flag closed", done.status === "resolved" && (await db.get("pos_exceptions", "exc-shift-reconcile-SH-R"))?.status === "resolved", done);
}

check("unknown shift → 404", (await pos.reconcileShift(k2Dev, "SH-X-missing", {}).catch((e: { getStatus?: () => number }) => e.getStatus?.())) === 404);

console.log(`shift-reconcile: ${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
process.exit(0);
