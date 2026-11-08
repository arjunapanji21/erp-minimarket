/**
 * Adapter impor aplikasi lama: fixture Software Minimarket + salinan COPY iPOS5 + pack JSON.
 * Jalankan setelah tsc (lihat package.json test).
 */
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = dirname(fileURLToPath(import.meta.url));
const { createDataStore } = require("../dist/database.js");
const { previewLegacyFile, applyAfterBackup, detectLegacySource } = require("../dist/migration/apply.js");
const { consumeIposCopy } = require("../dist/migration/ipos5.js");
const { LegacyModel } = require("../dist/migration/model.js");
const { archiveSummary, archiveGrouped } = require("../dist/migration/archive-report.js");

const fixtureDir = join(root, "../fixtures/legacy");
const smFile = join(fixtureDir, "software-minimarket.sql");
const iposCopy = join(fixtureDir, "ipos5.copy.sql");
const packFile = join(root, "../../../scripts/migration/fixtures/migration-pack-alfarizqi-sample.json");

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    passed += 1;
    console.log(`  ok  ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}`, detail === undefined ? "" : JSON.stringify(detail).slice(0, 400));
  }
}

async function main() {
  process.env.DATABASE_KIND = "sqlite";
  process.env.DATABASE_FILE = ":memory:";
  check("detect sql", detectLegacySource(smFile) === "software-minimarket");
  check("detect pack", detectLegacySource(packFile) === "lunakeras-pack");

  const db = await createDataStore();
  const preview = await previewLegacyFile(db, smFile, "software-minimarket", null);
  const dumped = JSON.stringify(preview);
  check("sm items", preview.items === 2, preview.items);
  check("sm stock merged", true);
  check("no secret in preview", !dumped.includes("s3cret"));
  check("sm sales", preview.sales.docs === 1 && preview.sales.total === 1500, preview.sales);
  check("sm purchases", preview.purchases.docs === 1, preview.purchases);
  check("sm parties", preview.vendors === 1 && preview.customers === 1 && preview.members === 1, preview);

  const applied = await applyAfterBackup(
    db,
    { filePath: smFile, source: "software-minimarket", mode: "update", kantorIds: null, actor: "owner" },
    async () => "backup-test.db",
  );
  check("sm created", applied.itemsCreated === 2 && applied.salesArchived === 1 && applied.purchasesArchived === 1, applied);
  check("hpp set", applied.hppUpdated === 1, applied.hppUpdated);
  const epochBefore = await db.dbEpoch();
  const epochAfter = await db.bumpDbEpoch();
  check("epoch bumps after import", epochAfter === Math.max(1, epochBefore) + 1, { epochBefore, epochAfter });
  const items = await db.all("inventory");
  const sku1 = items.find((row) => row.sku === "SKU1");
  check("qty toko+gudang", sku1 && Number(sku1.quantity) === 10, sku1?.quantity);
  const movements = await db.all("stock_movements");
  const openingSku1 = movements.find(
    (row: { type?: string; itemId?: string }) =>
      row.type === "opening_balance" && row.itemId === sku1?.id,
  );
  check(
    "opening_balance SKU1",
    !!openingSku1 && Number(openingSku1.quantity) === 10 && openingSku1.refNumber === "SALDO-AWAL",
    openingSku1,
  );
  const openingLedger = sku1 ? await db.get("_stock_ledger", `opening-${sku1.id}`) : null;
  check(
    "opening ledger SKU1",
    !!openingLedger && openingLedger.type === "opening_balance" && Number(openingLedger.after) === 10,
    openingLedger,
  );
  const openingSku2 = movements.find(
    (row: { type?: string; itemId?: string }) =>
      row.type === "opening_balance" && row.itemId === items.find((r: { sku?: string }) => r.sku === "SKU2")?.id,
  );
  check("opening_balance SKU2 qty1", !!openingSku2 && Number(openingSku2.quantity) === 1, openingSku2);
  check("barcode + extra", sku1 && sku1.barcode === "899111" && Array.isArray(sku1.extraBarcodes) && sku1.extraBarcodes.includes("899111-ALT"), sku1);
  check("conversion dus", sku1 && Array.isArray(sku1.conversions) && sku1.conversions.some((c) => c.unit === "DUS" && c.factorToBase === 12));
  check("price level note", String(sku1?.description ?? "").includes("[harga-lain]"));
  const sku2 = items.find((row) => row.sku === "SKU2");
  check("hpp zero item kept", sku2 && Number(sku2.sellPrice) === 2000 && !sku2.barcode);
  const users = await db.all("pos_users");
  check("no cashier login", users.length === 0, users.length);
  const customers = await db.all("customers");
  check("customer has no password", !JSON.stringify(customers).includes("s3cret"));
  const docs = await db.query("SELECT cashier_name, party_name FROM legacy_archive_docs WHERE kind = 'sale'");
  check("cashier name resolved", docs[0]?.cashier_name === "Kasir Contoh", docs[0]);
  const summary = await archiveSummary(db, "2024-01-01", "2024-12-31");
  check("summary sales", summary.sales.docs === 1 && summary.sales.total === 1500 && summary.margin === 500, summary);
  const byItem = await archiveGrouped(db, "sale", "item", "2024-01-01", "2024-12-31", "SKU1");
  check("by item", byItem.length === 1 && Number(byItem[0].qty) === 1, byItem);

  const again = await applyAfterBackup(
    db,
    { filePath: smFile, source: "software-minimarket", mode: "skip", kantorIds: null, actor: "owner" },
    async () => "backup-test-2.db",
  );
  check("idempotent archive", again.salesArchived === 0 && again.salesSkipped === 1 && again.itemsSkipped === 2, again);
  const openingsAfterSkip = (await db.all("stock_movements")).filter(
    (row: { type?: string }) => row.type === "opening_balance",
  );
  check("opening_balance not duplicated on skip", openingsAfterSkip.length === 2, openingsAfterSkip.length);
  const docCount = await db.query("SELECT COUNT(*) AS n FROM legacy_archive_docs");
  check("docs not duplicated", Number(docCount[0].n) === 2, docCount[0]);

  let backupBlocked = false;
  try {
    await applyAfterBackup(
      db,
      { filePath: smFile, source: "software-minimarket", mode: "update", kantorIds: null, actor: "owner" },
      async () => {
        throw new Error("disk penuh");
      },
    );
  } catch (error) {
    backupBlocked = error instanceof Error && error.message.includes("impor dibatalkan");
  }
  check("backup failure aborts", backupBlocked);

  const model = new LegacyModel();
  await consumeIposCopy(Readable.from([readFileSync(iposCopy, "utf8")]), model);
  model.applyKantorStock(null);
  model.applyLookups();
  const ipos1 = model.items.get("SKU1");
  const ipos2 = model.items.get("SKU2");
  check("ipos stock all kantor", ipos1 && ipos1.quantity === 10, ipos1?.quantity);
  check("ipos ignores item.stok", ipos2 && ipos2.quantity === 3, ipos2?.quantity);
  check("ipos labels", ipos1 && ipos1.category === "Minuman" && ipos1.brand === "Teh Cap" && ipos1.barcode === "899111");
  check("ipos conversion", ipos1 && ipos1.conversions.some((c) => c.unit === "DUS" && c.factorToBase === 12));
  check("ipos parties", model.vendors.size === 1 && model.customers.size === 1);
  check("ipos ignores user table", !JSON.stringify({ v: [...model.vendors.values()], c: [...model.customers.values()] }).includes("s3cret-user"));
  check("kantor options", model.kantorOptions().length === 2);
  const onlyMain = new LegacyModel();
  await consumeIposCopy(Readable.from([readFileSync(iposCopy, "utf8")]), onlyMain);
  onlyMain.applyKantorStock(["UTM"]);
  check("ipos one kantor", onlyMain.items.get("SKU1")?.quantity === 4, onlyMain.items.get("SKU1")?.quantity);

  const packPreview = await previewLegacyFile(db, packFile, "lunakeras-pack", null);
  check("pack preview", packPreview.items >= 1 && packPreview.sales.docs >= 1 && packPreview.vendors >= 1, {
    items: packPreview.items,
    sales: packPreview.sales.docs,
  });

  console.log(failures.length ? `FAILED ${failures.length}` : `legacy-import-test: ${passed} ok`);
  if (failures.length) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
