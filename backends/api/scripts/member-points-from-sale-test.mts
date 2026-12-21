/** Poin member & voucher diterapkan master dari payload nota klien jarak jauh: sekali per nota, dibalik saat void/retur. */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "member-points-")), "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { PosService } = require("../dist/pos/pos.service.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));

const db = await createDataStore();
const pos = new PosService(db, {});
const slave = { id: "dev-k1", name: "Kasir 1", role: "slave", registerCode: "K1" };
const master = { id: "dev-master", name: "Master", role: "master", registerCode: "M1" };
const now = new Date().toISOString();
const base = { version: 1, deletedAt: null, createdAt: now, updatedAt: now, originDeviceId: "seed" };
await db.addDevice(slave.id, slave.name, "hash-k1");
await db.put("_device_meta", { ...base, id: slave.id, role: "slave", registerCode: "K1" });
await db.put("inventory", { ...base, id: "item-a", name: "Item a", sku: "A", unit: "pcs", sellPrice: 10_000, quantity: 500 });
await db.put("pos_shifts", { ...base, id: "sh-k1", registerCode: "K1", deviceId: slave.id, cashierUsername: "kasir", cashierName: "Kasir", openingCash: 0, status: "open", openedAt: now });
await db.put("pos_shifts", { ...base, id: "sh-m1", registerCode: "M1", deviceId: master.id, cashierUsername: "kasir", cashierName: "Kasir", openingCash: 0, status: "open", openedAt: now });
await db.put("members", { ...base, id: "mem-1", code: "M-1", name: "Siti", phone: "0811", email: "", points: 100, lifetimePointsEarned: 100, lifetimeSpend: 1_000_000, visits: 5, joinedAt: now, status: "active" });

const member = async () => (await db.get("members", "mem-1")) as Record<string, number>;
let n = 0;
function payload(extra: Record<string, unknown> = {}, shift = "sh-k1", register = "K1") {
  n += 1;
  return {
    id: `sale-${n}`, registerCode: register, saleNo: `S-${n}`, shiftId: shift, status: "completed", completedAt: now,
    cashierUsername: "kasir", cashierName: "Kasir", paymentMethod: "cash", tendered: 100_000, total: 100_000, tax: 0,
    promoDiscount: 0, pointsRedeemValue: 0, discount: 0,
    lines: [{ productId: "item-a", sku: "A", name: "Item a", unit: "pcs", quantity: 10, unitPrice: 10_000, lineTotal: 100_000 }],
    ...extra,
  };
}

// 1) Nota klien jarak jauh dengan member: poin/belanja/kunjungan diterapkan master.
const p1 = payload({ memberId: "mem-1", pointsEarned: 10, pointsRedeemed: 20 });
const s1 = await pos.submitSale(slave, p1);
let m = await member();
check("poin = 100 − 20 + 10", m.points === 90, m);
check("lifetime poin & belanja & kunjungan naik", m.lifetimePointsEarned === 110 && m.lifetimeSpend === 1_100_000 && m.visits === 6, m);
check("nota menyimpan catatan efek", (await db.get("pos_sales", s1.id)).memberEffect?.applied === true);

// 2) Idempoten: kiriman ulang dengan id sama tidak menyentuh member lagi.
const again = await pos.submitSale(slave, { ...p1 });
check("kiriman ulang = nota yang sama", again.id === s1.id);
m = await member();
check("kiriman ulang tidak menambah poin lagi", m.points === 90 && m.visits === 6, m);

// 3) Penukaran dibatasi saldo master.
const s2 = await pos.submitSale(slave, payload({ memberId: "mem-1", pointsEarned: 0, pointsRedeemed: 500 }));
m = await member();
check("tukar poin dijepit ke saldo (90 → 0)", m.points === 0 && (await db.get("pos_sales", s2.id)).memberEffect.redeemed === 90, m);

// 4) Void membalik seluruh efek; void ulang tidak membalik dua kali.
await pos.updateSaleStatus(slave, s2.id, "voided");
m = await member();
check("void s2 mengembalikan poin tukar", m.points === 90, m);
const s3 = await pos.submitSale(slave, payload({ memberId: "mem-1", pointsEarned: 10, pointsRedeemed: 0 }));
m = await member();
check("s3: +10 poin", m.points === 100, m);
await pos.updateSaleStatus(slave, s3.id, "voided");
await pos.updateSaleStatus(slave, s3.id, "voided");
m = await member();
check("void s3 (dua kali) membalik sekali: poin kembali 90", m.points === 90, m);

// 5) Retur sebagian membalik poin proporsional; retur sisa membalik sisanya + poin tukar.
const s4 = await pos.submitSale(slave, payload({ memberId: "mem-1", pointsEarned: 10, pointsRedeemed: 4 }));
m = await member();
check("s4: 90 − 4 + 10 = 96", m.points === 96, m);
await pos.returnSaleLines(slave, s4.id, { id: "ret-a", lines: [{ lineIndex: 0, quantity: 5 }], reason: "t" });
m = await member();
check("retur separuh: 5 poin diperoleh dibalik (91)", m.points === 91, m);
await pos.returnSaleLines(slave, s4.id, { id: "ret-b", lines: [{ lineIndex: 0, quantity: 5 }], reason: "t" });
m = await member();
check("retur sisa: sisa 5 poin dibalik + 4 poin tukar kembali (90)", m.points === 90, m);

// 6) Voucher terbit: tersimpan di master sekali; void menonaktifkan bila belum dipakai.
const voucher = { id: "promo-v1", code: "VCH-AAA111", name: "Voucher", kind: "fixed", value: 5_000, active: true, usageLimit: 1, usedCount: 0 };
const s5 = await pos.submitSale(slave, payload({ issuedVoucherCode: "VCH-AAA111", issuedVoucherExpiresAt: "2027-01-31", issuedVoucherPromo: voucher }));
const stored = await db.get("promos", "promo-v1");
check("voucher tersimpan di master", stored?.code === "VCH-AAA111" && stored.active === true, stored);
check("payload voucher tidak menempel di nota", !("issuedVoucherPromo" in (await db.get("pos_sales", s5.id))));
await pos.updateSaleStatus(slave, s5.id, "voided");
check("void menonaktifkan voucher yang belum terpakai", (await db.get("promos", "promo-v1")).active === false);

// 7) PC master mengurus efek notanya sendiri lewat UI: server tidak menghitung dua kali.
const before = await member();
await pos.submitSale(master, payload({ memberId: "mem-1", pointsEarned: 10, pointsRedeemed: 0 }, "sh-m1", "M1"));
const after = await member();
check("nota dari PC master tidak mengubah member di server", after.points === before.points && after.visits === before.visits, after);

// 8) Member tidak dikenal: nota tetap masuk tanpa efek.
const s6 = await pos.submitSale(slave, payload({ memberId: "hantu", pointsEarned: 5 }));
check("member tidak dikenal: nota diterima tanpa catatan efek", s6.status === "completed" && !s6.memberEffect, s6.memberEffect);

// 9) Void / retur dari PC master atas nota kasir slave: server membalik poin tepat sekali dan menandai nota
// (memberEffect.applied) sehingga UI master tidak membalik lagi. Void ulang dan retur setelah void tidak membalik dua kali.
await db.put("members", { ...(await db.get("members", "mem-1")), points: 100, lifetimePointsEarned: 100, lifetimeSpend: 1_000_000, visits: 5 });
const s7 = await pos.submitSale(slave, payload({ memberId: "mem-1", pointsEarned: 10, pointsRedeemed: 0 }));
check("s7: master menandai efek diterapkan", (await db.get("pos_sales", s7.id)).memberEffect?.applied === true);
m = await member();
check("s7: 100 + 10 = 110", m.points === 110 && m.visits === 6, m);
const v7 = await pos.updateSaleStatus(master, s7.id, "voided");
m = await member();
check("void dari master membalik poin sekali (100)", m.points === 100 && m.visits === 5, m);
check("nota tetap membawa tanda efek untuk UI master", v7.memberEffect?.applied === true && v7.memberEffect?.reversed === true, v7.memberEffect);
await pos.updateSaleStatus(master, s7.id, "voided");
m = await member();
check("void ulang dari master tidak membalik lagi", m.points === 100 && m.visits === 5, m);

const s8 = await pos.submitSale(slave, payload({ memberId: "mem-1", pointsEarned: 10, pointsRedeemed: 4 }));
m = await member();
check("s8: 100 − 4 + 10 = 106", m.points === 106, m);
const r8a = await pos.returnSaleLines(master, s8.id, { id: "ret-m-a", lines: [{ lineIndex: 0, quantity: 5 }], reason: "t" });
m = await member();
check("retur separuh dari master: 5 poin dibalik sekali (101)", m.points === 101, m);
check("nota hasil retur masih bertanda efek", r8a.sale.memberEffect?.applied === true, r8a.sale.memberEffect);
await pos.returnSaleLines(master, s8.id, { id: "ret-m-b", lines: [{ lineIndex: 0, quantity: 5 }], reason: "t" });
m = await member();
check("retur sisa dari master: sisa poin + poin tukar (100), tidak dobel", m.points === 100 && m.visits === 5, m);

if (failures.length) {
  console.log(`member-points-from-sale-test: ${failures.length} gagal`);
  process.exit(1);
}
console.log(`member-points-from-sale-test: ${passed} lulus`);
process.exit(0);
