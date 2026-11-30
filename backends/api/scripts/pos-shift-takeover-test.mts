/** Re-paired cashier (new deviceId, same register) can still push sales for the old device's shift. */
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(mkdtempSync(join(tmpdir(), "pos-takeover-")), "t.db");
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

async function addDevice(id: string, meta: Record<string, unknown>, revoked = false) {
  await db.addDevice(id, id, `hash-${id}`);
  if (revoked) await db.revokeDevice(id);
  await db.put("_device_meta", { ...base, id, role: "slave", ...meta });
}
async function addShift(id: string, registerCode: string, deviceId: string) {
  await db.put("pos_shifts", { ...base, id, registerCode, deviceId, cashierUsername: "kasir", cashierName: "Kasir", openingCash: 0, status: "open", openedAt: now });
}
await db.put("inventory", { ...base, id: "item-a", name: "Item a", sku: "A", unit: "pcs", sellPrice: 10_000, quantity: 500 });

// Old K2 cashier was revoked and re-paired as dev-new (register K2 handed over).
await addDevice("dev-old", { registerCode: null }, true);
await addDevice("dev-new", { registerCode: "K2" });
// Still-active cashier on K3, and an active legacy device without a register code.
await addDevice("dev-k3", { registerCode: "K3" });
await addDevice("dev-legacy", { registerCode: null });
// Old device replaced by re-pair without being revoked yet.
await addDevice("dev-replaced", { registerCode: null, replacedBy: "dev-new" });

const newDev = { id: "dev-new", name: "Kasir 2 baru", role: "slave", registerCode: "K2" };

let n = 0;
function sale(shiftId: string, registerCode: string) {
  n += 1;
  return pos.submitSale(newDev, {
    id: `sale-${n}`, registerCode, saleNo: `S-${n}`, shiftId, status: "completed", completedAt: now,
    cashierUsername: "kasir", cashierName: "Kasir", paymentMethod: "cash", tendered: 10_000, total: 10_000, tax: 0,
    promoDiscount: 0, pointsRedeemValue: 0, discount: 0,
    lines: [{ productId: "item-a", sku: "A", name: "Item a", unit: "pcs", quantity: 1, unitPrice: 10_000, lineTotal: 10_000 }],
  });
}
async function rejects(fn: () => Promise<unknown>, status: number, re?: RegExp): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch (error) {
    const e = error as { getStatus?: () => number; message?: string };
    return e.getStatus?.() === status && (!re || re.test(String(e.message)));
  }
}

// 1) Re-pair takeover: revoked owner, same register → accepted, shift re-owned, audited.
await addShift("sh-old", "K2", "dev-old");
const s1 = await sale("sh-old", "K2");
check("sale on revoked owner's shift accepted", s1?.id === "sale-1", s1);
const shOld = await db.get("pos_shifts", "sh-old");
check("shift re-owned by new device", shOld.deviceId === "dev-new", shOld.deviceId);
check("previous owner kept", Array.isArray(shOld.previousDeviceIds) && shOld.previousDeviceIds.includes("dev-old"), shOld.previousDeviceIds);
const audits = (await db.all("audit_logs")).filter((a: { action?: string }) => a.action === "shift-takeover");
check("takeover audit-logged once", audits.length === 1 && audits[0].metadata?.fromDeviceId === "dev-old", audits);
const s2 = await sale("sh-old", "K2");
check("next sale on taken-over shift accepted", s2?.id === "sale-2");
check("no second audit for same shift", (await db.all("audit_logs")).filter((a: { action?: string }) => a.action === "shift-takeover").length === 1);

// Cash movement on another revoked-owner shift.
await addShift("sh-old-cash", "K2", "dev-old");
const mv = await pos.recordCashMovement(newDev, "sh-old-cash", { id: "mv-1", kind: "cash-in", amount: 5_000, reason: "modal" });
check("cash movement on revoked owner's shift accepted", mv?.id === "mv-1", mv);

// Owner replaced by re-pair (still listed active, meta.replacedBy = new device) → accepted.
await addShift("sh-replaced", "K2", "dev-replaced");
check("replacedBy owner → accepted", (await sale("sh-replaced", "K2"))?.shiftId === "sh-replaced");

// 2) Owner is another still-active device → rejected.
await addShift("sh-legacy", "K2", "dev-legacy");
check("active other owner → 403", await rejects(() => sale("sh-legacy", "K2"), 403, /milik perangkat lain/));
check("active owner's shift untouched", (await db.get("pos_shifts", "sh-legacy")).deviceId === "dev-legacy");
await addShift("sh-k3", "K3", "dev-k3");
check("cash on active K3 device's shift → 403", await rejects(() => pos.recordCashMovement(newDev, "sh-k3", { id: "mv-2", kind: "cash-in", amount: 1_000, reason: "x" }), 403));

// 3) registerCode mismatch → rejected even when the owner is revoked.
await addShift("sh-old-k3", "K3", "dev-old");
check("sale registerCode ≠ shift registerCode → 400", await rejects(() => sale("sh-old-k3", "K2"), 400, /tidak cocok/));
check("sale for other register → 403", await rejects(() => sale("sh-old-k3", "K3"), 403));
check("cash on revoked owner's shift of other register → 403", await rejects(() => pos.recordCashMovement(newDev, "sh-old-k3", { id: "mv-3", kind: "cash-in", amount: 1_000, reason: "x" }), 403));
check("mismatched shift untouched", (await db.get("pos_shifts", "sh-old-k3")).deviceId === "dev-old");

console.log(`pos-shift-takeover: ${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
process.exit(0);
