/**
 * Automatic slave/master shift reconcile (owner rules, sync/shift-reconcile.ts).
 * Cases: (a) equal → closed + synced after ack; (b) diff + opened on slave → slave wins;
 * (c) diff + opened on master → master wins, post-close items moved + flagged; (d) unknown owner →
 * no automatic change; (e) idempotent; (f) audit holds both snapshots; (g) no sale lost.
 * Plus: atomic rollback, closed-shift guard, K2 simulation (pure).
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
  ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d === undefined ? "" : JSON.stringify(d).slice(0, 400)));

/* ── Pure module ─────────────────────────────────────────────────── */
const sale = (id: string, total: number, at = "2026-12-06T10:00:00.000Z", paidCash = true) => ({
  id, saleNo: id.toUpperCase(), total, status: "completed", paidCash, completedAt: at,
});
const move = (id: string, kind: "cash-in" | "cash-out", amount: number, at = "2026-12-06T10:00:00.000Z") => ({ id, kind, amount, at });
const side = (over: Record<string, unknown> = {}) => ({
  shiftId: "SH", registerCode: "K2", openingCash: 200_000, openedAt: "2026-12-06T01:00:00.000Z", closing: null,
  sales: [sale("s1", 50_000)], cashMovements: [], ...over,
});
const closed = (over: Record<string, unknown> = {}) => ({
  ...side(over), status: "closed", closing: { closedAt: "2026-12-06T12:00:00.000Z", countedCash: 250_000, variance: 0 },
});
const plan = (over: Record<string, unknown>) =>
  R.planShiftReconcile({
    slave: side(), master: closed(), owner: { owner: "slave", basis: "t" }, slavePayloadSaleIds: [],
    pendingCorrections: 0, knownElsewhere: { sales: [], movements: [] }, targetShiftId: null, ...over,
  });

{
  const p = plan({});
  check("pure (a): equal → in-sync, slave closes", p.decision === "in-sync" && p.status === "resolved" && p.slaveClosesLocal, p);
  check("pure (a): counted cash not compared while slave open", p.comparison.diffs.length === 0, p.comparison);
  const late = side({ sales: [sale("s1", 50_000), sale("s2", 30_000, "2026-12-06T13:00:00.000Z")], cashMovements: [move("c1", "cash-in", 10_000, "2026-12-06T14:00:00.000Z")] });
  const pb = plan({ slave: late, slavePayloadSaleIds: ["s2"] });
  check("pure (b): slave owner → slave-wins", pb.decision === "slave-wins" && pb.status === "resolved", pb);
  check("pure (b): slave-only items inserted", pb.insertIntoShift.saleIds.join() === "s2" && pb.insertIntoShift.movementIds.join() === "c1", pb.insertIntoShift);
  check("pure (b): counted cash kept from master when slave still open", pb.masterShiftPatch.countedFrom === "master" && pb.masterShiftPatch.countedCash === 250_000);
  check("pure (b): diffs listed", ["saleCount", "salesTotal", "expectedCash", "saleList", "cashMovements"].every((d) => pb.comparison.diffs.includes(d)), pb.comparison.diffs);
  const pbMissing = plan({ slave: late, slavePayloadSaleIds: [] });
  check("pure (b): sale without payload → review, not guessed", pbMissing.decision === "needs-review", pbMissing.rule);
  const pbMasterExtra = plan({ slave: side({ sales: [] }) });
  check("pure (b): master-only sale never deleted → review", pbMasterExtra.decision === "needs-review", pbMasterExtra.rule);

  const pc = plan({ slave: late, owner: { owner: "master", basis: "t" }, slavePayloadSaleIds: ["s2"], targetShiftId: "SH2" });
  check("pure (c): master owner → master-wins", pc.decision === "master-wins" && pc.status === "resolved", pc);
  check("pure (c): post-close items relocated + flagged afterClose", pc.relocate.length === 2 && pc.relocate.every((r: { afterClose: boolean }) => r.afterClose) && pc.targetShiftId === "SH2", pc.relocate);
  check("pure (c): master shift not patched", pc.masterShiftPatch === null && pc.insertIntoShift.saleIds.length === 0);
  const pcWait = plan({ slave: late, owner: { owner: "master", basis: "t" }, slavePayloadSaleIds: ["s2"], targetShiftId: null });
  check("pure (c): no open shift → awaiting-target (items kept)", pcWait.status === "awaiting-target" && pcWait.relocate.length === 2, pcWait);
  const pcDone = plan({ slave: late, owner: { owner: "master", basis: "t" }, knownElsewhere: { sales: ["s2"], movements: ["c1"] }, targetShiftId: "SH2" });
  check("pure (e): already relocated → nothing to move again", pcDone.decision === "in-sync" && pcDone.relocate.length === 0, pcDone);

  const pd = plan({ slave: late, owner: { owner: "unknown", basis: "t" }, slavePayloadSaleIds: ["s2"] });
  check("pure (d): unknown owner → needs-review, no actions", pd.decision === "needs-review" && pd.relocate.length === 0 && pd.insertIntoShift.saleIds.length === 0 && !pd.slaveClosesLocal, pd);
  const pCorr = plan({ slave: late, slavePayloadSaleIds: ["s2"], pendingCorrections: 1 });
  check("pure: pending void/refund → needs-review", pCorr.decision === "needs-review");
  check("pure: open master shift → noop", plan({ master: { ...side(), status: "open" } }).decision === "noop");
  check("pure (e): deterministic", JSON.stringify(plan({ slave: late, slavePayloadSaleIds: ["s2"] })) === JSON.stringify(pb));

  const own = (o: Record<string, unknown>) => R.resolveShiftOwner({ offlineReplay: false, openerDeviceId: "d", openerRole: "slave", shiftRegisterCode: "K2", requesterRegisterCode: "K2", ...o }).owner;
  check("owner: slave device → slave", own({}) === "slave");
  check("owner: master device → master", own({ openerRole: "master" }) === "master");
  check("owner: offline replay → slave", own({ openerRole: null, offlineReplay: true }) === "slave");
  check("owner: role unknown → unknown", own({ openerRole: null }) === "unknown");
  check("owner: no opener → unknown", own({ openerDeviceId: null }) === "unknown");
  check("owner: other register → unknown", own({ requesterRegisterCode: "K3" }) === "unknown");
  check("owner: manual override wins", own({ openerRole: null, ownerOverride: "master" }) === "master");

  // K2 SHF-20261206-8MSY: three receipts + CASH-MW25RUWU-QC7V missing on the master (Rp1.672.900).
  // Amounts below are illustrative; only their sum matches the reported gap.
  const k2Base = [sale("k2-a", 120_000), sale("k2-b", 80_000)];
  const k2Late = [sale("k2-n1", 612_500, "2026-12-07T02:10:00.000Z"), sale("k2-n2", 410_400, "2026-12-07T03:20:00.000Z"), sale("k2-n3", 450_000, "2026-12-07T04:05:00.000Z")];
  const k2Slave = side({ shiftId: "SHF-20261206-8MSY", sales: [...k2Base, ...k2Late], cashMovements: [move("CASH-MW25RUWU-QC7V", "cash-in", 200_000, "2026-12-07T01:00:00.000Z")] });
  const k2Master = { ...side({ shiftId: "SHF-20261206-8MSY", sales: k2Base }), status: "closed", closing: { closedAt: "2026-12-06T23:00:00.000Z", countedCash: 400_000, variance: 0 } };
  const gap = R.shiftFigures(k2Slave).expectedCash - R.shiftFigures(k2Master).expectedCash;
  check("K2: simulated gap = Rp1.672.900", gap === 1_672_900, gap);
  const k2 = (owner: string, target: string | null) => R.planShiftReconcile({
    slave: k2Slave, master: k2Master, owner: { owner, basis: "sim" }, slavePayloadSaleIds: k2Late.map((s) => s.id),
    pendingCorrections: 0, knownElsewhere: { sales: [], movements: [] }, targetShiftId: target,
  });
  const k2Slave_ = k2("slave", null);
  check("K2 (opened on K2 slave): slave-wins, 3 receipts + cash into the shift", k2Slave_.decision === "slave-wins" && k2Slave_.insertIntoShift.saleIds.length === 3 && k2Slave_.insertIntoShift.movementIds[0] === "CASH-MW25RUWU-QC7V", k2Slave_);
  const k2Master_ = k2("master", "SHF-NEW");
  check("K2 (if opened on master): 4 items moved to open shift, all after close", k2Master_.relocate.length === 4 && k2Master_.relocate.every((r: { afterClose: boolean }) => r.afterClose));
  check("K2 (owner unclear): review only", k2("unknown", null).decision === "needs-review");
}

/* ── Master I/O (SQLite + PosService) ────────────────────────────── */
const db = await createDataStore();
const pos = new PosService(db, {});
const iso = (ms: number) => new Date(ms).toISOString();
const t0 = Date.now() - 20 * 3_600_000;
const base = { version: 1, deletedAt: null, createdAt: iso(t0), updatedAt: iso(t0), originDeviceId: "seed" };
await db.put("inventory", { ...base, id: "item-a", name: "Item a", sku: "A", unit: "pcs", sellPrice: 10_000, quantity: 5_000 });
await db.addDevice("dev-k2", "Kasir 2", "hash-k2");
await db.put("_device_meta", { ...base, id: "dev-k2", role: "slave", registerCode: "K2" });
await db.addDevice("dev-master", "PC Master", "hash-m");
await db.put("_device_meta", { ...base, id: "dev-master", role: "master", registerCode: "K1" });
const k2Dev = { id: "dev-k2", name: "Kasir 2", role: "slave", registerCode: "K2" };
const masterDev = { id: "dev-master", name: "PC Master", role: "master", registerCode: "K1" };
const manager = { accountId: "owner-1", role: "owner" };

let n = 0;
function salePayload(shiftId: string, qty = 1, at = new Date().toISOString(), id?: string) {
  n += 1;
  const total = 10_000 * qty;
  return {
    id: id ?? `sale-${n}`, registerCode: "K2", saleNo: `K2-${n}`, shiftId, status: "completed", completedAt: at,
    cashierUsername: "widya", cashierName: "Widya Sari", paymentMethod: "cash", tendered: total, total, tax: 0,
    promoDiscount: 0, pointsRedeemValue: 0, discount: 0,
    lines: [{ productId: "item-a", sku: "A", name: "Item a", unit: "pcs", quantity: qty, unitPrice: 10_000, lineTotal: total }],
  };
}
const ref = (s: ReturnType<typeof salePayload>) => ({ id: s.id, saleNo: s.saleNo, total: s.total, status: "completed", paidCash: true, completedAt: s.completedAt });
const audits = async (shiftId: string) =>
  (await db.all("audit_logs")).filter((a: { action?: string; entity?: string }) => a.action === "shift-reconcile" && a.entity === `Shift ${shiftId}`);
async function rejects(fn: () => Promise<unknown>, status: number, code?: string): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch (error) {
    const e = error as { getStatus?: () => number; getResponse?: () => { code?: string } };
    return e.getStatus?.() === status && (!code || e.getResponse?.()?.code === code);
  }
}
async function openK2(id: string, by = k2Dev) {
  await pos.openShift(by, { id, registerCode: "K2", cashierUsername: "widya", cashierName: "Widya Sari", openingCash: 100_000 });
}
const closeOnMaster = (id: string, countedCash: number) => pos.closeShift(masterDev, id, { countedCash, closedByUsername: "widya" });

// (a) equal on both sides.
{
  await openK2("SH-A");
  const s1 = salePayload("SH-A");
  await pos.submitSale(k2Dev, s1);
  await closeOnMaster("SH-A", 110_000);
  const before = await db.get("pos_shifts", "SH-A");
  const body = { registerCode: "K2", openingCash: 100_000, openedAt: before.openedAt, closing: null, sales: [ref(s1)], cashMovements: [], pendingSales: [], pendingCorrections: 0 };
  const r = await pos.reconcileShift(k2Dev, "SH-A", body);
  check("(a) in-sync + resolved", r.decision === "in-sync" && r.status === "resolved", r);
  check("(a) ack carries confirmed ids + master closing", r.confirmedSaleIds.join() === s1.id && r.masterClosing?.countedCash === 110_000 && Boolean(r.ackAt), r);
  const after = await db.get("pos_shifts", "SH-A");
  check("(a) master shift untouched", after.version === before.version && after.expectedCash === before.expectedCash);
  const again = await pos.reconcileShift(k2Dev, "SH-A", body);
  check("(e) in-sync re-run replayed, one audit", again.replayed === true && (await audits("SH-A")).length === 1, again);
}

// (b) opened on the slave, master closed it, slave kept selling → slave wins.
{
  await openK2("SH-B");
  const b1 = salePayload("SH-B");
  await pos.submitSale(k2Dev, b1);
  await closeOnMaster("SH-B", 110_000);
  const shiftB = await db.get("pos_shifts", "SH-B");
  const b2 = salePayload("SH-B", 3, new Date(Date.now() + 1_000).toISOString());
  const cm = { id: "CASH-B", kind: "cash-in", amount: 25_000, at: new Date(Date.now() + 2_000).toISOString(), reason: "tambah modal", actorUsername: "widya" };
  // Guard: a reconcile-aware cashier cannot slip a receipt into the closed shift.
  check("guard: closed shift + aware client → 409 reconcile required",
    await rejects(() => pos.submitSale(k2Dev, b2, { reconcileAware: true }), 409, "SHIFT_RECONCILE_REQUIRED"));
  check("guard: rejected receipt not stored", !(await db.get("pos_sales", b2.id)));
  const slaveSales = [ref(b1), ref(b2)];
  const body = { registerCode: "K2", openingCash: 100_000, openedAt: shiftB.openedAt, closing: null, sales: slaveSales, cashMovements: [cm], pendingSales: [b2], pendingCorrections: 0 };
  const r = await pos.reconcileShift(k2Dev, "SH-B", body);
  check("(b) slave-wins resolved", r.decision === "slave-wins" && r.status === "resolved", r);
  check("(b) late receipt + cash inserted into the shift", r.insertedSaleIds.join() === b2.id && r.insertedMovementIds.join() === "CASH-B", r);
  const after = await db.get("pos_shifts", "SH-B");
  check("(b) master figures = slave figures", after.expectedCash === 100_000 + 10_000 + 30_000 + 25_000 && after.variance === 110_000 - 165_000, after);
  check("(b) shift marked reconciled", after.reconcileDecision === "slave-wins" && after.status === "closed");
  const stored = await db.get("pos_sales", b2.id);
  check("(b) receipt stored in SH-B", stored?.shiftId === "SH-B");
  const masterIds = new Set((await db.find("pos_sales", { shiftId: "SH-B" })).map((s: { id: string }) => s.id));
  check("(g) every slave receipt present on master", slaveSales.every((s) => masterIds.has(s.id)) && masterIds.size === slaveSales.length);
  const [audit] = await audits("SH-B");
  check("(f) audit has both snapshots + rule + time",
    audit?.metadata?.slave?.figures?.expectedCash === 165_000 && audit?.metadata?.master?.figures?.expectedCash === 110_000 && /2a/.test(audit.metadata.rule) && Boolean(audit.metadata.at), audit?.metadata);
  const versions = after.version;
  const again = await pos.reconcileShift(k2Dev, "SH-B", body);
  const after2 = await db.get("pos_shifts", "SH-B");
  check("(e) slave-wins re-run: nothing written", again.replayed && after2.version === versions && (await audits("SH-B")).length === 1 && (await db.find("pos_cash_movements", { shiftId: "SH-B" })).length === 1, again);
  // Legacy cashier build (no header) keeps the old late-offline acceptance.
  const legacy = salePayload("SH-B", 1, new Date(Date.now() + 3_000).toISOString());
  check("guard: legacy client still accepted (late offline)", (await pos.submitSale(k2Dev, legacy))?.shiftId === "SH-B");
}

// (c) opened on the master → master wins, slave items moved to the open shift and flagged.
{
  await openK2("SH-C", masterDev);
  const c1 = salePayload("SH-C");
  await pos.submitSale(masterDev, c1);
  await closeOnMaster("SH-C", 110_000);
  const before = await db.get("pos_shifts", "SH-C");
  const c2 = salePayload("SH-C", 2, new Date(Date.now() + 1_000).toISOString());
  const c3 = salePayload("SH-C", 1, new Date(Date.now() + 2_000).toISOString());
  const cm = { id: "CASH-C", kind: "cash-out", amount: 5_000, at: new Date(Date.now() + 3_000).toISOString(), reason: "beli plastik", actorUsername: "widya" };
  const slaveSales = [ref(c1), ref(c2), ref(c3)];
  const body = { registerCode: "K2", openingCash: 100_000, openedAt: before.openedAt, closing: null, sales: slaveSales, cashMovements: [cm], pendingSales: [c2, c3], pendingCorrections: 0 };
  const salesBefore = (await db.all("pos_sales")).length;
  const wait = await pos.reconcileShift(k2Dev, "SH-C", body);
  check("(c) no open shift yet → awaiting-target, nothing moved", wait.decision === "master-wins" && wait.status === "awaiting-target" && wait.relocated.length === 0 && (await db.all("pos_sales")).length === salesBefore, wait);
  check("(c) awaiting-target re-run writes nothing", (await pos.reconcileShift(k2Dev, "SH-C", body)).replayed === true && (await audits("SH-C")).length === 1);
  check("(c) master-wins guard rejects receipts for the closed shift", await rejects(() => pos.submitSale(masterDev, salePayload("SH-C")), 409, "SHIFT_RECONCILE_REQUIRED"));
  await openK2("SH-C2");
  const r = await pos.reconcileShift(k2Dev, "SH-C", body);
  check("(c) master-wins resolved into open shift", r.status === "resolved" && r.targetShiftId === "SH-C2" && r.relocated.length === 3, r);
  check("(c) relocated items flagged after close", r.relocated.every((x: { afterClose: boolean }) => x.afterClose));
  const moved = await db.get("pos_sales", c2.id);
  check("(c) receipt in open shift with origin + review", moved?.shiftId === "SH-C2" && moved.relocatedFromShiftId === "SH-C" && moved.reviewRequired === true && moved.reviewReasons.some((x: string) => x.startsWith("terlambat-dipindah")), moved);
  const mv = await db.get("pos_cash_movements", "CASH-C");
  check("(c) cash movement moved + flagged", mv?.shiftId === "SH-C2" && mv.relocatedFromShiftId === "SH-C" && mv.lateReview === true, mv);
  const exc = await db.get("pos_exceptions", `exc-late-${c2.id}`);
  check("(c) exception for Pengecualian with origin", exc?.type === "late-after-shift-close" && exc.originShiftId === "SH-C", exc);
  const after = await db.get("pos_shifts", "SH-C");
  check("(c) closed master shift unchanged", after.version === before.version && after.expectedCash === before.expectedCash && after.countedCash === before.countedCash);
  const onMaster = new Set((await db.all("pos_sales")).map((s: { id: string }) => s.id));
  check("(g) master-wins: all slave receipts kept (count before = after + moved)", slaveSales.every((s) => onMaster.has(s.id)) && (await db.all("pos_sales")).length === salesBefore + 2);
  check("(g) moves recorded on the reconcile record", ((await db.get("_shift_reconciles", "SH-C")).relocated ?? []).length === 3);
  const again = await pos.reconcileShift(k2Dev, "SH-C", body);
  check("(e) master-wins re-run: nothing moved again", again.relocated.length === 3 && again.replayed && (await db.all("pos_sales")).length === salesBefore + 2 && (await audits("SH-C")).length === 2, again);
  const resend = await pos.recordCashMovement(k2Dev, "SH-C", cm);
  check("(e) old outbox resend of moved cash is a no-op", resend?.shiftId === "SH-C2");
}

// (d) owner unclear → no automatic change, review exception; manual owner then applies rule 2a.
{
  const now = new Date().toISOString();
  await db.put("pos_shifts", { ...base, id: "SH-D", originDeviceId: "dev-ghost", deviceId: "dev-ghost", registerCode: "K2", cashierUsername: "widya", cashierName: "Widya Sari", openingCash: 100_000, status: "closed", openedAt: iso(t0), closedAt: iso(t0 + 3_600_000), countedCash: 100_000, variance: 0, expectedCash: 100_000 });
  const d1 = salePayload("SH-D", 1, now);
  const body = { registerCode: "K2", openingCash: 100_000, openedAt: iso(t0), closing: null, sales: [ref(d1)], cashMovements: [], pendingSales: [d1], pendingCorrections: 0 };
  const r = await pos.reconcileShift(k2Dev, "SH-D", body);
  check("(d) unknown owner → needs-review", r.decision === "needs-review" && r.status === "needs-review", r);
  check("(d) nothing applied", !(await db.get("pos_sales", d1.id)) && (await db.get("pos_shifts", "SH-D")).version === 1);
  const exc = await db.get("pos_exceptions", "exc-shift-reconcile-SH-D");
  check("(d) shown on Pengecualian", exc?.type === "shift-reconcile-review" && exc.status === "open", exc);
  check("(d) review re-run writes nothing", (await pos.reconcileShift(k2Dev, "SH-D", body)).replayed === true && (await audits("SH-D")).length === 1);
  check("(d) manual owner needs master + manager", await rejects(() => pos.setShiftReconcileOwner(k2Dev, manager, "SH-D", "slave"), 403) && await rejects(() => pos.setShiftReconcileOwner(masterDev, null, "SH-D", "slave"), 403));
  await pos.setShiftReconcileOwner(masterDev, manager, "SH-D", "slave");
  const r2 = await pos.reconcileShift(k2Dev, "SH-D", body);
  check("(d) after manual owner → slave-wins", r2.decision === "slave-wins" && (await db.get("pos_sales", d1.id))?.shiftId === "SH-D", r2);
}

check("noop: open shift → no conflict", (await pos.reconcileShift(k2Dev, "SH-C2", { registerCode: "K2", openingCash: 100_000, sales: [], cashMovements: [] })).decision === "noop");

// Atomicity: one bad receipt rolls back the whole run → review, no half state.
{
  await pos.closeShift(k2Dev, "SH-C2", { countedCash: 125_000, closedByUsername: "widya" });
  await openK2("SH-E", masterDev);
  await closeOnMaster("SH-E", 100_000);
  await openK2("SH-E2");
  const shiftE = await db.get("pos_shifts", "SH-E");
  const good = salePayload("SH-E", 1, new Date(Date.now() + 1_000).toISOString());
  const bad = { ...salePayload("SH-E", 1, new Date(Date.now() + 2_000).toISOString()), total: 999 };
  const cm = { id: "CASH-E", kind: "cash-in", amount: 1_000, at: new Date(Date.now() + 3_000).toISOString(), reason: "x", actorUsername: "widya" };
  const salesBefore = (await db.all("pos_sales")).length;
  const r = await pos.reconcileShift(k2Dev, "SH-E", {
    registerCode: "K2", openingCash: 100_000, openedAt: shiftE.openedAt, closing: null,
    sales: [ref(good), { ...ref(bad), total: 999 }], cashMovements: [cm], pendingSales: [good, bad], pendingCorrections: 0,
  });
  check("atomic: failure → needs-review", r.status === "needs-review", r);
  check("atomic: no receipt, no cash, no stock left behind",
    (await db.all("pos_sales")).length === salesBefore && !(await db.get("pos_cash_movements", "CASH-E")) && !(await db.get("pos_exceptions", `exc-late-${good.id}`)));
  check("atomic: review exception + audit recorded", (await db.get("pos_exceptions", "exc-shift-reconcile-SH-E"))?.type === "shift-reconcile-review" && (await audits("SH-E")).length === 1);
}

console.log(`shift-reconcile: ${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
process.exit(0);
