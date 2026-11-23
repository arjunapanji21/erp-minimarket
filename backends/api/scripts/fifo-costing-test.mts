/**
 * Owner policy (#253 follow-up): COGS, stock value and Persediaan journals use FIFO actual purchase
 * cost from GR layers; the moving average (`valuations/vc_<id>`) is a UI helper only.
 * Run: pnpm build && node scripts/fifo-costing-test.mts
 */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "fifo-")), "t.db");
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

// ---------------------------------------------------------------- pure layer maths
{
  let s = fifo.emptyFifoState();
  s = fifo.receiveFifo(s, { id: "gr1", qty: 5, unitCost: 10, at: "2026-11-01", ref: "GR-1", source: "g1", origin: "purchase" }).state;
  s = fifo.receiveFifo(s, { id: "gr2", qty: 5, unitCost: 12, at: "2026-11-02", ref: "GR-2", source: "g2", origin: "purchase" }).state;
  const out = fifo.issueFifo(s, 7);
  check("pure: oldest layer consumed first", out.draws[0].id === "gr1" && out.draws[0].qty === 5 && out.draws[1].id === "gr2" && out.draws[1].qty === 2, out.draws);
  check("pure: cost spans two layers (5×10 + 2×12)", near(out.cost, 74), out.cost);
  check("pure: 3 left at 12", fifo.fifoQty(out.state) === 3 && near(fifo.fifoValue(out.state), 36));
  const back = fifo.restoreFifo(out.state, out.draws);
  check("pure: restore puts the original layers back", back.state.layers.map((l: { id: string; qty: number }) => `${l.id}:${l.qty}`).join(",") === "gr1:5,gr2:5", back.state.layers);
  check("pure: restore value = original cost", near(back.value, 74));
  const ret = fifo.issueFifo(s, 2, { preferSource: "g2" });
  check("pure: purchase return takes its own GR layer first", ret.draws.length === 1 && ret.draws[0].id === "gr2" && near(ret.cost, 24), ret.draws);
  check("pure: surplus at latest purchase cost", fifo.latestCost(s) === 12);
  const seeded = fifo.seedFifoState({ itemId: "x", quantity: 4, recordedCost: 9, at: "0000-00-00" });
  check("pure: legacy stock → one opening layer at the recorded cost", seeded.layers.length === 1 && seeded.layers[0].qty === 4 && seeded.layers[0].unitCost === 9 && seeded.layers[0].origin === "opening");
  const short = fifo.issueFifo(seeded, 6);
  check("pure: issue beyond stock → deficit at last cost", short.state.deficitQty === 2 && near(short.cost, 54), short);
  const filled = fifo.receiveFifo(short.state, { id: "gr3", qty: 5, unitCost: 11, at: "2026-11-03", ref: "GR-3", source: "g3", origin: "purchase" }).state;
  check("pure: next receipt fills the deficit first", filled.deficitQty === 0 && fifo.fifoQty(filled) === 3, filled);
}

// ---------------------------------------------------------------- master integration
const db = await createDataStore();
const pos = new PosService(db, {});
const device = { id: "dev-master", name: "Master", role: "master", registerCode: "K1" };
const now = new Date().toISOString();
const base = { version: 1, deletedAt: null, createdAt: now, updatedAt: now, originDeviceId: device.id };
// Legacy item: 4 on hand, recorded cost 9 (no GR history).
await db.put("inventory", { ...base, id: "item-a", name: "Item A", sku: "A", unit: "pcs", sellPrice: 20, quantity: 4 });
await db.put("valuations", { ...base, id: "vc_item-a", itemId: "item-a", unitCost: 9, _kind: "cost" });
await db.put("pos_shifts", { ...base, id: "sh1", registerCode: "K1", deviceId: device.id, cashierUsername: "kasir", cashierName: "Kasir", openingCash: 0, status: "open", openedAt: now });

const layers = async () => ((await db.get("valuations", "fifo_item-a"))?.layers ?? []) as Array<{ id: string; qty: number; unitCost: number }>;
const layerKey = async () => (await layers()).map((l) => `${l.id}:${l.qty}@${l.unitCost}`).join(",");
const qty = async () => Number((await db.get("inventory", "item-a")).quantity);
const mv = (id: string, extra: Record<string, unknown>) => ({ ...base, id, itemId: "item-a", sku: "A", name: "Item A", unit: "pcs", locationId: "warehouse", ...extra });

await pos.applyStockMovement(mv("mv-gr1", { type: "purchase_in", quantity: 5, unitCost: 10, refNumber: "GR-1", transferId: "gr-1", date: "2026-11-01" }), device.id);
check("legacy stock seeded as opening layer before the first GR", (await layerKey()) === "open-item-a:4@9,mv-gr1:5@10", await layerKey());
await pos.applyStockMovement(mv("mv-gr2", { type: "purchase_in", quantity: 5, unitCost: 12, refNumber: "GR-2", transferId: "gr-2", date: "2026-11-02" }), device.id);
check("second GR is its own layer", (await layerKey()) === "open-item-a:4@9,mv-gr1:5@10,mv-gr2:5@12", await layerKey());
const reapply = await pos.applyStockMovement(mv("mv-gr2", { type: "purchase_in", quantity: 5, unitCost: 12, refNumber: "GR-2", transferId: "gr-2", date: "2026-11-02" }), device.id);
check("re-applied GR does not add a layer twice", !reapply.applied && (await layerKey()) === "open-item-a:4@9,mv-gr1:5@10,mv-gr2:5@12");

// The moving-average helper says 50: it must never be used for COGS.
await db.put("valuations", { ...base, id: "vc_item-a", itemId: "item-a", unitCost: 50, _kind: "cost" });

let n = 0;
async function sell(quantity: number) {
  n += 1;
  const total = 20 * quantity;
  return pos.submitSale(device, {
    id: `sale-${n}`, registerCode: "K1", saleNo: `S-${n}`, shiftId: "sh1", status: "completed", completedAt: now,
    cashierUsername: "kasir", cashierName: "Kasir", paymentMethod: "cash", tendered: total, total, tax: 0,
    promoDiscount: 0, pointsRedeemValue: 0, discount: 0,
    // An old client may still stamp an average cost: the master must ignore it.
    lines: [{ productId: "item-a", sku: "A", name: "Item A", unit: "pcs", quantity, unitPrice: 20, lineTotal: total, unitCost: 50 }],
  });
}
const s1 = await sell(6);
const line = s1.lines[0];
check("POS COGS spans two layers: 4×9 + 2×10 = 56", near(line.costTotal, 56) && near(line.unitCost * 6, 56), line);
check("sale marked FIFO", s1.costMethod === "fifo");
check("average / client cost never used for COGS", !near(line.unitCost, 50) && !near(line.unitCost, 9));
check("layers after sale", (await layerKey()) === "mv-gr1:3@10,mv-gr2:5@12", await layerKey());

await pos.updateSaleStatus(device, s1.id, "voided");
check("void restores the original layers at their original cost", (await layerKey()) === "open-item-a:4@9,mv-gr1:5@10,mv-gr2:5@12", await layerKey());
await pos.updateSaleStatus(device, s1.id, "voided");
check("second void is idempotent", (await layerKey()) === "open-item-a:4@9,mv-gr1:5@10,mv-gr2:5@12" && (await qty()) === 14, [await layerKey(), await qty()]);

const s2 = await sell(6);
await pos.returnSaleLines(device, s2.id, { id: "ret-1", lines: [{ lineIndex: 0, quantity: 3 }], reason: "t" });
check("partial return restores half of each draw at its cost", (await layerKey()) === "open-item-a:2@9,mv-gr1:4@10,mv-gr2:5@12", await layerKey());
await pos.returnSaleLines(device, s2.id, { id: "ret-1", lines: [{ lineIndex: 0, quantity: 3 }], reason: "t" });
check("replayed return id does not restore twice", (await layerKey()) === "open-item-a:2@9,mv-gr1:4@10,mv-gr2:5@12", await layerKey());

// Back-office movements through the FIFO endpoint (stock count / adjustment / SO delivery).
const res1 = await pos.fifoApplyMovements([
  mv("mv-short", { type: "adjustment", quantity: -3, refNumber: "ST-1", transferId: "st-1", date: "2026-11-05" }),
], device.id);
check("count shortage consumes FIFO: 2×9 + 1×10 = 28", res1[0].status === "applied" && near(res1[0].value, -28), res1);
const res2 = await pos.fifoApplyMovements([
  mv("mv-surplus", { type: "adjustment", quantity: 2, refNumber: "ST-1", transferId: "st-1", date: "2026-11-05" }),
], device.id);
check("count surplus valued at the latest purchase cost (12)", near(res2[0].value, 24), res2);
const res3 = await pos.fifoApplyMovements([
  mv("mv-short", { type: "adjustment", quantity: -3, refNumber: "ST-1", transferId: "st-1", date: "2026-11-05" }),
], device.id);
check("re-sent movement returns the stored value without consuming again", near(res3[0].value, -28) && (await qty()) === 10, [res3, await qty()]);
const so = await pos.fifoApplyMovements([mv("mv-so", { type: "sales_out", quantity: 2, refNumber: "SO-1", transferId: "so-1", date: "2026-11-06" })], device.id);
check("SO delivery COGS from FIFO: 2×10", near(so[0].value, -20), so);

// Purchase return of GR-2 takes GR-2's own layer.
await pos.applyStockMovement(mv("mv-ret", { type: "purchase_out", quantity: 2, refNumber: "RB-GR-2-1", transferId: "gr-2", date: "2026-11-07" }), device.id);
const ledger = await db.get("_stock_ledger", "mv-ret");
check("purchase return reverses at its GR layer cost (2×12)", near(ledger.fifoValue, -24) && ledger.fifoDraws.every((d: { source: string }) => d.source === "gr-2"), ledger);

// Stock value report = FIFO layers, not the average helper.
const report = await pos.valuationReport({ view: "valuation", limit: 10 });
const row = report.items.find((r: { id: string }) => r.id === "item-a");
const expected = (await layers()).reduce((s, l) => s + l.qty * l.unitCost, 0);
check("valuation report = FIFO layer value", row && near(row.totalValue, expected) && !near(row.unitCost, 50), { row, expected });
check("layers and stock agree", (await layers()).reduce((s, l) => s + l.qty, 0) === (await qty()), [await layerKey(), await qty()]);

if (failures.length) {
  console.log(`fifo-costing: ${failures.length} failed`);
  process.exit(1);
}
console.log(`fifo-costing: ${passed} checks passed`);
process.exit(0);
