/** #186: promo/points discounts that cannot be tied to a real promo/member are flagged for review. */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "pos-disc-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { PosService } = require("../dist/pos/pos.service.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));

const db = await createDataStore();
const pos = new PosService(db, {});
const device = { id: "dev-master", name: "Master", role: "master", registerCode: "K1" };
const now = new Date().toISOString();
const base = { version: 1, deletedAt: null, createdAt: now, updatedAt: now, originDeviceId: device.id };
await db.put("inventory", { ...base, id: "item-a", name: "A", sku: "A", unit: "pcs", sellPrice: 10_000, quantity: 100 });
await db.put("pos_shifts", { ...base, id: "sh1", registerCode: "K1", deviceId: device.id, cashierUsername: "kasir", cashierName: "Kasir", openingCash: 0, status: "open", openedAt: now });
await db.put("promos", { ...base, id: "promo-ok", name: "Diskon", active: true });
await db.put("promos", { ...base, id: "promo-off", name: "Mati", active: false });
await db.put("promos", { ...base, id: "promo-ltd", name: "Terbatas", active: true, usageLimit: 2 });
await db.put("members", { ...base, id: "mem1", name: "Budi", points: 500 });

let n = 0;
async function sell(extra: Record<string, unknown>, discount: number) {
  n += 1;
  return pos.submitSale(device, {
    id: `sale-${n}`, registerCode: "K1", saleNo: `S-${n}`, shiftId: "sh1", status: "completed", completedAt: now,
    cashierUsername: "kasir", cashierName: "Kasir", paymentMethod: "cash", tendered: 10_000, total: 10_000 - discount, tax: 0,
    promoDiscount: 0, pointsRedeemValue: 0, discount,
    lines: [{ productId: "item-a", sku: "A", name: "A", unit: "pcs", quantity: 1, unitPrice: 10_000, lineTotal: 10_000 }],
    ...extra,
  });
}
const reasons = (sale: Record<string, unknown>) => (sale.reviewReasons ?? []) as string[];

check("real active promo is not flagged", !reasons(await sell({ promoId: "promo-ok", promoDiscount: 1000 }, 1000)).includes("promo-tidak-terverifikasi"));
check("unknown promo id is flagged", reasons(await sell({ promoId: "ghost", promoDiscount: 1000 }, 1000)).includes("promo-tidak-terverifikasi"));
check("inactive promo is flagged", reasons(await sell({ promoId: "promo-off", promoDiscount: 1000 }, 1000)).includes("promo-tidak-terverifikasi"));
check("promoDiscount without promoId is flagged", reasons(await sell({ promoDiscount: 1000 }, 1000)).includes("promo-tidak-terverifikasi"));
check("real member points not flagged", !reasons(await sell({ memberId: "mem1", pointsRedeemed: 100, pointsRedeemValue: 1000 }, 1000)).includes("poin-tidak-terverifikasi"));
check("points without member flagged", reasons(await sell({ pointsRedeemed: 100, pointsRedeemValue: 1000 }, 1000)).includes("poin-tidak-terverifikasi"));
check("points for unknown member flagged", reasons(await sell({ memberId: "ghost", pointsRedeemed: 100, pointsRedeemValue: 1000 }, 1000)).includes("poin-tidak-terverifikasi"));
// #197: quota is counted from sales, not from the client counter.
check("1st use of a limited promo is fine", !reasons(await sell({ promoId: "promo-ltd", promoDiscount: 500 }, 500)).includes("promo-kuota-terlampaui"));
check("2nd use is fine", !reasons(await sell({ promoId: "promo-ltd", promoDiscount: 500 }, 500)).includes("promo-kuota-terlampaui"));
const third = await sell({ promoId: "promo-ltd", promoDiscount: 500 }, 500);
check("3rd use exceeds the quota and is flagged", reasons(third).includes("promo-kuota-terlampaui"), reasons(third));
await pos.updateSaleStatus(device, third.id, "voided");
await pos.updateSaleStatus(device, "sale-" + (n - 1), "voided");
check("voided sales release quota", !reasons(await sell({ promoId: "promo-ltd", promoDiscount: 500 }, 500)).includes("promo-kuota-terlampaui"));
// #227: the master reports promo usage from completed sales (voided ones excluded).
const usage = await pos.promoUsage();
check("usage counts completed sales of the limited promo", usage.usage["promo-ltd"] === 2, usage);
check("promos without a limit are not listed", !("promo-ok" in usage.usage), usage);
const plain = await sell({}, 0);
check("plain sale has no review reasons", reasons(plain).length === 0, reasons(plain));
const exc = await db.find("pos_exceptions", {});
check("exceptions recorded", exc.some((e: { type?: string; kind?: string }) => (e.type ?? e.kind) === "promo-unverified") && exc.some((e: { type?: string; kind?: string }) => (e.type ?? e.kind) === "points-unverified"), exc.map((e: Record<string, unknown>) => e.type ?? e.kind));

if (failures.length) {
  console.log(`pos-discount-verify: ${failures.length} failed`);
  process.exit(1);
}
console.log(`pos-discount-verify: ${passed} checks passed`);
process.exit(0);
