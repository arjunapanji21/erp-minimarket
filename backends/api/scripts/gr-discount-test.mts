/**
 * GR line + final discount: percent vs nominal, pro-rata allocation of the final discount with
 * exact-cent rounding, discounted FIFO layer cost, AP amount (discount before PPN), validation
 * on REST create/update and sync push, and old receipts without discount fields.
 * Run: pnpm build && node scripts/gr-discount-test.mts
 */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "gr-disc-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { PosService } = require("../dist/pos/pos.service.js");
const { EntitiesService } = require("../dist/entities/entities.service.js");
const { SyncService } = require("../dist/sync/sync.service.js");
const gd = require("../dist/inventory/gr-discount.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) =>
  ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d === undefined ? "" : JSON.stringify(d)));
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
const sum = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100;

// ---------------------------------------------------------------- pure maths
check("percent: 10% of 100.000", gd.grDiscountAmount(100_000, "percent", 10) === 10_000);
check("nominal: Rp 7.500 off the line", gd.grDiscountAmount(100_000, "fixed", 7_500) === 7_500);
check("same value, different kind", gd.grDiscountAmount(50_000, "percent", 20) === 10_000 && gd.grDiscountAmount(50_000, "fixed", 20) === 20);

const shares = gd.allocateProRata(100, [500, 500, 500]);
check("100 over three equal lines → 33,34 / 33,33 / 33,33", shares.join() === "33.34,33.33,33.33" && sum(shares) === 100, shares);
const uneven = gd.allocateProRata(1_000, [90_000, 20_000, 7_000]);
check("pro rata by value, remainder to the largest fraction", uneven.join() === "769.23,170.94,59.83" && sum(uneven) === 1_000, uneven);

const doc = {
  discountKind: "fixed",
  discountValue: 1_000,
  lines: [
    { description: "Gula", receivedQty: 10, unitCost: 10_000, discountKind: "percent", discountValue: 10 }, // 90.000
    { description: "Kopi", receivedQty: 3, unitCost: 7_000, discountKind: "fixed", discountValue: 1_000 }, // 20.000
    { description: "Teh", receivedQty: 7, unitCost: 1_000 }, // 7.000
  ],
};
const t = gd.computeGrDiscountTotals(doc);
check("subtotal / line discounts / after line", t.subtotal === 128_000 && t.lineDiscountTotal === 11_000 && t.afterLineDiscount === 117_000, t);
check("final discount Rp 1.000 → net 116.000", t.globalDiscount === 1_000 && t.netTotal === 116_000, t);
check("final shares sum exactly", sum(t.lines.map((l: { globalShare: number }) => l.globalShare)) === 1_000);
check("line nets sum to the net total", sum(t.lines.map((l: { net: number }) => l.net)) === 116_000);
const pct = gd.computeGrDiscountTotals({ ...doc, discountKind: "percent", discountValue: 5 });
check("final 5% of 117.000 = 5.850", pct.globalDiscount === 5_850 && pct.netTotal === 111_150, pct);
// AP / PPN: discounts come off before PPN (exclude 11%).
const apExclude = Math.round(t.netTotal * 1.11 * 100) / 100;
check("AP with PPN exclude = (116.000) × 1,11", apExclude === 128_760);

// ---------------------------------------------------------------- validation
check("valid document", gd.validateGrDiscountRow(doc) === null);
check("old receipt without discount fields passes", gd.validateGrDiscountRow({ lines: [{ receivedQty: 1, unitCost: 5 }] }) === null);
check("negative line discount rejected", gd.validateGrDiscountRow({ lines: [{ receivedQty: 1, unitCost: 5, discountKind: "fixed", discountValue: -1 }] }) !== null);
check("line % > 100 rejected", gd.validateGrDiscountRow({ lines: [{ receivedQty: 1, unitCost: 5, discountKind: "percent", discountValue: 120 }] }) !== null);
check("line Rp > line value rejected", gd.validateGrDiscountRow({ lines: [{ receivedQty: 1, unitCost: 5, discountKind: "fixed", discountValue: 6 }] }) !== null);
check("final Rp > subtotal after line discounts rejected", gd.validateGrDiscountRow({ ...doc, discountValue: 117_000.01 }) !== null);
check("final negative rejected", gd.validateGrDiscountRow({ ...doc, discountValue: -5 }) !== null);
check("unknown kind rejected", gd.validateGrDiscountRow({ ...doc, discountKind: "bogus" }) !== null);

// ---------------------------------------------------------------- master integration
const db = await createDataStore();
const pos = new PosService(db, {});
const entities = new EntitiesService(db, pos);
const sync = new SyncService(db, pos, { assertMutationAllowed: async () => undefined });
const master = { id: "master-pc", name: "Master", role: "master" };
const owner = { id: "u1", username: "owner", role: "owner" };
const now = new Date().toISOString();
const base = { version: 1, deletedAt: null, createdAt: now, updatedAt: now, originDeviceId: master.id };
for (const id of ["gula", "kopi", "teh"]) {
  await db.put("inventory", { ...base, id, name: id, sku: id, unit: "pcs", sellPrice: 20_000, quantity: 0 });
}

// REST create stores the discounts; old documents are read back unchanged.
const gr = { id: "gr-1", number: "GR-1", vendor: "PT Pemasok", date: "2026-11-10", status: "posted", ...doc };
gr.lines = gr.lines.map((l, i) => ({ ...l, id: `grl-${i}`, itemId: ["gula", "kopi", "teh"][i] }));
const saved = await entities.create("goods_receipts", gr, master.id);
check("GR with discounts saved", saved.discountValue === 1_000 && saved.lines[0].discountValue === 10, saved);
await entities.create("goods_receipts", { id: "gr-old", number: "GR-0", vendor: "Lama", lines: [{ receivedQty: 2, unitCost: 500 }] }, master.id);
const old = await db.get("goods_receipts", "gr-old");
check("old GR keeps no discount fields (reads as 0)", old.discountValue === undefined && gd.computeGrDiscountTotals(old).netTotal === 1_000, old);

let restError = "";
try {
  await entities.create("goods_receipts", { id: "gr-bad", number: "GR-X", lines: [{ receivedQty: 1, unitCost: 100, discountKind: "fixed", discountValue: 200 }] }, master.id);
} catch (error) {
  restError = String((error as Error).message);
}
check("REST create rejects line discount above line value", restError.includes("melebihi"), restError);
check("rejected GR not stored", (await db.get("goods_receipts", "gr-bad")) == null);
let updateError = "";
try {
  await entities.update("goods_receipts", "gr-1", { discountKind: "percent", discountValue: 150 }, master.id);
} catch (error) {
  updateError = String((error as Error).message);
}
check("REST update rejects final % above 100", updateError.includes("100"), updateError);

// Sync push (slave / outbox path): invalid discount rejected, valid and old rows accepted.
const change = (id: string, payload: Record<string, unknown>) => ({
  changeId: `chg-${id}`, entity: "goods_receipts", entityId: id, operation: "insert", version: 1, changedAt: now, payload: { id, ...payload },
});
const pushed = await sync.push(master, [
  change("gr-s-ok", { number: "GR-S1", ...doc }),
  change("gr-s-old", { number: "GR-S0", lines: [{ receivedQty: 1, unitCost: 10 }] }),
  change("gr-s-bad", { number: "GR-S2", lines: [{ receivedQty: 1, unitCost: 10, discountKind: "percent", discountValue: -3 }] }),
], owner);
check("sync accepts valid and old GR rows", pushed.acceptedChangeIds.includes("chg-gr-s-ok") && pushed.acceptedChangeIds.includes("chg-gr-s-old"), pushed);
check("sync rejects a negative discount", pushed.rejected.some((r: { changeId: string }) => r.changeId === "chg-gr-s-bad"), pushed);

// FIFO: the GR purchase_in movement carries the discounted cost per base unit → layer at that cost.
const totals = gd.computeGrDiscountTotals(gr);
let layerValue = 0;
for (const [i, line] of gr.lines.entries()) {
  const unitCost = totals.lines[i].netUnitCost;
  await pos.applyStockMovement(
    { ...base, id: `mv-${i}`, type: "purchase_in", itemId: line.itemId, sku: line.itemId, name: line.itemId, unit: "pcs", quantity: line.receivedQty, unitCost, refNumber: "GR-1", transferId: "gr-1", date: "2026-11-10", locationId: "warehouse" },
    master.id,
  );
  const layer = (await db.get("valuations", `fifo_${line.itemId}`))?.layers?.[0];
  layerValue += layer.qty * layer.unitCost;
  if (i === 0) check("Gula layer: (90.000 − 769,23) / 10 = 8.923,077", near(layer.unitCost, 8_923.077) && layer.qty === 10, layer);
  if (i === 1) check("Kopi layer: (20.000 − 170,94) / 3", near(layer.unitCost * 3, 19_829.06), layer);
  if (i === 2) check("Teh layer: (7.000 − 59,83) / 7", near(layer.unitCost * 7, 6_940.17), layer);
}
check("FIFO stock value = discounted net total 116.000", near(layerValue, 116_000), layerValue);

console.log(`gr-discount: ${passed} passed, ${failures.length} failed`);
if (failures.length > 0) process.exit(1);
process.exit(0);
