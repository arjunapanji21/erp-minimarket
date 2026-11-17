/** #169: pencarian sku/nama tanpa peduli huruf memakai indeks dan tetap benar. */
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "inv-lookup-"));
process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(dir, "t.db");
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { PosService } = require("../dist/pos/pos.service.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));

const db = await createDataStore();
for (let i = 0; i < 20000; i += 1) {
  await db.put("inventory", { id: `i${i}`, sku: `SKU${String(i).padStart(6, "0")}`, name: `Produk ${i}`, quantity: 1, unit: "pcs" });
}
await db.put("inventory", { id: "mixed", sku: "Abc-Def", name: "Teh Botol", quantity: 5, unit: "pcs" });
await db.put("inventory", { id: "gone", sku: "GONE-1", name: "Hilang", quantity: 5, unit: "pcs", deletedAt: new Date().toISOString() });

check("sku beda huruf", (await db.lookupCaseInsensitive("inventory", "sku", "abc-DEF"))?.id === "mixed");
check("nama beda huruf", (await db.lookupCaseInsensitive("inventory", "name", "  teh BOTOL "))?.id === "mixed");
check("tidak ada → null", (await db.lookupCaseInsensitive("inventory", "sku", "nope")) === null);
check("baris terhapus diabaikan", (await db.lookupCaseInsensitive("inventory", "sku", "gone-1")) === null);
check("kolom tak valid ditolak", (await db.lookupCaseInsensitive("inventory", "data; DROP", "x")) === null);

const plan = await db.query(
  "EXPLAIN QUERY PLAN SELECT data FROM entities WHERE collection = ? AND lower(json_extract(data, '$.sku')) = lower(?) AND deleted_at IS NULL LIMIT 1",
  ["inventory", "x"],
);
check("memakai indeks", JSON.stringify(plan).includes("idx_e_lower_sku"), plan);

const pos = new PosService(db, {});
const find = (line: Record<string, unknown>) => (pos as unknown as { findInventoryItem(l: unknown): Promise<{ id: string } | null> }).findInventoryItem(line);
check("findInventoryItem: sku beda huruf", (await find({ sku: "ABC-def" }))?.id === "mixed");
check("findInventoryItem: productId sebagai sku", (await find({ productId: "abc-def" }))?.id === "mixed");
check("findInventoryItem: nama saja", (await find({ name: "teh botol" }))?.id === "mixed");
check("findInventoryItem: sku tak dikenal tidak jatuh ke nama", (await find({ sku: "ZZZ", name: "Teh Botol" })) === null);
const t = performance.now();
for (let i = 0; i < 50; i += 1) await find({ sku: `tidak-ada-${i}` });
const per = (performance.now() - t) / 50;
console.log(`  miss: ${per.toFixed(2)} ms/panggilan`);
check("miss < 5 ms (20k item)", per < 5, per);

rmSync(dir, { recursive: true, force: true });
if (failures.length) {
  console.log(`inventory-lookup-test: ${failures.length} gagal`);
  process.exit(1);
}
console.log(`inventory-lookup-test: ${passed} lulus`);
process.exit(0);
