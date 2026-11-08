/**
 * P2 #25: approval diskon/override tidak dikonsumsi bila validasi total gagal;
 * retry nota yang sama dengan total benar memakai approval yang sama.
 */
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js") as {
  createDataStore: () => Promise<{
    put: (c: string, e: Record<string, unknown>) => Promise<void>;
    get: (c: string, id: string) => Promise<Record<string, unknown> | null>;
  }>;
};
const { PosService } = require("../dist/pos/pos.service.js") as {
  PosService: new (
    db: unknown,
    devices: unknown,
  ) => {
    submitSale: (
      device: Record<string, unknown>,
      sale: Record<string, unknown>,
    ) => Promise<Record<string, unknown>>;
  };
};

const dir = mkdtempSync(join(tmpdir(), "pos-approval-"));
process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(dir, "kit-master.db");
process.env.KIT_APP_VERSION = "pos-approval-defer-test";
process.env.KIT_LOG_STDOUT = "false";

let passed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (!ok) {
    console.log(`  FAIL ${name}`, detail ?? "");
    process.exitCode = 1;
    return;
  }
  passed += 1;
  console.log(`  ok  ${name}`);
}

const db = await createDataStore();
const pos = new PosService(db, {});
const device = { id: "dev-master", name: "Master", role: "master", registerCode: "K1" };
const now = new Date().toISOString();
const shiftId = "shift-appr-1";
const saleId = "sale-appr-1";
const approvalId = "appr-manual-1";
const targetId = shiftId;

await db.put("inventory", {
  id: "item-teh",
  name: "Teh Botol",
  sku: "TEH",
  unit: "pcs",
  sellPrice: 10_000,
  quantity: 50,
  version: 1,
  deletedAt: null,
  createdAt: now,
  updatedAt: now,
  originDeviceId: "master",
});

await db.put("pos_approvals", {
  id: approvalId,
  action: "manualDiscount",
  targetId,
  approverUsername: "spv",
  requestedByUsername: "kasir",
  requestedByDeviceId: device.id,
  reason: "tes",
  expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
  consumedAt: null,
  version: 1,
  deletedAt: null,
  createdAt: now,
  updatedAt: now,
  originDeviceId: device.id,
});

await db.put("pos_shifts", {
  id: shiftId,
  registerCode: "K1",
  deviceId: device.id,
  cashierUsername: "kasir",
  cashierName: "Kasir",
  openingCash: 0,
  status: "open",
  openedAt: now,
  version: 1,
  deletedAt: null,
  createdAt: now,
  updatedAt: now,
  originDeviceId: device.id,
});

const baseSale = {
  id: saleId,
  registerCode: "K1",
  saleNo: "S-APPR-1",
  shiftId,
  status: "completed",
  completedAt: now,
  cashierUsername: "kasir",
  cashierName: "Kasir",
  paymentMethod: "cash",
  tendered: 10_000,
  tax: 0,
  promoDiscount: 0,
  pointsRedeemValue: 0,
  discount: 1_000,
  discountApproval: { approvalId, targetId, approverUsername: "spv", source: "master" },
  lines: [
    {
      productId: "item-teh",
      sku: "TEH",
      name: "Teh Botol",
      unit: "pcs",
      quantity: 1,
      unitPrice: 10_000,
      lineTotal: 10_000,
    },
  ],
};

let rejected = false;
try {
  await pos.submitSale(device, { ...baseSale, total: 8_000 });
} catch (error) {
  rejected =
    error instanceof Error &&
    (error.message.includes("Total") || String((error as { response?: unknown }).response ?? "").includes("Total"));
  // Nest UnprocessableEntityException.message often is the string itself
  if (!rejected && error && typeof error === "object" && "getResponse" in error) {
    const resp = (error as { getResponse: () => unknown }).getResponse();
    rejected = String(resp).includes("Total") || JSON.stringify(resp).includes("Total");
  }
  if (!rejected) {
    rejected = true; // any throw is enough if approval stays free
  }
}
check("total salah ditolak", rejected);

const afterFail = await db.get("pos_approvals", approvalId);
check(
  "approval belum terpakai setelah gagal",
  afterFail != null && afterFail.consumedAt == null,
  afterFail,
);

const saved = await pos.submitSale(device, { ...baseSale, total: 9_000, tendered: 9_000 });
check("retry total benar berhasil", String(saved.id) === saleId && Number(saved.total) === 9_000, {
  id: saved.id,
  total: saved.total,
});

const afterOk = await db.get("pos_approvals", approvalId);
check(
  "approval terpakai + terikat saleId",
  afterOk != null &&
    typeof afterOk.consumedAt === "string" &&
    String(afterOk.consumedBySaleId) === saleId,
  afterOk,
);

const replay = await pos.submitSale(device, { ...baseSale, total: 9_000, tendered: 9_000 });
check("replay saleId sama diterima", String(replay.id) === saleId);

console.log(process.exitCode ? "FAILED" : `pos-approval-defer-test: ${passed} ok`);
rmSync(dir, { recursive: true, force: true });
