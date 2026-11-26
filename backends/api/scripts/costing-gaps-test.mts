/**
 * #253 follow-up costing gaps:
 * - B3 archive sale lines without unitCost read per-item `vc_<id>` rows (not only `valuation_current`).
 * - B4 negative stock: the excess is a negative layer at the last known cost; the next GR fills it
 *   and reports a correction (actual − booked) for a NEW journal.
 * - B5 shortage without negative stock: the line is costed at the last known FIFO cost and marked.
 * Run: pnpm build && node scripts/costing-gaps-test.mts
 */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "costgap-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { PosService } = require("../dist/pos/pos.service.js");
const fifo = require("../dist/inventory/fifo.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) =>
  ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d === undefined ? "" : JSON.stringify(d)));
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;

// ---------------------------------------------------------------- B4 pure layer maths
{
  let s = fifo.emptyFifoState();
  s = fifo.receiveFifo(s, { id: "gr1", qty: 2, unitCost: 10, at: "2026-11-01", ref: "GR-1", source: "g1", origin: "purchase" }).state;
  const out = fifo.issueFifo(s, 5); // 2 from the layer, 3 negative at last cost 10
  check("B4 pure: excess booked at last known cost (5×10)", near(out.cost, 50) && out.state.deficitQty === 3, out);
  check("B4 pure: negative layer remembers booked cost", near(out.state.deficitValue, 30), out.state);
  const gr = fifo.receiveFifo(out.state, { id: "gr2", qty: 4, unitCost: 12, at: "2026-11-02", ref: "GR-2", source: "g2", origin: "purchase" });
  check("B4 pure: GR consumes the negative layer first", gr.state.deficitQty === 0 && fifo.fifoQty(gr.state) === 1, gr.state);
  check("B4 pure: correction = 3×12 − 30 = +6", near(gr.deficitCorrection, 6), gr.deficitCorrection);
  check("B4 pure: remaining layer at actual cost", gr.state.layers.length === 1 && gr.state.layers[0].unitCost === 12 && near(fifo.fifoValue(gr.state), 12));
  const cheaper = fifo.receiveFifo(out.state, { id: "gr3", qty: 1, unitCost: 8, at: "2026-11-02", ref: "GR-3", source: "g3", origin: "purchase" });
  check("B4 pure: partial fill, cheaper GR → negative correction (1×8 − 10)", near(cheaper.deficitCorrection, -2) && cheaper.state.deficitQty === 2 && near(cheaper.state.deficitValue, 20), cheaper);
  const legacyRow = fifo.fifoStateFromRow({ layers: [], deficitQty: 2, lastCost: 7, seq: 3 });
  check("B4 pure: old rows without deficitValue assume last cost", near(legacyRow.deficitValue, 14), legacyRow);
  const voided = fifo.restoreFifo(out.state, out.draws);
  check("B4 pure: void of the deficit sale clears it without correction", voided.state.deficitQty === 0 && voided.state.deficitValue === 0 && voided.deficitCorrection === 0, voided);
  const afterGr = fifo.restoreFifo(gr.state, out.draws);
  check("B4 pure: void after a GR covered the negative units → back at GR cost, +6 undone", near(afterGr.deficitCorrection, -6) && fifo.fifoQty(afterGr.state) === 6 && near(fifo.fifoValue(afterGr.state), 68), afterGr);
  check("B4 pure: own deficit reversed first, real units back to their layer", voided.state.layers.length === 1 && voided.state.layers[0].id === "gr1" && voided.state.layers[0].qty === 2, voided.state);
}

// ---------------------------------------------------------------- B4 edge: void fills ANOTHER sale's deficit
{
  let s = fifo.emptyFifoState();
  s = fifo.receiveFifo(s, { id: "g1", qty: 2, unitCost: 10, at: "2026-11-01", ref: "GR-1", source: "g1", origin: "purchase" }).state;
  s = fifo.receiveFifo(s, { id: "g2", qty: 2, unitCost: 14, at: "2026-11-02", ref: "GR-2", source: "g2", origin: "purchase" }).state;
  const saleX = fifo.issueFifo(s, 2); // 2×10 from g1
  const saleY = fifo.issueFifo(saleX.state, 5); // 2×14 from g2, 3 negative at 14 (booked 42)
  check("B4 edge pure: Y booked 2×14 + 3×14", near(saleY.cost, 70) && saleY.state.deficitQty === 3 && near(saleY.state.deficitValue, 42), saleY);
  const voidX = fifo.restoreFifo(saleY.state, saleX.draws);
  check("B4 edge pure: X's 2 units fill Y's negative stock", voidX.state.deficitQty === 1 && near(voidX.state.deficitValue, 14) && fifo.fifoQty(voidX.state) === -1, voidX.state);
  check("B4 edge pure: correction = 2×10 − 2×14 = −8", near(voidX.deficitCorrection, -8), voidX.deficitCorrection);
  check("B4 edge pure: inventory value unchanged (no layer added)", near(voidX.value, 20) && voidX.state.layers.length === 0, voidX);
  const voidYAfter = fifo.restoreFifo(voidX.state, saleY.draws);
  // Y's 2 covered negative units come back at the covering cost (10); X's −8 is undone (+8).
  check("B4 edge pure: then voiding Y undoes the correction (+8)", near(voidYAfter.deficitCorrection, 8) && voidYAfter.state.deficitQty === 0 && fifo.fifoQty(voidYAfter.state) === 4, voidYAfter);
  check("B4 edge pure: layers back to 2×10 + 2×14", near(fifo.fifoValue(voidYAfter.state), 48), voidYAfter.state.layers);
  const own = fifo.restoreFifo(saleY.state, saleY.draws);
  check("B4 edge pure: voiding Y alone posts no correction", own.deficitCorrection === 0 && own.state.deficitQty === 0 && near(fifo.fifoValue(own.state), 28), own);
  const partial = fifo.restoreFifo(saleY.state, fifo.scaleDraws(saleX.draws, 0.5));
  check("B4 edge pure: partial return (1 unit) → 1×10 − 14 = −4", near(partial.deficitCorrection, -4) && partial.state.deficitQty === 2, partial);
}

// ---------------------------------------------------------------- master integration
const db = await createDataStore();
const pos = new PosService(db, {});
const device = { id: "dev-master", name: "Master", role: "master", registerCode: "K1" };
const now = new Date().toISOString();
const base = { version: 1, deletedAt: null, createdAt: now, updatedAt: now, originDeviceId: device.id };
await db.put("pos_shifts", { ...base, id: "sh1", registerCode: "K1", deviceId: device.id, cashierUsername: "kasir", cashierName: "Kasir", openingCash: 0, status: "open", openedAt: now });
const mv = (itemId: string, id: string, extra: Record<string, unknown>) => ({ ...base, id, itemId, sku: itemId.toUpperCase(), name: itemId, unit: "pcs", locationId: "warehouse", ...extra });

let n = 0;
async function sell(itemId: string, quantity: number) {
  n += 1;
  const total = 20 * quantity;
  return pos.submitSale(device, {
    id: `sale-${n}`, registerCode: "K1", saleNo: `S-${n}`, shiftId: "sh1", status: "completed", completedAt: now,
    cashierUsername: "kasir", cashierName: "Kasir", paymentMethod: "cash", tendered: total, total, tax: 0,
    promoDiscount: 0, pointsRedeemValue: 0, discount: 0,
    lines: [{ productId: itemId, sku: itemId.toUpperCase(), name: itemId, unit: "pcs", quantity, unitPrice: 20, lineTotal: total }],
  });
}

// ---- B3: archive line without unitCost, cost only in the per-item row.
await db.put("inventory", { ...base, id: "item-arc", name: "Arsip", sku: "ARC", unit: "pcs", sellPrice: 20, quantity: 0 });
await db.put("valuations", { ...base, id: "vc_item-arc", itemId: "item-arc", unitCost: 7, _kind: "cost" });
const arc = await pos.importArchiveSale(device, {
  id: "arc-1", registerCode: "MIG", saleNo: "ARC-1", status: "completed", completedAt: now, total: 40, paymentMethod: "cash",
  lines: [{ productId: "item-arc", sku: "ARC", name: "Arsip", unit: "pcs", quantity: 2, unitPrice: 20, lineTotal: 40 }],
});
check("B3: archive line costed from vc_<itemId> (7)", near(Number(arc.lines[0].unitCost), 7), arc.lines[0]);
await db.put("valuations", { ...base, id: "valuation_current", costs: { "item-arc2": 5 } });
await db.put("inventory", { ...base, id: "item-arc2", name: "Arsip 2", sku: "ARC2", unit: "pcs", sellPrice: 20, quantity: 0 });
const arc2 = await pos.importArchiveSale(device, {
  id: "arc-2", registerCode: "MIG", saleNo: "ARC-2", status: "completed", completedAt: now, total: 20, paymentMethod: "cash",
  lines: [{ productId: "item-arc2", sku: "ARC2", name: "Arsip 2", unit: "pcs", quantity: 1, unitPrice: 20, lineTotal: 20 }],
});
check("B3: legacy valuation_current still read when no per-item row", near(Number(arc2.lines[0].unitCost), 5), arc2.lines[0]);
await db.put("valuations", { ...base, id: "vc_item-arc2", itemId: "item-arc2", unitCost: 6, _kind: "cost" });
const arc3 = await pos.importArchiveSale(device, {
  id: "arc-3", registerCode: "MIG", saleNo: "ARC-3", status: "completed", completedAt: now, total: 20, paymentMethod: "cash",
  lines: [{ productId: "item-arc2", sku: "ARC2", name: "Arsip 2", unit: "pcs", quantity: 1, unitPrice: 20, lineTotal: 20 }],
});
check("B3: per-item row preferred over legacy format", near(Number(arc3.lines[0].unitCost), 6), arc3.lines[0]);

// ---- B4: negative stock allowed, sale beyond stock, then GR.
await db.put("pos_server_settings", { ...base, id: "default", allowNegativeStock: true });
await db.put("inventory", { ...base, id: "item-neg", name: "Neg", sku: "NEG", unit: "pcs", sellPrice: 20, quantity: 0 });
await pos.applyStockMovement(mv("item-neg", "mv-neg-gr1", { type: "purchase_in", quantity: 2, unitCost: 10, refNumber: "GR-N1", transferId: "gr-n1", date: "2026-11-01" }), device.id);
const sNeg = await sell("item-neg", 5);
check("B4: sale beyond stock costed 2×10 + 3×10 (last known)", near(sNeg.lines[0].costTotal, 50), sNeg.lines[0]);
const negRow = await db.get("valuations", "fifo_item-neg");
check("B4: negative layer stored with booked value", negRow.deficitQty === 3 && near(negRow.deficitValue, 30), negRow);
const grRes = await pos.fifoApplyMovements([
  mv("item-neg", "mv-neg-gr2", { type: "purchase_in", quantity: 4, unitCost: 12, refNumber: "GR-N2", transferId: "gr-n2", date: "2026-11-02" }),
], device.id);
check("B4: GR reports correction +6 for the filled negative layer", near(grRes[0].deficitCorrection, 6), grRes);
check("B4: GR value itself unchanged (4×12, full receipt)", near(grRes[0].value, 48), grRes);
const ledger = await db.get("_stock_ledger", "mv-neg-gr2");
check("B4: correction kept on the ledger (idempotent replay)", near(ledger.fifoDeficitCorrection, 6), ledger);
const replay = await pos.fifoApplyMovements([
  mv("item-neg", "mv-neg-gr2", { type: "purchase_in", quantity: 4, unitCost: 12, refNumber: "GR-N2", transferId: "gr-n2", date: "2026-11-02" }),
], device.id);
check("B4: replay returns the same correction, no second fill", near(replay[0].deficitCorrection, 6) && Number((await db.get("inventory", "item-neg")).quantity) === 1, replay);
const after = await db.get("valuations", "fifo_item-neg");
check("B4: one unit left at actual cost 12", after.deficitQty === 0 && near(after.value, 12), after);

// ---- B4 edge: a void / return whose units fill another sale's negative stock posts a correction.
await db.put("inventory", { ...base, id: "item-vx", name: "Vx", sku: "VX", unit: "pcs", sellPrice: 20, quantity: 0 });
await pos.applyStockMovement(mv("item-vx", "mv-vx-gr1", { type: "purchase_in", quantity: 2, unitCost: 10, refNumber: "GR-V1", transferId: "gr-v1", date: "2026-11-01" }), device.id);
await pos.applyStockMovement(mv("item-vx", "mv-vx-gr2", { type: "purchase_in", quantity: 3, unitCost: 14, refNumber: "GR-V2", transferId: "gr-v2", date: "2026-11-02" }), device.id);
const sX = await sell("item-vx", 2); // 2×10
const sY = await sell("item-vx", 6); // 3×14 + 3 negative at 14
check("B4 edge: Y went negative (−3)", Number((await db.get("inventory", "item-vx")).quantity) === -3 && near(sY.lines[0].costTotal, 84), sY.lines[0]);
const vX = await pos.updateSaleStatus(device, sX.id, "voided");
check("B4 edge: void X records correction 2×10 − 2×14 = −8", Array.isArray(vX.fifoCorrections) && vX.fifoCorrections.length === 1 && vX.fifoCorrections[0].key === "voided" && near(vX.fifoCorrections[0].amount, -8), vX.fifoCorrections);
const stored = await db.get("pos_sales", sX.id);
check("B4 edge: correction persisted on the sale", Array.isArray(stored.fifoCorrections) && near(stored.fifoCorrections[0].amount, -8), stored.fifoCorrections);
const vxRow = await db.get("valuations", "fifo_item-vx");
check("B4 edge: one negative unit left at its booked cost", vxRow.deficitQty === 1 && near(vxRow.deficitValue, 14) && Number(vxRow.qty) === -1, vxRow);
const vY = await pos.updateSaleStatus(device, sY.id, "voided");
check("B4 edge: voiding the negative sale afterwards undoes X's correction (+8)", Array.isArray(vY.fifoCorrections) && near(vY.fifoCorrections[0].amount, 8), vY.fifoCorrections);
const vxBack = await db.get("valuations", "fifo_item-vx");
check("B4 edge: layers back to 2×10 + 3×14", vxBack.deficitQty === 0 && Number(vxBack.qty) === 5 && near(vxBack.value, 62), vxBack);
// Partial return filling another sale's negative stock.
const sR = await sell("item-vx", 2); // 2×10
const sN = await sell("item-vx", 4); // 3×14 + 1 negative at 14
const ret = await pos.returnSaleLines(device, sR.id, { id: "ret-vx-1", lines: [{ lineIndex: 0, quantity: 1 }] });
check("B4 edge: return of 1 unit records 1×10 − 14 = −4", Array.isArray(ret.sale.fifoCorrections) && ret.sale.fifoCorrections[0].key === "ret-ret-vx-1" && near(ret.sale.fifoCorrections[0].amount, -4), ret.sale.fifoCorrections);
check("B4 edge: return doc keeps the correction", near(ret.return.fifoDeficitCorrection, -4), ret.return);
void sN;

// ---- B5: negative stock NOT allowed, stock 0 → line must still carry HPP (last known, marked).
await db.put("pos_server_settings", { ...base, id: "default", allowNegativeStock: false });
await db.put("inventory", { ...base, id: "item-zero", name: "Zero", sku: "ZERO", unit: "pcs", sellPrice: 20, quantity: 0 });
await pos.applyStockMovement(mv("item-zero", "mv-z-gr1", { type: "purchase_in", quantity: 1, unitCost: 9, refNumber: "GR-Z1", transferId: "gr-z1", date: "2026-11-01" }), device.id);
const sZero = await sell("item-zero", 3);
const zl = sZero.lines[0];
check("B5: stock stops at 0 (1 drawn)", zl.stockDeducted === 1 && Number((await db.get("inventory", "item-zero")).quantity) === 0, zl);
check("B5: line has HPP: 1×9 drawn + 2×9 last known = 27", near(zl.costTotal, 27) && near(zl.unitCost * 3, 27), zl);
check("B5: estimate is marked on the line", zl.costSource === "fifo+last-known" && zl.costEstimatedBaseQty === 2 && near(zl.costEstimatedValue, 18), zl);
check("B5: sale flagged for review", Array.isArray(sZero.reviewReasons) && sZero.reviewReasons.includes("hpp-estimasi:item-zero"), sZero.reviewReasons);
const zRow = await db.get("valuations", "fifo_item-zero");
check("B5: no negative layer created when negative stock is off", Number(zRow.deficitQty) === 0 && Number(zRow.qty) === 0, zRow);

// ---- Return of a line with an estimated (B5) cost: the GL reversal = FIFO restored + estimate.
const zRet = await pos.returnSaleLines(device, sZero.id, { id: "ret-z-1", lines: [{ lineIndex: 0, quantity: 3 }] });
const zDoc = zRet.return.lines[0];
check("B5 return: COGS reversed at the sale cost (27)", near(zDoc.costReversed, 27), zDoc);
check("B5 return: only the drawn unit goes back to FIFO (1×9)", near(zDoc.costFifoRestored, 9) && near(zDoc.baseQuantity, 1), zDoc);
check("B5 return: the estimate is reversed without a layer (2×9)", near(zDoc.costEstimatedReversed, 18) && near(zDoc.costEstimatedBaseQty, 2), zDoc);
const zBack = await db.get("valuations", "fifo_item-zero");
check("B5 return: stock and layer back to 1×9", Number((await db.get("inventory", "item-zero")).quantity) === 1 && near(zBack.value, 9) && Number(zBack.qty) === 1, zBack);

if (failures.length) {
  console.log(`costing-gaps: ${failures.length} failed`);
  process.exit(1);
}
console.log(`costing-gaps: ${passed} checks passed`);
process.exit(0);
